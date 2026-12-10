// @vitest-environment jsdom
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { aiStore } from '../api/ai/aiStore';
import vercelHandler from '../api/index';
import { logServerEvent, rateLimiter } from '../api/security';
import { store } from '../api/store';
import { Login } from '../src/components/Login';
import { Signup } from '../src/components/Signup';
import { SupportAndLegalView } from '../src/components/SupportAndLegalView';
import { getLegalConfig, getUnconfiguredLegalFields } from '../src/config/legal';
import { buildExcelReportBuffer } from '../src/engine/exportExcel';
import { parseUploadedFile } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';
import { SAMPLE_DATASETS } from '../src/engine/sampleData';
import * as sbClient from '../src/lib/supabase';
import { createMockSupabaseHarness } from './mockSupabase';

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

async function getCsrfPair(baseUrl: string) {
  const res = await fetch(`${baseUrl}/api/auth/csrf`);
  const json = (await res.json()) as { csrfToken: string };
  return {
    csrfToken: json.csrfToken,
    cookieHeader: `folio_csrf=${encodeURIComponent(json.csrfToken)}`,
  };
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

describe('Production Persistence, Concurrency, Auth Isolation & Launch Readiness Regressions', () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    store.resetForTests();
    aiStore.resetForTests();
    rateLimiter.reset();
  });

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    sbClient.setSupabaseClientForTests(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    store.resetForTests();
    aiStore.resetForTests();
    rateLimiter.reset();
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
  });

  it('isolates automated tests from production Supabase env vars and verifies mocked Supabase Auth (duplicate email, email confirmation, errors)', async () => {
    // Verify test environment isolation
    expect(sbClient.supabaseConfigured).toBe(false);
    expect(process.env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(process.env.SUPABASE_URL).toBeUndefined();

    const signUp = vi.fn();
    const signInWithPassword = vi.fn();
    const signOut = vi.fn().mockResolvedValue({ error: null });
    const getSession = vi.fn().mockResolvedValue({ data: { session: null } });

    sbClient.setSupabaseClientForTests({
      auth: { signUp, signInWithPassword, signOut, getSession },
    } as never);

    // 1. Email confirmation required (valid user with identities, session: null)
    signUp.mockResolvedValueOnce({
      data: { user: { id: 'u-1', identities: [{ id: 'id-1' }] }, session: null },
      error: null,
    });
    const confirmRes = await sbClient.signupWithCredentials('Test User', 'confirm@example.com', 'StrongPass!123');
    expect(confirmRes).toEqual({ user: null, requiresEmailVerification: true });

    // 2. Duplicate email error from Supabase Auth
    signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'User already registered' },
    });
    await expect(
      sbClient.signupWithCredentials('Dup User', 'dup@example.com', 'StrongPass!123')
    ).rejects.toThrow('Unable to create account with the provided details.');

    // 3. Obfuscated duplicate email (identities: []) must NOT falsely report email verification sent
    signUp.mockResolvedValueOnce({
      data: { user: { id: 'u-dup', identities: [] }, session: null },
      error: null,
    });
    await expect(
      sbClient.signupWithCredentials('Dup User 2', 'dup2@example.com', 'StrongPass!123')
    ).rejects.toThrow('Unable to create account with the provided details.');

    // 4. Signup UI renders email confirmation notice cleanly
    signUp.mockResolvedValueOnce({
      data: { user: { id: 'u-ui', identities: [{ id: 'id-2' }] }, session: null },
      error: null,
    });
    const mounted = mount(
      React.createElement(Signup, {
        onSuccess: () => {},
        onNavigateLogin: () => {},
        onCancel: () => {},
      })
    );
    cleanups.push(mounted.unmount);

    const setVal = (sel: string, val: string) => {
      const input = mounted.container.querySelector(sel) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => {
        setter.call(input, val);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    setVal('#signup-name', 'Verify User');
    setVal('#signup-email', 'verify.ui@example.com');
    setVal('#signup-password', 'StrongPass!123');
    setVal('#signup-confirm', 'StrongPass!123');
    await act(async () => {
      mounted.container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(mounted.container.textContent).toContain('Check your inbox to verify your email address');

    // 5. Login error handling + missing backend profile forces signOut
    signInWithPassword.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    });
    await expect(sbClient.loginWithCredentials('bad@example.com', 'WrongPass!123')).rejects.toThrow(
      'Invalid email or password.'
    );

    signInWithPassword.mockResolvedValueOnce({
      data: { session: { access_token: 'tok_missing_profile' } },
      error: null,
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ user: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    await expect(sbClient.loginWithCredentials('noprofile@example.com', 'StrongPass!123')).rejects.toThrow(
      'Unable to verify account session.'
    );
    expect(signOut).toHaveBeenCalled();
  });

  it('persists users, subscriptions, expiry, PDF credits, coupons, teams, enquiries, AI chats, usage, dashboards & reports across Vercel cold starts and enforces cross-user isolation', async () => {
    const harness = createMockSupabaseHarness();
    const userAId = '11111111-1111-4111-8111-111111111111';
    const userBId = '22222222-2222-4222-8222-222222222222';
    const adminId = '33333333-3333-4333-8333-333333333333';

    harness.registerAuthToken('jwt-user-a', {
      id: userAId,
      email: 'alice@folio.test',
      created_at: new Date().toISOString(),
      user_metadata: { full_name: 'Alice Analyst' },
      app_metadata: { role: 'analyst', plan: 'free' },
    });
    harness.registerAuthToken('jwt-user-b', {
      id: userBId,
      email: 'bob@folio.test',
      created_at: new Date().toISOString(),
      user_metadata: { full_name: 'Bob Analyst' },
      app_metadata: { role: 'analyst', plan: 'free' },
    });
    harness.registerAuthToken('jwt-admin', {
      id: adminId,
      email: 'admin@folio.test',
      created_at: new Date().toISOString(),
      user_metadata: { full_name: 'Root Admin' },
      app_metadata: { role: 'admin', plan: 'business' },
    });

    store.setSupabaseAdminForTests(harness.client);

    await withApiServer(async (baseUrl) => {
      const { csrfToken, cookieHeader } = await getCsrfPair(baseUrl);
      const authHeaders = (jwt: string) => ({
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
        'X-CSRF-Token': csrfToken,
        Cookie: cookieHeader,
      });

      // 1. User A signs in -> creates folio_profiles & folio_subscriptions
      const meA = (await (await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders('jwt-user-a') })).json()) as {
        user: { id: string; plan: string; oneTimePdfCredits: number };
      };
      expect(meA.user.id).toBe(userAId);
      expect(meA.user.plan).toBe('free');

      // 2. Consume 3 Free PDFs, 4th blocked
      for (let i = 0; i < 3; i++) {
        expect(
          (await fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers: authHeaders('jwt-user-a'), body: JSON.stringify({ kind: 'pdf' }) })).status
        ).toBe(200);
      }
      expect(
        (await fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers: authHeaders('jwt-user-a'), body: JSON.stringify({ kind: 'pdf' }) })).status
      ).toBe(403);

      // 3. Purchase ₹49 PDF credit -> cold start -> verify credit persists and consumes cleanly
      const pdfOrder = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ serviceId: 'premium-pdf', currency: 'INR' }),
        })
      ).json()) as { orderId: string };
      const pdfAuth = await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ orderId: pdfOrder.orderId }),
        })
      ).json();
      expect(
        (await fetch(`${baseUrl}/api/billing/verify`, { method: 'POST', headers: authHeaders('jwt-user-a'), body: JSON.stringify(pdfAuth) })).status
      ).toBe(200);

      // SIMULATE VERCEL COLD START
      store.resetCacheForColdStart();

      const meAfterCredit = (await (await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders('jwt-user-a') })).json()) as {
        user: { oneTimePdfCredits: number };
        usage: { pdfReportsCount: number };
      };
      expect(meAfterCredit.user.oneTimePdfCredits).toBe(1);
      expect(meAfterCredit.usage.pdfReportsCount).toBe(3);

      const fourthPdf = await fetch(`${baseUrl}/api/usage/consume`, {
        method: 'POST',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({ kind: 'pdf' }),
      });
      expect(fourthPdf.status).toBe(200);
      expect(((await fourthPdf.json()) as { usedCredit: boolean }).usedCredit).toBe(true);

      // 4. Upgrade User A to Student with STUDENT49 coupon, then Business
      const stuOrder = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ planId: 'student', billingCycle: 'monthly', promoCode: 'STUDENT49', currency: 'INR' }),
        })
      ).json()) as { orderId: string };
      const stuAuth = await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ orderId: stuOrder.orderId }),
        })
      ).json();
      expect(
        (await fetch(`${baseUrl}/api/billing/verify`, { method: 'POST', headers: authHeaders('jwt-user-a'), body: JSON.stringify(stuAuth) })).status
      ).toBe(200);

      // Upgrade to Business and configure team & brand
      const bizOrder = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ planId: 'business', billingCycle: 'monthly', currency: 'INR' }),
        })
      ).json()) as { orderId: string };
      const bizAuth = await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ orderId: bizOrder.orderId }),
        })
      ).json();
      expect(
        (await fetch(`${baseUrl}/api/billing/verify`, { method: 'POST', headers: authHeaders('jwt-user-a'), body: JSON.stringify(bizAuth) })).status
      ).toBe(200);

      await fetch(`${baseUrl}/api/team/brand`, {
        method: 'PATCH',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({ brandName: 'Acme Persisted Analytics' }),
      });
      await fetch(`${baseUrl}/api/team/members`, {
        method: 'POST',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({ email: 'teammate@acme.test', role: 'analyst' }),
      });
      await fetch(`${baseUrl}/api/usage/consume`, {
        method: 'POST',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({ kind: 'excel' }),
      });
      await fetch(`${baseUrl}/api/usage/consume`, {
        method: 'POST',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({ kind: 'cleaning' }),
      });

      // 5. AI query, dashboard, report, enterprise enquiry, and admin config
      const aiPlan = (await (
        await fetch(`${baseUrl}/api/ai/plan`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ prompt: 'Analyze my dataset', schema: { fileName: 'sales.csv', columns: [] } }),
        })
      ).json()) as { conversationId: string; steps: string[] };
      await fetch(`${baseUrl}/api/ai/complete`, {
        method: 'POST',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({
          conversationId: aiPlan.conversationId,
          prompt: 'Analyze my dataset',
          steps: aiPlan.steps,
          toolResults: [{ tool: 'analyze_dataset', ok: true, summary: 'Verified 36 rows.' }],
          artifacts: {},
          latencyMs: 25,
          planPromptTokens: 20,
          planCompletionTokens: 15,
          planCostInr: 0,
        }),
      });
      const savedDash = (await (
        await fetch(`${baseUrl}/api/ai/dashboards`, {
          method: 'POST',
          headers: authHeaders('jwt-user-a'),
          body: JSON.stringify({ title: 'Cold Start Dash', prompt: 'Sales', datasetName: 'sales.csv', layout: { kpis: [] } }),
        })
      ).json()) as { dashboard: { id: string } };
      await fetch(`${baseUrl}/api/ai/reports`, {
        method: 'POST',
        headers: authHeaders('jwt-user-a'),
        body: JSON.stringify({ title: 'Cold Start Report', reportType: 'ai-summary', datasetName: 'sales.csv', summary: 'Summary' }),
      });
      await fetch(`${baseUrl}/api/enterprise/enquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken, Cookie: cookieHeader },
        body: JSON.stringify({
          name: 'Lead User',
          companyName: 'Persist Corp',
          businessEmail: 'lead@persist.test',
          teamSize: '50-100',
          requirements: 'Custom deployment for 50 analysts.',
          enquiryType: 'enterprise',
        }),
      });

      // Admin updates AI config, AI limit, and creates a coupon
      await fetch(`${baseUrl}/api/admin/ai-config`, {
        method: 'PATCH',
        headers: authHeaders('jwt-admin'),
        body: JSON.stringify({ maxTokensPerQuery: 3072 }),
      });
      await fetch(`${baseUrl}/api/admin/ai-limits`, {
        method: 'PATCH',
        headers: authHeaders('jwt-admin'),
        body: JSON.stringify({ planId: 'free', limit: 7 }),
      });
      await fetch(`${baseUrl}/api/admin/coupons`, {
        method: 'POST',
        headers: authHeaders('jwt-admin'),
        body: JSON.stringify({ code: 'COLD50', description: 'Cold start test', applicablePlans: ['pro'], discountType: 'fixed_inr', discountValue: 50, maxRedemptions: 10 }),
      });

      // SIMULATE FULL VERCEL SERVERLESS COLD START
      store.resetCacheForColdStart();

      // Verify EVERYTHING survived cold start!
      const meRestarted = (await (await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders('jwt-user-a') })).json()) as {
        user: { plan: string; oneTimePdfCredits: number };
        subscription: { planId: string; status: string };
        usage: { pdfReportsCount: number; excelExportsCount: number; cleaningRunsCount: number };
        organization: { brandName: string };
        ai: { used: number };
      };
      expect(meRestarted.user.plan).toBe('business');
      expect(meRestarted.user.oneTimePdfCredits).toBe(0);
      expect(meRestarted.subscription.status).toBe('active');
      expect(meRestarted.usage.pdfReportsCount).toBe(4);
      expect(meRestarted.usage.excelExportsCount).toBe(1);
      expect(meRestarted.usage.cleaningRunsCount).toBe(1);
      expect(meRestarted.organization.brandName).toBe('Acme Persisted Analytics');
      expect(meRestarted.ai.used).toBe(1);

      const teamRestarted = (await (await fetch(`${baseUrl}/api/team`, { headers: authHeaders('jwt-user-a') })).json()) as {
        members: { email: string }[];
      };
      expect(teamRestarted.members.some((m) => m.email === 'teammate@acme.test')).toBe(true);

      const convsRestarted = (await (await fetch(`${baseUrl}/api/ai/conversations`, { headers: authHeaders('jwt-user-a') })).json()) as {
        conversations: { id: string; messages: unknown[] }[];
      };
      expect(convsRestarted.conversations.length).toBe(1);
      expect(convsRestarted.conversations[0].messages.length).toBe(2);

      const dashesRestarted = (await (await fetch(`${baseUrl}/api/ai/dashboards`, { headers: authHeaders('jwt-user-a') })).json()) as {
        dashboards: { id: string }[];
      };
      expect(dashesRestarted.dashboards.some((d) => d.id === savedDash.dashboard.id)).toBe(true);

      const reportsRestarted = (await (await fetch(`${baseUrl}/api/ai/reports`, { headers: authHeaders('jwt-user-a') })).json()) as {
        reports: { title: string }[];
      };
      expect(reportsRestarted.reports.some((r) => r.title === 'Cold Start Report')).toBe(true);

      const historyRestarted = (await (await fetch(`${baseUrl}/api/billing/history`, { headers: authHeaders('jwt-user-a') })).json()) as {
        orders: unknown[];
        invoices: unknown[];
      };
      expect(historyRestarted.orders.length).toBe(3);
      expect(historyRestarted.invoices.length).toBe(3);

      const admRestarted = (await (await fetch(`${baseUrl}/api/admin/overview`, { headers: authHeaders('jwt-admin') })).json()) as {
        coupons: { code: string; redemptionsCount: number }[];
        enquiries: { companyName: string }[];
        aiAnalytics: { totalAiQueries: number; config: { maxTokensPerQuery: number }; queryLimits: { free: number } };
        securityPosture: { supabaseAdminConfigured: boolean };
      };
      expect(admRestarted.coupons.find((c) => c.code === 'STUDENT49')?.redemptionsCount).toBe(1);
      expect(admRestarted.coupons.some((c) => c.code === 'COLD50')).toBe(true);
      expect(admRestarted.enquiries.some((e) => e.companyName === 'Persist Corp')).toBe(true);
      expect(admRestarted.aiAnalytics.totalAiQueries).toBe(1);
      expect(admRestarted.aiAnalytics.config.maxTokensPerQuery).toBe(3072);
      expect(admRestarted.aiAnalytics.queryLimits.free).toBe(7);
      expect(admRestarted.securityPosture.supabaseAdminConfigured).toBe(true);

      // Cross-user isolation: User B cannot see or delete User A's data
      await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders('jwt-user-b') });
      const bConvs = (await (await fetch(`${baseUrl}/api/ai/conversations`, { headers: authHeaders('jwt-user-b') })).json()) as {
        conversations: unknown[];
      };
      expect(bConvs.conversations.length).toBe(0);
      expect(
        (await fetch(`${baseUrl}/api/ai/conversations/${aiPlan.conversationId}`, { method: 'DELETE', headers: authHeaders('jwt-user-b') })).status
      ).toBe(404);
      expect(
        (await fetch(`${baseUrl}/api/ai/dashboards/${savedDash.dashboard.id}`, { method: 'DELETE', headers: authHeaders('jwt-user-b') })).status
      ).toBe(404);
      const bHist = (await (await fetch(`${baseUrl}/api/billing/history`, { headers: authHeaders('jwt-user-b') })).json()) as {
        orders: unknown[];
        invoices: unknown[];
      };
      expect(bHist.orders.length).toBe(0);
      expect(bHist.invoices.length).toBe(0);

      // Subscription expiry reconciliation across cold start preserves AI chats/dashboards
      const subsTable = harness.tables.get('folio_subscriptions')!;
      const userASub = subsTable.find((s) => s.user_id === userAId)!;
      userASub.expiry_date = new Date(Date.now() - 60_000).toISOString();
      store.resetCacheForColdStart();

      const meExpired = (await (await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders('jwt-user-a') })).json()) as {
        user: { plan: string };
        subscription: { status: string };
      };
      expect(meExpired.user.plan).toBe('free');
      expect(meExpired.subscription.status).toBe('expired');
      const convsAfterExpiry = (await (await fetch(`${baseUrl}/api/ai/conversations`, { headers: authHeaders('jwt-user-a') })).json()) as {
        conversations: unknown[];
      };
      expect(convsAfterExpiry.conversations.length).toBe(1);
    });
  });

  it('handles concurrent payment verification/webhooks idempotently and enforces atomic usage/AI quotas without silent DB fallbacks', async () => {
    const harness = createMockSupabaseHarness();
    const userId = '44444444-4444-4444-8444-444444444444';
    harness.registerAuthToken('jwt-conc', {
      id: userId,
      email: 'conc@folio.test',
      created_at: new Date().toISOString(),
      user_metadata: { full_name: 'Concurrent User' },
      app_metadata: { role: 'analyst', plan: 'free' },
    });
    store.setSupabaseAdminForTests(harness.client);
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_conc_test_secret_98765';

    await withApiServer(async (baseUrl) => {
      const { csrfToken, cookieHeader } = await getCsrfPair(baseUrl);
      const headers = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer jwt-conc',
        'X-CSRF-Token': csrfToken,
        Cookie: cookieHeader,
      };

      await fetch(`${baseUrl}/api/auth/me`, { headers });

      // 1. Concurrent payment verify + webhook on same order -> only ONE succeeds!
      const ord = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ serviceId: 'premium-pdf', currency: 'INR' }),
        })
      ).json()) as { orderId: string; amountPaise: number };
      const auth = (await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ orderId: ord.orderId }),
        })
      ).json()) as { orderId: string; paymentId: string; signature: string };

      const [v1, v2] = await Promise.all([
        fetch(`${baseUrl}/api/billing/verify`, { method: 'POST', headers, body: JSON.stringify(auth) }),
        fetch(`${baseUrl}/api/billing/verify`, { method: 'POST', headers, body: JSON.stringify(auth) }),
      ]);
      const statuses = [v1.status, v2.status].sort();
      expect(statuses).toEqual([200, 409]);

      // Only 1 credit added and 1 invoice created
      const meAfter = (await (await fetch(`${baseUrl}/api/auth/me`, { headers })).json()) as {
        user: { oneTimePdfCredits: number };
      };
      expect(meAfter.user.oneTimePdfCredits).toBe(1);
      expect(harness.tables.get('folio_invoices')!.length).toBe(1);

      // 2. Concurrent PDF usage: 3 free + 1 credit = 4 allowed, 5th & 6th blocked!
      for (let i = 0; i < 3; i++) {
        await fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers, body: JSON.stringify({ kind: 'pdf' }) });
      }
      const pdfRace = await Promise.all([
        fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers, body: JSON.stringify({ kind: 'pdf' }) }),
        fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers, body: JSON.stringify({ kind: 'pdf' }) }),
        fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers, body: JSON.stringify({ kind: 'pdf' }) }),
      ]);
      expect(pdfRace.filter((r) => r.status === 200).length).toBe(1);
      expect(pdfRace.filter((r) => r.status === 403).length).toBe(2);

      // 3. Concurrent AI completion when 1 query remaining (Free limit = 5, run 4 first then race 3)
      const planRes = (await (
        await fetch(`${baseUrl}/api/ai/plan`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ prompt: 'Analyze', schema: { fileName: 'a.csv', columns: [] } }),
        })
      ).json()) as { conversationId: string; steps: string[] };
      const completeBody = JSON.stringify({
        conversationId: planRes.conversationId,
        prompt: 'Analyze',
        steps: planRes.steps,
        toolResults: [{ tool: 'analyze_dataset', ok: true, summary: 'ok' }],
        artifacts: {},
        latencyMs: 10,
        planPromptTokens: 5,
        planCompletionTokens: 5,
        planCostInr: 0,
      });
      for (let i = 0; i < 4; i++) {
        expect((await fetch(`${baseUrl}/api/ai/complete`, { method: 'POST', headers, body: completeBody })).status).toBe(200);
      }
      const aiRace = await Promise.all([
        fetch(`${baseUrl}/api/ai/complete`, { method: 'POST', headers, body: completeBody }),
        fetch(`${baseUrl}/api/ai/complete`, { method: 'POST', headers, body: completeBody }),
        fetch(`${baseUrl}/api/ai/complete`, { method: 'POST', headers, body: completeBody }),
      ]);
      expect(aiRace.filter((r) => r.status === 200).length).toBe(1);
      expect(aiRace.filter((r) => r.status === 403).length).toBe(2);

      // 4. Database failure handling: must return 503 and NOT silently fall back to memory!
      harness.failNextTable('folio_payment_orders');
      const failCreateOrder = await fetch(`${baseUrl}/api/billing/create-order`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly', currency: 'INR' }),
      });
      expect(failCreateOrder.status).toBe(503);
      const errJson = (await failCreateOrder.json()) as { error: string };
      expect(errJson.error).toBe('Database persistence error. Please try again.');

      harness.failNextRpc('folio_consume_usage');
      const failUsage = await fetch(`${baseUrl}/api/usage/consume`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'pdf' }),
      });
      expect(failUsage.status).toBe(503);
    });
  });

  it('verifies patched xlsx@0.20.3 dependency replacement, dynamic lazy Excel parsing/export, legal config, and migration 004', async () => {
    // 1. Verify patched xlsx version >= 0.20.2
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'node_modules/xlsx/package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.20.3');

    // 2. Round-trip multi-sheet Excel parse + export using patched xlsx
    const sample = SAMPLE_DATASETS[0].load();
    const sheet = sample.sheets[0];
    const prof = profileDataset(sheet);
    const buf = buildExcelReportBuffer(sample, sheet, prof);
    const file = new File([buf.buffer as ArrayBuffer], 'patched_export.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const parsed = await parseUploadedFile(file);
    expect(parsed.sheets.some((s) => s.name === 'Summary')).toBe(true);
    expect(parsed.sheets.some((s) => s.name === 'Data')).toBe(true);
    const wb = XLSX.read(buf, { type: 'array' });
    expect(wb.SheetNames).toContain('Column Profile');

    // 3. Legal config: detects placeholders by default and supports env override
    expect(getUnconfiguredLegalFields(getLegalConfig()).length).toBeGreaterThanOrEqual(10);
    vi.stubEnv('VITE_LEGAL_ENTITY_NAME', 'Test Analytics Pvt Ltd');
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'support@testanalytics.example');
    const customCfg = getLegalConfig();
    expect(customCfg.legalEntityName).toBe('Test Analytics Pvt Ltd');
    expect(customCfg.supportEmail).toBe('support@testanalytics.example');

    const legalMount = mount(
      React.createElement(SupportAndLegalView, {
        tab: 'contact',
        onChangeTab: () => {},
        onClose: () => {},
      })
    );
    cleanups.push(legalMount.unmount);
    expect(legalMount.container.textContent).toContain('Test Analytics Pvt Ltd');
    expect(legalMount.container.textContent).toContain('support@testanalytics.example');

    // 4. Verify additive migration 004 and DEPLOYMENT.md exist with required RPCs & order
    const mig4 = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/004_production_persistence.sql'), 'utf8');
    expect(mig4).toContain('begin;');
    expect(mig4).toContain('commit;');
    expect(mig4).toContain('one_time_pdf_credits');
    expect(mig4).toContain('folio_consume_usage');
    expect(mig4).toContain('folio_finalize_paid_order');
    expect(mig4).toContain('folio_mark_order_paid_atomic');
    expect(mig4).toContain('folio_record_ai_usage');
    expect(mig4).toContain('revoke all on function');
    expect(fs.existsSync(path.resolve(process.cwd(), 'DEPLOYMENT.md'))).toBe(true);
  });

  it('enforces zero AI spending limit (blocks paid external AI) and settles subscription, coupon, and invoice atomically via finalizePaidOrder', async () => {
    // 1. Verify AI_MONTHLY_SPENDING_LIMIT_INR='0' disables external paid spend instead of disabling the limit
    process.env.AI_MONTHLY_SPENDING_LIMIT_INR = '0';
    try {
      aiStore.resetForTests();
      const cfg = await aiStore.getConfigAsync();
      expect(cfg.monthlySpendingLimitInr).toBe(0);

      const paidAttempt = await aiStore.recordQueryUsage({
        userId: '55555555-5555-4555-8555-555555555555',
        planId: 'pro',
        promptTokens: 100,
        completionTokens: 50,
        costInr: 1.25,
      });
      expect(paidAttempt.allowed).toBe(false);
      expect(paidAttempt.code).toBe('SPENDING_LIMIT');

      // Local built-in model (0 INR cost) still works even with 0 external spending cap
      const freeAttempt = await aiStore.recordQueryUsage({
        userId: '55555555-5555-4555-8555-555555555555',
        planId: 'pro',
        promptTokens: 40,
        completionTokens: 20,
        costInr: 0,
      });
      expect(freeAttempt.allowed).toBe(true);
    } finally {
      delete process.env.AI_MONTHLY_SPENDING_LIMIT_INR;
    }

    // 2. Verify Supabase-mode finalizePaidOrder settles pro subscription + invoice + coupon redemption atomically
    const harness = createMockSupabaseHarness();
    const userId = '66666666-6666-4666-8666-666666666666';
    harness.registerAuthToken('jwt-finalize', {
      id: userId,
      email: 'finalize@folio.test',
      created_at: new Date().toISOString(),
      user_metadata: { full_name: 'Finalize User' },
      app_metadata: { role: 'analyst', plan: 'free' },
    });
    store.setSupabaseAdminForTests(harness.client);

    await withApiServer(async (baseUrl) => {
      const { csrfToken, cookieHeader } = await getCsrfPair(baseUrl);
      const headers = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer jwt-finalize',
        'X-CSRF-Token': csrfToken,
        Cookie: cookieHeader,
      };
      await fetch(`${baseUrl}/api/auth/me`, { headers });

      const ordRes = await fetch(`${baseUrl}/api/billing/create-order`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly', currency: 'INR', promoCode: 'PRO199' }),
      });
      expect(ordRes.status).toBe(201);
      const ord = (await ordRes.json()) as { orderId: string; amountInr: number };
      expect(ord.amountInr).toBe(199);

      const authRes = await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ orderId: ord.orderId }),
      });
      const auth = (await authRes.json()) as { orderId: string; paymentId: string; signature: string };

      const verifyRes = await fetch(`${baseUrl}/api/billing/verify`, {
        method: 'POST',
        headers,
        body: JSON.stringify(auth),
      });
      expect(verifyRes.status).toBe(200);
      const verified = (await verifyRes.json()) as {
        user: { plan: string };
        subscription: { status: string };
        invoice: { invoiceNumber: string; totalPaise: number };
      };
      expect(verified.user.plan).toBe('pro');
      expect(verified.subscription.status).toBe('active');
      expect(verified.invoice.invoiceNumber).toMatch(/^INV-\d{4}-\d{4,}(-[A-F0-9]+)?$/);
      expect(verified.invoice.totalPaise).toBe(19900);

      const couponRow = harness.tables.get('folio_promo_codes')!.find((r) => r.code === 'PRO199');
      expect(couponRow?.redemptions_count).toBe(1);
    });
  });

  it('blocks local /api/auth/signup and /api/auth/login in production/Supabase mode, never leaks secrets via /api/auth/config or logs, heals partial profiles, and supports verification & password reset', async () => {
    // 1. Sanitized server logger strips passwords, tokens, API keys, JWTs, and masks emails
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logServerEvent('error', 'auth.diagnostic_test', {
      email: 'alice.analyst@company.com',
      password: 'SuperSecretPassword!99',
      token: 'eyJhbGciOiJIUzI1NiJ9.payload.signature',
      apiKey: 'sb_secret_1234567890abcdef',
      detail: 'Failed using Bearer tok_1234567890 and sb_secret_abcd123456789',
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = String(errorSpy.mock.calls[0]?.[0] || '');
    expect(logged).not.toContain('SuperSecretPassword!99');
    expect(logged).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(logged).not.toContain('sb_secret_');
    expect(logged).not.toContain('tok_1234567890');
    expect(logged).toContain('a***@company.com');
    expect(logged).toContain('[REDACTED]');
    errorSpy.mockRestore();

    // 2. When Supabase Admin is configured, /api/auth/signup & /api/auth/login must NEVER create ephemeral local users
    const harness = createMockSupabaseHarness();
    store.setSupabaseAdminForTests(harness.client);
    process.env.SUPABASE_URL = 'https://testproj.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'sb_secret_should_never_be_exposed';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_real_service_role_key_hidden';

    await withApiServer(async (baseUrl) => {
      const { csrfToken, cookieHeader } = await getCsrfPair(baseUrl);
      const headers = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
        Cookie: cookieHeader,
      };

      // /api/auth/config MUST reject secret-prefixed keys and report localAuthAllowed: false
      const badCfgRes = await fetch(`${baseUrl}/api/auth/config`);
      expect(badCfgRes.status).toBe(200);
      const badCfg = (await badCfgRes.json()) as {
        authMode: string;
        localAuthAllowed: boolean;
        supabaseConfigured: boolean;
        supabaseAnonKey: string | null;
      };
      expect(badCfg.authMode).toBe('supabase+postgres');
      expect(badCfg.localAuthAllowed).toBe(false);
      expect(badCfg.supabaseConfigured).toBe(false);
      expect(badCfg.supabaseAnonKey).toBeNull();

      const blockedSignup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Prod Test User',
          email: 'prod.user@example.com',
          password: 'StrongPassword!123',
        }),
      });
      expect(blockedSignup.status).toBe(403);
      expect(store.getLocalUserByEmail('prod.user@example.com')).toBeNull();

      const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'prod.user@example.com',
          password: 'StrongPassword!123',
        }),
      });
      expect(blockedLogin.status).toBe(403);

      // 3. Frontend guard: if localAuthAllowed=false and Supabase cannot initialize, must NOT call /api/auth/signup
      const origFetch = globalThis.fetch;
      const calledUrls: string[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const raw = typeof input === 'string' ? input : (input as Request).url;
        calledUrls.push(raw);
        if (raw.startsWith('/')) return origFetch(`${baseUrl}${raw}`, init);
        return origFetch(input, init);
      });
      sbClient.setSupabaseClientForTests(null);
      await expect(
        sbClient.signupWithCredentials('Prod User', 'prod2@example.com', 'StrongPassword!123')
      ).rejects.toThrow('Supabase Authentication is not configured');
      expect(calledUrls.some((u) => u.includes('/api/auth/signup'))).toBe(false);
      vi.restoreAllMocks();

      // 4. Production without Supabase configured also blocks /api/auth/signup with 503
      delete process.env.SUPABASE_URL;
      delete process.env.VITE_SUPABASE_ANON_KEY;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      store.resetForTests();
      process.env.VERCEL_ENV = 'production';
      const unconfiguredProdSignup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'No Sb User',
          email: 'nosb@example.com',
          password: 'StrongPassword!123',
        }),
      });
      expect(unconfiguredProdSignup.status).toBe(503);
      delete process.env.VERCEL_ENV;

      // 5. Partial account recovery + Free subscription guarantee + concurrent first-login /api/auth/me
      store.setSupabaseAdminForTests(harness.client);
      const userId = '77777777-7777-4777-8777-777777777777';
      harness.registerAuthToken('jwt-partial', {
        id: userId,
        email: 'partial.user@example.com',
        created_at: new Date().toISOString(),
        user_metadata: { full_name: 'Partial User' },
        app_metadata: { role: 'analyst', plan: 'free' },
      });
      // Seed profile row WITHOUT subscription row to simulate partial creation
      harness.tables.get('folio_profiles')!.push({
        id: userId,
        email: 'partial.user@example.com',
        name: 'Partial User',
        role: 'analyst',
        plan: 'free',
        status: 'active',
        organization_id: null,
        one_time_pdf_credits: 0,
        created_at: new Date().toISOString(),
        last_login_at: null,
      });

      const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer jwt-partial' },
      });
      expect(meRes.status).toBe(200);
      const meJson = (await meRes.json()) as {
        user: { id: string; plan: string };
        subscription: { planId: string; status: string };
      };
      expect(meJson.user.id).toBe(userId);
      expect(meJson.user.plan).toBe('free');
      expect(meJson.subscription.planId).toBe('free');
      expect(meJson.subscription.status).toBe('active');
    });

    // 6. Verify Supabase Auth registration, resend verification, SMTP/rate-limit handling, password reset & recovery UI
    const signUp = vi.fn();
    const resend = vi.fn().mockResolvedValue({ error: null });
    const resetPasswordForEmail = vi.fn().mockResolvedValue({ error: null });
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    const signOut = vi.fn().mockResolvedValue({ error: null });
    const getSession = vi.fn().mockResolvedValue({ data: { session: null } });

    sbClient.setSupabaseClientForTests({
      auth: { signUp, resend, resetPasswordForEmail, updateUser, signOut, getSession },
    } as never);

    signUp.mockResolvedValueOnce({
      data: null,
      error: { status: 429, code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' },
    });
    await expect(
      sbClient.signupWithCredentials('Rate User', 'rate@example.com', 'StrongPass!123')
    ).rejects.toThrow('Too many verification emails requested');

    signUp.mockResolvedValueOnce({
      data: null,
      error: { message: 'Error sending confirmation email' },
    });
    await expect(
      sbClient.signupWithCredentials('Smtp User', 'smtp@example.com', 'StrongPass!123')
    ).rejects.toThrow('Unable to send verification email right now');

    await sbClient.resendVerificationEmail('pending@example.com');
    expect(resend).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'signup', email: 'pending@example.com' })
    );

    const loginMount = mount(
      React.createElement(Login, {
        onSuccess: () => {},
        onNavigateSignup: () => {},
        onCancel: () => {},
      })
    );
    cleanups.push(loginMount.unmount);

    const forgotBtn = Array.from(loginMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Forgot password?')
    )!;
    act(() => forgotBtn.click());
    const resetInput = loginMount.container.querySelector('#reset-email') as HTMLInputElement;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      inputSetter.call(resetInput, 'recover@example.com');
      resetInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      loginMount.container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(resetPasswordForEmail).toHaveBeenCalledWith(
      'recover@example.com',
      expect.objectContaining({ redirectTo: expect.stringContaining('/login') })
    );
    expect(loginMount.container.textContent).toContain('password reset link has been sent');

    await sbClient.updateAuthenticatedPassword('NewStrongPass!999');
    expect(updateUser).toHaveBeenCalledWith({ password: 'NewStrongPass!999' });

    await sbClient.logoutSession().catch(() => {});
    expect(signOut).toHaveBeenCalled();
  });
});
