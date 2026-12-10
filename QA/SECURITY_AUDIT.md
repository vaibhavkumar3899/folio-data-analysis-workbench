# FOLIO AI — APPLICATION SECURITY AUDIT (OWASP & DEPENDENCY SCAN)

**Date:** 2026-12-10  
**Scope:** Full static + dynamic security audit (`api/`, `src/`, `supabase/`, dependencies via `npm audit`)  
**Verdict:** No remaining open Critical/High application vulnerabilities in tested code paths; 1 unresolved upstream production dependency advisory (`xlsx`) requires awareness/monitoring.

---

## 1. Security Controls Verified (`testing/security.test.ts`, `testing/api_and_security_matrix.test.ts`, `testing/ai.test.ts`)

| Security Domain | Mechanism Inspected & Tested | Observed Verification Result |
|---|---|---|
| **Authentication & Passwords** | `scrypt` password hashing with timing-safe comparison (`api/security.ts`), HMAC-SHA256 signed session tokens, strong password policy validation | **PASS** — Weak passwords rejected (`400`), incorrect logins rejected (`401`), privilege escalation via signup body role/plan ignored |
| **RBAC & Broken Access Control** | Admin routes (`/api/admin/*`), Team routes (`/api/team/members*`), AI conversations (`conversationId` ownership) | **PASS** — Standard users blocked (`403`) on Admin APIs; `BUG-001` & `BUG-002` closed (`403` on cross-user conversation & ineligible team delete) |
| **CSRF Protection** | Double-submit `folio_csrf` cookie + `X-CSRF-Token` header enforcement on state-changing `POST`/`PATCH`/`DELETE` routes | **PASS** — Missing or mismatched CSRF headers rejected (`403`) |
| **CORS Posture** | Allowlist + exact same-origin `http(s)://${host}` check (`applyCorsHeaders` in `api/security.ts`) | **PASS** — `Origin: https://evil-attacker.example` blocked (`403`), `OPTIONS` preflight handled (`204`), same-origin allowed (`BUG-008` fixed) |
| **Payload Size & Prototype Pollution** | Safe JSON body parser (`64 KB` limit returning HTTP `413` cleanly, `BUG-003` fixed), `__proto__` / `constructor` / `prototype` key filtering in JSON & sheet parser | **PASS** — Clean `413`, no prototype pollution in parsed rows or JSON payloads |
| **HTTP Security Headers & CSP** | Strict CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options` / frame restrictions, `Referrer-Policy` in `api/security.ts` & `vercel.json` | **PASS** — Verified in HTTP response assertions |
| **CSV Formula Injection (`CWE-1236`)** | Neutralizes `=`, `+`, `-`, `@`, `\t`, `\r` formula prefixes in CSV (`exportReport.ts`) & Excel (`exportExcel.ts`) exports | **PASS** — Verified directly in `testing/ingestion_and_exports.test.ts` |
| **Prompt Injection & AI Data Privacy** | Multi-pattern injection filter in `api/ai/providers.ts`, dataset text neutralization & schema-only abstraction in `src/engine/aiTools.ts`, server-side monthly quota check (`BUG-001` fixed) | **PASS** — Malicious dataset instructions neutralized; system prompt/exfiltration injection blocked |
| **Payment & Webhook Security** | HMAC-SHA256 verification on Razorpay payment & webhook signatures (`crypto.timingSafeEqual`); client price tampering ignored via server plan catalog `api/plans.ts` | **PASS** — Tampered amounts/plans/signatures rejected (`400`/`403`) |
| **Database Isolation (RLS)** | PostgreSQL Row-Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) inspected across all 20 tables in `supabase/` migrations | **PASS (DDL)** / **CONDITIONAL (Runtime)** — See **Section 3** regarding in-memory vs Supabase runtime persistence |

---

## 2. Dependency Vulnerability Scan (`npm audit --json` -> `QA/npm-audit.json`)

Executed against npm registry across **176 dependencies** (`24 prod`, `153 dev`, `53 optional`):

| Package | Scope | Severity | Advisories | Fix Available | Risk Assessment & Mitigation |
|---|---|---|---|---|---|
| `xlsx` (`0.18.5`) | **Production** | **High** | `GHSA-4r6h-8v6p-xvw6` (Prototype Pollution, CVSS 7.8); `GHSA-5pgg-2g8v-p4x9` (ReDoS, CVSS 7.5) | **No npm registry fix** (`fixAvailable: false` on public npm up to 0.18.5) | **MITIGATED BY ARCHITECTURE, OPEN RISK FOR UNTRUSTED `.xlsx` FILES**: Sheet parsing executes strictly client-side in the user's browser (`parser.ts` adds ZIP header check + prototype-key guards + file/row caps) — no `.xlsx` bytes reach Node/Vercel servers. Long-term mitigation: migrate to `@sheetjs` tarball >= 0.20.2 or `exceljs`. |
| `tinypool` (`<=2.1.1`) | **Dev-only** (`vitest`) | Critical | `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` | Major bump (`vitest@5.1.2`) | Not shipped in production client bundle or `api/` runtime. |
| `@vitest/mocker` / `vitest` | **Dev-only** | Moderate / Critical | `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | Major bump (`vitest@5.1.2`) | Dev test runner only; excluded from build and production runtime. |

---

## 3. Open Security & Architectural Risks for Production
1. **Partial In-Memory Store State (`api/store.ts` & `api/ai/aiStore.ts`):** Rate limiters and several entities (`usage`, `orgs`, `teamMembers`, `promoCodes`, `oneTimePdfCredits`, and all `aiStore` tables) reset on cold starts / are isolated per serverless instance until wired to Supabase/Redis.
2. **Untrusted `.xlsx` Parsing (`xlsx@0.18.5`):** Known ReDoS / prototype pollution advisories exist in public npm `xlsx`. Client-side sandboxing protects the backend server, but browser tabs remain exposed to specially crafted malicious spreadsheets until library upgrade.
3. **Production Env Requirements:** Deployers MUST set non-default `AUTH_TOKEN_SECRET`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, and `ADMIN_EMAIL` / `ADMIN_PASSWORD` (no dev defaults should exist in production).
