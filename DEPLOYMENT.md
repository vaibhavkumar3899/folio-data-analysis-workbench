# Folio Data Workbench & Folio AI — Production Deployment Guide

This guide covers exact Supabase database migration steps, environment variable configuration, Vercel serverless deployment, Razorpay test/live integration, and pre-launch legal/business requirements.

---

## 1. Prerequisites

- Node.js `22.x` (matches `.github/workflows/ci.yml`)
- A **Supabase** project (PostgreSQL + Supabase Auth)
- A **Vercel** project connected to your repository (or Vercel CLI)
- A **Razorpay** merchant account (Test Mode keys initially; Live Mode only after KYC approval)
- Optional LLM API key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) for external Folio AI planning/explanations (falls back cleanly to `deterministic-local` when unset)

---

## 2. Exact Supabase Migration Execution Order

> **Important:** Do **not** drop or recreate existing tables. All migrations are additive and idempotent.

Run the SQL scripts in your Supabase **SQL Editor** (or via Supabase CLI) in this exact order:

1. `supabase/schema.sql` — *(Already executed on existing 20-table setups)*
2. `supabase/migrations/002_saas_subscriptions.sql` — *(Skip if already included in `schema.sql`)*
3. `supabase/migrations/003_folio_ai.sql` — *(Already executed on existing Folio AI setups)*
4. `supabase/migrations/004_production_persistence.sql` — **Required new additive migration** (wrapped in `BEGIN`/`COMMIT`, preserves existing records & admin-configured limits) adding:
   - `folio_profiles.one_time_pdf_credits` (purchased ₹49 PDF credit persistence)
   - `folio_subscription_plans.pdf_fair_use_cap` & `ai_queries_per_month`
   - `folio_payment_orders.subtotal_paise`
   - `folio_ai_usage_records.daily_queries` (JSONB daily breakdown)
   - `folio_invoices` unique index on `order_id` + `folio_invoice_seq` sequence
   - Performance indexes across `folio_team_members`, `folio_enterprise_enquiries`, `folio_saved_dashboards`, `folio_saved_reports`, `folio_usage_tracking`, `folio_ai_usage_records`, and `folio_payment_orders`
   - Additional RLS `SELECT` policies on `folio_team_members` and `folio_ai_tool_executions`
   - Transaction-safe `SECURITY DEFINER` RPC functions (`folio_next_invoice_number`, `folio_add_pdf_credit`, `folio_consume_usage`, `folio_redeem_promo_coupon`, `folio_mark_order_paid_atomic`, `folio_finalize_paid_order`, `folio_record_ai_usage`, `folio_invite_team_member`) locked down to `service_role` only.

### Verification Query After Running Migration `004`

```sql
select table_name
from information_schema.tables
where table_schema = 'public' and table_name like 'folio_%'
order by table_name;
```

Confirm all **20** `folio_*` tables are present and RLS is enabled:

```sql
select tablename, rowsecurity
from pg_tables
where schemaname = 'public' and tablename like 'folio_%'
order by tablename;
```

---

## 3. Environment Variables (Vercel Project Settings)

Never commit `.env` or `.env.local` to GitHub, and **never** expose server secrets using the `VITE_` prefix.

### Server-Only Variables (`api/` Serverless Functions)

| Variable | Required | Notes |
|---|---|---|
| `SUPABASE_URL` | **Yes** | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | Server-only service role key (bypasses RLS strictly inside `api/`) |
| `AUTH_TOKEN_SECRET` | **Yes** | Random secret `>= 32` characters (`openssl rand -hex 32`) |
| `ALLOWED_ORIGINS` | Recommended | Comma-separated custom production domain(s) (Vercel `VERCEL_URL` & `VERCEL_PROJECT_PRODUCTION_URL` are auto-allowed) |
| `TRUST_PROXY` | Recommended | Set `true` behind Vercel / trusted reverse proxies (`VERCEL=1` already auto-enables `X-Forwarded-For` parsing) |
| `RAZORPAY_KEY_ID` | Test/Live | Use `rzp_test_...` for staging/testing; leave blank to use built-in Sandbox checkout |
| `RAZORPAY_KEY_SECRET` | Test/Live | Corresponding Razorpay secret key (server-only) |
| `RAZORPAY_WEBHOOK_SECRET` | Test/Live | Webhook secret configured in Razorpay Dashboard |
| `ENABLE_INTERNATIONAL_PAYMENTS` | Keep `false` | Keep `false` until Razorpay international USD settlement is approved |
| `AI_PROVIDER` | Optional | `gemini` \| `openai` \| `claude` \| `ollama` \| `deterministic-local` |
| `AI_MODEL` | Optional | e.g. `gemini-2.5-flash` |
| `AI_MONTHLY_SPENDING_LIMIT_INR` | Optional | Global monthly external AI spending cap in INR (default `5000`; `0` disables paid external AI spending while keeping zero-cost local analytics enabled) |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | Optional | External LLM provider key (server-only) |

### Public Browser Variables (`VITE_*` — Embedded at Build Time in Vercel)

> **Important:** Vite embeds `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` **when `npm run build` executes**, not lazily later unless updated before building. If you add or edit any `VITE_*` variable in Vercel Project Settings, you **must trigger a fresh Redeploy (with Build Cache unchecked)** so `dist/` picks it up. Set both variables across **Production** and **Preview** scopes. As an extra safeguard, `GET /api/auth/config` can also hydrate the browser client from runtime `VITE_SUPABASE_URL`/`SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`/`SUPABASE_ANON_KEY` (never `SUPABASE_SERVICE_ROLE_KEY`).

| Variable | Required | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | **Yes** | Same Supabase project URL (`https://<ref>.supabase.co`) |
| `VITE_SUPABASE_ANON_KEY` | **Yes** | Supabase public `anon` or `sb_publishable_...` key only (protected by RLS) |
| `VITE_LEGAL_ENTITY_NAME` | Before launch | Registered business / company legal name |
| `VITE_LEGAL_BUSINESS_ADDRESS` | Before launch | Registered office address |
| `VITE_SUPPORT_EMAIL` | Before launch | Customer support email |
| `VITE_BILLING_EMAIL` | Before launch | Billing & refund support email |
| `VITE_PRIVACY_EMAIL` | Before launch | Privacy / grievance officer email |
| `VITE_SALES_EMAIL` | Before launch | Enterprise & college licensing email |
| `VITE_SUPPORT_HOURS` | Before launch | e.g. `Mon-Fri, 10:00 AM - 6:00 PM IST` |
| `VITE_LEGAL_JURISDICTION` | Before launch | Governing law & courts jurisdiction |
| `VITE_LEGAL_GST_DISCLOSURE` | Before launch | GSTIN & tax-inclusive/exclusive pricing statement |
| `VITE_LEGAL_REFUND_POLICY` | Before launch | Refund window & custom service refund policy |
| `VITE_LEGAL_CANCELLATION_POLICY` | Before launch | Cancellation terms reviewed by counsel |
| `VITE_LEGAL_PRIVACY_NOTE` | Before launch | Retention periods & sub-processor list |
| `VITE_LEGAL_TERMS_NOTE` | Before launch | Liability & acceptable use review note |
| `VITE_LEGAL_EFFECTIVE_DATE` | Before launch | Effective date of legal policies |

---

## 4. Vercel Configuration & Deployment Steps

`vercel.json` is preconfigured for:
- **Build Command:** `npm run build` (`tsc -b && tsc -p tsconfig.api.json && vite build`)
- **Output Directory:** `dist`
- **API Routing:** `/api/(.*)` -> `/api/index` (Node.js ESM serverless handler via `api/index.ts`)
- **SPA Routing:** `/((?!api/).*)` -> `/index.html` (supports `/`, `/ai`, `/pricing`, `/account`, `/admin`, `/login`, `/signup`, `/privacy`, `/terms`, etc.)
- **Security Headers & CSP:** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, strict `Content-Security-Policy` allowing Supabase & Razorpay origins, and immutable CDN caching for `/assets/*`.

### Deploy Steps

1. Run `supabase/migrations/004_production_persistence.sql` in Supabase SQL Editor.
2. Connect your Git repository in Vercel (or run `vercel --prod` after testing in preview).
3. Configure all required environment variables in **Vercel -> Project Settings -> Environment Variables**.
4. In **Supabase -> Authentication -> URL Configuration**:
   - Set **Site URL** to your production Vercel URL (`https://folio-data-analysis-workbench.vercel.app` or your custom domain).
   - Add **Redirect URLs**: `https://folio-data-analysis-workbench.vercel.app`, `https://folio-data-analysis-workbench.vercel.app/**`, and preview wildcard `https://*.vercel.app/**` (covering email verification & password recovery links).
5. In **Supabase -> Authentication -> SMTP Settings (Custom SMTP — Required for Public Signup)**:
   - Supabase's default built-in mailer is strictly rate-limited (`~2-4` emails/hour) and on restricted/default setups only delivers confirmation & password-reset emails reliably to Supabase team/organization addresses.
   - Before allowing external users to sign up, enable **Custom SMTP** in Supabase (Resend, Postmark, AWS SES, SendGrid, or Brevo) with a verified sender domain (`noreply@yourdomain.com`), SPF/DKIM/DMARC records, and test both verification email delivery and password reset delivery.
6. In **Razorpay Dashboard -> Settings -> Webhooks** (Test Mode first):
   - Webhook URL: `https://your-domain.vercel.app/api/billing/webhook`
   - Secret: matches `RAZORPAY_WEBHOOK_SECRET`
   - Events: `payment.captured`, `order.paid`, `refund.processed`

---

## 5. Post-Deployment Verification Checklist

1. `GET https://your-domain.vercel.app/api/health` returns `200 OK` with `"authMode": "supabase+postgres"`, `"frontendSupabaseEnvConfigured": true`, `"localAuthAllowed": false`, and `"razorpayMode": "test_or_sandbox"`.
2. `GET https://your-domain.vercel.app/api/auth/config` returns `"supabaseConfigured": true` with your public URL & anon/publishable key only (`localAuthAllowed: false`).
3. Verify `Login` and `Signup` screens show `Folio · Supabase PKCE Auth` and browser Network tab calls `https://<project>.supabase.co/auth/v1/signup` (NOT `/api/auth/signup`).
4. Sign up a test user in Supabase Auth -> confirm email -> sign in -> verify `folio_profiles` and baseline `folio_subscriptions` (`plan_id='free'`, `status='active'`) rows are created in Supabase, and test Password Reset (`Forgot password?`) + Logout.
3. Run a Folio AI query on `/ai` -> reload page (or hit another instance) -> confirm conversation, message, and decremented AI quota persist from Supabase.
4. Complete a Razorpay **Test Mode** checkout -> verify order, invoice, subscription activation, and reload persistence.
5. Verify `/api/admin/overview` (as an admin user whose `app_metadata.role = 'admin'`) shows `supabaseAdminConfigured: true` and `authSecretConfigured: true`.

---

## 6. Owner & Legal Counsel Pre-Commercial Launch Checklist

Before enabling live Razorpay payments or advertising commercially, the owner and qualified legal counsel must finalize and configure:

- [ ] **Legal Entity Registration:** Confirm exact legal name (Proprietorship / LLP / Pvt Ltd) and registration details (`VITE_LEGAL_ENTITY_NAME`).
- [ ] **Registered Business Address:** Physical registered office address for invoices, Privacy Policy, and Contact page (`VITE_LEGAL_BUSINESS_ADDRESS`).
- [ ] **Dedicated Support & Grievance Contacts:** Active mailboxes for Support (`VITE_SUPPORT_EMAIL`), Billing (`VITE_BILLING_EMAIL`), Privacy/DPDPA Grievance (`VITE_PRIVACY_EMAIL`), and Enterprise Sales (`VITE_SALES_EMAIL`), plus support hours (`VITE_SUPPORT_HOURS`).
- [ ] **Refund & Cancellation Policy:** Explicit refund window for monthly/annual subscriptions vs. non-refundable custom services, aligned with Razorpay merchant policies (`VITE_LEGAL_REFUND_POLICY`, `VITE_LEGAL_CANCELLATION_POLICY`).
- [ ] **Tax / GST Compliance:** Verify GST registration threshold/GSTIN and whether displayed INR prices (`₹99`, `₹299`, `₹999`, `₹49`, etc.) are inclusive or exclusive of 18% GST (`VITE_LEGAL_GST_DISCLOSURE`).
- [ ] **Privacy Policy & Sub-Processors:** Legal review covering India DPDPA / GDPR disclosures, retention windows, and sub-processors (Supabase, Vercel, Razorpay, and any enabled LLM API provider) (`VITE_LEGAL_PRIVACY_NOTE`).
- [ ] **Terms & Conditions & Jurisdiction:** Legal review of liability caps, data accuracy disclaimers, and governing jurisdiction (`VITE_LEGAL_JURISDICTION`, `VITE_LEGAL_TERMS_NOTE`, `VITE_LEGAL_EFFECTIVE_DATE`).
- [ ] **Razorpay Live Activation:** Complete Razorpay merchant KYC, switch to `rzp_live_*` only when ready, and keep `ENABLE_INTERNATIONAL_PAYMENTS=false` until multi-currency approval is granted.
