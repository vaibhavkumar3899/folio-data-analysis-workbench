# FOLIO AI — DATABASE & SUPABASE AUDIT REPORT

**Date:** 2026-12-10  
**Inspected & Executed Files:** `supabase/schema.sql`, `supabase/migrations/002_saas_subscriptions.sql` *(skipped when baseline already in `schema.sql`)*, `supabase/migrations/003_folio_ai.sql`, `supabase/migrations/004_production_persistence.sql`, `api/db.ts`, `api/store.ts`, `api/ai/aiStore.ts`, `api/router.ts`, `src/lib/supabase.ts`, `testing/verify_postgres_004.mjs`

---

## 1. Schema & Migration Verification (`20 Tables`, Real Isolated PostgreSQL 19.0 Execution)

Verified via `testing/verify_postgres_004.mjs` against real isolated **PostgreSQL 19.0 (`@electric-sql/pglite` 0.6.3)** (starting from `schema.sql` + `003_folio_ai.sql` with `002` skipped, executing `004` twice for idempotency) as well as `testing/api_and_security_matrix.test.ts` and `testing/production_persistence_regression.test.ts`:

| Migration File | Scope | Key Additions / Verification |
|---|---|---|
| `supabase/schema.sql` (Core) | All 20 base tables + RLS | UUID PKs, foreign keys, `ENABLE ROW LEVEL SECURITY`, baseline `SELECT` policies |
| `002_saas_subscriptions.sql` | SaaS billing & orgs *(skipped if already in `schema.sql`)* | `folio_subscription_plans`, `folio_subscriptions`, `folio_invoices`, `folio_usage_tracking`, `folio_promo_offers`, `folio_promo_codes`, `folio_organizations`, `folio_team_members`, `folio_enterprise_enquiries` |
| `003_folio_ai.sql` | Folio AI workspace & limits | `folio_ai_conversations`, `folio_ai_messages`, `folio_ai_usage_records`, `folio_ai_tool_executions`, `folio_ai_config`, `folio_ai_query_limits`, `folio_saved_dashboards`, `folio_saved_reports` |
| `004_production_persistence.sql` *(Reviewed & Verified)* | Transactional RPCs, locks, indexes, RLS & safe backfills | Wrapped in `begin; ... commit;`; non-overwriting admin limit backfill; `folio_payment_orders.subtotal_paise` backfill; non-truncating unique `folio_next_invoice_number()`; table-aliased ambiguity-free PL/pgSQL (`folio_consume_usage`, `folio_record_ai_usage`); single-transaction `folio_finalize_paid_order`; `pg_advisory_xact_lock` + zero-cap blocks external paid AI; all 8 `SECURITY DEFINER` RPCs restricted exclusively to `service_role` |

### Exact Migration Execution Order
1. `supabase/schema.sql` *(already applied on user database)*
2. `supabase/migrations/002_saas_subscriptions.sql` *(skipped when changes are already in `schema.sql`)*
3. `supabase/migrations/003_folio_ai.sql` *(already applied on user database)*
4. `supabase/migrations/004_production_persistence.sql` *(run manually in Supabase SQL Editor; verified idempotent on pre-existing 20-table DB without resetting admin-configured limits or plans)*

---

## 2. Full 20-Table Persistence Status

All previously in-memory maps in `api/store.ts` and `api/ai/aiStore.ts` are now wired to PostgreSQL via Supabase Admin (`SUPABASE_SERVICE_ROLE_KEY`) with strict error propagation (`DatabasePersistenceError` -> HTTP `503`, zero silent failures, zero fallback to temporary memory):

| Table | Read / Write Wired | Atomic / Concurrency Mechanism | Cold-Start Tested |
|---|---|---|---|
| `folio_profiles` | Yes (`one_time_pdf_credits` included) | `folio_add_pdf_credit` & `FOR UPDATE` in `folio_consume_usage` | **PASS** |
| `folio_subscription_plans` | Yes (seeded `ignoreDuplicates`, updated via admin) | Fresh DB read on catalog/checkout | **PASS** |
| `folio_subscriptions` | Yes (always queried fresh from DB) | Reconciles expiry -> reverts plan to `free` | **PASS** |
| `folio_payment_orders` | Yes (`isPaymentIdUsed` fixed to `status IN ('paid','refunded')`) | `folio_finalize_paid_order` + `folio_mark_order_paid_atomic` prevent double activation & settle atomically | **PASS** |
| `folio_invoices` | Yes (`listInvoicesForUser`, `getInvoiceById`) | `folio_next_invoice_number` non-truncating (`>= 10000` safe) + collision loop + unique `order_id` | **PASS** |
| `folio_usage_tracking` | Yes (PDF, Excel, Cleaning counters) | `folio_consume_usage` row-locked transaction | **PASS** |
| `folio_promo_offers` | Yes (seeded, refreshed, admin-editable) | Updated atomically with launch coupons | **PASS** |
| `folio_promo_codes` | Yes (seeded, refreshed, admin-upsertable) | `folio_redeem_promo_coupon` enforces `redemptions_count < max_redemptions` | **PASS** |
| `folio_organizations` | Yes (`getOrCreateOrganization`, `updateOrganizationBrand`) | Owner-scoped query + `FOR UPDATE` on invite | **PASS** |
| `folio_team_members` | Yes (supports re-inviting removed members) | `folio_invite_team_member` enforces `seat_limit` atomically | **PASS** |
| `folio_enterprise_enquiries` | Yes | Admin status updates persisted | **PASS** |
| `folio_audit_logs` | Yes (errors propagated, never swallowed) | Indexed by `timestamp desc` | **PASS** |
| `folio_ai_conversations` | Yes (`user_id` ownership enforced) | Cascade delete to `folio_ai_messages` | **PASS** |
| `folio_ai_messages` | Yes (user & assistant turns, tokens, cost, latency) | Ordered by `created_at asc` | **PASS** |
| `folio_ai_usage_records` | Yes (monthly + `daily_queries` JSONB + spend) | `folio_record_ai_usage` atomic quota + spend cap check | **PASS** |
| `folio_ai_tool_executions` | Yes (allowlisted tools & outcomes) | Indexed by `created_at desc` | **PASS** |
| `folio_ai_config` | Yes (singleton `'default'` row) | Seeded `ignoreDuplicates`, admin-editable | **PASS** |
| `folio_ai_query_limits` | Yes (per-plan monthly quotas) | Seeded `ignoreDuplicates`, admin-editable | **PASS** |
| `folio_saved_dashboards` | Yes (create/update/list/delete) | `user_id` scoped | **PASS** |
| `folio_saved_reports` | Yes (create/list) | `user_id` scoped | **PASS** |
