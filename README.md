# Folio | Data Analysis Workbench & Folio AI
![CI Status](https://github.com/vaibhavkumar3899/folio-data-analysis-workbench/actions/workflows/ci.yml/badge.svg)

A privacy-focused, security-hardened SaaS data analytics platform powered by **Folio AI** — an agentic tool-calling data analyst integrated with client-side browser processing, subscription governance, and Razorpay billing.

## Folio AI Architecture

```
User Question (Chat / Sidebar / Dashboard Builder)
   │
   ▼
[Browser Privacy Boundary: buildSafeSchemaSummary()]
   │  (Extracts schema + aggregate stats ONLY; never sends raw rows)
   ▼
POST /api/ai/plan  ──► Rate Limit + Quota Check + Prompt-Injection Guard
   │                      │
   │                      ▼
   │               [LLM Provider Layer: Gemini / OpenAI / Claude / Ollama / Local]
   │                      │ Returns validated allowlisted tool plan
   ▼                      ▼
[Browser Tool Execution: 17 Verified Analytical Tools (src/engine/aiTools.ts)]
   │  analyze_dataset, clean_dataset (user confirmation), detect_outliers,
   │  forecast_data (OLS + R²/RMSE/95% CI), generate_dashboard, PDF/Excel exports
   ▼
POST /api/ai/complete ──► Verified Metrics Synthesis + Token/Cost Metering + Audit Log
```

## Key Features

- **100% Client-Side Dataset Engine:** Excel (`.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.ods`), CSV, TSV, and JSON/JSONL files are parsed, cleaned, profiled, and charted locally inside the browser.
- **Folio AI Agent ([FolioAiView.tsx](src/components/FolioAiView.tsx), [aiAgent.ts](src/engine/aiAgent.ts), [aiTools.ts](src/engine/aiTools.ts)):**
  - Dedicated AI workspace + collapsible AI assistant sidebar
  - 17 validated analytical tools with zero unrestricted code/shell/SQL execution
  - Confirmation gate before modifying datasets (`clean_dataset`)
  - Interactive **AI Dashboard Builder** ([AiDashboardBuilder.tsx](src/components/AiDashboardBuilder.tsx)) with title editing, widget reordering, saving, and Markdown export
  - Predictive analytics ([predictive.ts](src/engine/predictive.ts)) with OLS + damped exponential forecasting, `R²`, `RMSE`, `MAE`, `MAPE`, and 95% confidence intervals (refuses to fabricate predictions on insufficient data)
  - Provider-independent LLM layer ([api/ai/providers.ts](api/ai/providers.ts)): Google Gemini, OpenAI, Anthropic Claude, Ollama (local), or zero-cost Deterministic Local fallback
  - Explicit external AI consent toggle + prompt-injection defense
- **SaaS Plans & AI Quotas:**
  - **Free (`₹0` / `$0`):** 10 MB, 25k rows, 3 PDF/mo, **5 AI queries/mo**
  - **Student (`₹99/mo` or `₹999/yr` | `$2/mo`):** 25 MB, 50k rows, 30 PDF/mo, **50 AI queries/mo**
  - **Analyst Pro (`₹299/mo` or `₹2,999/yr` | `$5/mo`):** 50 MB, 100k rows, unlimited fair-use watermark-free PDFs, 7-day free trial (no auto-charge), Excel export, **200 AI queries/mo**
  - **Business (`₹999/mo` or `₹9,999/yr` | `$15/mo`):** 100 MB, 250k rows, 5 team seats, company-branded PDFs, **750 AI queries/mo**
  - **Enterprise (Starting `₹2,499/mo`):** Custom quotas, white-label, Contact Sales enquiry workflow

## AI Provider Configuration

1. Copy `.env.example` to `.env.local` (or set variables in Vercel Project Settings).
2. Choose your default provider (`gemini`, `openai`, `claude`, `ollama`, or `deterministic-local`):
   ```env
   AI_PROVIDER=gemini
   AI_MODEL=gemini-2.5-flash
   GEMINI_API_KEY=your_server_only_key
   AI_MONTHLY_SPENDING_LIMIT_INR=5000
   ```
3. Never prefix AI API keys with `VITE_`. All LLM requests execute strictly on the server (`/api/ai/*`).
4. Administrators can switch providers, models, monthly spending caps, and per-plan query limits live from **Admin Dashboard → Folio AI & Limits**.

## Local Setup & Commands

```bash
npm install
npm run dev      # Vite frontend + /api/* middleware
npm test         # Vitest unit, integration, security & AI test suites
npm run build    # TypeScript + API + Vite production build
npm start        # Production Node server on http://127.0.0.1:4173
```

## Database Migrations (Supabase)

Run in **Supabase Dashboard → SQL Editor** in order (or run [supabase/schema.sql](supabase/schema.sql) for a fresh setup):
1. [supabase/schema.sql](supabase/schema.sql) (base tables)
2. [supabase/migrations/002_saas_subscriptions.sql](supabase/migrations/002_saas_subscriptions.sql) (plans, subscriptions, invoices, usage, promos, orgs, enquiries)
3. [supabase/migrations/003_folio_ai.sql](supabase/migrations/003_folio_ai.sql) (AI conversations, messages, usage, tool executions, config, limits, saved dashboards & reports)

## Razorpay & Production Deployment (Vercel)

- Uses [vercel.json](vercel.json) and [api/index.ts](api/index.ts) with strict CSP, CSRF, `HttpOnly` cookies, and `HMAC-SHA256` payment/webhook verification.
- Keep Razorpay in **Test Mode** and `ENABLE_INTERNATIONAL_PAYMENTS=false` until KYC, legal policy review ([SupportAndLegalView.tsx](src/components/SupportAndLegalView.tsx)), and multi-currency merchant eligibility are completed.
