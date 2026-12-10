# FOLIO AI — DATABASE & SUPABASE AUDIT REPORT

**Date:** 2026-12-10  
**Inspected Files:** `supabase/schema.sql`, `supabase/migrations/002_saas_subscriptions.sql`, `supabase/migrations/003_folio_ai.sql`, `api/store.ts`, `api/ai/aiStore.ts`, `src/lib/supabase.ts`

---

## 1. Schema & Migration Verification (`20 Tables`)

Verified automatically via `testing/api_and_security_matrix.test.ts` and static DDL inspection:

| Migration File | Tables Defined | Constraints & RLS Check |
|---|---|---|
| `supabase/schema.sql` (Core) | `folio_profiles`, `folio_audit_logs` | UUID PKs, `auth.users` FK, `ENABLE ROW LEVEL SECURITY`, owner-scoped SELECT policies |
| `002_saas_subscriptions.sql` | `folio_plans`, `folio_subscriptions`, `folio_payment_orders`, `folio_invoices`, `folio_usage_tracking`, `folio_promo_offers`, `folio_promo_codes`, `folio_organizations`, `folio_team_members`, `folio_enterprise_enquiries`, `folio_custom_services` | Foreign keys referencing `folio_profiles` / `folio_plans`, unique order/invoice IDs, `ENABLE ROW LEVEL SECURITY` on every table |
| `003_folio_ai.sql` | `folio_ai_conversations`, `folio_ai_messages`, `folio_ai_usage_records`, `folio_ai_tool_executions`, `folio_ai_config`, `folio_saved_dashboards`, `folio_saved_reports` | User-scoped foreign keys (`user_id`), cascade rules on conversation deletion, `ENABLE ROW LEVEL SECURITY` across all 7 tables |

All **20 PostgreSQL tables** across the 3 migration scripts have `ENABLE ROW LEVEL SECURITY` verified via automated test regex assertions.

---

## 2. CRITICAL PRODUCTION PERSISTENCE FINDING (Hybrid Store Gap)

Direct inspection of `api/store.ts` and `api/ai/aiStore.ts` revealed that **persistence across server restarts/serverless cold starts is PARTIAL**:

| Entity Group | Local Dev / In-Memory Store | Supabase Admin Write-Through (`SUPABASE_SERVICE_ROLE_KEY` set) | Risk if Unchanged in Production |
|---|---|---|---|
| `folio_profiles` (users, roles, plan, credits snapshot) | Yes | **Yes** | Low (persisted when env configured) |
| `folio_subscriptions` | Yes | **Yes** | Low |
| `folio_payment_orders` | Yes | **Yes** | Low |
| `folio_invoices` | Yes | **Yes** | Low |
| `folio_audit_logs` | Yes | **Yes** | Low |
| `folio_usage_tracking` (PDF monthly counters) | Yes | **No (In-Memory Map only)** | **HIGH** — Resets across Vercel cold starts |
| `folio_promo_offers`, `folio_promo_codes`, `oneTimePdfCredits` | Yes | **No (In-Memory Map only)** | **HIGH** — Redemptions & one-time ₹49 credits lost on restart |
| `folio_organizations`, `folio_team_members`, `folio_enterprise_enquiries` | Yes | **No (In-Memory Map only)** | **HIGH** — Team memberships & enquiries lost on restart |
| All 7 `folio_ai_*` & `folio_saved_*` tables (`aiStore.ts`) | Yes | **No (In-Memory Map only)** | **HIGH** — AI query quotas, token spend, chats & saved dashboards lost on restart |

**Test Mode Used:** All automated tests ran cleanly against isolated temporary process memory without touching any live production Supabase instance (`SUPABASE_SERVICE_ROLE_KEY` unset during CI/local test runs).

**Recommendation Before High-Scale Multi-Instance Production:** Implement Supabase read/write-through adapters for the remaining `api/store.ts` maps and all `api/ai/aiStore.ts` methods so serverless invocations share durable PostgreSQL state across cold starts.
