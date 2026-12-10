# FOLIO AI — PRODUCTION READINESS REPORT

**Date:** 2026-12-10  
**Audited Revision:** Local workspace commit `854a5b6` + verified QA bugfix/CI/coverage commits (unpushed)  
**Final Verdict:** **CONDITIONALLY READY**

---

## 1. Executive Acceptance Criteria Checklist

| Acceptance Criterion | Status | Evidence / Condition |
|---|---|---|
| All critical functionality tested | **PASS** | 47 Vitest tests, 3 compound Chrome E2E journeys, 33 responsive checks, 5 concurrency tiers |
| Unresolved Critical bugs = 0 | **PASS** | `BUG-001` (Critical) fixed & regression-tested (`0` critical open) |
| Unresolved High bugs = 0 | **PASS** | `BUG-002`..`005`, `BUG-008`, `BUG-009` (5 High) all fixed & regression-tested (`0` high open) |
| Authentication & RBAC verified | **PASS** | `security.test.ts`, `api_and_security_matrix.test.ts` (note: local email verify & password reset are `NOT IMPLEMENTED`; relies on Supabase Auth if required) |
| Subscription & feature limits enforced | **PASS** | File sizes, rows (`250k` Business), templates, AI quotas, PDF quotas verified |
| Sandbox Razorpay checkout & webhooks verified | **PASS** | HMAC verification, duplicate webhook idempotency, refunds, coupons, receipts pass |
| Folio AI math & statistical calculations verified | **PASS** | Matched independent NumPy/SciPy R-7 quantile & OLS reference calculations (`1e-9`) |
| Production build & TypeScript checks pass | **PASS** | `npm run build` exits `0` |
| Unexplained browser console/page errors = 0 | **PASS** | `0` console errors and `0` page errors across Chrome & Edge runs |
| Database persistence across cold starts | **BLOCKER (PARTIAL)** | Only 5 tables sync to Supabase (`folio_profiles`, `subscriptions`, `orders`, `invoices`, `audit_logs`); usage, orgs, teams, promos & AI tables remain in-memory (`api/store.ts`, `api/ai/aiStore.ts`) |
| Third-party credentials & legal compliance | **BLOCKER (MANUAL)** | Live Razorpay KYC/keys, production Supabase keys, `ADMIN_*` creds, LLM API keys, and `[LEGAL ENTITY NAME]` placeholders in `SupportAndLegalView.tsx` must be completed by owner |
| Dependency vulnerabilities | **MONITOR** | `xlsx@0.18.5` carries 2 High advisories (no upstream npm fix; mitigated by client-only execution, recommend replacement with SheetJS Pro/tarball >=0.20.2 or `exceljs`) |
| Code coverage targets (`90%` stmts/funcs) | **BELOW TARGET** | `src/engine/` reaches `90.80%` Stmts / `96.05%` Funcs, but overall `All files` V8 is `70.97%` Stmts / `56.34%` Funcs due to React UI & external HTTP provider branches |
| CI/CD Pipeline configured | **PASS** | `.github/workflows/ci.yml` runs build, `vitest --coverage`, `npm audit`, uploads coverage artifacts (remote push withheld per instructions) |

---

## 2. Production Blockers Prior to Commercial Launch
1. **Wire Remaining In-Memory Maps to Durable PostgreSQL (`api/store.ts`, `api/ai/aiStore.ts`):** Persist `usage_tracking`, `promo_codes`, `oneTimePdfCredits`, `organizations`, `team_members`, `enterprise_enquiries`, and all 7 `folio_ai_*` / `folio_saved_*` tables to Supabase so serverless cold starts on Vercel do not lose state.
2. **Complete Legal Entity Details & Professional Legal Review:** Replace placeholder strings (`[LEGAL ENTITY NAME]`, `[SUPPORT EMAIL]`, etc.) in `src/components/SupportAndLegalView.tsx`.
3. **Provision Live Environment Variables & Razorpay KYC:** Set `AUTH_TOKEN_SECRET`, `SUPABASE_*`, `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET`, and `GEMINI_API_KEY` / `OPENAI_API_KEY` in hosting settings after Razorpay merchant activation (keep `ENABLE_INTERNATIONAL_PAYMENTS` disabled until eligible).
4. **Optional Bundle & `xlsx` Hardening:** Dynamically `import('xlsx')` to shrink the `1.17 MB` initial JS chunk and replace `xlsx@0.18.5` to clear the upstream SheetJS CVEs.
