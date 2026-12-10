# FOLIO AI — REGRESSION TEST REPORT

**Date:** 2026-12-10  
**Scope:** Full regression pass executed AFTER final source, schema, bundle, and dependency edits (`npm run build` exit `0`, `npm test`: `53/53` Vitest tests + isolated PostgreSQL 19.0 / `PGlite 0.6.3` 8-RPC suite PASS, `testing/browser_audit.mjs`, `testing/load_and_perf_benchmark.mjs`, `npm audit --omit=dev`).

---

## 1. Regression Verification Summary

| Regression Area | Defect / Blocker ID | Regression Test Case / Suite | Post-Final-Edit Status |
|---|---|---|---|
| AI quota enforcement on `/api/ai/complete` + cross-user `403` + tool allowlist | `BUG-001` | `testing/api_and_security_matrix.test.ts` + `testing/ai.test.ts` | **PASS** |
| Plan tier guard (`business`/`enterprise`) on `DELETE /api/team/members/:id` | `BUG-002` | `testing/api_and_security_matrix.test.ts` + `testing/saas.test.ts` | **PASS** |
| Graceful `HTTP 413` JSON response on `>64 KB` payloads | `BUG-003` | `testing/api_and_security_matrix.test.ts` | **PASS** |
| `250,000` Business row ingestion + sheet switch row limits + auto-clean entitlements | `BUG-004` | `testing/ingestion_and_exports.test.ts` + `src/App.tsx` | **PASS** |
| Webhook coupon increment & `premium-pdf` one-time credit settlement | `BUG-005` | `testing/api_and_security_matrix.test.ts` + `testing/comprehensive.test.ts` | **PASS** |
| Corrupt `.xlsx` ZIP magic byte check & empty worksheet filter | `BUG-006` | `testing/ingestion_and_exports.test.ts` | **PASS** |
| Client routing / 404 / theme, clean prompt, date sort, admin search, coupon validation, AI dashboard delete | `BUG-007` | `testing/frontend_interactions.test.ts` + `testing/client_integration.test.ts` + `testing/browser_audit.mjs` | **PASS** |
| Same-origin custom-port CORS allowance | `BUG-008` | `testing/api_and_security_matrix.test.ts` + Chrome/Edge E2E | **PASS** |
| 250k dataset fast parse & profiling | `BUG-009` | `testing/scaling_perf.test.ts` (`4.53s` 250k rows) | **PASS** |
| AI network abort rollback & Retry | `BUG-010` | `testing/browser_audit.mjs` (`J1+J6` Chrome) | **PASS** |
| WCAG 2.2 AA contrast & target size | `BUG-011` | `testing/browser_audit.mjs` (`0` violations across 6 views) | **PASS** |
| `320×568` Landing & Pricing zero overflow | `BUG-012` | `testing/browser_audit.mjs` | **PASS** |
| `320×568` Folio AI subpixel horizontal overflow (`3px`) | `BUG-013` | `testing/browser_audit.mjs` (`scrollWidth: 323`) | **FAIL (OPEN — Low P3)** |
| `client_integration.test.ts` hitting production Supabase `.env` + Vitest worker OOM on Windows | `BUG-014` | `testing/client_integration.test.ts` + `testing/production_persistence_regression.test.ts` | **PASS** |
| `isPaymentIdUsed` blocking `authorized` sandbox orders when Supabase Admin active | `BUG-015` | `testing/production_persistence_regression.test.ts` | **PASS** |
| Partial in-memory stores & silent DB error swallowing (`store.ts`, `aiStore.ts`, `router.ts`) | `BUG-016` | `testing/production_persistence_regression.test.ts` (cold start, atomic concurrency, 503 failure test) | **PASS** |
| `xlsx@0.18.5` high CVEs & `1.17 MB` monolithic JS chunk + configurable legal placeholders | `BUG-017` | `testing/production_persistence_regression.test.ts` + `npm audit --omit=dev` + `npm run build` | **PASS** |
| Migration `004` PL/pgSQL ambiguity, `>9999` invoice truncation, `AI_MONTHLY_SPENDING_LIMIT_INR=0` semantics, global AI spend race, single-TX payment settlement & RPC permissions | `MIG-004` | `testing/verify_postgres_004.mjs` (`PostgreSQL 19.0` / `PGlite 0.6.3`) + `testing/production_persistence_regression.test.ts` | **PASS** |
| Production Vercel signup falling back to `/api/auth/signup` (`409`), local auth enabled in `supabase+postgres` mode, runtime `/api/auth/config` hydration, partial profile/subscription healing, password reset & verification resend | `BUG-018` | `testing/production_persistence_regression.test.ts` + `testing/client_integration.test.ts` | **PASS** |

**Overall Final Regression Result:** **53 / 53** Vitest tests (`12 / 12` files) + **PostgreSQL 19.0 (`PGlite 0.6.3`)** 20-table / 8-RPC verification PASS; **3 / 3** Playwright Chrome E2E journeys PASS; **6 / 6** WCAG views PASS (`0` violations); **2 / 2** Browsers (Chrome & Edge) PASS; **0** production dependency vulnerabilities.
