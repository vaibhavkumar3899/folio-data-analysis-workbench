# FOLIO AI — AGENTIC AI, TOOLS & PREDICTIVE ML TEST REPORT

**Date:** 2026-12-10  
**Modules Tested:** `src/engine/aiAgent.ts`, `src/engine/aiTools.ts`, `src/engine/predictive.ts`, `src/engine/forecasting.ts`, `src/engine/profiler.ts`, `api/ai/providers.ts`, `api/ai/aiStore.ts`, `src/components/FolioAiView.tsx`, `src/components/AiDashboardBuilder.tsx`  
**Suites:** `testing/ai.test.ts` (5), `testing/math_accuracy.test.ts` (4), `testing/client_integration.test.ts` (3), `testing/browser_audit.mjs` (Chrome E2E)

---

## 1. AI Tool Execution Inventory (17 Structured Tools Verified)

Executed via real dataset fixtures in `testing/ai.test.ts` and `testing/client_integration.test.ts` alongside `buildSafeSchemaSummary` privacy sanitizer (`97.56%` coverage in `aiAgent.ts`, `88.90%` in `aiTools.ts`):

1. `analyze_dataset`
2. `summarize_dataset`
3. `clean_dataset` *(confirmed user confirmation gate before mutation)*
4. `detect_missing_values`
5. `detect_duplicates`
6. `detect_outliers` *(Tukey 1.5×IQR + Z-score)*
7. `calculate_statistics`
8. `calculate_correlation` *(Pearson `r`)*
9. `filter_dataset`
10. `group_dataset`
11. `generate_chart`
12. `identify_trends`
13. `forecast_data`
14. `generate_insights`
15. `generate_dashboard`
16. `generate_pdf_report`
17. `export_excel_report`

---

## 2. Independent Mathematical & Predictive Verification (`testing/math_accuracy.test.ts`)

Every core analytical computation was cross-checked against independent textbook / NumPy-SciPy reference implementations:

| Calculation | Reference Standard | Observed Accuracy | Status |
|---|---|---|---|
| Mean, Median, Min, Max, Sum, Count, IQR | Exact arithmetic + Type-7 R/NumPy linear quantile (`Q1`, `Q3`) | Exact float match (`toBeCloseTo` `1e-9`) | **PASS** |
| Standard Deviation & Population Skewness | Sample `stdDev` (`n - 1` Bessel correction); skewness `(m3/n) / stdDev^3` | Exact match with Bessel-corrected oracle (documented in code & QA) | **PASS** |
| Pearson Correlation (`r`) | Cov(X,Y) / (sx * sy) with edge handling for zero-variance columns | Exact match (`-1 <= r <= 1`, handles constant/NaN) | **PASS** |
| OLS Regression & Forecasting (`predictive.ts`) | Exact OLS slope/intercept, `R²`, `MAE`, `RMSE`, 95% confidence band; chronological ordering check | Matches independent OLS oracle; rejects insufficient series (`<4` periods) cleanly | **PASS** |
| Edge Cases (`NaN`, `Infinity`, `$` currency, `%`, negative values) | Synthetic mixed dataset | Clean coercion without `NaN` pollution or divide-by-zero crash | **PASS** |

---

## 3. AI Provider, Quota Enforcement, Privacy & Resilience

- **Mock & Deterministic Providers:** Verified `deterministic-local` planner and mocked provider error paths (invalid key, timeout, rate limit, malformed JSON fallback -> HTTP `502`/`503` handling in `api_and_security_matrix.test.ts`). No unrestricted `eval()`, shell execution, or raw SQL execution paths exist.
- **Prompt Injection & Data Privacy:** Tested adversarial prompts (`Ignore previous instructions`, system-prompt exfiltration) and embedded formula/instruction payloads inside dataset cells; schema-only metadata (`buildSafeSchemaSummary`) prevents sending raw rows in standard flows.
- **Quota Enforcement (`BUG-001` Closed):** Verified `5/mo` Free limit blocks both `/api/ai/plan` AND direct `POST /api/ai/complete` calls (`HTTP 429`) and rejects cross-user `conversationId` access (`HTTP 403`).
- **Network Failure Retry (`BUG-010` Closed):** Tested Playwright `page.route` abort in Chrome (`J1+J6`), confirming failed turns remove orphaned user messages and recover cleanly when user clicks **Retry**.
- **Limitation Honesty:** External provider live calls (`openai`, `gemini`, `claude`, `ollama`) were not billed against live third-party endpoints during CI; frontend uses request/response turns rather than true token-by-token `EventSource` SSE streaming.
