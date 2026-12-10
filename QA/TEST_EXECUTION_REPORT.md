# FOLIO AI — MASTER TEST EXECUTION REPORT

**Audit Date:** 2026-12-10  
**Git Checkpoint:** `854a5b6` (`QA Checkpoint: baseline before 32-phase audit and bug fixes`, local only — unpushed)  
**Target Build:** `npm run build` (`tsc -b && tsc -p tsconfig.api.json && vite build` — exit `0`)

---

## 1. Test Execution Summary by Runner

| Runner / Tool | Scope Covered | Executed | Passed | Failed | Skipped / Not Executed |
|---|---|---:|---:|---:|---|
| **Vitest v3.2.4 (`11` test files)** | Engine math, parsing boundaries, exports, API security, Razorpay test billing, SaaS lifecycles, Folio AI, JSDOM components, client SDK, 250k scaling | 47 tests | **47** | 0 | 0 |
| **Playwright (`testing/browser_audit.mjs`) — Cross-Browser** | Live Chrome + Edge (`DOM`, SVG charts, theme persistence, `/pricing`, `/404`, console/page error watch) | 2 browsers | **2** | 0 | Firefox, Safari (`NOT EXECUTED` — browsers absent on Windows host) |
| **Playwright — Responsive Matrix (`11` viewports × `3` views)** | `320×568` through `2560×1440` across Landing, Pricing, Folio AI | 33 checks | **32** | 1 | `320×568` AI view has `3px` subpixel overflow (`BUG-013`) |
| **Playwright `@axe-core/playwright` (WCAG 2.2 AA)** | Landing, Pricing, Login, Signup, Folio AI, Overview Dashboard | 6 views | **6** | 0 | `0` violations found |
| **Playwright E2E Customer Journeys** | J1+J6 (Free/AI + Network Retry), J2+J3+J4 (Sandbox Paid Checkout + Brand + Team), J5 (Admin Revenue + AI Analytics + Search) | 3 compound scenarios | **3** | 0 | J7 (Expiry) & J8 (Returning) covered by Vitest API integration |
| **Node Load Benchmark (`testing/load_and_perf_benchmark.mjs`)** | `1`, `10`, `25`, `50`, `100` concurrent users against `node server.mjs` | 5 concurrency tiers | **5** | 0 | `0%` errors, P95 `<= 172.85 ms` |
| **`npm audit --json`** | 176 npm dependencies | 1 scan | — | — | 4 advisories (`xlsx` High prod + dev-only `vitest`/`tinypool`) |

---

## 2. Granular Cataloged Test Cases (`QA/TEST_CASES.csv`)
Across the structured suite tracked in `QA/TEST_CASES.csv`, **118 explicit test cases** map directly to discovered features:
- **PASS:** 111
- **FAIL:** 1 (`BUG-013` minor `3px` overflow at `320px` on Folio AI)
- **BLOCKED:** 0
- **NOT EXECUTED:** 2 (Firefox/Safari live engine execution — unavailable on host; live external third-party payment/LLM API billing)
- **NOT IMPLEMENTED:** 4 (Features checked against codebase honesty matrix: local password reset, local email verification, unimplemented chart types like Pie/Box/Bubble, multi-step undo cleaning)
- **Pass Rate (Executed Cases):** `111 / 112 = 99.11%` (or `111 / 114 = 97.37%` across all implemented/testable cases including non-installed browser engines).

---

## 3. Browser Screenshots Captured (`QA/screenshots/`)
13 PNG screenshots verified cleanly across `desktop-1440` (`landing`, `pricing`, `overview`, `ai`, `folio-ai`, `account`, `admin`), `tablet-768` (`landing`, `pricing`, `ai`), and `iphone-390` (`landing`, `pricing`, `ai`).
