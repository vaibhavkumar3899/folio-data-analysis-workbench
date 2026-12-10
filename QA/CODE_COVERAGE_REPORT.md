# FOLIO AI — V8 CODE COVERAGE REPORT

**Date:** 2026-12-10  
**Command Executed:** `npx vitest run --coverage --testTimeout=15000 --coverage.include="src/**" --coverage.include="api/**" --coverage.reporter=text --coverage.reporter=json-summary`  
**Suites Run:** 11/11 test files, 47/47 tests passed (`29.21s`), zero skipped tests, no files excluded to inflate percentages.  
**Artifact:** `coverage/coverage-summary.json`

---

## 1. Global Coverage Summary vs. Prompt Targets

| Metric | Covered / Total | Measured % | Target % | Gap |
|---|---:|---:|---:|---|
| **Statements** | `10,197 / 14,368` | **70.97%** | 90.00% | `-19.03%` |
| **Lines** | `10,197 / 14,368` | **70.97%** | 90.00% | `-19.03%` |
| **Branches** | `1,943 / 2,930` | **66.31%** | 85.00% | `-18.69%` |
| **Functions** | `284 / 504` | **56.34%** | 90.00% | `-33.66%` |

---

## 2. Critical Business Logic vs. Uncovered Components (Honest Breakdown)

### Core Analytics Engine (`src/engine/`) — **Exceeds 90% Statement/Function Targets**
- `src/engine/` aggregate: **90.80% Stmts | 74.23% Branch | 96.05% Funcs | 90.80% Lines**
  - `forecasting.ts`: `100%` Stmts / `100%` Funcs
  - `sampleData.ts`: `100%` Stmts / `100%` Funcs
  - `exportReport.ts`: `98.70%` Stmts / `100%` Funcs
  - `cleaning.ts`: `98.30%` Stmts / `100%` Funcs
  - `aiAgent.ts`: `97.56%` Stmts / `100%` Funcs
  - `templates.ts`: `96.81%` Stmts / `100%` Funcs
  - `profiler.ts`: `96.06%` Stmts / `100%` Funcs
  - `entitlements.ts`: `95.68%` Stmts / `75.00%` Funcs
  - `history.ts`: `95.55%` Stmts / `100%` Funcs
  - `insights.ts`: `92.11%` Stmts / `100%` Funcs
  - `exportPdf.ts`: `90.82%` Stmts / `85.71%` Funcs
  - `parser.ts`: `90.02%` Stmts / `100%` Funcs

### Backend API & AI Store (`api/`)
- `api/` aggregate: **77.91% Stmts | 62.57% Branch | 90.52% Funcs** (`plans.ts` `100%`, `security.ts` `87.21%` Stmts / `100%` Funcs, `router.ts` `81.48%` Stmts / `100%` Funcs)
- `api/ai/` aggregate: **70.11% Stmts | 63.12% Branch | 91.66% Funcs** (`aiStore.ts` `88.62%` Stmts / `92%` Funcs)
- **Uncovered Backend Paths:** External Supabase REST persistence helpers inside `api/store.ts` (`63.00%` Stmts) and external third-party HTTP calls (`openai`, `gemini`, `claude`, `ollama`) inside `api/ai/providers.ts` (`57.90%` Stmts) because production external secrets were deliberately not active during local Vitest runs.

### Frontend UI Components (`src/`, `src/components/`, `src/lib/`)
- `src/components/` aggregate: **56.75% Stmts | 60.63% Branch | 30.68% Funcs**
  - Well-covered in JSDOM: `SupportAndLegalView.tsx` (`100%`), `UpgradeModal.tsx` (`100%`), `ColumnsView.tsx` (`97.59%`), `Login.tsx` (`92.24%`), `Signup.tsx` (`90.10%`), `LandingView.tsx` (`88.69%`), `DataGridView.tsx` (`82.50%`), `Charts.tsx` (`74.68%`), `AiDashboardBuilder.tsx` (`70.76%`), `OverviewView.tsx` (`70.09%`), `ExploreView.tsx` (`69.91%`).
  - **Lowest V8 Unit Coverage (Verified instead via real Playwright Chrome E2E in `browser_audit.mjs`):** `AdminDashboard.tsx` (`12.40%` V8), `FolioAiView.tsx` (`33.58%` V8), `Pricing.tsx` (`49.27%` V8), `App.tsx` (`51.04%` V8), `AccountDashboard.tsx` (`54.46%` V8), `supabase.ts` (`55.00%` V8). Because Playwright Chrome exercises a separate Vite build process, those real browser clicks are not counted inside Vitest's V8 instrumentation total.
