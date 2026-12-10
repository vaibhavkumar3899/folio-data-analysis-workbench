# FOLIO AI — COMPLETE FEATURE INVENTORY (SOURCE-OF-TRUTH AUDIT)

Audited directly against every file in `src/`, `api/`, `supabase/`, `server.mjs`, `vercel.json`, and `vite.config.ts`.

## 1. Module & File Inventory

### Backend (`api/`)
- `api/index.ts` — Vercel Serverless entrypoint delegating to `handleApiRequest` with 404 fallback.
- `api/router.ts` — Central HTTP router (`/api/*`), CORS, CSRF enforcement, global/per-endpoint rate limiting, RBAC gating, Billing/Razorpay orders/verify/webhooks, Teams, Enterprise enquiries, Folio AI endpoints, and Admin APIs (29 route handlers).
- `api/security.ts` — HMAC-SHA256 tokens, `scrypt` password hashing with timing-safe verify, CSRF double-submit cookies, CSP & HTTP security headers, `SlidingWindowLimiter`, prototype-pollution-safe JSON parser (`64 KB` body cap), email/name sanitizers.
- `api/plans.ts` — Authoritative server-side plan definitions (`free`, `student`, `pro`, `business`, `enterprise`), 6 add-on `DEFAULT_SERVICES`, 6 launch `DEFAULT_PROMO_OFFERS`, and 2 launch `DEFAULT_PROMO_COUPONS` (`STUDENT49`, `PRO199`).
- `api/store.ts` — Hybrid storage engine (in-memory maps + partial Supabase Postgres persistence for `folio_profiles`, `folio_subscriptions`, `folio_payment_orders`, `folio_invoices`, `folio_audit_logs`), expiry reconciliation, MRR/ARR/revenue analytics.
- `api/ai/providers.ts` — Multi-provider LLM integration layer (`gemini`, `openai`, `claude`, `ollama`, `deterministic-local`), prompt-injection detector, `ALLOWED_AI_TOOLS` allowlist, token/cost estimation (`INR`), deterministic fallback planner & explainer.
- `api/ai/aiStore.ts` — AI configuration, per-plan monthly query limits (`5`, `50`, `200`, `750`, `2500`), monthly/daily usage tracking, spending cap check, isolated user conversations/messages, saved dashboards/reports, AI admin metrics.

### Frontend (`src/`)
- `src/App.tsx` — Application state shell, top navigation bar, page view switching (`workbench`, `ai`, `login`, `signup`, `pricing`, `account`, `admin`), analysis tabs (`overview`, `explore`, `columns`, `table`), theme toggle (`light`/`dark`), file upload/plan boundary checks, export triggers, UpgradeModal, SupportAndLegalView.
- `src/lib/supabase.ts` — Typed `apiFetch` client with automatic CSRF token injection, optional Supabase PKCE browser auth, typed wrappers for auth, billing, teams, enquiries, AI, admin, and HTML invoice generation (`downloadInvoiceReceipt`).
- `src/engine/parser.ts` — Browser-local file parser (`xlsx`, `xls`, `xlsm`, `xlsb`, `ods`, `csv`, `tsv`, `txt`, `json`, `jsonl`, `ndjson`), offset header detection, nested JSON flattening (depth cap 10), prototype-pollution protection.
- `src/engine/profiler.ts` — Semantic type inference (`numeric`, `currency`, `percentage`, `date`, `categorical`, `boolean`, `identifier`, `text`), mean/median/Q1/Q3/IQR/sample stdDev/skewness, Tukey IQR + Z-score outlier detection, Sturges histogram bins, Pearson correlation matrix, time-series aggregation, data hygiene audit.
- `src/engine/insights.ts` — Automated insight generator (trend, correlation, concentration/Pareto, anomaly, skewness, data quality).
- `src/engine/cleaning.ts` — Auto-cleaning engine (exact duplicate removal, multi-space trim/collapse, `N/A`/`NA`/`null`/empty normalization, constant-column drop).
- `src/engine/query.ts` — Rule-based local natural language query engine (correlations, numeric comparisons `> < >= <= =`, `by`/`per` grouping with `top N`/`bottom N`, single-column aggregates, outlier listing).
- `src/engine/forecasting.ts` — OLS linear trend projection with prediction bands for Business `OverviewView`.
- `src/engine/predictive.ts` — Predictive ML engine (`runPredictiveForecast` OLS + Holt-style damped exponential blend with `R²`, `MAE`, `RMSE`, `MAPE`, 95% confidence interval; `runRegressionAnalysis`; `detectStatisticalAnomalies`).
- `src/engine/templates.ts` — 5 dashboard templates (`general`, `educational`, `sales`, `inventory`, `marketing`).
- `src/engine/entitlements.ts` — Client-side plan catalog (`PLAN_CATALOG`), feature flags, annual savings math.
- `src/engine/aiTools.ts` — 17 validated browser-local AI analytical tools + `buildSafeSchemaSummary` privacy sanitizer + `sanitizeUntrustedDatasetText`.
- `src/engine/aiAgent.ts` — Agent orchestration (`runFolioAiTurn`).
- `src/engine/exportReport.ts` — Formula-safe CSV export (`CWE-1236`), Markdown brief generator, path-traversal-safe filenames.
- `src/engine/exportPdf.ts` — Pure Type-1 PDF 1.4 generator with branding modes (`standard`, `watermark-free`, `company-branded`).
- `src/engine/exportExcel.ts` — Multi-sheet `.xlsx` report workbook generator with formula neutralization.
- `src/engine/history.ts` — Per-user browser `localStorage` saved snapshot CRUD.
- `src/engine/formatters.ts` — Compact number, currency, percentage, bytes, and date display formatters.
- `src/engine/sampleData.ts` — Two built-in synthetic sample datasets (`retail-orders` CSV 36 rows, `saas-metrics` JSON 18 rows).
- `src/components/`: `LandingView`, `OverviewView`, `ExploreView`, `ColumnsView`, `DataGridView`, `Charts`, `FolioAiView`, `AiDashboardBuilder`, `Login`, `Signup`, `Pricing`, `AccountDashboard`, `AdminDashboard`, `SupportAndLegalView`, `UpgradeModal`, `LegalModal` (DEAD/STALE — flagged).

### Database (`supabase/`)
- `supabase/schema.sql`, `supabase/migrations/002_saas_subscriptions.sql`, `supabase/migrations/003_folio_ai.sql` — 20 PostgreSQL tables with RLS enabled on all tables and `auth.uid()` SELECT policies on user-owned tables.

---

## 2. Prompt-vs-Codebase Honesty Matrix (`NOT IMPLEMENTED` / Partial Features)

| Feature Mentioned in Audit Prompt | Implementation Status | Source Evidence / Reality |
|---|---|---|
| Core Workbench, Ingestion, Profiling, Cleaning, Charts, Exports, Pricing, Razorpay Sandbox/Verify/Webhook, Admin, Folio AI (17 tools), Predictive OLS/Reg | **IMPLEMENTED** | Inspected across `src/` & `api/` |
| Password Forgot / Reset / Change Password (Local Mode) | **NOT IMPLEMENTED** | Only possible externally if Supabase Auth is configured; no UI or `/api/auth/*` reset route exists |
| Email Verification Enforcement (Local Mode) | **NOT IMPLEMENTED** | `signupWithCredentials` supports Supabase `requiresEmailVerification`; local `/api/auth/signup` logs in immediately |
| Pie, Doughnut, Box Plot, Heatmap (generic), Bubble charts | **NOT IMPLEMENTED** | `Charts.tsx` implements 5 chart components: `LineTrendChart`, `HorizontalBarChart`, `HistogramChart`, `ScatterPlotChart`, `CorrelationMatrix` |
| Data Cleaning: Undo/Redo, Mean/Median/Mode imputation, Column rename/delete, Normalization, Encoding | **NOT IMPLEMENTED** | Only one-pass `applyAutoCleaning` (dedupe, trim whitespace, drop constant cols, null markers) exists |
| Statistics: Explicit Variance field, Mode, Kurtosis, Covariance, Pivot tables, Arbitrary percentiles | **NOT IMPLEMENTED** | Computes sum, mean, median, min, max, Q1, Q3, IQR, sample stdDev (`n-1`), population skewness (`(m3/n)/s^3`), Pearson `r` |
| True Server-Sent token streaming from LLM provider | **PARTIAL** | `/api/ai/plan` & `/api/ai/complete` support SSE `stream: true` synthetic chunking; frontend `aiAgent.ts` currently uses JSON POST (`requestAiPlan` / `completeAiTurn`) rather than streaming `EventSource` |
| Persistent PostgreSQL Storage across restarts for Usage, Orgs, Teams, Promos, Enquiries, AI tables | **PARTIAL (IN-MEMORY ONLY FOR SEVERAL TABLES)** | `folio_profiles`, `folio_subscriptions`, `folio_payment_orders`, `folio_invoices`, `folio_audit_logs` sync to Supabase Admin when configured; `usage`, `orgs`, `teamMembers`, `enquiries`, `promoOffers`, `promoCoupons`, `oneTimePdfCredits`, and all `aiStore` maps remain in-memory only |
| Direct URL routing (`/pricing`, `/ai`, `/login`, etc.), Back/Forward navigation, 404 Page | **MISSING -> PLANNED FIX** | `App.tsx` currently uses internal `useState('workbench')` without syncing URL or 404 route |

---

## 3. Preliminary Code-Audit Bugs Discovered in Phase 1

1. **BUG-001 (Critical/High Security — AI Quota Bypass):** `POST /api/ai/complete` (`api/router.ts:1347`) does not call `aiStore.checkCanRunQuery()`, letting any user bypass the 5/50/200/750 monthly query limit by calling `/api/ai/complete` directly. Also throws unhandled 500 on cross-user `conversationId` and fails to filter `toolResults[].tool` against `ALLOWED_AI_TOOLS`.
2. **BUG-002 (High Security — Privilege Leak):** `DELETE /api/team/members/:id` (`api/router.ts:1118`) does not verify `user.plan === 'business' || user.plan === 'enterprise'`, creating an organization for Free/Student/Pro users.
3. **BUG-003 (High Functional — Row Limit Truncation & Sheet-Switch Bypass):** `src/engine/parser.ts` ignores `options.maxRows` and hardcodes `MAX_ROWS_PER_SHEET = 100_000`, silently truncating Business (250k) & Enterprise (500k) datasets. Also `App.tsx:handleSheetSwitch` skips `sheet.rows.length > planLimits.maxRows` check.
4. **BUG-004 (High Billing — Webhook Missing Side Effects):** `POST /api/billing/webhook` (`api/router.ts:984`) omits `store.incrementCouponRedemption(paidOrder.promoCode)` and does not grant `oneTimePdfCredits` on `serviceId === 'premium-pdf'`.
5. **BUG-005 (Medium Functional — Coupon Validation & Destructive Clean UX):**
   - `Pricing.tsx:handleApplyCoupon` validates coupons only against `'pro'` or `'student'`, breaking Business/universal admin coupons.
   - `OverviewView.tsx` triggers destructive `onAutoClean()` without confirmation dialog, whereas `FolioAiView` requires confirmation.
   - `AiDashboardBuilder.tsx` doesn't sync `draft` state when `dashboard` prop changes and `FolioAiView` lacks Saved Dashboard Delete button.
   - `DataGridView.tsx` sorts Date columns lexicographically instead of chronologically when dates use `MM/DD/YYYY`.
   - `src/components/LegalModal.tsx` is dead code containing stale `₹1,499` / `₹6,499` pricing.
6. **BUG-006 (Medium Navigation/UX — Missing URL Sync & 404 Route):** `src/App.tsx` does not sync `window.location.pathname` or handle `popstate`, breaking direct URL navigation, browser Back/Forward buttons, and unknown-route 404 handling.
