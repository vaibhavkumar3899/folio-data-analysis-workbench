# FOLIO AI — DEFECT & BUG REPORT

**Audit Window:** 2026-12-10  
**Total Defects Logged:** 17  
**Resolved & Regression-Verified:** 16 (2 Critical, 7 High, 7 Medium)  
**Remaining Open:** 1 (Low / P3 cosmetic subpixel overflow on 320px Folio AI view)

---

## Summary by Severity & Priority

| Severity | Priority | Discovered | Fixed & Retested | Remaining Open |
|---|---|---:|---:|---:|
| Critical | P0 | 2 | 2 | 0 |
| High | P1 | 7 | 7 | 0 |
| Medium | P2 | 7 | 7 | 0 |
| Low | P3 | 1 | 0 | 1 |
| **Total** | — | **17** | **16** | **1** |

---

## Detailed Defect Reports

### BUG-001 — AI Monthly Query Quota Bypass & Unhandled Cross-User Error on `POST /api/ai/complete`
- **Module:** Backend AI API (`api/router.ts`, `api/ai/providers.ts`, `api/ai/aiStore.ts`)
- **Affected Feature:** Folio AI Monthly Quota Enforcement, Cross-User Isolation, Tool Execution Integrity
- **Severity / Priority:** Critical / P0 — Immediate
- **Test Environment:** Vitest API integration test (`Node v24.18.0`, local router harness)
- **Preconditions:** Authenticated user on Free plan (`5` queries/month quota) who has exhausted all 5 monthly queries, or caller passing a `conversationId` owned by another user.
- **Steps to Reproduce:**
  1. Exhaust 5 queries via `/api/ai/plan`.
  2. Call `POST /api/ai/complete` directly without invoking `/api/ai/plan`.
  3. Alternatively pass another user's `conversationId` or an arbitrary `toolResults[].tool` string.
- **Expected Result:** HTTP `429` (`AI_QUOTA_EXCEEDED`) once limit is reached; HTTP `403` for cross-user `conversationId`; disallowed tool names stripped/rejected via `ALLOWED_AI_TOOLS`.
- **Actual Result (Before Fix):** `/api/ai/complete` did not invoke `aiStore.checkCanRunQuery()`, letting any user run unlimited AI completions; cross-user `conversationId` threw an unhandled error -> HTTP `500`; unvalidated tool names were recorded.
- **Root Cause:** Quota check existed only in `/api/ai/plan`, and `FORBIDDEN_CONVERSATION` was uncaught at router level.
- **Affected Files:** `api/router.ts`
- **Proposed & Applied Fix:** Added `aiStore.checkCanRunQuery()` enforcement before `/api/ai/complete` execution, caught `FORBIDDEN_CONVERSATION` to return HTTP `403`, and filtered/validated `toolName` against `ALLOWED_AI_TOOLS`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/api_and_security_matrix.test.ts`)

---

### BUG-002 — Missing Plan Tier Authorization on `DELETE /api/team/members/:id`
- **Module:** Backend Team Collaboration API (`api/router.ts`)
- **Affected Feature:** Multi-tenant Organizations & Team Seat RBAC
- **Severity / Priority:** High / P1 — High
- **Test Environment:** Vitest HTTP matrix suite
- **Steps to Reproduce:** Authenticate as a `free` (or `student` / `pro`) user and send `DELETE /api/team/members/nonexistent-id` with a valid CSRF token.
- **Expected Result:** HTTP `403` rejecting access for non-Business/Enterprise plans without provisioning an organization record.
- **Actual Result (Before Fix):** Endpoint called `getOrCreateOrganization()` unconditionally, provisioning an organization for ineligible Free/Student/Pro accounts before checking member ID.
- **Root Cause:** Missing `user.plan === 'business' || user.plan === 'enterprise'` guard on the `DELETE` handler (guard existed only on `GET`/`POST`).
- **Affected Files:** `api/router.ts`
- **Applied Fix:** Added explicit Business/Enterprise plan check at the entry of `DELETE /api/team/members/:id`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/api_and_security_matrix.test.ts`)

---

### BUG-003 — Oversized JSON Request Bodies (`>64 KB`) Abruptly Destroyed Socket Instead of Returning HTTP 413
- **Module:** API Security / Body Parser (`api/security.ts`)
- **Affected Feature:** Payload Limit Protection & Error Handling (`HTTP 413`)
- **Severity / Priority:** High / P1 — High
- **Steps to Reproduce:** Send a `POST` request to `/api/auth/login` or `/api/ai/plan` with >65 KB JSON payload.
- **Expected Result:** Structured HTTP `413 Payload Too Large` JSON response.
- **Actual Result (Before Fix):** `readSafeJsonBody` / `readRawBody` called `req.destroy()`, aborting the TCP connection so clients received `ECONNRESET` / `502` upstream errors.
- **Root Cause:** Socket destruction in chunk listener before router catch block could write `413`.
- **Affected Files:** `api/security.ts`
- **Applied Fix:** Removed `req.destroy()`, rejected with structured payload-limit error mapped to clean HTTP `413` JSON response.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/api_and_security_matrix.test.ts`)

---

### BUG-004 — Hardcoded 100,000-Row Parser Cap Truncated Business (250k) Datasets & Sheet Switching Bypassed Plan Row Caps
- **Module:** Browser Ingestion & App Entitlements (`src/engine/parser.ts`, `src/App.tsx`)
- **Affected Feature:** Business (`250,000` rows) Dataset Upload, Multi-sheet Excel Switching, Auto-Clean Plan Check
- **Severity / Priority:** High / P1 — High
- **Steps to Reproduce:** Upload a 105,000-row CSV with Business plan limits (`maxRows: 250000`), or switch to a large Excel worksheet exceeding the active plan's row cap.
- **Expected Result:** Parser retains rows up to `options.maxRows` (e.g., `250,000` for Business); sheet switching enforces `planLimits.maxRows`; `handleAutoClean` verifies feature access.
- **Actual Result (Before Fix):** `MAX_ROWS_PER_SHEET` was hardcoded at `100_000`, silently truncating Business uploads; `handleSheetSwitch` and `handleAutoClean` skipped entitlement checks.
- **Root Cause:** Parser ignored `options.maxRows` above 100k and `App.tsx` omitted guards on secondary actions.
- **Affected Files:** `src/engine/parser.ts`, `src/App.tsx`
- **Applied Fix:** Parameterized `maxRows` cleanly up to Business (`250,000`) / Enterprise limits and added `planLimits.maxRows` / `canUseFeature` checks in `App.tsx`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/ingestion_and_exports.test.ts` verified with 100,005 rows)

---

### BUG-005 — Razorpay Webhook Omitted Promo Redemption Counter Increment & One-Time `premium-pdf` Credits
- **Module:** Billing Webhook (`api/router.ts`, `api/store.ts`)
- **Affected Feature:** Promotional Coupon Usage Caps & ₹49 One-Time PDF Report Credits
- **Severity / Priority:** High / P1 — High
- **Steps to Reproduce:** Create checkout order with coupon or `serviceId: 'premium-pdf'` and complete payment via asynchronous Razorpay `payment.captured` webhook rather than synchronous `/verify`.
- **Expected Result:** Promo redemption counter increments and `oneTimePdfCredits` is credited consistently with `/api/billing/verify`.
- **Actual Result (Before Fix):** Webhook settled the order/subscription without incrementing coupon usage or awarding `premium-pdf` credits.
- **Root Cause:** Side effects implemented in `/api/billing/verify` were omitted in `/api/billing/webhook`.
- **Affected Files:** `api/router.ts`
- **Applied Fix:** Added `incrementCouponRedemption` and `oneTimePdfCredits` grant logic inside `/api/billing/webhook`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/api_and_security_matrix.test.ts`)

---

### BUG-006 — Corrupt `.xlsx` Archives & Empty Worksheets Handled Inconsistently
- **Module:** File Parser (`src/engine/parser.ts`)
- **Affected Feature:** Spreadsheet Ingestion & Corrupt File Error Recovery
- **Severity / Priority:** Medium / P2 — Medium
- **Steps to Reproduce:** Upload random corrupted bytes named `corrupt.xlsx`, or a workbook containing empty leading/trailing tabs.
- **Expected Result:** Clear parse rejection for invalid `.xlsx` ZIP headers; empty sheets skipped instead of surfacing blank sheets.
- **Actual Result (Before Fix):** Arbitrary/corrupt `.xlsx` buffers could fail inconsistently or leave zero-row sheets selectable.
- **Root Cause:** Missing ZIP magic-byte (`PK\x03\x04`) signature check and empty-sheet filter.
- **Affected Files:** `src/engine/parser.ts`
- **Applied Fix:** Added ZIP magic-byte header validation for `.xlsx/.xlsm/.xlsb/.ods` and filtered worksheets to `rows.length > 0`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/ingestion_and_exports.test.ts`)

---

### BUG-007 — Client Navigation, Theme Persistence, Data Sort, Destructive Clean Prompt, Admin Search & Coupon UX Defects
- **Module:** Frontend Components & Router (`src/App.tsx`, `OverviewView.tsx`, `DataGridView.tsx`, `AdminDashboard.tsx`, `FolioAiView.tsx`, `AiDashboardBuilder.tsx`, `Pricing.tsx`, `api/router.ts`)
- **Affected Feature:** Direct URL Routing / 404 / Back-Forward, Theme Persistence, Data Cleaning Safety, Date Sorting, Admin Search, AI Dashboards, Coupon Validation
- **Severity / Priority:** Medium / P2 — Medium
- **Consolidated Defects Resolved:**
  - `src/App.tsx`: Added URL path synchronization (`/pricing`, `/ai`, `/login`, `/signup`, `/account`, `/admin`, `/privacy`, `/terms`, etc.), `popstate` browser Back/Forward handling, `/404` error page, and `localStorage` `folio_theme` persistence.
  - `src/components/OverviewView.tsx`: Added inline confirmation prompt before destructive auto-clean execution.
  - `src/components/DataGridView.tsx`: Changed Date column sorting from lexicographical string comparison to timestamp chronological comparison.
  - `src/components/AdminDashboard.tsx`: Added live user search input filtering user table by email/name/ID.
  - `src/components/FolioAiView.tsx` & `src/components/AiDashboardBuilder.tsx`: Synced draft dashboard state on prop updates and added Delete button for saved dashboards.
  - `src/components/Pricing.tsx` & `api/router.ts`: Added universal `/api/billing/validate-coupon` plan-agnostic validation flow.
  - Removed obsolete dead file `src/components/LegalModal.tsx` referencing outdated prices (`₹1,499` / `₹6,499`).
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/frontend_interactions.test.ts`, `testing/client_integration.test.ts`, `testing/browser_audit.mjs` Chrome & Edge)

---

### BUG-008 — Same-Origin CORS Rejection on Custom Local/Preview Ports
- **Module:** HTTP CORS Security (`api/security.ts`)
- **Affected Feature:** Browser API Requests on Non-Default Ports (`http://127.0.0.1:<port>`, preview URLs)
- **Severity / Priority:** High / P1 — High
- **Steps to Reproduce:** Serve production build via `node server.mjs` on an ephemeral port (e.g., `55316`) and submit `POST /api/auth/signup` from Google Chrome.
- **Expected Result:** Same-origin request (`Origin` matching request `Host` header `http(s)://${host}`) passes CORS verification; cross-origin untrusted domains continue returning HTTP `403`.
- **Actual Result (Before Fix):** `applyCorsHeaders` only trusted `localhost:5173`, `localhost:4173`, or `ALLOWED_ORIGINS`, blocking real browser calls to same-origin deployments with `403`.
- **Root Cause:** CORS allowlist did not derive exact same-origin `http(s)://${req.headers.host}` match.
- **Affected Files:** `api/security.ts`
- **Applied Fix:** Permitted exact same-origin match (`origin === http://${host}` or `https://${host}`) while retaining strict 403 block on mismatched origins.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`testing/api_and_security_matrix.test.ts` + Chrome & Edge E2E)

---

### BUG-009 — 250,000-Row Profiling & Parsing Latency Bottleneck
- **Module:** Parser & Profiler Engine (`src/engine/parser.ts`, `src/engine/profiler.ts`)
- **Affected Feature:** Large Dataset Ingestion (Business 250k rows)
- **Severity / Priority:** High / P1 — High
- **Steps to Reproduce:** Parse and profile a 250,000-row dataset (`testing/scaling_perf.test.ts`).
- **Expected Result:** Sub-10-second uninstrumented parse + profile in browser/Node without blocking event loop excessively.
- **Actual Result (Before Fix):** Profiling called `toLocaleDateString()` up to 250k times in `bucketDate` and `parser.ts` executed ~1.5M `Object.defineProperty` calls during row object creation.
- **Root Cause:** Per-row `Intl` formatter allocation and `Object.defineProperty` overhead in hot loops.
- **Affected Files:** `src/engine/profiler.ts`, `src/engine/parser.ts`
- **Applied Fix:** Replaced `bucketDate` with static `MONTH_SHORT` array + numeric year/month bucket arithmetic, and validated safe column keys once per dataset header before direct property assignment.
- **Fix / Retest / Regression Status:** FIXED / PASSED (Uninstrumented 250k-row test suite completes in `7.92s` total; see `QA/PERFORMANCE_REPORT.md`)

---

### BUG-010 — Orphaned Optimistic Chat Bubble & Missing Retry Button on AI Network Failure
- **Module:** Folio AI Chat UI (`src/components/FolioAiView.tsx`)
- **Affected Feature:** Network Failure Recovery (Phase 22 / Journey 6)
- **Severity / Priority:** Medium / P2 — Medium
- **Steps to Reproduce:** Abort `/api/ai/plan` in browser DevTools / Playwright route interception after submitting a prompt, then restore network.
- **Expected Result:** Failed prompt does not leave an orphan sent user message; user receives error alert with a Retry action restoring prompt/re-sending cleanly.
- **Actual Result (Before Fix):** Optimistic user message stayed stuck in message list and `.error-banner` had no Retry button.
- **Root Cause:** Error catch branch retained optimistic UI state without rollback or retry handler.
- **Affected Files:** `src/components/FolioAiView.tsx`
- **Applied Fix:** Removed failed optimistic bubble on error, preserved prompt draft, and rendered a working **Retry** button inside `.error-banner`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (Verified live in Chrome `testing/browser_audit.mjs` J1+J6)

---

### BUG-011 — WCAG 2.2 AA Color Contrast Violations & Undersized Password Toggle Button
- **Module:** Design System Stylesheet (`src/index.css`)
- **Affected Feature:** WCAG 2.2 AA Accessibility (`color-contrast`, `target-size`)
- **Severity / Priority:** Medium / P2 — Medium
- **Steps to Reproduce:** Run `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag22aa`) across Landing, Pricing, Login, Signup, FolioAI, and OverviewDashboard.
- **Expected Result:** `0` WCAG 2.2 AA violations.
- **Actual Result (Before Fix):** `--ink-muted: #7f7b72` and lighter status text tokens failed 4.5:1 contrast ratio on light paper backgrounds; `.password-toggle` fell below 24×24px minimum target size.
- **Root Cause:** Low-contrast muted ink palette tokens and compact icon button padding.
- **Affected Files:** `src/index.css`
- **Applied Fix:** Darkened text tokens (`--ink-muted: #5c5850`, `--ink-secondary: #4a4741`, `--positive: #185c42`, `--warning: #8c4706`, `--danger: #9e1f1f`) and increased `.password-toggle` to `min-width: 28px; min-height: 28px`.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`0` axe violations across all 6 tested views in `QA/browser-audit-results.json`)

---

### BUG-012 — Horizontal Overflow on `320×568` (`mobile-320`) Landing & Pricing Pages
- **Module:** Responsive Styles (`src/index.css`, `src/components/Pricing.tsx`)
- **Affected Feature:** Small Mobile Viewport Layout (`320px`)
- **Severity / Priority:** Medium / P2 — Medium
- **Steps to Reproduce:** Resize Chrome viewport to `320×568` and load Landing and Pricing pages.
- **Expected Result:** `scrollWidth === innerWidth` (`overflowPx: 0`).
- **Actual Result (Before Fix):** Pricing had `32px` horizontal overflow from fixed-width coupon row (`promoCode` input) and non-wrapping flex containers.
- **Root Cause:** Missing mobile breakpoint wrapping and `min-width: 0` on flex items below `720px`.
- **Affected Files:** `src/index.css`, `src/components/Pricing.tsx`
- **Applied Fix:** Added `@media (max-width: 720px)` flex wrapping rules and responsive width styling on Pricing coupon bar.
- **Fix / Retest / Regression Status:** FIXED / PASSED (`overflowPx: 0` on Landing and Pricing at `320×568`)

---

### BUG-013 — Minor 3px Horizontal Subpixel Overflow on `320×568` Folio AI View *(OPEN)*
- **Module:** Folio AI Layout CSS (`src/index.css` / `FolioAiView.tsx`)
- **Affected Feature:** Ultra-Narrow `320px` Mobile Viewport on Folio AI Workspace
- **Severity / Priority:** Low / P3 — Low
- **Test Environment:** Google Chrome at `320×568` (`testing/browser_audit.mjs`)
- **Expected Result:** `scrollWidth === 320` (`overflowPx: 0`) across all viewports including `320×568`.
- **Actual Result:** `QA/browser-audit-results.json` records `scrollWidth: 323, innerWidth: 320, overflowPx: 3` on `mobile-320` for `page: "ai"`. (`mobile-360` and all larger viewports `360px`–`2560px` have `overflowPx: 0`.)
- **Root Cause:** Minor element minimum width/padding inside AI header/composer bar slightly exceeding `320px` inner width by `3px`.
- **Proposed Fix:** Apply `min-width: 0; overflow-x: hidden;` or tighten mobile horizontal padding by `4px` under `@media (max-width: 360px)` for `.ai-shell`.
- **Fix Status:** OPEN (Documented; non-blocking cosmetic issue at legacy `320px` width).

---

### BUG-014 — `testing/client_integration.test.ts` Leaked Production `.env` Supabase Auth & Vitest Worker Pool OOM on Windows
- **Module:** Test Harness & Client Auth SDK (`src/lib/supabase.ts`, `vitest.config.ts`, `testing/setup.ts`, `testing/browser_audit.mjs`)
- **Severity / Priority:** High / P1 — High
- **Root Cause:** Configuring real `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env` caused Vite/Vitest to initialize the cloud Supabase client inside `testing/client_integration.test.ts`, sending test signup `sdk.user@example.com` to production Supabase (failing at `src/lib/supabase.ts:583`). Additionally, Supabase obfuscates duplicate-email signups with `identities: []` and `session: null`, and Vitest default parallel worker threads hit semi-space OOM on Windows.
- **Applied Fix:** Added `vitest.config.ts` (`fileParallelism: false`, env isolation) + `testing/setup.ts`, isolated `testing/browser_audit.mjs`, handled obfuscated `identities: []` duplicates in `src/lib/supabase.ts`, and added deterministic mocked Supabase Auth regression tests.
- **Fix / Retest Status:** FIXED / PASSED (`testing/client_integration.test.ts`, `testing/production_persistence_regression.test.ts`)

---

### BUG-015 — `store.isPaymentIdUsed()` Blocked `authorized` Sandbox Orders From Verification on Supabase
- **Module:** Payment Persistence (`api/store.ts`)
- **Severity / Priority:** Critical / P0 — Immediate
- **Root Cause:** `markOrderAuthorized()` wrote `payment_id` into `folio_payment_orders` with `status = 'authorized'`. `isPaymentIdUsed()` then queried `folio_payment_orders` by `payment_id` without filtering `status IN ('paid', 'refunded')`, causing `/api/billing/verify` to reject legitimate authorized sandbox orders with HTTP `409`.
- **Applied Fix:** Scoped `isPaymentIdUsed()` to `.in('status', ['paid', 'refunded'])` and moved payment finalization to atomic `folio_mark_order_paid_atomic` RPC.
- **Fix / Retest Status:** FIXED / PASSED (`testing/production_persistence_regression.test.ts`)

---

### BUG-016 — Partial In-Memory Persistence & Silent Database Write Swallowing in `api/store.ts` & `api/ai/aiStore.ts`
- **Module:** Backend Persistence (`api/store.ts`, `api/ai/aiStore.ts`, `api/router.ts`, `api/db.ts`, `supabase/migrations/004_production_persistence.sql`)
- **Severity / Priority:** High / P1 — High
- **Root Cause:** `usage_tracking`, `promo_offers`, `promo_codes`, `oneTimePdfCredits`, `organizations`, `team_members`, `enterprise_enquiries`, `invoices` reads, and all 8 `folio_ai_*` / `folio_saved_*` tables lived only in process-local Maps, and several DB writes used `.then(() => {}, () => {})`.
- **Applied Fix:** Wired all 20 tables to Supabase with strict `assertDbSuccess`/`assertDbRow` error propagation (HTTP `503`, no silent fallback), added additive migration `004` with atomic `SECURITY DEFINER` RPCs, and verified full cold-start & concurrency survival.
- **Fix / Retest Status:** FIXED / PASSED (`testing/production_persistence_regression.test.ts`)

---

### BUG-017 — `xlsx@0.18.5` High Advisories & Monolithic `1.17 MB` Entry JS Bundle
- **Module:** Dependencies & Frontend Bundling (`package.json`, `src/engine/parser.ts`, `src/App.tsx`, `vite.config.ts`)
- **Severity / Priority:** Medium / P2 — Medium
- **Root Cause:** `xlsx@0.18.5` carried 2 High advisories (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`) and was eagerly bundled into a single `1,168.15 kB` JS chunk along with all routes and PDF/AI components.
- **Applied Fix:** Replaced `xlsx@0.18.5` with Apache-2.0 SheetJS CE `xlsx@0.20.3` (0 prod vulnerabilities) and added dynamic `import('xlsx')`, dynamic `exportExcel`/`exportPdf`, `React.lazy` route/view splitting, and `manualChunks` vendor separation, shrinking entry JS to `103.60 kB` (`33.33 kB` gzip).
- **Fix / Retest Status:** FIXED / PASSED (`npm run build`, `npm audit --omit=dev`, `testing/production_persistence_regression.test.ts`)
