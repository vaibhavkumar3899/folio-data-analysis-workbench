import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildPdfReportBytes } from '../src/engine/exportPdf';
import { sanitizeDownloadFileName, sheetToCsv } from '../src/engine/exportReport';
import { parseRawText, parseUploadedFile } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';
import { SAMPLE_DATASETS } from '../src/engine/sampleData';
import { handleApiRequest } from '../api/router';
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

describe('Client engine security hardening', () => {
  it('prevents prototype pollution via malicious JSON and CSV headers', () => {
    const jsonPayload = JSON.stringify([
      JSON.parse('{"__proto__":{"polluted":"yes"},"constructor":{"bad":1},"name":"Alice","amount":100}'),
    ]);
    const parsedJson = parseRawText(jsonPayload, 'malicious.json');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parsedJson.sheets[0].columns).not.toContain('__proto__');
    expect(parsedJson.sheets[0].columns).not.toContain('constructor');

    const csvPayload = '__proto__,constructor,Amount\n1,2,300';
    const parsedCsv = parseRawText(csvPayload, 'malicious.csv');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parsedCsv.sheets[0].columns[0]).toBe('col_proto');
    expect(parsedCsv.sheets[0].columns[1]).toBe('col_constructor');
  });

  it('rejects unsupported file extensions and oversized uploads', async () => {
    const badFile = new File(['<script>alert(1)</script>'], 'payload.html', {
      type: 'text/html',
    });
    await expect(parseUploadedFile(badFile)).rejects.toThrow(/Unsupported file extension/i);

    const bigFile = new File(['a,b\n1,2'], 'large.csv', { type: 'text/csv' });
    await expect(parseUploadedFile(bigFile, { maxFileBytes: 2 })).rejects.toThrow(/exceeds/i);
  });

  it('neutralizes CSV formula injection payloads (CWE-1236)', () => {
    const csv = sheetToCsv({
      name: 'Sheet 1',
      columns: ['Note', '=Header'],
      rows: [
        { Note: '=CMD("calc")', '=Header': '+1+2' },
        { Note: '-2+3', '=Header': '@SUM(A1:A2)' },
        { Note: '\t=HYPERLINK("http://evil")', '=Header': 'Safe' },
      ],
      rawRowCount: 3,
      headerRowIndex: 0,
    });

    const lines = csv.split('\n');
    expect(lines[0]).toBe("Note,'=Header");
    expect(lines[1]).toContain("'=CMD");
    expect(lines[1]).toContain("'+1+2");
    expect(lines[2]).toContain("'-2+3");
    expect(lines[2]).toContain("'@SUM(A1:A2)");
    expect(lines[3]).toContain("'\t=HYPERLINK");
  });

  it('sanitizes download filenames against path traversal', () => {
    expect(sanitizeDownloadFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDownloadFileName('..\\..\\bad:name?.csv')).toBe('bad_name_.csv');
  });

  it('generates valid sanitized PDF 1.4 bytes without control injection', () => {
    const sample = SAMPLE_DATASETS[0].load();
    const sheet = sample.sheets[0];
    const profile = profileDataset(sheet);
    const bytes = buildPdfReportBytes(sample, sheet, profile);

    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('FOLIO DATA WORKBENCH');
  });
});

describe('API security: CSRF, Auth, Rate Limiting, Billing, and RBAC', () => {
  beforeEach(() => {
    store.resetForTests();
    rateLimiter.reset();
  });

  afterEach(() => {
    store.resetForTests();
    rateLimiter.reset();
  });

  it('sets strict security headers and blocks mutating requests without CSRF token', async () => {
    await withApiServer(async (baseUrl) => {
      const health = await fetch(`${baseUrl}/api/health`);
      expect(health.status).toBe(200);
      expect(health.headers.get('x-content-type-options')).toBe('nosniff');
      expect(health.headers.get('x-frame-options')).toBe('DENY');
      expect(health.headers.get('cache-control')).toContain('no-store');

      const blocked = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Mallory',
          email: 'mallory@example.com',
          password: 'StrongPassword!123',
        }),
      });
      expect(blocked.status).toBe(403);

      // Direct handleApiRequest still returns false for non-API routes
      let nonApiHandled = true;
      await withApiServer(async () => {
        nonApiHandled = await handleApiRequest(
          { url: '/index.html', method: 'GET', headers: {} } as http.IncomingMessage,
          {} as http.ServerResponse
        );
      });
      expect(nonApiHandled).toBe(false);
    });
  });

  it('enforces strong passwords, prevents privilege escalation on signup, and enforces rate limits', async () => {
    await withApiServer(async (baseUrl) => {
      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      const csrfCookies = extractCookies(csrfRes);
      const csrfToken = csrfCookies.folio_csrf;
      expect(csrfToken).toBeTruthy();

      // Weak password rejected
      const weakRes = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          Cookie: `folio_csrf=${csrfToken}`,
        },
        body: JSON.stringify({
          name: 'Alice',
          email: 'alice@example.com',
          password: 'short',
        }),
      });
      expect(weakRes.status).toBe(400);

      // Client tries to escalate role/plan during signup -> must be ignored
      const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          Cookie: `folio_csrf=${csrfToken}`,
        },
        body: JSON.stringify({
          name: 'Alice',
          email: 'alice@example.com',
          password: 'StrongPassword!123',
          role: 'admin',
          plan: 'enterprise',
        }),
      });
      expect(signupRes.status).toBe(201);
      const signupData = (await signupRes.json()) as {
        user: { role: string; plan: string; passwordHash?: string };
      };
      expect(signupData.user.role).toBe('analyst');
      expect(signupData.user.plan).toBe('free');
      expect(signupData.user.passwordHash).toBeUndefined();

      const setCookies = signupRes.headers.getSetCookie();
      expect(setCookies.some((c) => c.includes('folio_session=') && c.includes('HttpOnly') && c.includes('SameSite=Strict'))).toBe(true);

      // Rate-limit brute-force logins
      for (let i = 0; i < 6; i++) {
        const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
            Cookie: `folio_csrf=${csrfToken}`,
          },
          body: JSON.stringify({
            email: 'alice@example.com',
            password: 'WrongPassword!999',
          }),
        });
        expect(badLogin.status).toBe(401);
      }

      const rateLimited = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          Cookie: `folio_csrf=${csrfToken}`,
        },
        body: JSON.stringify({
          email: 'alice@example.com',
          password: 'WrongPassword!999',
        }),
      });
      expect(rateLimited.status).toBe(429);
    });
  });

  it('enforces RBAC on /api/admin/* and server-authoritative billing plans', async () => {
    await withApiServer(async (baseUrl) => {
      // Seed an admin user directly in store (simulating server bootstrap)
      const admin = await store.createLocalUser({
        email: 'admin@folio.local',
        name: 'Root Admin',
        password: 'AdminPassword!123',
        role: 'admin',
        plan: 'enterprise',
      });

      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      const csrfToken = extractCookies(csrfRes).folio_csrf;

      // Register normal analyst
      const analystSignup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          Cookie: `folio_csrf=${csrfToken}`,
        },
        body: JSON.stringify({
          name: 'Bob',
          email: 'bob@example.com',
          password: 'BobPassword!123',
        }),
      });
      const analystSession = extractCookies(analystSignup).folio_session;
      const analystCsrf = extractCookies(analystSignup).folio_csrf;
      const analystData = (await analystSignup.json()) as { user: { id: string } };

      // Analyst blocked from admin endpoints (403)
      const denied = await fetch(`${baseUrl}/api/admin/overview`, {
        headers: { Cookie: `folio_session=${analystSession}` },
      });
      expect(denied.status).toBe(403);

      // Direct unpaid upgrade via /api/billing/plan must be blocked (402)
      const unpaidRes = await fetch(`${baseUrl}/api/billing/plan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify({ planId: 'pro' }),
      });
      expect(unpaidRes.status).toBe(402);

      // Server computes INR order total ignoring tampered client amount
      const orderRes = await fetch(`${baseUrl}/api/billing/create-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify({ planId: 'pro', amountPaise: 100 }),
      });
      expect(orderRes.status).toBe(201);
      const orderBody = (await orderRes.json()) as {
        orderId: string;
        amountPaise: number;
        amountInr: number;
        currency: string;
      };
      expect(orderBody.amountPaise).toBe(29900);
      expect(orderBody.amountInr).toBe(299);
      expect(orderBody.currency).toBe('INR');

      // Authorize sandbox order
      const authPayRes = await fetch(`${baseUrl}/api/billing/sandbox-authorize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify({ orderId: orderBody.orderId }),
      });
      expect(authPayRes.status).toBe(200);
      const authPay = (await authPayRes.json()) as {
        orderId: string;
        paymentId: string;
        signature: string;
      };

      // Tampered HMAC signature must fail (400)
      const badVerify = await fetch(`${baseUrl}/api/billing/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify({
          orderId: authPay.orderId,
          paymentId: authPay.paymentId,
          signature: '0'.repeat(64),
        }),
      });
      expect(badVerify.status).toBe(400);

      // Valid HMAC signature upgrades plan (200)
      const goodVerify = await fetch(`${baseUrl}/api/billing/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify(authPay),
      });
      expect(goodVerify.status).toBe(200);
      const planBody = (await goodVerify.json()) as {
        user: { plan: string };
        plan: { monthlyInr: number };
      };
      expect(planBody.user.plan).toBe('pro');
      expect(planBody.plan.monthlyInr).toBe(299);

      // Replay of same payment/order must fail (409)
      const replayVerify = await fetch(`${baseUrl}/api/billing/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify(authPay),
      });
      expect(replayVerify.status).toBe(409);

      // Webhook rejects invalid signature and accepts valid HMAC signature
      process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_123456';
      try {
        const badWebhook = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Razorpay-Signature': 'bad_sig',
          },
          body: JSON.stringify({ event: 'payment.captured' }),
        });
        expect(badWebhook.status).toBe(401);

        const webhookPayload = JSON.stringify({ event: 'payment.captured', payload: {} });
        const validSig = computeHmacSha256Hex(webhookPayload, process.env.RAZORPAY_WEBHOOK_SECRET);
        const goodWebhook = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Razorpay-Signature': validSig,
          },
          body: webhookPayload,
        });
        expect(goodWebhook.status).toBe(200);
      } finally {
        delete process.env.RAZORPAY_WEBHOOK_SECRET;
      }

      // Downgrade back to free still works
      const freeRes = await fetch(`${baseUrl}/api/billing/plan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': analystCsrf,
          Cookie: `folio_session=${analystSession}; folio_csrf=${analystCsrf}`,
        },
        body: JSON.stringify({ planId: 'free' }),
      });
      expect(freeRes.status).toBe(200);

      // Admin signs in
      const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          Cookie: `folio_csrf=${csrfToken}`,
        },
        body: JSON.stringify({
          email: 'admin@folio.local',
          password: 'AdminPassword!123',
        }),
      });
      expect(adminLogin.status).toBe(200);
      const adminCookies = extractCookies(adminLogin);

      // Admin can inspect overview + audit logs (including Bob's blocked attempt)
      const overviewRes = await fetch(`${baseUrl}/api/admin/overview`, {
        headers: { Cookie: `folio_session=${adminCookies.folio_session}` },
      });
      expect(overviewRes.status).toBe(200);
      const overview = (await overviewRes.json()) as {
        auditLogs: { action: string }[];
      };
      expect(overview.auditLogs.some((e) => e.action === 'admin.access_denied')).toBe(true);

      // Admin cannot self-demote
      const selfDemote = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': adminCookies.folio_csrf,
          Cookie: `folio_session=${adminCookies.folio_session}; folio_csrf=${adminCookies.folio_csrf}`,
        },
        body: JSON.stringify({ userId: admin.id, role: 'analyst' }),
      });
      expect(selfDemote.status).toBe(400);

      // Admin can suspend Bob -> Bob's session immediately rejected
      const suspendBob = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': adminCookies.folio_csrf,
          Cookie: `folio_session=${adminCookies.folio_session}; folio_csrf=${adminCookies.folio_csrf}`,
        },
        body: JSON.stringify({ userId: analystData.user.id, status: 'suspended' }),
      });
      expect(suspendBob.status).toBe(200);

      const bobMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: `folio_session=${analystSession}` },
      });
      const bobMeData = (await bobMe.json()) as { user: unknown };
      expect(bobMeData.user).toBeNull();
    });
  });
});
