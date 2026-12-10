# FOLIO AI — MASTER TEST EXECUTION REPORT

**Audit Date:** 2026-12-10  
**Target Build:** `npm run build` (`tsc -b && tsc -p tsconfig.api.json && vite build` — exit `0`, entry JS `107.77 kB` / `34.67 kB` gzip)

---

## 1. Test Execution Summary by Runner

| Runner / Tool | Scope Covered | Executed | Passed | Failed | Skipped / Notes |
|---|---|---:|---:|---:|---|
| **Vitest v3.2.4 (`12` test files)** | Engine math, parsing boundaries, exports, API security, Razorpay test billing, SaaS lifecycles, Folio AI, JSDOM components, client SDK, 250k scaling, cold-start DB persistence, production Supabase auth isolation, recovery & DB failure handling | 53 tests | **53** | 0 | 0 |
| **Isolated PostgreSQL 19.0 (`PGlite 0.6.3`) (`testing/verify_postgres_004.mjs`)** | Schema baseline (`schema.sql` + `003`, `002` skipped), double idempotent execution of `004`, admin limit preservation, `anon`/`authenticated` RPC lockdown, concurrency, `>9999` unique invoices, zero spending cap, rollback & all 8 RPCs | 20 tables / 8 RPCs | **All PASS** | 0 | Local isolated PostgreSQL WASM (cloud DB untouched) |
| **Vitest V8 Coverage (`--coverage`)** | Full `src/**` + `api/**` instrumentation | 51 pre-migration-004 tests *(historic coverage snapshot in `QA/vitest-coverage.txt`)* | **51** | 0 | `73.96%` Stmts / `60.40%` Funcs (`api/` `86.16%` Stmts, `api/ai/aiStore.ts` `91.39%` Stmts) |
| **Playwright (`testing/browser_audit.mjs`) — Cross-Browser** | Live Chrome + Edge (`DOM`, SVG charts, theme persistence, `/pricing`, `/404`, console/page error watch) | 2 browsers | **2** | 0 | Firefox, Safari (`NOT EXECUTED` — browsers absent on Windows host) |
| **Playwright — Responsive Matrix (`11` viewports × `3` views)** | `320×568` through `2560×1440` across Landing, Pricing, Folio AI | 33 checks | **32** | 1 | `320×568` AI view has `3px` subpixel overflow (`BUG-013`, Low P3) |
| **Playwright `@axe-core/playwright` (WCAG 2.2 AA)** | Landing, Pricing, Login, Signup, Folio AI, Overview Dashboard | 6 views | **6** | 0 | `0` violations found |
| **Playwright E2E Customer Journeys** | J1+J6 (Free/AI + Network Retry), J2+J3+J4 (Sandbox Paid Checkout + Brand + Team), J5 (Admin Revenue + AI Analytics + Search) | 3 compound scenarios | **3** | 0 | Isolated via temp build without cloud Supabase env |
| **Node Load Benchmark (`testing/load_and_perf_benchmark.mjs`)** | `1`, `10`, `25`, `50`, `100` concurrent users against local HTTP server | 5 concurrency tiers | **5** | 0 | `0%` errors, P95 `<= 94.17 ms`, `990.5 req/s` |
| **`npm audit --omit=dev --json`** | Production dependencies (`16` prod packages) | 1 scan | **0 vulns** | 0 | `xlsx@0.20.3` clears all prod advisories |
| **`npm audit --json`** | Full tree (`262` packages incl. devDependencies) | 1 scan | — | — | `7` dev-only advisories (`vitest`, `@vitest/coverage-v8`, `tinypool`, `glob`, `minimatch`) |
