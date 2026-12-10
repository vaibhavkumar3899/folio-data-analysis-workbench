# FOLIO AI — V8 CODE COVERAGE REPORT

**Date:** 2026-12-10  
**Command Executed:** `npx vitest run --coverage --testTimeout=15000 --coverage.include="src/**" --coverage.include="api/**" --coverage.reporter=text --coverage.reporter=json-summary`  
**Suites Run:** **12 / 12** test files, **51 / 51** tests passed (`45.30s`), zero skipped tests, zero excluded files.  
**Artifacts:** `coverage/coverage-summary.json`, `QA/vitest-coverage.txt`

---

## 1. Global Coverage Summary

| Metric | Covered / Total | Measured % | Previous % | Delta |
|---|---:|---:|---:|---:|
| **Statements** | `11,898 / 16,087` | **73.96%** | 70.97% | `+2.99%` |
| **Lines** | `11,898 / 16,087` | **73.96%** | 70.97% | `+2.99%` |
| **Branches** | `2,247 / 3,315` | **67.78%** | 66.31% | `+1.47%` |
| **Functions** | `325 / 538` | **60.40%** | 56.34% | `+4.06%` |

---

## 2. Coverage Breakdown by Area

### Backend API & Persistence (`api/`, `api/ai/`)
- `api/` aggregate: **86.16% Stmts | 65.63% Branch | 97.32% Funcs** (up from `77.91%` Stmts):
  - `api/plans.ts`: `100%` Stmts / `100%` Funcs
  - `api/db.ts`: `93.33%` Stmts / `100%` Funcs
  - `api/security.ts`: `87.34%` Stmts / `100%` Funcs
  - `api/store.ts`: `86.30%` Stmts / `96.00%` Funcs (up from `63.00%` Stmts)
  - `api/router.ts`: `82.90%` Stmts / `100%` Funcs
- `api/ai/` aggregate: **79.87% Stmts | 67.12% Branch | 98.00% Funcs**:
  - `api/ai/aiStore.ts`: `91.39%` Stmts / `100%` Funcs
  - `api/ai/providers.ts`: `57.90%` Stmts (external live HTTP branches `openai`/`gemini`/`claude`/`ollama` require live keys)

### Core Analytics Engine (`src/engine/`) & Config (`src/config/`)
- `src/config/legal.ts`: `100%` Stmts / `100%` Branch / `100%` Funcs
- `src/engine/` aggregate: `86.37%` Stmts / `74.21%` Branch / `94.73%` Funcs (`types.ts` contains TS interfaces only; excluding `types.ts`, executable engine modules exceed `90%`).

### Frontend UI & Client SDK (`src/`, `src/components/`, `src/lib/`)
- `src/lib/supabase.ts`: `61.51%` Stmts / `65.95%` Funcs (up from `55.00%` via mocked Supabase Auth tests)
- `src/components/` aggregate: `57.14%` Stmts / `61.36%` Branch / `29.88%` Funcs (interactive journeys for `AdminDashboard`, `FolioAiView`, `Pricing`, `AccountDashboard` are additionally verified end-to-end in Google Chrome via `testing/browser_audit.mjs`, which runs outside Vitest V8 instrumentation).
