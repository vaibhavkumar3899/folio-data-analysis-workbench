// @vitest-environment jsdom
import http from 'node:http';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiStore } from '../api/ai/aiStore';
import vercelHandler from '../api/index';
import { rateLimiter } from '../api/security';
import { store } from '../api/store';
import App from '../src/App';
import { ColumnsView } from '../src/components/ColumnsView';
import { runFolioAiTurn } from '../src/engine/aiAgent';
import { deleteAnalysisEntry, loadAnalysisHistory, saveAnalysisSnapshot } from '../src/engine/history';
import { profileDataset } from '../src/engine/profiler';
import { SAMPLE_DATASETS } from '../src/engine/sampleData';
import * as sbClient from '../src/lib/supabase';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function withApiServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = http.createServer((req, res) => {
    void vercelHandler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function mount(element: React.ReactElement): { container: HTMLDivElement; unmount: () => void } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('Phase 24 & 25: Full Client SDK, App Shell, History, AI Agent & Dashboard Integration', () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    store.resetForTests();
    aiStore.resetForTests();
    rateLimiter.reset();
    localStorage.clear();
  });

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    vi.restoreAllMocks();
    store.resetForTests();
    aiStore.resetForTests();
    rateLimiter.reset();
  });

  it('exercises history.ts persistence, corruption recovery, and per-user isolation', () => {
    expect(loadAnalysisHistory('u1')).toEqual([]);
    localStorage.setItem('folio_analysis_history_v1:u1', 'not-valid-json');
    expect(loadAnalysisHistory('u1')).toEqual([]);

    const saved = saveAnalysisSnapshot(
      {
        fileName: 'orders.csv',
        sheetName: 'Sheet 1',
        rowCount: 36,
        columnCount: 10,
        completenessScore: 100,
        topInsight: 'Revenue upward',
      },
      'u1'
    );
    expect(saved.length).toBe(1);
    expect(loadAnalysisHistory('u2')).toEqual([]);

    const afterDel = deleteAnalysisEntry(saved[0].id, 'u1');
    expect(afterDel).toEqual([]);
  });

  it('exercises ColumnsView sorting/selection and App.tsx routes, 404, sample load, and theme toggle', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : '';
      if (url.includes('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            user: null,
            limits: { id: 'free', name: 'Free', maxFileMb: 10, maxRows: 25000, pdfLimitPerMonth: 3, pdfFairUseCap: 3, aiQueriesPerMonth: 5, teamSeats: 1, features: {} },
            subscription: null,
            usage: null,
            organization: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const sample = SAMPLE_DATASETS[0].load();
    const prof = profileDataset(sample.sheets[0]);
    const colView = mount(React.createElement(ColumnsView, { profile: prof }));
    cleanups.push(colView.unmount);

    const rows = colView.container.querySelectorAll('tbody tr');
    expect(rows.length).toBe(prof.columnCount);
    act(() => (rows[rows.length - 1] as HTMLElement).click());
    expect(colView.container.querySelector('.inspector-sticky')?.textContent).toContain(prof.columns[prof.columns.length - 1].name);

    // Mount App at /unknown-404 route -> shows 404 page, returns to workbench, toggles theme, loads sample
    window.history.pushState({}, '', '/nonexistent-route');
    const appMount = mount(React.createElement(App));
    cleanups.push(appMount.unmount);
    expect(appMount.container.textContent).toContain('Route not found');

    const retBtn = Array.from(appMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Return to workbench')
    )!;
    act(() => retBtn.click());
    expect(appMount.container.textContent).toContain('Workspace Equipment Orders');

    // Theme toggle persists to localStorage
    const themeBtn = appMount.container.querySelector('button[aria-label*="Switch to"]') as HTMLButtonElement;
    act(() => themeBtn.click());
    expect(localStorage.getItem('folio_theme')).toBe('dark');

    // Load sample dataset -> toggle tabs & sidebar
    const sampleCard = appMount.container.querySelector('.sample-card') as HTMLButtonElement;
    act(() => sampleCard.click());
    expect(appMount.container.textContent).toContain('Analytical notes');

    const sidebarBtn = Array.from(appMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('AI Sidebar')
    )!;
    act(() => sidebarBtn.click());
    await vi.waitFor(
      () => {
        expect(appMount.container.textContent).toContain('Folio AI · Agentic Data Analyst');
      },
      { timeout: 5000 }
    );
  });

  it('exercises full src/lib/supabase.ts API client and runFolioAiTurn against live local backend', async () => {
    await withApiServer(async (baseUrl) => {
      const origFetch = globalThis.fetch;
      let cookieJar = '';
      let lastCsrf = '';

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const rawUrl = typeof input === 'string' ? input : (input as Request).url;
        const target = rawUrl.startsWith('/') ? `${baseUrl}${rawUrl}` : rawUrl;
        const headers = new Headers(init?.headers);
        if (cookieJar) headers.set('Cookie', cookieJar);
        if (lastCsrf && !headers.has('X-CSRF-Token')) headers.set('X-CSRF-Token', lastCsrf);

        const res = await origFetch(target, { ...init, headers });
        const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        const map = new Map<string, string>();
        for (const pair of cookieJar.split(';').map((s) => s.trim()).filter(Boolean)) {
          const i = pair.indexOf('=');
          if (i > 0) map.set(pair.slice(0, i), pair.slice(i + 1));
        }
        for (const sc of setCookies) {
          const first = sc.split(';')[0];
          const i = first.indexOf('=');
          if (i > 0) {
            const k = first.slice(0, i).trim();
            const v = first.slice(i + 1).trim();
            if (k === 'folio_csrf') lastCsrf = decodeURIComponent(v);
            map.set(k, v);
          }
        }
        cookieJar = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
        return res;
      });

      // Mock anchor download + URL methods cleanly in JSDOM
      if (!URL.createObjectURL) (URL as unknown as Record<string, unknown>).createObjectURL = () => 'blob:mock';
      if (!URL.revokeObjectURL) (URL as unknown as Record<string, unknown>).revokeObjectURL = () => {};

      await store.createLocalUser({
        email: 'sdk-admin@folio.local',
        name: 'SDK Admin',
        password: 'AdminSdkPassword!123',
        role: 'admin',
        plan: 'business',
      });

      // Signup normal user via SDK
      const signed = await sbClient.signupWithCredentials('SDK User', 'sdk.user@example.com', 'SdkUserStrong!123');
      expect(signed.user?.plan).toBe('free');

      const session = await sbClient.fetchCurrentSession();
      expect(session.user?.email).toBe('sdk.user@example.com');

      const cat = await sbClient.fetchPublicCatalog();
      expect(cat.plans.length).toBeGreaterThanOrEqual(4);

      const st = await sbClient.fetchAiStatus();
      expect(st.limit).toBe(5);

      // Run full Folio AI turn via runFolioAiTurn!
      const ds = SAMPLE_DATASETS[0].load();
      const prof = profileDataset(ds.sheets[0]);
      const aiTurn = await runFolioAiTurn({
        prompt: 'Generate a sales dashboard',
        allowExternalAi: false,
        ctx: { dataset: ds, sheet: ds.sheets[0], profile: prof },
      });
      expect(aiTurn.dashboard).toBeDefined();
      expect(aiTurn.remaining).toBe(4);

      // Save & delete dashboard + report + conversation via SDK
      const savedDash = await sbClient.saveAiDashboard({
        title: 'SDK Dash',
        prompt: 'Sales dashboard',
        datasetName: 'orders.csv',
        layout: aiTurn.dashboard as unknown as Record<string, unknown>,
      });
      expect((await sbClient.fetchSavedDashboards()).dashboards.length).toBe(1);
      await sbClient.saveAiReportRecord({
        title: 'SDK Report',
        reportType: 'ai-summary',
        datasetName: 'orders.csv',
        summary: 'Summary text',
      });
      await sbClient.deleteAiDashboard(savedDash.dashboard.id);
      await sbClient.deleteAiConversation(aiTurn.conversationId);

      // Sandbox checkout to Business via SDK
      const order = await sbClient.createBillingOrder({ planId: 'business', billingCycle: 'monthly', currency: 'INR' });
      const auth = await sbClient.authorizeSandboxPayment(order.orderId);
      const verified = await sbClient.verifyBillingPayment(auth);
      expect(verified.user.plan).toBe('business');
      sbClient.downloadInvoiceReceipt(verified.invoice, verified.user);

      // Team invite/brand/remove via SDK
      const teamBefore = await sbClient.fetchTeamOverview();
      expect(teamBefore.organization.planId).toBe('business');
      await sbClient.updateTeamBrand('SDK Corp');
      const inv = await sbClient.inviteTeamMember('peer@sdk.example', 'viewer');
      await sbClient.removeTeamMember(inv.member.id);

      // Admin login & exercise admin SDK endpoints
      await sbClient.logoutSession();
      await sbClient.loginWithCredentials('sdk-admin@folio.local', 'AdminSdkPassword!123');
      const admOv = await sbClient.fetchAdminOverview();
      expect(admOv.metrics.actualRevenueCollectedInr).toBe(999);
      await sbClient.updateAdminAiConfig({ maxTokensPerQuery: 3000 });
      await sbClient.updateAdminAiLimit('free', 10);
      await sbClient.recordAdminRefund(order.orderId);
    });
  }, 15_000);
});
