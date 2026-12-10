# FOLIO AI — APPLICATION SECURITY AUDIT (OWASP & DEPENDENCY SCAN)

**Date:** 2026-12-10  
**Scope:** Full static + dynamic security audit (`api/`, `src/`, `supabase/`, dependencies via `npm audit`)  
**Verdict:** **0 High/Critical production dependency vulnerabilities**; **0 open Critical/High application vulnerabilities** in verified code paths.

---

## 1. Security Controls Verified (`testing/security.test.ts`, `testing/api_and_security_matrix.test.ts`, `testing/ai.test.ts`, `testing/production_persistence_regression.test.ts`)

| Security Domain | Mechanism Inspected & Tested | Observed Verification Result |
|---|---|---|
| **Authentication & Passwords** | Supabase PKCE + JWT verification (`verifySupabaseBearer`), `scrypt` hashing + timing-safe comparison for local dev mode (`api/security.ts`), strong password rules | **PASS** — Weak passwords rejected (`400`), invalid logins rejected (`401`), privilege escalation ignored, mocked Supabase duplicate-email & email-confirmation verified |
| **RBAC & Broken Access Control** | Admin `/api/admin/*` gate, Team `/api/team/*` Business/Enterprise gate, AI conversation/dashboard ownership, RPC `revoke all` from `public, anon, authenticated` | **PASS** — Cross-user reads/deletes return `403`/`404`; RPCs locked to `service_role` only |
| **CSRF & CORS** | Double-submit `folio_csrf` cookie + `X-CSRF-Token` header; strict `ALLOWED_ORIGINS` + exact same-origin check + `VERCEL_URL` | **PASS** — Missing CSRF (`403`), untrusted origin (`403`) |
| **Payload Size & Prototype Pollution** | Safe `64 KB` JSON body parser (`413`), `__proto__` / `constructor` / `prototype` filtering | **PASS** |
| **HTTP Security Headers & CSP** | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, strict CSP (`vercel.json`, `api/security.ts`) | **PASS** |
| **CSV & Excel Formula Injection (`CWE-1236`)** | Neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r` in CSV and Excel exports | **PASS** |
| **Database Error Handling & Isolation** | `DatabasePersistenceError` returns safe HTTP `503` without exposing SQL/table internals or falling back to memory; tests isolated from `.env` production secrets | **PASS** |
| **Payment & Webhook Security** | HMAC-SHA256 verification (`timingSafeEqual`), server-authoritative pricing (`api/plans.ts`), atomic `folio_mark_order_paid_atomic` idempotency | **PASS** |

---

## 2. Dependency Vulnerability Scan (`npm audit`)

### Production Dependencies (`npm audit --omit=dev --json`)
- **Total vulnerabilities:** **0** (`0` Critical, `0` High, `0` Moderate, `0` Low across `16` prod packages).
- **Resolution of `xlsx@0.18.5` Advisories:** Replaced `xlsx@0.18.5` with official SheetJS Community Edition **`xlsx@0.20.3`** (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, licensed under **Apache-2.0**), clearing both `GHSA-4r6h-8v6p-xvw6` (Prototype Pollution) and `GHSA-5pgg-2g8v-p4x9` (ReDoS). All multi-sheet parsing, offset header detection, and `.xlsx` export tests pass.

### Full Tree Including Dev-Only Dependencies (`npm audit --json` -> `QA/npm-audit.json`)
| Package | Scope | Severity | Advisories | Fix Status | Risk Assessment |
|---|---|---|---|---|---|
| `vitest` (`^3.0.7`) / `@vitest/coverage-v8` (`^3.2.4`) | **Dev-only** | Critical / Moderate | `GHSA-5xrq-8626-4rwp`, `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | SemVer major bump (`vitest@5.1.2`) | Not shipped in `dist/` or `dist-api/` production bundles; not exposed to untrusted network traffic |
| `tinypool` (`<=2.1.1`) | **Dev-only** (`vitest`) | Critical | `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` | Via `vitest` major bump | Dev test worker pool only |
| `glob` / `minimatch` / `test-exclude` | **Dev-only** (`@vitest/coverage-v8`) | Moderate | `GHSA-3g3m-2fjr-6pw4`, `GHSA-c6wh-w8c3-cv3g`, `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | Via `@vitest/coverage-v8` major bump | Local/CI coverage collection only |

---

## 3. Remaining Operational Security Prerequisites
1. Set a unique `AUTH_TOKEN_SECRET` (`>= 32` chars) in Vercel environment variables so HMAC signing secrets are identical across serverless instances.
2. Execute `supabase/migrations/004_production_persistence.sql` so `SECURITY DEFINER` RPC `REVOKE`/`GRANT` permissions are active in PostgreSQL.
3. Keep `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and LLM keys strictly server-side (never `VITE_*`).
