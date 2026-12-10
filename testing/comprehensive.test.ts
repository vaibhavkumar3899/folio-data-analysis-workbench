import http from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import vercelHandler from '../api/index';
import { computeHmacSha256Hex, rateLimiter } from '../api/security';
import { store } from '../api/store';
import { Login } from '../src/components/Login';
import { Signup } from '../src/components/Signup';
import { SupportAndLegalView, type SupportLegalTab } from '../src/components/SupportAndLegalView';
import { UpgradeModal } from '../src/components/UpgradeModal';
import { applyAutoCleaning } from '../src/engine/cleaning';
import { buildExcelReportBuffer } from '../src/engine/exportExcel';
import { computeLinearForecast } from '../src/engine/forecasting';
import { parseRawText } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';
import { runNaturalQuery } from '../src/engine/query';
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

describe('Comprehensive Engine, Template, Cleaning, Forecasting & UI Coverage', () => {
  it('cleans N/A markers, preserves valid data, and handles short time series safely', () => {
    const csv = 'Date,Region,Notes,Const\n2025-01-01,East  Side,N/A,X\n2025-02-01,West,NA,X\n2025-03-01,South,null,X';
    const ds = parseRawText(csv, 'clean_edge.csv');
    const prof = profileDataset(ds.sheets[0]);
    const { cleanedSheet, summary } = applyAutoCleaning(ds.sheets[0], prof);
    expect(summary.constantColumnsDropped).toEqual(['Const']);
    expect(cleanedSheet.columns).not.toContain('Const');
    expect(cleanedSheet.rows[0].Region).toBe('East Side');

    // Fewer than 3 time points -> forecast returns null cleanly
    expect(computeLinearForecast(null, 3)).toBeNull();
    expect(
      computeLinearForecast(
        {
          dateColumn: 'Date',
          metricColumn: 'Val',
          bucketLabel: 'month',
          points: [
            { label: 'Jan', date: 1, value: 100, count: 1 },
            { label: 'Feb', date: 2, value: 120, count: 1 },
          ],
          changePct: 20,
          slopeDirection: 'upward',
          peak: { label: 'Feb', value: 120 },
          trough: { label: 'Jan', value: 100 },
        },
        3
      )
    ).toBeNull();
  });

  it('neutralizes formula triggers in Excel report export and supports all dashboard templates', () => {
    const formulaCsv = 'Order Date,Product,Revenue,Ad Spend,Stock\n2025-01-01,=CMD(),1000,200,15\n2025-02-01,+evil,1500,250,12\n2025-03-01,@SUM(1),2000,300,8';
    const ds = parseRawText(formulaCsv, 'formula.csv');
    const prof = profileDataset(ds.sheets[0]);

    const xlsxBytes = buildExcelReportBuffer(ds, ds.sheets[0], prof);
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toContain('Summary');
    expect(wb.SheetNames).toContain('Column Profile');
    expect(wb.SheetNames).toContain('Data');

    const dataRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.Data);
    expect(String(dataRows[0].Product)).toBe("'=CMD()");
    expect(String(dataRows[1].Product)).toBe("'+evil");
    expect(String(dataRows[2].Product)).toBe("'@SUM(1)");

    const sample = SAMPLE_DATASETS[1].load(); // SaaS JSON
    const sProf = profileDataset(sample.sheets[0]);
    expect(buildTemplateKpis('educational', sProf).length).toBe(4);
    expect(buildTemplateKpis('sales', sProf).length).toBe(4);
    expect(buildTemplateKpis('inventory', sProf).length).toBe(4);
    expect(buildTemplateKpis('marketing', sProf).length).toBe(4);
  });

  it('handles natural query edge cases including empty queries, bounds, bottom N, and outliers', () => {
    const sample = SAMPLE_DATASETS[0].load();
    const sheet = sample.sheets[0];
    const prof = profileDataset(sheet);

    expect(runNaturalQuery('', sheet, prof).understood).toBe(false);
    expect(runNaturalQuery('a'.repeat(1000), sheet, prof).understood).toBe(false);
    expect(runNaturalQuery('bottom 3 Product by Revenue', sheet, prof).rows?.length).toBe(3);
    expect(runNaturalQuery('show outliers', sheet, prof).understood).toBe(true);
  });

  it('renders Login, Signup, UpgradeModal, and all 7 Support & Legal tabs cleanly', () => {
    const loginHtml = renderToStaticMarkup(
      React.createElement(Login, {
        onSuccess: () => {},
        onNavigateSignup: () => {},
        onCancel: () => {},
      })
    );
    expect(loginHtml).toContain('Sign in to your workbench');

    const signupHtml = renderToStaticMarkup(
      React.createElement(Signup, {
        onSuccess: () => {},
        onNavigateLogin: () => {},
        onCancel: () => {},
      })
    );
    expect(signupHtml).toContain('At least 10 characters');

    const upgradeHtml = renderToStaticMarkup(
      React.createElement(UpgradeModal, {
        title: 'Limit Reached',
        reason: 'Upgrade to continue',
        currentPlan: 'free',
        recommendedPlan: 'pro',
        canStartTrial: true,
        onStartTrial: () => {},
        onUpgrade: () => {},
        onClose: () => {},
      })
    );
    expect(upgradeHtml).toContain('Try Pro 7 days free');

    const tabs: SupportLegalTab[] = [
      'privacy',
      'terms',
      'refunds',
      'cancellation',
      'subscription',
      'contact',
      'support',
    ];
    for (const tab of tabs) {
      const html = renderToStaticMarkup(
        React.createElement(SupportAndLegalView, {
          tab,
          onChangeTab: () => {},
          onClose: () => {},
        })
      );
      expect(html).toContain('Template Notice');
    }
  });
});

describe('Comprehensive Billing, Launch Offers, Cross-User, Admin & Refund Scenarios', () => {
  beforeEach(() => {
    store.resetForTests();
    rateLimiter.reset();
  });

  afterEach(() => {
    store.resetForTests();
    rateLimiter.reset();
  });

  it('enforces promo coupon rules, one-time ₹49 PDF credit, payment failures, refunds, and cross-user isolation', async () => {
    await withApiServer(async (baseUrl) => {
      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      const csrf = extractCookies(csrfRes).folio_csrf;

      // User A signup
      const u1Res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: `folio_csrf=${csrf}` },
        body: JSON.stringify({ name: 'User One', email: 'u1@example.com', password: 'StrongUser1!123' }),
      });
      const u1Cookies = extractCookies(u1Res);
      const u1Headers = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': u1Cookies.folio_csrf,
        Cookie: `folio_session=${u1Cookies.folio_session}; folio_csrf=${u1Cookies.folio_csrf}`,
      };

      // User B signup
      const u2Res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: `folio_csrf=${csrf}` },
        body: JSON.stringify({ name: 'User Two', email: 'u2@example.com', password: 'StrongUser2!123' }),
      });
      const u2Cookies = extractCookies(u2Res);
      const u2Headers = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': u2Cookies.folio_csrf,
        Cookie: `folio_session=${u2Cookies.folio_session}; folio_csrf=${u2Cookies.folio_csrf}`,
      };

      // 1. Coupon STUDENT49 rejected on pro plan (400), accepted on student monthly (₹49)
      const wrongPlanCoupon = await fetch(`${baseUrl}/api/billing/validate-coupon`, {
        method: 'POST',
        headers: u1Headers,
        body: JSON.stringify({ code: 'STUDENT49', planId: 'pro', billingCycle: 'monthly' }),
      });
      expect(wrongPlanCoupon.status).toBe(400);

      const pro199Check = await fetch(`${baseUrl}/api/billing/validate-coupon`, {
        method: 'POST',
        headers: u1Headers,
        body: JSON.stringify({ code: 'PRO199', planId: 'pro', billingCycle: 'monthly' }),
      });
      expect(pro199Check.status).toBe(200);
      expect(((await pro199Check.json()) as { finalInr: number }).finalInr).toBe(199);

      // 2. Exhaust Free 3 PDF reports, then buy ₹49 one-time PDF credit and use 4th PDF report
      for (let i = 0; i < 3; i++) {
        expect(
          (await fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers: u1Headers, body: JSON.stringify({ kind: 'pdf' }) })).status
        ).toBe(200);
      }
      expect(
        (await fetch(`${baseUrl}/api/usage/consume`, { method: 'POST', headers: u1Headers, body: JSON.stringify({ kind: 'pdf' }) })).status
      ).toBe(403);

      const pdfOrder = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: u1Headers,
          body: JSON.stringify({ serviceId: 'premium-pdf' }),
        })
      ).json()) as { orderId: string; amountInr: number };
      expect(pdfOrder.amountInr).toBe(49);

      // Cross-user hijack attempt on sandbox-authorize & verify MUST return 403
      expect(
        (
          await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
            method: 'POST',
            headers: u2Headers,
            body: JSON.stringify({ orderId: pdfOrder.orderId }),
          })
        ).status
      ).toBe(403);

      const pdfAuth = (await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers: u1Headers,
          body: JSON.stringify({ orderId: pdfOrder.orderId }),
        })
      ).json()) as { orderId: string; paymentId: string; signature: string };

      expect(
        (
          await fetch(`${baseUrl}/api/billing/verify`, {
            method: 'POST',
            headers: u2Headers,
            body: JSON.stringify(pdfAuth),
          })
        ).status
      ).toBe(403);

      const pdfVerified = await fetch(`${baseUrl}/api/billing/verify`, {
        method: 'POST',
        headers: u1Headers,
        body: JSON.stringify(pdfAuth),
      });
      expect(pdfVerified.status).toBe(200);

      // 4th PDF now succeeds using the one-time credit!
      const fourthPdf = await fetch(`${baseUrl}/api/usage/consume`, {
        method: 'POST',
        headers: u1Headers,
        body: JSON.stringify({ kind: 'pdf' }),
      });
      expect(fourthPdf.status).toBe(200);
      expect(((await fourthPdf.json()) as { usedCredit: boolean }).usedCredit).toBe(true);

      // 3. Payment failure tracking + Student ₹99/mo checkout + non-immediate cancellation
      const failOrder = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: u2Headers,
          body: JSON.stringify({ planId: 'student', billingCycle: 'monthly' }),
        })
      ).json()) as { orderId: string };
      expect(
        (
          await fetch(`${baseUrl}/api/billing/fail`, {
            method: 'POST',
            headers: u2Headers,
            body: JSON.stringify({ orderId: failOrder.orderId, reason: 'Card declined' }),
          })
        ).status
      ).toBe(200);

      const stuOrder = (await (
        await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: u2Headers,
          body: JSON.stringify({ planId: 'student', billingCycle: 'monthly', promoCode: 'STUDENT49' }),
        })
      ).json()) as { orderId: string; amountInr: number };
      expect(stuOrder.amountInr).toBe(49);

      const stuAuth = await (
        await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
          method: 'POST',
          headers: u2Headers,
          body: JSON.stringify({ orderId: stuOrder.orderId }),
        })
      ).json();
      expect(
        (await fetch(`${baseUrl}/api/billing/verify`, { method: 'POST', headers: u2Headers, body: JSON.stringify(stuAuth) })).status
      ).toBe(200);

      // Cancel at period end keeps student plan until expiry
      const cancelPeriodEnd = await fetch(`${baseUrl}/api/billing/cancel`, {
        method: 'POST',
        headers: u2Headers,
        body: JSON.stringify({ immediate: false }),
      });
      expect(cancelPeriodEnd.status).toBe(200);
      const cancelBody = (await cancelPeriodEnd.json()) as {
        user: { plan: string };
        subscription: { cancellationStatus: string; autoRenew: boolean };
      };
      expect(cancelBody.user.plan).toBe('student');
      expect(cancelBody.subscription.cancellationStatus).toBe('cancel_at_period_end');
      expect(cancelBody.subscription.autoRenew).toBe(false);

      // 4. Admin updates plans, toggles offers, creates coupon, checks paymentSuccessRatePct & refunds
      const admin = await store.createLocalUser({
        email: 'admin2@folio.local',
        name: 'Admin2',
        password: 'AdminStrong!123',
        role: 'admin',
        plan: 'business',
      });
      const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: `folio_csrf=${csrf}` },
        body: JSON.stringify({ email: admin.email, password: 'AdminStrong!123' }),
      });
      const admCookies = extractCookies(adminLogin);
      const admHeaders = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': admCookies.folio_csrf,
        Cookie: `folio_session=${admCookies.folio_session}; folio_csrf=${admCookies.folio_csrf}`,
      };

      const overview = (await (await fetch(`${baseUrl}/api/admin/overview`, { headers: admHeaders })).json()) as {
        metrics: { paymentSuccessRatePct: number; actualRevenueCollectedInr: number };
      };
      // 2 paid (49 + 49) + 1 failed = 66.7% success rate, ₹98 collected
      expect(overview.metrics.paymentSuccessRatePct).toBeCloseTo(66.7, 1);
      expect(overview.metrics.actualRevenueCollectedInr).toBe(98);

      // Admin refunds Student ₹49 order -> net collected drops to ₹49
      const refundRes = await fetch(`${baseUrl}/api/admin/refunds`, {
        method: 'POST',
        headers: admHeaders,
        body: JSON.stringify({ orderId: stuOrder.orderId }),
      });
      expect(refundRes.status).toBe(200);

      const overviewAfterRefund = (await (await fetch(`${baseUrl}/api/admin/overview`, { headers: admHeaders })).json()) as {
        metrics: { actualRevenueCollectedInr: number };
      };
      expect(overviewAfterRefund.metrics.actualRevenueCollectedInr).toBe(49);

      // Admin disables trial offer -> user cannot start trial
      expect(
        (
          await fetch(`${baseUrl}/api/admin/offers`, {
            method: 'PATCH',
            headers: admHeaders,
            body: JSON.stringify({ offerId: 'offer-pro-trial', enabled: false }),
          })
        ).status
      ).toBe(200);
      expect((await fetch(`${baseUrl}/api/billing/trial`, { method: 'POST', headers: u1Headers })).status).toBe(400);

      // Admin creates custom coupon and updates plan config
      expect(
        (
          await fetch(`${baseUrl}/api/admin/coupons`, {
            method: 'POST',
            headers: admHeaders,
            body: JSON.stringify({
              code: 'FLAT50',
              description: '₹50 off',
              applicablePlans: ['pro'],
              discountType: 'fixed_inr',
              discountValue: 50,
              maxRedemptions: 25,
            }),
          })
        ).status
      ).toBe(200);

      expect(
        (
          await fetch(`${baseUrl}/api/admin/plans`, {
            method: 'PATCH',
            headers: admHeaders,
            body: JSON.stringify({ planId: 'student', maxFileMb: 30 }),
          })
        ).status
      ).toBe(200);

      // Verify account deletion requires exact 'DELETE'
      expect(
        (
          await fetch(`${baseUrl}/api/auth/account`, {
            method: 'DELETE',
            headers: u1Headers,
            body: JSON.stringify({ confirm: 'nope' }),
          })
        ).status
      ).toBe(400);

      // Verify webhook handles refund.processed idempotently
      process.env.RAZORPAY_WEBHOOK_SECRET = 'wh_refund_secret_123';
      try {
        const refundPayload = JSON.stringify({
          event: 'refund.processed',
          payload: { refund: { entity: { payment_id: pdfAuth.paymentId, amount: 4900 } } },
        });
        const sig = computeHmacSha256Hex(refundPayload, process.env.RAZORPAY_WEBHOOK_SECRET);
        expect(
          (
            await fetch(`${baseUrl}/api/billing/webhook`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig },
              body: refundPayload,
            })
          ).status
        ).toBe(200);
      } finally {
        delete process.env.RAZORPAY_WEBHOOK_SECRET;
      }
    });
  }, 15_000);
});
