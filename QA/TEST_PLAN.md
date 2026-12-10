# FOLIO AI — MASTER SOFTWARE TESTING & QA PLAN

## 1. Objectives & Scope
Perform exhaustive verification across all 32 audit phases covering every frontend component, button, form, route, responsive viewport, browser engine, authentication path, file format & boundary, independent mathematical accuracy cross-check, Folio AI agent & predictive ML, PDF/Excel/CSV exports, pricing/Razorpay test flows, admin console calculations, backend API status/error matrix, Supabase schema/RLS audit, OWASP security, performance/load, WCAG 2.2 AA accessibility, network failure handling, code coverage, CI/CD, and production build readiness.

## 2. Test Environments & Tools
- **Unit, Integration, Math, API, Security & Coverage:** `Vitest v3` + `React` + `@vitest/coverage-v8` (`Node v24.18.0`)
- **Real Browser E2E, Responsive (11 viewports), Cross-Browser & Accessibility:** Playwright using real installed **Google Chrome** & **Microsoft Edge** (plus Playwright Chromium / WebKit if available; Firefox & Safari unavailability documented) + `@axe-core/playwright` (`WCAG 2.2 AA`).
- **Performance & Load Testing:** Custom Node/Vitest throughput benchmark against production `node server.mjs` (1, 10, 25, 50, 100 concurrent users) + synthetic dataset scaling benchmark (100 to 250,000 rows).
- **Security Scanning:** Static code audit + `npm audit` + live HTTP security probe suite.

## 3. Execution Batches
1. **Checkpoint & Toolchain:** Create Git checkpoint commit; install `@vitest/coverage-v8`, `playwright`, `@axe-core/playwright`, `jsdom` / `@testing-library/react` (as needed cleanly without breaking app dependencies).
2. **Pre-fix Defect Reproduction & Exhaustive Vitest Suites (`testing/qa_*.test.ts`):**
   - API Exhaustive Status Code & Error Matrix (200, 201, 204, 400, 401, 403, 404, 405, 409, 413, 429, 502, 503).
   - File Ingestion Boundaries (`.csv`, `.tsv`, `.json`, `.jsonl`, `.xlsx`, `.xls`, exact size/row boundaries `limit-1`, `limit`, `limit+1`, encodings, malformed inputs, up to 250k synthetic rows benchmark).
   - Statistical & Predictive ML Independent Reference Verification (hand-verified deterministic textbook datasets & reference JS implementation comparing mean, median, quantiles, sample stdDev `n-1`, skewness, Pearson `r`, OLS slope/intercept/`R²`/`RMSE`/`MAE`, Tukey IQR/Z outliers).
   - Export Verification (decoding generated PDF 1.4 binary bytes, re-parsing exported `.xlsx` buffer with XLSX to confirm formula neutralization & numbers match dashboard/dataset, CSV CWE-1236, Markdown).
   - Folio AI All 17 Tools + Mock LLM error/timeout/invalid-JSON/prompt-injection/quota-bypass tests.
   - Multi-tenant Teams, Coupons, Razorpay Test Mode Order/Verify/Webhook/Refunds, Expiry & Account Deletion.
3. **Bug Fixing Batch + Regression Tests:** Fix confirmed defects (`BUG-001` through `BUG-006` + any new bugs found by exhaustive tests & browser tests) in organized batches and add regression tests for each.
4. **Live Browser Verification (`Chrome`, `Edge`, Responsive 11 viewports, WCAG 2.2 AA `axe-core`, Customer Journeys 1–8, Network Failures & Console Error Guard):** Run against production `node server.mjs` (`http://127.0.0.1:4173`), capturing screenshots in `QA/screenshots/`.
5. **Performance, Coverage & CI/CD Audit:** Measure latency/P95/throughput (1–100 concurrent users), dataset parsing performance up to 250k rows, V8 coverage report (`statements`, `branches`, `functions`, `lines`), `npm audit`, upgrade `.github/workflows/ci.yml`.
6. **Final Deliverables (`QA/`):** Generate all 17 required Markdown/CSV reports + actual coverage & test artifacts + final verdict.
