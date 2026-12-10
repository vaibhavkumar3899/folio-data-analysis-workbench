import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

export interface MockAuthUser {
  id: string;
  email: string;
  created_at: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}

/**
 * Deterministic in-memory PostgreSQL + Supabase Auth test harness.
 * Simulates all 20 Folio tables, unique constraints, atomic RPC functions,
 * and injectable database failures without touching production Supabase.
 */
export function createMockSupabaseHarness() {
  const tables = new Map<string, Row[]>([
    ['folio_profiles', []],
    ['folio_subscription_plans', []],
    ['folio_subscriptions', []],
    ['folio_payment_orders', []],
    ['folio_invoices', []],
    ['folio_usage_tracking', []],
    ['folio_promo_offers', []],
    ['folio_promo_codes', []],
    ['folio_organizations', []],
    ['folio_team_members', []],
    ['folio_enterprise_enquiries', []],
    ['folio_audit_logs', []],
    ['folio_ai_conversations', []],
    ['folio_ai_messages', []],
    ['folio_ai_usage_records', []],
    ['folio_ai_tool_executions', []],
    ['folio_ai_config', []],
    ['folio_ai_query_limits', []],
    ['folio_saved_dashboards', []],
    ['folio_saved_reports', []],
  ]);

  const tokens = new Map<string, MockAuthUser>();
  let invoiceSeq = 1;
  let failAllOperations = false;
  let failNextTable: string | null = null;
  let failNextRpc: string | null = null;

  function clone<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
  }

  function getTable(name: string): Row[] {
    let tbl = tables.get(name);
    if (!tbl) {
      tbl = [];
      tables.set(name, tbl);
    }
    return tbl;
  }

  function primaryKeyFor(table: string): string {
    switch (table) {
      case 'folio_payment_orders':
        return 'order_id';
      case 'folio_promo_codes':
        return 'code';
      case 'folio_ai_query_limits':
        return 'plan_id';
      default:
        return 'id';
    }
  }

  function checkShouldFail(table?: string, rpc?: string): { message: string; code?: string } | null {
    if (failAllOperations) {
      return { message: 'Simulated database connection outage', code: '08006' };
    }
    if (table && failNextTable === table) {
      failNextTable = null;
      return { message: `Simulated write/read failure on ${table}`, code: 'XX000' };
    }
    if (rpc && failNextRpc === rpc) {
      failNextRpc = null;
      return { message: `Simulated RPC failure on ${rpc}`, code: 'XX000' };
    }
    return null;
  }

  class QueryBuilder {
    private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    private payload: unknown = null;
    private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
    private filters: ((row: Row) => boolean)[] = [];
    private orderSpec: { col: string; ascending: boolean } | null = null;
    private limitCount: number | null = null;
    private wantSelect = false;
    private singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

    constructor(private readonly tableName: string) {}

    select(_cols?: string) {
      if (this.op !== 'select') {
        this.wantSelect = true;
      }
      return this;
    }

    insert(data: Row | Row[]) {
      this.op = 'insert';
      this.payload = data;
      return this;
    }

    update(data: Row) {
      this.op = 'update';
      this.payload = data;
      return this;
    }

    upsert(data: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
      this.op = 'upsert';
      this.payload = data;
      this.upsertOpts = opts ?? {};
      return this;
    }

    delete() {
      this.op = 'delete';
      return this;
    }

    eq(col: string, val: unknown) {
      this.filters.push((r) => r[col] === val);
      return this;
    }

    neq(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }

    in(col: string, vals: unknown[]) {
      const set = new Set(vals);
      this.filters.push((r) => set.has(r[col]));
      return this;
    }

    gt(col: string, val: number) {
      this.filters.push((r) => Number(r[col] ?? 0) > val);
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderSpec = { col, ascending: opts?.ascending !== false };
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
      return this;
    }

    single<T = Row>() {
      this.singleMode = 'single';
      return this.execute<T>();
    }

    maybeSingle<T = Row>() {
      this.singleMode = 'maybeSingle';
      return this.execute<T>();
    }

    then<TResult1 = { data: unknown; error: { message: string; code?: string } | null }>(
      onfulfilled?: ((value: { data: unknown; error: { message: string; code?: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => PromiseLike<never>) | null
    ) {
      return this.execute().then(onfulfilled ?? undefined, onrejected ?? undefined);
    }

    private applyFilters(rows: Row[]): Row[] {
      let out = rows.filter((r) => this.filters.every((fn) => fn(r)));
      if (this.orderSpec) {
        const { col, ascending } = this.orderSpec;
        out = [...out].sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (this.limitCount !== null) {
        out = out.slice(0, this.limitCount);
      }
      return out;
    }

    private formatResult<T>(rows: Row[]): { data: T; error: null } {
      if (this.singleMode === 'single') {
        return { data: (rows[0] ? clone(rows[0]) : null) as T, error: null };
      }
      if (this.singleMode === 'maybeSingle') {
        return { data: (rows[0] ? clone(rows[0]) : null) as T, error: null };
      }
      return { data: clone(rows) as T, error: null };
    }

    private async execute<T = unknown>(): Promise<{ data: T; error: { message: string; code?: string } | null }> {
      const injectedErr = checkShouldFail(this.tableName);
      if (injectedErr) {
        return { data: null as T, error: injectedErr };
      }

      const tbl = getTable(this.tableName);
      const pk = primaryKeyFor(this.tableName);

      if (this.op === 'select') {
        return this.formatResult<T>(this.applyFilters(tbl));
      }

      if (this.op === 'insert') {
        const items = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const inserted: Row[] = [];
        for (const item of items) {
          const copy = clone(item);
          if (this.tableName === 'folio_invoices' && tbl.some((r) => r.order_id === copy.order_id)) {
            return { data: null as T, error: { message: 'duplicate key value violates unique constraint', code: '23505' } };
          }
          if (copy[pk] !== undefined && tbl.some((r) => r[pk] === copy[pk])) {
            return { data: null as T, error: { message: 'duplicate primary key', code: '23505' } };
          }
          tbl.push(copy);
          inserted.push(copy);
        }
        return this.wantSelect ? this.formatResult<T>(inserted) : { data: null as T, error: null };
      }

      if (this.op === 'upsert') {
        const items = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const conflictCol = this.upsertOpts.onConflict || pk;
        const resultRows: Row[] = [];
        for (const item of items) {
          const copy = clone(item);
          const idx = tbl.findIndex((r) => r[conflictCol] === copy[conflictCol]);
          if (idx >= 0) {
            if (!this.upsertOpts.ignoreDuplicates) {
              tbl[idx] = { ...tbl[idx], ...copy };
            }
            resultRows.push(tbl[idx]);
          } else {
            tbl.push(copy);
            resultRows.push(copy);
          }
        }
        return this.wantSelect ? this.formatResult<T>(resultRows) : { data: null as T, error: null };
      }

      if (this.op === 'update') {
        const patch = clone(this.payload as Row);
        const matched = this.applyFilters(tbl);
        for (const row of matched) {
          Object.assign(row, patch);
        }
        return this.wantSelect ? this.formatResult<T>(matched) : { data: null as T, error: null };
      }

      if (this.op === 'delete') {
        const matched = this.applyFilters(tbl);
        const matchedSet = new Set(matched);
        const remaining = tbl.filter((r) => !matchedSet.has(r));
        tables.set(this.tableName, remaining);
        // Simulate ON DELETE CASCADE for conversations -> messages
        if (this.tableName === 'folio_ai_conversations') {
          const ids = new Set(matched.map((m) => m.id));
          tables.set('folio_ai_messages', getTable('folio_ai_messages').filter((m) => !ids.has(m.conversation_id)));
        }
        return this.wantSelect ? this.formatResult<T>(matched) : { data: null as T, error: null };
      }

      return { data: null as T, error: null };
    }
  }

  async function rpc(fnName: string, params: Record<string, unknown> = {}) {
    const err = checkShouldFail(undefined, fnName);
    if (err) return { data: null, error: err };

    if (fnName === 'folio_next_invoice_number') {
      const invoices = getTable('folio_invoices');
      const year = new Date().getUTCFullYear();
      const tail = String(params.p_order_id || '0000').trim().slice(-4).toUpperCase() || '0000';
      while (true) {
        const seqNum = invoiceSeq++;
        const seqStr = String(seqNum).length < 4 ? String(seqNum).padStart(4, '0') : String(seqNum);
        const candidate = `INV-${year}-${seqStr}-${tail}`;
        if (!invoices.some((inv) => inv.invoice_number === candidate)) {
          return { data: candidate, error: null };
        }
      }
    }

    if (fnName === 'folio_add_pdf_credit') {
      const profiles = getTable('folio_profiles');
      const user = profiles.find((p) => p.id === params.p_user_id);
      if (!user) return { data: null, error: { message: 'USER_NOT_FOUND' } };
      user.one_time_pdf_credits = Math.max(0, Number(user.one_time_pdf_credits ?? 0) + Number(params.p_delta ?? 0));
      return { data: user.one_time_pdf_credits, error: null };
    }

    if (fnName === 'folio_consume_usage') {
      const profiles = getTable('folio_profiles');
      const user = profiles.find((p) => p.id === params.p_user_id);
      if (!user) {
        return {
          data: [{ allowed: false, used_credit: false, reason: 'Account not found.', pdf_reports_count: 0, excel_exports_count: 0, cleaning_runs_count: 0, updated_at: new Date().toISOString(), one_time_pdf_credits: 0 }],
          error: null,
        };
      }
      const usageTbl = getTable('folio_usage_tracking');
      let u = usageTbl.find((r) => r.user_id === params.p_user_id && r.period_ym === params.p_period_ym);
      if (!u) {
        u = {
          id: crypto.randomUUID(),
          user_id: params.p_user_id,
          period_ym: params.p_period_ym,
          pdf_reports_count: 0,
          excel_exports_count: 0,
          cleaning_runs_count: 0,
          updated_at: new Date().toISOString(),
        };
        usageTbl.push(u);
      }
      const kind = params.p_kind;
      const cap = Number(params.p_pdf_cap ?? 3);
      let credits = Number(user.one_time_pdf_credits ?? 0);
      if (kind === 'pdf') {
        if (Number(u.pdf_reports_count) >= cap) {
          if (credits > 0) {
            credits -= 1;
            user.one_time_pdf_credits = credits;
            u.pdf_reports_count = Number(u.pdf_reports_count) + 1;
            u.updated_at = new Date().toISOString();
            return { data: [{ allowed: true, used_credit: true, reason: null, ...u, one_time_pdf_credits: credits }], error: null };
          }
          return { data: [{ allowed: false, used_credit: false, reason: `Monthly PDF report limit (${cap}) reached on your current plan.`, ...u, one_time_pdf_credits: credits }], error: null };
        }
        u.pdf_reports_count = Number(u.pdf_reports_count) + 1;
        u.updated_at = new Date().toISOString();
        return { data: [{ allowed: true, used_credit: false, reason: null, ...u, one_time_pdf_credits: credits }], error: null };
      }
      if (kind === 'excel') {
        if (!params.p_allow_excel) {
          return { data: [{ allowed: false, used_credit: false, reason: 'Excel report export requires Analyst Pro or Business.', ...u, one_time_pdf_credits: credits }], error: null };
        }
        u.excel_exports_count = Number(u.excel_exports_count) + 1;
        u.updated_at = new Date().toISOString();
        return { data: [{ allowed: true, used_credit: false, reason: null, ...u, one_time_pdf_credits: credits }], error: null };
      }
      if (kind === 'cleaning') {
        if (!params.p_allow_cleaning) {
          return { data: [{ allowed: false, used_credit: false, reason: 'Automatic data cleaning requires Analyst Pro or Business.', ...u, one_time_pdf_credits: credits }], error: null };
        }
        u.cleaning_runs_count = Number(u.cleaning_runs_count) + 1;
        u.updated_at = new Date().toISOString();
        return { data: [{ allowed: true, used_credit: false, reason: null, ...u, one_time_pdf_credits: credits }], error: null };
      }
      return { data: [{ allowed: false, used_credit: false, reason: 'Invalid usage type.', ...u, one_time_pdf_credits: credits }], error: null };
    }

    if (fnName === 'folio_redeem_promo_coupon') {
      const code = String(params.p_code || '').trim().toUpperCase();
      const codes = getTable('folio_promo_codes');
      const c = codes.find((r) => r.code === code && r.enabled === true && Date.parse(String(r.expires_at)) > Date.now() && Number(r.redemptions_count) < Number(r.max_redemptions));
      if (!c) return { data: false, error: null };
      c.redemptions_count = Number(c.redemptions_count) + 1;
      const offers = getTable('folio_promo_offers');
      if (code === 'STUDENT49') {
        const o = offers.find((r) => r.id === 'offer-student-launch' && Number(r.redemptions_count) < Number(r.max_redemptions));
        if (o) o.redemptions_count = Number(o.redemptions_count) + 1;
      } else if (code === 'PRO199') {
        const o = offers.find((r) => r.id === 'offer-pro-launch' && Number(r.redemptions_count) < Number(r.max_redemptions));
        if (o) o.redemptions_count = Number(o.redemptions_count) + 1;
      }
      return { data: true, error: null };
    }

    if (fnName === 'folio_mark_order_paid_atomic') {
      const orders = getTable('folio_payment_orders');
      if (orders.some((o) => o.payment_id === params.p_payment_id && (o.status === 'paid' || o.status === 'refunded'))) {
        return { data: [], error: null };
      }
      const target = orders.find((o) => o.order_id === params.p_order_id && (o.status === 'created' || o.status === 'authorized' || o.status === 'failed'));
      if (!target) return { data: [], error: null };
      target.status = 'paid';
      target.payment_id = params.p_payment_id;
      target.paid_at = params.p_paid_at || new Date().toISOString();
      if (params.p_subscription_id) target.subscription_id = params.p_subscription_id;
      return { data: [clone(target)], error: null };
    }

    if (fnName === 'folio_finalize_paid_order') {
      const orders = getTable('folio_payment_orders');
      const target = orders.find((o) => o.order_id === params.p_order_id);
      if (!target || !['created', 'authorized', 'failed'].includes(String(target.status))) {
        return { data: [], error: null };
      }
      if (orders.some((o) => o.payment_id === params.p_payment_id && (o.status === 'paid' || o.status === 'refunded'))) {
        return { data: [], error: null };
      }
      const paidTs = String(params.p_paid_at || new Date().toISOString());
      const subtotal = Number(target.subtotal_paise ?? Number(target.amount_paise) + Number(target.discount_paise || 0));

      if (target.promo_code && String(target.promo_code).trim()) {
        await rpc('folio_redeem_promo_coupon', { p_code: target.promo_code });
      }

      let subId = (target.subscription_id as string | null) ?? null;
      if (target.plan_id === 'service') {
        if (target.service_id === 'premium-pdf') {
          await rpc('folio_add_pdf_credit', { p_user_id: target.user_id, p_delta: 1 });
        }
      } else {
        const days = Math.max(1, Number(params.p_duration_days ?? 30));
        const expiry = new Date(Date.parse(paidTs) + days * 86400_000).toISOString();
        const subs = getTable('folio_subscriptions');
        const existingSub = subs
          .filter((s) => s.user_id === target.user_id)
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
        const cycle = target.billing_cycle === 'annual' ? 'annual' : 'monthly';
        if (existingSub) {
          subId = String(existingSub.id);
          existingSub.plan_id = target.plan_id;
          existingSub.billing_cycle = cycle;
          existingSub.status = 'active';
          existingSub.start_date = paidTs;
          existingSub.expiry_date = expiry;
          existingSub.next_billing_date = expiry;
          existingSub.payment_id = params.p_payment_id;
          existingSub.trial_status = existingSub.trial_status === 'active' ? 'converted' : existingSub.trial_status;
          existingSub.cancellation_status = 'none';
          existingSub.auto_renew = true;
          existingSub.updated_at = paidTs;
        } else {
          subId = crypto.randomUUID();
          subs.push({
            id: subId,
            user_id: target.user_id,
            plan_id: target.plan_id,
            billing_cycle: cycle,
            status: 'active',
            start_date: paidTs,
            expiry_date: expiry,
            next_billing_date: expiry,
            payment_id: params.p_payment_id,
            gateway_subscription_id: null,
            trial_status: 'none',
            cancellation_status: 'none',
            auto_renew: true,
            updated_at: paidTs,
          });
        }
        const prof = getTable('folio_profiles').find((p) => p.id === target.user_id);
        if (prof) prof.plan = target.plan_id;
      }

      target.status = 'paid';
      target.payment_id = params.p_payment_id;
      target.paid_at = paidTs;
      target.subscription_id = subId;

      const invoices = getTable('folio_invoices');
      let inv = invoices.find((i) => i.order_id === target.order_id);
      if (!inv) {
        const invNumRes = await rpc('folio_next_invoice_number', { p_order_id: target.order_id });
        inv = {
          id: crypto.randomUUID(),
          invoice_number: invNumRes.data,
          user_id: target.user_id,
          order_id: target.order_id,
          plan_or_service: String(params.p_plan_or_service || 'Folio Subscription'),
          billing_cycle: target.billing_cycle,
          subtotal_paise: subtotal,
          discount_paise: Number(target.discount_paise || 0),
          total_paise: target.amount_paise,
          currency: 'INR',
          status: 'paid',
          issued_at: paidTs,
        };
        invoices.push(inv);
      }

      return {
        data: [
          {
            finalized: true,
            order_id: target.order_id,
            user_id: target.user_id,
            plan_id: target.plan_id,
            service_id: target.service_id ?? null,
            billing_cycle: target.billing_cycle,
            subtotal_paise: subtotal,
            discount_paise: Number(target.discount_paise || 0),
            amount_paise: target.amount_paise,
            promo_code: target.promo_code ?? null,
            payment_id: target.payment_id,
            paid_at: target.paid_at,
            subscription_id: subId,
            invoice_id: inv.id,
            invoice_number: inv.invoice_number,
          },
        ],
        error: null,
      };
    }

    if (fnName === 'folio_record_ai_usage') {
      const tbl = getTable('folio_ai_usage_records');
      let rec = tbl.find((r) => r.user_id === params.p_user_id && r.period_ym === params.p_period_ym);
      if (!rec) {
        rec = {
          id: crypto.randomUUID(),
          user_id: params.p_user_id,
          period_ym: params.p_period_ym,
          queries_count: 0,
          daily_queries: {},
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_inr: 0,
          failed_count: 0,
          updated_at: new Date().toISOString(),
        };
        tbl.push(rec);
      }
      const failed = Boolean(params.p_failed);
      const limit = Number(params.p_limit ?? 5);
      const spendCap = Math.max(0, Number(params.p_monthly_spend_cap ?? 0));
      const addCost = Math.max(0, Number(params.p_cost_inr ?? 0));

      if (!failed) {
        if (Number(rec.queries_count) >= limit) {
          return {
            data: [{ allowed: false, code: 'AI_QUOTA_EXCEEDED', reason: `Monthly AI query limit (${limit}) reached.`, ...clone(rec) }],
            error: null,
          };
        }
        if (spendCap === 0) {
          if (addCost > 0) {
            return {
              data: [{ allowed: false, code: 'SPENDING_LIMIT', reason: 'External AI spending is disabled (monthly spending cap is ₹0).', ...clone(rec) }],
              error: null,
            };
          }
        } else {
          const totalSpend = tbl
            .filter((r) => r.period_ym === params.p_period_ym)
            .reduce((s, r) => s + Number(r.cost_inr ?? 0), 0);
          if (totalSpend >= spendCap || totalSpend + addCost > spendCap) {
            return {
              data: [{ allowed: false, code: 'SPENDING_LIMIT', reason: 'Monthly external AI spending cap reached; contact administrator.', ...clone(rec) }],
              error: null,
            };
          }
        }
        rec.queries_count = Number(rec.queries_count) + 1;
        const dq = (rec.daily_queries as Record<string, number>) || {};
        const day = String(params.p_day);
        dq[day] = (dq[day] ?? 0) + 1;
        rec.daily_queries = dq;
      } else {
        rec.failed_count = Number(rec.failed_count) + 1;
      }
      rec.prompt_tokens = Number(rec.prompt_tokens) + Math.max(0, Number(params.p_prompt_tokens ?? 0));
      rec.completion_tokens = Number(rec.completion_tokens) + Math.max(0, Number(params.p_completion_tokens ?? 0));
      rec.cost_inr = Number((Number(rec.cost_inr) + Math.max(0, Number(params.p_cost_inr ?? 0))).toFixed(4));
      rec.updated_at = new Date().toISOString();
      return { data: [{ allowed: true, code: null, reason: null, ...clone(rec) }], error: null };
    }

    if (fnName === 'folio_invite_team_member') {
      const orgs = getTable('folio_organizations');
      const org = orgs.find((o) => o.id === params.p_org_id);
      if (!org) return { data: null, error: { message: 'ORG_NOT_FOUND' } };
      const members = getTable('folio_team_members');
      const cleanEmail = String(params.p_email || '').trim().toLowerCase();
      const activeCount = members.filter((m) => m.organization_id === params.p_org_id && m.status !== 'removed').length;
      const existing = members.find((m) => m.organization_id === params.p_org_id && m.email === cleanEmail);
      if (existing && existing.status !== 'removed') {
        return { data: null, error: { message: 'ALREADY_MEMBER' } };
      }
      if (activeCount >= Number(params.p_seat_limit ?? org.seat_limit)) {
        return { data: null, error: { message: 'SEAT_LIMIT_REACHED' } };
      }
      if (existing) {
        existing.role = params.p_role;
        existing.status = 'invited';
        return { data: [clone(existing)], error: null };
      }
      const created = {
        id: crypto.randomUUID(),
        organization_id: params.p_org_id,
        email: cleanEmail,
        role: params.p_role,
        status: 'invited',
        created_at: new Date().toISOString(),
      };
      members.push(created);
      return { data: [clone(created)], error: null };
    }

    return { data: null, error: { message: `Unknown RPC: ${fnName}` } };
  }

  const client = {
    from: (table: string) => new QueryBuilder(table),
    rpc,
    auth: {
      getUser: async (token: string) => {
        const u = tokens.get(token);
        if (!u) return { data: { user: null }, error: { message: 'Invalid JWT' } };
        return { data: { user: clone(u) }, error: null };
      },
      admin: {
        updateUserById: async (uid: string, attrs: { app_metadata?: Record<string, unknown> }) => {
          for (const u of tokens.values()) {
            if (u.id === uid && attrs.app_metadata) {
              u.app_metadata = { ...u.app_metadata, ...attrs.app_metadata };
            }
          }
          return { data: { user: null }, error: null };
        },
        deleteUser: async (uid: string) => {
          for (const [tok, u] of tokens.entries()) {
            if (u.id === uid) tokens.delete(tok);
          }
          return { data: { user: null }, error: null };
        },
      },
    },
  } as unknown as SupabaseClient;

  return {
    client,
    tables,
    registerAuthToken(token: string, user: MockAuthUser) {
      tokens.set(token, user);
    },
    setFailAll(fail: boolean) {
      failAllOperations = fail;
    },
    failNextTable(table: string) {
      failNextTable = table;
    },
    failNextRpc(rpcName: string) {
      failNextRpc = rpcName;
    },
  };
}
