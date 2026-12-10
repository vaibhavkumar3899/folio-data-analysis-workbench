import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiStore } from '../api/ai/aiStore';
import vercelHandler from '../api/index';
import { computeHmacSha256Hex, rateLimiter } from '../api/security';
import { store } from '../api/store';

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

describe('Phase 6, 15, 17, 18, 19 & 23: Complete API HTTP Matrix, Security & Schema Verification', () => {
  beforeEach(() => {
    store.resetForTests();
    aiStore.resetForTests();
    rateLimiter.reset();
  });

  afterEach(() => {
    store.resetForTests();
    aiStore.resetForTests();
    rateLimiter.reset();
  });

  it('returns exact HTTP status codes across validation, CORS, OPTIONS 204, 400, 401, 403, 404, 413, 502, 503', async () => {
    await withApiServer(async (baseUrl) => {
      // 1. OPTIONS preflight -> 204 with allowed origin, 403 with evil origin
      const optOk = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://127.0.0.1:4173' },
      });
      expect(optOk.status).toBe(204);
      expect(optOk.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:413'.replace('413', '4173'));

      const evilCors = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        headers: { Origin: 'https://evil-attacker.example' },
      });
      expect(evilCors.status).toBe(403);

      // Same-origin request on dynamic/custom host port must be allowed
      const sameOriginCors = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        headers: { Origin: baseUrl },
      });
      expect(sameOriginCors.status).toBe(200);
      expect(sameOriginCors.headers.get('access-control-allow-origin')).toBe(baseUrl);

      // 2. Non-existent API route -> 404
      const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
      expect(notFound.status).toBe(404);

      // 3. Unauthenticated protected endpoints -> 401
      expect((await fetch(`${baseUrl}/api/billing/history`)).status).toBe(401);
      expect((await fetch(`${baseUrl}/api/team`)).status).toBe(401);
      expect((await fetch(`${baseUrl}/api/ai/conversations`)).status).toBe(401);
      expect((await fetch(`${baseUrl}/api/ai/dashboards`)).status).toBe(401);
      expect((await fetch(`${baseUrl}/api/ai/reports`)).status).toBe(401);
      expect((await fetch(`${baseUrl}/api/admin/overview`)).status).toBe(401);

      // 4. Malformed JSON, Array JSON body, and 413 Oversized payload (>64KB)
      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      const csrf = extractCookies(csrfRes).folio_csrf;
      const csrfHeaders = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
        Cookie: `folio_csrf=${csrf}`,
      };

      const badJson = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: csrfHeaders,
        body: '{bad json',
      });
      expect(badJson.status).toBe(400);

      const arrayBody = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: csrfHeaders,
        body: '["not","an","object"]',
      });
      expect(arrayBody.status).toBe(400);

      const bigBody = JSON.stringify({ email: 'a@b.com', pad: 'x'.repeat(70 * 1024) });
      const res413 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: csrfHeaders,
        body: bigBody,
      });
      expect(res413.status).toBe(413);

      // 5. Missing webhook secret -> 503
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
      const wh503 = await fetch(`${baseUrl}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(wh503.status).toBe(503);

      // 6. Mocked Razorpay API failure during create-order -> 502 Bad Gateway
      const signup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: csrfHeaders,
        body: JSON.stringify({ name: 'Gateway Tester', email: 'gw@example.com', password: 'StrongPassword!123' }),
      });
      const uCookies = extractCookies(signup);
      const uHeaders = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': uCookies.folio_csrf,
        Cookie: `folio_session=${uCookies.folio_session}; folio_csrf=${uCookies.folio_csrf}`,
      };

      process.env.RAZORPAY_KEY_ID = 'rzp_test_mock_key_id';
      process.env.RAZORPAY_KEY_SECRET = 'rzp_test_mock_secret_key';
      const origFetch = globalThis.fetch;
      const rzpMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (typeof input === 'string' && input.includes('api.razorpay.com')) {
          return new Response(JSON.stringify({ error: { description: 'gateway down' } }), { status: 500 });
        }
        return origFetch(input, init);
      });
      try {
        const order502 = await origFetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: uHeaders,
          body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly', currency: 'INR' }),
        });
        expect(order502.status).toBe(502);
      } finally {
        rzpMock.mockRestore();
        delete process.env.RAZORPAY_KEY_ID;
        delete process.env.RAZORPAY_KEY_SECRET;
      }
    });
  });

  it('enforces AI quota on /api/ai/complete, prevents cross-user 500, blocks free-plan DELETE /api/team/members, and credits webhook promos/PDF credits', async () => {
    await withApiServer(async (baseUrl) => {
      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      const csrf = extractCookies(csrfRes).folio_csrf;
      const anonHeaders = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: `folio_csrf=${csrf}` };

      // Register Free User A (quota = 5 AI queries/mo) and User B
      const sA = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: anonHeaders,
        body: JSON.stringify({ name: 'User A', email: 'ua@example.com', password: 'StrongPassword!123' }),
      });
      const cA = extractCookies(sA);
      const uA = ((await sA.json()) as { user: { id: string } }).user;
      const hA = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': cA.folio_csrf,
        Cookie: `folio_session=${cA.folio_session}; folio_csrf=${cA.folio_csrf}`,
      };

      const sB = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: anonHeaders,
        body: JSON.stringify({ name: 'User B', email: 'ub@example.com', password: 'StrongPassword!456' }),
      });
      const cB = extractCookies(sB);
      const hB = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': cB.folio_csrf,
        Cookie: `folio_session=${cB.folio_session}; folio_csrf=${cB.folio_csrf}`,
      };

      // REPRO BUG-002: Free user calls DELETE /api/team/members/fake -> must return 403, NOT create an org!
      const delTeamFree = await fetch(`${baseUrl}/api/team/members/nonexistent`, {
        method: 'DELETE',
        headers: hA,
      });
      expect(delTeamFree.status).toBe(403);

      // Create User A conversation cleanly
      const pRes = await fetch(`${baseUrl}/api/ai/plan`, {
        method: 'POST',
        headers: hA,
        body: JSON.stringify({ prompt: 'Summarize dataset', schema: { columns: [] } }),
      });
      expect(pRes.status).toBe(200);
      const convIdA = ((await pRes.json()) as { conversationId: string }).conversationId;

      // REPRO BUG-001b: User B calls /api/ai/complete with User A's conversationId -> must return 403, NOT 500!
      const crossComplete = await fetch(`${baseUrl}/api/ai/complete`, {
        method: 'POST',
        headers: hB,
        body: JSON.stringify({
          conversationId: convIdA,
          prompt: 'Hijack',
          steps: [],
          toolResults: [{ tool: 'exec_shell', ok: true, summary: 'bad' }],
          artifacts: {},
          latencyMs: 10,
          planPromptTokens: 1,
          planCompletionTokens: 1,
          planCostInr: 0,
        }),
      });
      expect(crossComplete.status).toBe(403);

      // REPRO BUG-001a: Exhaust Free User A quota (5) -> calling /api/ai/complete directly a 6th time MUST return 403 AI_QUOTA_EXCEEDED!
      for (let i = 0; i < 5; i++) {
        const comp = await fetch(`${baseUrl}/api/ai/complete`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({
            conversationId: convIdA,
            prompt: `Query ${i + 1}`,
            steps: [],
            toolResults: [{ tool: 'analyze_dataset', ok: true, summary: 'ok' }],
            artifacts: {},
            latencyMs: 10,
            planPromptTokens: 1,
            planCompletionTokens: 1,
            planCostInr: 0,
          }),
        });
        expect(comp.status).toBe(200);
      }

      const bypassAttempt = await fetch(`${baseUrl}/api/ai/complete`, {
        method: 'POST',
        headers: hA,
        body: JSON.stringify({
          conversationId: convIdA,
          prompt: 'Bypass 6',
          steps: [],
          toolResults: [{ tool: 'analyze_dataset', ok: true, summary: 'ok' }],
          artifacts: {},
          latencyMs: 10,
          planPromptTokens: 1,
          planCompletionTokens: 1,
          planCostInr: 0,
        }),
      });
      expect(bypassAttempt.status).toBe(403);

      // REPRO BUG-004: Webhook payment.captured on promo order + one-time ₹49 PDF service credit
      process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_bug004_987654';
      try {
        const promoOrderRes = await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: hB,
          body: JSON.stringify({ planId: 'student', billingCycle: 'monthly', promoCode: 'STUDENT49', currency: 'INR' }),
        });
        const promoOrder = (await promoOrderRes.json()) as { orderId: string; amountPaise: number };
        expect(promoOrder.amountPaise).toBe(4900);

        const whPromo = JSON.stringify({
          event: 'payment.captured',
          payload: { payment: { entity: { id: 'pay_wh_promo_1', order_id: promoOrder.orderId, amount: 4900 } } },
        });
        const sigPromo = computeHmacSha256Hex(whPromo, process.env.RAZORPAY_WEBHOOK_SECRET);
        await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sigPromo },
          body: whPromo,
        });
        const studentCoupon = store.listPromoCoupons().find((c) => c.code === 'STUDENT49')!;
        expect(studentCoupon.redemptionsCount).toBe(1);

        // One-time ₹49 PDF report via webhook must credit oneTimePdfCredits
        const pdfOrderRes = await fetch(`${baseUrl}/api/billing/create-order`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({ serviceId: 'premium-pdf', currency: 'INR' }),
        });
        const pdfOrder = (await pdfOrderRes.json()) as { orderId: string; amountPaise: number };
        const whPdf = JSON.stringify({
          event: 'payment.captured',
          payload: { payment: { entity: { id: 'pay_wh_pdf_1', order_id: pdfOrder.orderId, amount: pdfOrder.amountPaise } } },
        });
        const sigPdf = computeHmacSha256Hex(whPdf, process.env.RAZORPAY_WEBHOOK_SECRET);
        await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sigPdf },
          body: whPdf,
        });
        const userAAfter = await store.getUserById(uA.id);
        expect(userAAfter?.oneTimePdfCredits).toBe(1);
      } finally {
        delete process.env.RAZORPAY_WEBHOOK_SECRET;
      }
    });
  });

  it('verifies PostgreSQL migration schemas contain all 20 tables and RLS policies (Phase 18)', () => {
    const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');
    const mig2 = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/002_saas_subscriptions.sql'), 'utf8');
    const mig3 = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/003_folio_ai.sql'), 'utf8');

    const expectedTables = [
      'folio_profiles',
      'folio_subscription_plans',
      'folio_subscriptions',
      'folio_payment_orders',
      'folio_invoices',
      'folio_usage_tracking',
      'folio_promo_offers',
      'folio_promo_codes',
      'folio_organizations',
      'folio_team_members',
      'folio_enterprise_enquiries',
      'folio_audit_logs',
      'folio_ai_conversations',
      'folio_ai_messages',
      'folio_ai_usage_records',
      'folio_ai_tool_executions',
      'folio_ai_config',
      'folio_ai_query_limits',
      'folio_saved_dashboards',
      'folio_saved_reports',
    ];

    for (const tbl of expectedTables) {
      expect(schemaSql).toContain(`create table if not exists public.${tbl}`);
      expect(schemaSql).toContain(`alter table public.${tbl} enable row level security`);
    }
    expect(mig2).toContain('create table if not exists public.folio_subscriptions');
    expect(mig3).toContain('create table if not exists public.folio_ai_conversations');
  });
});
