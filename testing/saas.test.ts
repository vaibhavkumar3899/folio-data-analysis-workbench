import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SERVER_PLANS } from '../api/plans';
import vercelHandler from '../api/index';
import { computeHmacSha256Hex, rateLimiter } from '../api/security';
import { store } from '../api/store';
import { AccountDashboard } from '../src/components/AccountDashboard';
import { AdminDashboard } from '../src/components/AdminDashboard';
import { OverviewView } from '../src/components/OverviewView';
import { Pricing } from '../src/components/Pricing';
import { SupportAndLegalView } from '../src/components/SupportAndLegalView';
import { applyAutoCleaning } from '../src/engine/cleaning';
import {
  canUseFeature,
  computeAnnualSavingsPct,
  ORDERED_STANDARD_PLANS,
  PLAN_CATALOG,
} from '../src/engine/entitlements';
import { buildExcelReportBuffer } from '../src/engine/exportExcel';
import { buildPdfReportBytes } from '../src/engine/exportPdf';
import { computeLinearForecast } from '../src/engine/forecasting';
import { parseRawText } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';
import { SAMPLE_DATASETS } from '../src/engine/sampleData';
import { buildTemplateKpis } from '../src/engine/templates';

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

function extractCookies(res: Response): Record<string, string> {
  const jar: Record<string, string> = {};
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const entry of raw) {
    const first = entry.split(';')[0];
    const idx = first.indexOf('=');
    if (idx > 0) {
      jar[first.slice(0, idx).trim()] = decodeURIComponent(first.slice(idx + 1).trim());
    }
  }
  return jar;
}

describe('SaaS Entitlements, Plans, and Engine Upgrades', () => {
  it('aligns frontend PLAN_CATALOG with server DEFAULT_SERVER_PLANS and ~16% annual savings', () => {
    expect(ORDERED_STANDARD_PLANS).toEqual(['free', 'student', 'pro', 'business']);

    for (const id of ['free', 'student', 'pro', 'business', 'enterprise'] as const) {
      expect(PLAN_CATALOG[id].monthlyInr).toBe(DEFAULT_SERVER_PLANS[id].monthlyInr);
      expect(PLAN_CATALOG[id].annualInr).toBe(DEFAULT_SERVER_PLANS[id].annualInr);
      expect(PLAN_CATALOG[id].monthlyUsd).toBe(DEFAULT_SERVER_PLANS[id].monthlyUsd);
      expect(PLAN_CATALOG[id].maxFileMb).toBe(DEFAULT_SERVER_PLANS[id].maxFileMb);
      expect(PLAN_CATALOG[id].maxRows).toBe(DEFAULT_SERVER_PLANS[id].maxRows);
    }

    expect(computeAnnualSavingsPct(99, 999)).toBe(16);
    expect(computeAnnualSavingsPct(299, 2999)).toBe(16);
    expect(computeAnnualSavingsPct(999, 9999)).toBe(17);

    expect(canUseFeature('free', 'correlations')).toBe(false);
    expect(canUseFeature('student', 'correlations')).toBe(true);
    expect(canUseFeature('student', 'autoDataCleaning')).toBe(false);
    expect(canUseFeature('pro', 'autoDataCleaning')).toBe(true);
    expect(canUseFeature('pro', 'revenueForecasting')).toBe(false);
    expect(canUseFeature('business', 'revenueForecasting')).toBe(true);
  });

  it('performs automatic data cleaning, Excel report export, forecasting, templates, and branded PDFs', () => {
    const dirtyCsv = 'Order Date,Region,Revenue,Constant\n2025-01-01,North  East,1200,A\n2025-01-01,North  East,1200,A\n2025-02-01,West,1800,A\n2025-03-01,South,2400,A';
    const ds = parseRawText(dirtyCsv, 'dirty.csv');
    const prof = profileDataset(ds.sheets[0]);

    const { cleanedSheet, summary } = applyAutoCleaning(ds.sheets[0], prof);
    expect(summary.duplicatesRemoved).toBe(1);
    expect(summary.whitespaceTrimmed).toBeGreaterThanOrEqual(1);
    expect(summary.constantColumnsDropped).toContain('Constant');
    expect(cleanedSheet.rows.length).toBe(3);

    const sample = SAMPLE_DATASETS[0].load();
    const sProf = profileDataset(sample.sheets[0]);

    const xlsxBytes = buildExcelReportBuffer(sample, sample.sheets[0], sProf);
    expect(xlsxBytes.byteLength).toBeGreaterThan(1000);

    const forecast = computeLinearForecast(sProf.timeSeries, 3);
    expect(forecast).not.toBeNull();
    expect(forecast!.points.length).toBe(3);

    const salesKpis = buildTemplateKpis('sales', sProf);
    expect(salesKpis.length).toBe(4);

    const freePdf = new TextDecoder().decode(buildPdfReportBytes(sample, sample.sheets[0], sProf, { brandingMode: 'standard' }));
    const proPdf = new TextDecoder().decode(buildPdfReportBytes(sample, sample.sheets[0], sProf, { brandingMode: 'watermark-free' }));
    const bizPdf = new TextDecoder().decode(buildPdfReportBytes(sample, sample.sheets[0], sProf, { brandingMode: 'company-branded', companyName: 'Acme Corp' }));

    expect(freePdf).toContain('Standard Edition');
    expect(proPdf).toContain('EXECUTIVE ANALYTICAL REPORT');
    expect(bizPdf).toContain('ACME CORP - ANALYTICAL REPORT');
  });
});

describe('SaaS UI Rendering & Responsive Breakpoints', () => {
  it('renders Pricing, Account, Overview, Admin, and Legal components without crashing', () => {
    const pricingHtml = renderToStaticMarkup(
      React.createElement(Pricing, {
        currentUser: null,
        subscription: null,
        onSessionRefresh: async () => {},
        onRequireAuth: () => {},
        onBack: () => {},
      })
    );
    expect(pricingHtml).toContain('Get Started Free');
    expect(pricingHtml).toContain('Get Student Plan');
    expect(pricingHtml).toContain('Upgrade to Pro');
    expect(pricingHtml).toContain('Get Business Plan');
    expect(pricingHtml).toContain('Contact Sales');
    expect(pricingHtml).toContain('Most Popular');
    expect(pricingHtml).toContain('₹99');
    expect(pricingHtml).toContain('₹299');
    expect(pricingHtml).toContain('₹999');
    expect(pricingHtml).toContain('₹2,499');

    const sample = SAMPLE_DATASETS[0].load();
    const prof = profileDataset(sample.sheets[0]);
    const overviewHtml = renderToStaticMarkup(
      React.createElement(OverviewView, {
        sheet: sample.sheets[0],
        profile: prof,
        currentPlan: 'pro',
        onNavigateChart: () => {},
        onNavigateTab: () => {},
      })
    );
    expect(overviewHtml).toContain('Rule-based natural language parser');

    const mockUser = {
      id: 'u-1',
      email: 'user@example.com',
      name: 'User',
      role: 'admin' as const,
      plan: 'business' as const,
      status: 'active' as const,
      organizationId: null,
      oneTimePdfCredits: 0,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };

    const acctHtml = renderToStaticMarkup(
      React.createElement(AccountDashboard, {
        currentUser: mockUser,
        usage: null,
        onSessionRefresh: async () => {},
        onAccountDeleted: () => {},
        onNavigatePricing: () => {},
        onBack: () => {},
      })
    );
    expect(acctHtml).toContain('Subscription &amp; Workspace');
    expect(acctHtml).toContain('Delete Account');

    const adminHtml = renderToStaticMarkup(
      React.createElement(AdminDashboard, {
        currentUser: mockUser,
        onUserUpdated: () => {},
        onBack: () => {},
      })
    );
    expect(adminHtml).toContain('Admin Dashboard');

    const legalHtml = renderToStaticMarkup(
      React.createElement(SupportAndLegalView, {
        tab: 'subscription',
        onChangeTab: () => {},
        onClose: () => {},
      })
    );
    expect(legalHtml).toContain('Subscription Terms');
    expect(legalHtml).toContain('Template Notice');

    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    expect(css).toContain('@media (max-width: 1120px)');
    expect(css).toContain('@media (max-width: 720px)');
  });
});

describe('SaaS End-to-End API Workflows: Trials, Coupons, Renewals, Expiry, Teams, Admin Revenue & Account Deletion', () => {
  beforeEach(() => {
    store.resetForTests();
    rateLimiter.reset();
  });

  afterEach(() => {
    store.resetForTests();
    rateLimiter.reset();
  });

  it('supports 7-day trial without auto-charge, promo coupons, annual checkout, invoices, expiry, team seats, and account deletion', async () => {
    await withApiServer(async (baseUrl) => {
      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      const csrf = extractCookies(csrfRes).folio_csrf;

      // Register user
      const signup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          Cookie: `folio_csrf=${csrf}`,
        },
        body: JSON.stringify({
          name: 'Priya Nair',
          email: 'priya@example.com',
          password: 'PriyaStrong!123',
        }),
      });
      expect(signup.status).toBe(201);
      const userCookies = extractCookies(signup);
      const userJson = (await signup.json()) as { user: { id: string; plan: string } };
      expect(userJson.user.plan).toBe('free');

      const authHeaders = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': userCookies.folio_csrf,
        Cookie: `folio_session=${userCookies.folio_session}; folio_csrf=${userCookies.folio_csrf}`,
      };

      // Free plan enforces 3 PDF reports per month
      for (let i = 0; i < 3; i++) {
        const uRes = await fetch(`${baseUrl}/api/usage/consume`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ kind: 'pdf' }),
        });
        expect(uRes.status).toBe(200);
      }
      const blockedPdf = await fetch(`${baseUrl}/api/usage/consume`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ kind: 'pdf' }),
      });
      expect(blockedPdf.status).toBe(403);

      // Start 7-day Pro free trial (zero auto-charge)
      const trialRes = await fetch(`${baseUrl}/api/billing/trial`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(trialRes.status).toBe(200);
      const trialData = (await trialRes.json()) as {
        user: { plan: string };
        subscription: { status: string; autoRenew: boolean; nextBillingDate: string | null };
      };
      expect(trialData.user.plan).toBe('pro');
      expect(trialData.subscription.status).toBe('trialing');
      expect(trialData.subscription.autoRenew).toBe(false);
      expect(trialData.subscription.nextBillingDate).toBeNull();

      // Cannot reuse trial twice
      const secondTrial = await fetch(`${baseUrl}/api/billing/trial`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(secondTrial.status).toBe(409);

      // Simulate trial expiry -> reverts to Free while preserving account
      const sub = await store.getSubscriptionForUser(userJson.user.id);
      sub!.expiryDate = new Date(Date.now() - 60_000).toISOString();
      await store.saveSubscription(sub!);

      const meAfterExpiry = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: `folio_session=${userCookies.folio_session}` },
      });
      const meBody = (await meAfterExpiry.json()) as { user: { plan: string }; subscription: { status: string } };
      expect(meBody.user.plan).toBe('free');
      expect(meBody.subscription.status).toBe('expired');

      // Validate Student Launch Coupon STUDENT49 -> ₹49
      const couponCheck = await fetch(`${baseUrl}/api/billing/validate-coupon`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ code: 'STUDENT49', planId: 'student', billingCycle: 'monthly' }),
      });
      expect(couponCheck.status).toBe(200);
      const couponBody = (await couponCheck.json()) as { finalInr: number };
      expect(couponBody.finalInr).toBe(49);

      // International USD checkout blocked while disabled
      const usdBlocked = await fetch(`${baseUrl}/api/billing/create-order`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ planId: 'business', billingCycle: 'annual', currency: 'USD' }),
      });
      expect(usdBlocked.status).toBe(400);

      // Upgrade to Business Annual (₹9,999/yr) in test mode
      const orderRes = await fetch(`${baseUrl}/api/billing/create-order`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ planId: 'business', billingCycle: 'annual', currency: 'INR' }),
      });
      expect(orderRes.status).toBe(201);
      const order = (await orderRes.json()) as { orderId: string; amountInr: number };
      expect(order.amountInr).toBe(9999);

      const authPay = await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ orderId: order.orderId }),
        })
      ).json() as { orderId: string; paymentId: string; signature: string };

      const verifyRes = await fetch(`${baseUrl}/api/billing/verify`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(authPay),
      });
      expect(verifyRes.status).toBe(200);
      const verified = (await verifyRes.json()) as {
        user: { plan: string };
        invoice: { invoiceNumber: string; totalPaise: number };
      };
      expect(verified.user.plan).toBe('business');
      expect(verified.invoice.totalPaise).toBe(999900);

      // Business seat cap: 1 owner + 4 invites = 5; 6th seat blocked
      for (let i = 1; i <= 4; i++) {
        const inv = await fetch(`${baseUrl}/api/team/members`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ email: `member${i}@company.com`, role: 'analyst' }),
        });
        expect(inv.status).toBe(201);
      }
      const seatLimitHit = await fetch(`${baseUrl}/api/team/members`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ email: 'extra@company.com', role: 'viewer' }),
      });
      expect(seatLimitHit.status).toBe(400);

      // Enterprise enquiry submission
      const enqRes = await fetch(`${baseUrl}/api/enterprise/enquiries`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Priya Nair',
          companyName: 'Nair Data Co',
          businessEmail: 'priya@example.com',
          teamSize: '51-200',
          requirements: 'Need white-label deployment with 75 analyst seats.',
        }),
      });
      expect(enqRes.status).toBe(201);

      // Admin inspects real computed MRR/ARR/Revenue + exports CSV
      const admin = await store.createLocalUser({
        email: 'root@folio.local',
        name: 'Admin',
        password: 'AdminPassword!123',
        role: 'admin',
        plan: 'enterprise',
      });
      const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          Cookie: `folio_csrf=${csrf}`,
        },
        body: JSON.stringify({ email: admin.email, password: 'AdminPassword!123' }),
      });
      const adminCookies = extractCookies(adminLogin);
      const adminHeaders = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': adminCookies.folio_csrf,
        Cookie: `folio_session=${adminCookies.folio_session}; folio_csrf=${adminCookies.folio_csrf}`,
      };

      const adminOverview = await (
        await fetch(`${baseUrl}/api/admin/overview`, { headers: adminHeaders })
      ).json() as {
        metrics: { actualRevenueCollectedInr: number; mrrInr: number; businessSubscribers: number };
        enquiries: { companyName: string }[];
      };
      expect(adminOverview.metrics.actualRevenueCollectedInr).toBe(9999);
      expect(adminOverview.metrics.mrrInr).toBe(Math.round(9999 / 12));
      expect(adminOverview.metrics.businessSubscribers).toBe(1);
      expect(adminOverview.enquiries[0].companyName).toBe('Nair Data Co');

      // Admin revenue CSV export
      const revCsvRes = await fetch(`${baseUrl}/api/admin/revenue-export`, { headers: adminHeaders });
      expect(revCsvRes.status).toBe(200);
      const revCsv = await revCsvRes.text();
      expect(revCsv).toContain('9999.00');

      // Admin renewal & refund tracking
      const renewRes = await fetch(`${baseUrl}/api/admin/subscriptions`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ userId: userJson.user.id, action: 'renew' }),
      });
      expect(renewRes.status).toBe(200);

      // Cancel subscription
      const cancelRes = await fetch(`${baseUrl}/api/billing/cancel`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ immediate: true }),
      });
      expect(cancelRes.status).toBe(200);

      // Account deletion
      const delRes = await fetch(`${baseUrl}/api/auth/account`, {
        method: 'DELETE',
        headers: authHeaders,
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(delRes.status).toBe(200);
    });
  });

  it('rejects duplicate webhook payments and invalid webhook signatures', async () => {
    await withApiServer(async (baseUrl) => {
      process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_12345678';
      try {
        const user = await store.createLocalUser({
          email: 'wh@example.com',
          name: 'WH User',
          password: 'WhPassword!123',
        });
        await store.createPaymentOrder({
          orderId: 'order_wh_1',
          userId: user.id,
          planId: 'pro',
          billingCycle: 'monthly',
          subtotalPaise: 29900,
          discountPaise: 0,
          amountPaise: 29900,
          currency: 'INR',
          provider: 'razorpay',
          status: 'created',
          refundStatus: 'none',
          refundAmountPaise: 0,
          createdAt: new Date().toISOString(),
        });

        const payload = JSON.stringify({
          event: 'payment.captured',
          payload: { payment: { entity: { id: 'pay_wh_1', order_id: 'order_wh_1', amount: 29900 } } },
        });
        const sig = computeHmacSha256Hex(payload, process.env.RAZORPAY_WEBHOOK_SECRET);

        const bad = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'invalid' },
          body: payload,
        });
        expect(bad.status).toBe(401);

        const first = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig },
          body: payload,
        });
        expect(first.status).toBe(200);

        // Second duplicate webhook is idempotent (order already paid, doesn't double-credit)
        const dup = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig },
          body: payload,
        });
        expect(dup.status).toBe(200);
        const updated = await store.getUserById(user.id);
        expect(updated?.plan).toBe('pro');
      } finally {
        delete process.env.RAZORPAY_WEBHOOK_SECRET;
      }
    });
  });
});
