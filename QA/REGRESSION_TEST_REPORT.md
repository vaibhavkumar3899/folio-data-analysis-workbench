# FOLIO AI — REGRESSION TEST REPORT

**Date:** 2026-12-10  
**Scope:** Full regression pass executed AFTER the final source/CSS edits (`src/index.css`, `src/components/Pricing.tsx`) and final `npm run build` (`vite build` exit `0`).

---

## 1. Regression Verification Summary

| Regression Area | Defect Fixed | Regression Test Case / Suite | Post-Final-Edit Status |
|---|---|---|---|
| AI quota enforcement on `/api/ai/complete` + cross-user `403` + tool allowlist | `BUG-001` | `testing/api_and_security_matrix.test.ts` + `testing/ai.test.ts` | **PASS** |
| Plan tier guard (`business`/`enterprise`) on `DELETE /api/team/members/:id` | `BUG-002` | `testing/api_and_security_matrix.test.ts` + `testing/saas.test.ts` | **PASS** |
| Graceful `HTTP 413` JSON response on `>64 KB` payloads | `BUG-003` | `testing/api_and_security_matrix.test.ts` | **PASS** |
| `250,000` Business row ingestion + sheet switch row limits + auto-clean entitlements | `BUG-004` | `testing/ingestion_and_exports.test.ts` + `src/App.tsx` build | **PASS** |
| Webhook coupon increment & `premium-pdf` one-time credit settlement | `BUG-005` | `testing/api_and_security_matrix.test.ts` + `testing/comprehensive.test.ts` | **PASS** |
| Corrupt `.xlsx` ZIP magic byte check & empty worksheet filter | `BUG-006` | `testing/ingestion_and_exports.test.ts` | **PASS** |
| URL routes/404/Back-Forward, theme persistence, destructive clean confirm, date sort, admin search, coupon validation, delete saved dashboard | `BUG-007` | `testing/frontend_interactions.test.ts` + `testing/client_integration.test.ts` + `testing/browser_audit.mjs` | **PASS** |
| Same-origin custom-port CORS allowance without relaxing third-party blocks | `BUG-008` | `testing/api_and_security_matrix.test.ts` + Chrome/Edge E2E | **PASS** |
| 250k dataset fast parse & `MONTH_SHORT` bucket profiling | `BUG-009` | `testing/scaling_perf.test.ts` (`3.79s` uninstrumented 250k rows) | **PASS** |
| AI network abort bubble rollback & one-click Retry | `BUG-010` | `testing/browser_audit.mjs` (`J1+J6` Chrome) | **PASS** |
| WCAG 2.2 AA contrast & 28px `.password-toggle` target size | `BUG-011` | `testing/browser_audit.mjs` (`0` violations across 6 views) | **PASS** |
| `320×568` Landing & Pricing zero horizontal overflow | `BUG-012` | `testing/browser_audit.mjs` (`overflowPx: 0` on Landing/Pricing) | **PASS** |
| `320×568` Folio AI subpixel horizontal overflow (`3px`) | `BUG-013` | `testing/browser_audit.mjs` (`scrollWidth: 323`) | **FAIL (OPEN — Low P3)** |

**Overall Final Regression Result:** `47/47` Vitest tests (`11/11` files) PASS; `3/3` Playwright Chrome E2E journeys PASS; `6/6` WCAG views PASS; `2/2` Browsers (Chrome & Edge) PASS; `0` regression breakage introduced across fixes.
