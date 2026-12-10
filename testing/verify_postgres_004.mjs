import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const ROOT = process.cwd();

async function createBaselineDatabase() {
  const db = new PGlite();

  await db.exec(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin bypassrls;
      end if;
    end $$;

    create schema if not exists auth;
    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    grant usage on schema public to anon, authenticated, service_role;
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant execute on all functions in schema public to service_role;
  `);

  // Simulate exact existing user database setup:
  // schema.sql (pre-004 columns) + 003_folio_ai.sql (002 skipped)
  let baselineSchemaSql = fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8');
  baselineSchemaSql = baselineSchemaSql
    .replace(/\s*one_time_pdf_credits integer not null default 0 check \(one_time_pdf_credits >= 0\),/, '')
    .replace(/\s*pdf_fair_use_cap integer not null default 3,/, '')
    .replace(/\s*ai_queries_per_month integer not null default 5,/, '')
    .replace(/\s*subtotal_paise integer,/, '')
    .replace(/\s*daily_queries jsonb not null default '\{\}'::jsonb,/, '');

  const mig3Sql = fs.readFileSync(path.join(ROOT, 'supabase/migrations/003_folio_ai.sql'), 'utf8');
  await db.exec(baselineSchemaSql);
  await db.exec(mig3Sql);

  await db.exec(`
    insert into public.folio_subscription_plans (id, name, monthly_inr, annual_inr, monthly_usd, annual_usd, max_file_mb, max_rows, pdf_limit_per_month, team_seats, features)
    values
      ('free', 'Free', 0, 0, 0, 0, 10, 25000, 3, 1, '{"excelReportExport": false, "autoDataCleaning": false}'::jsonb),
      ('student', 'Student', 99, 999, 2, 20, 25, 50000, 30, 1, '{"excelReportExport": false, "autoDataCleaning": false}'::jsonb),
      ('pro', 'Analyst Pro', 299, 2999, 5, 50, 50, 100000, null, 1, '{"excelReportExport": true, "autoDataCleaning": true}'::jsonb),
      ('business', 'Business', 999, 9999, 15, 150, 100, 250000, null, 5, '{"excelReportExport": true, "autoDataCleaning": true}'::jsonb),
      ('enterprise', 'Enterprise', 2499, 24999, 35, 350, 250, 500000, null, 100, '{"excelReportExport": true, "autoDataCleaning": true}'::jsonb);

    insert into public.folio_ai_query_limits (plan_id, ai_queries_per_month)
    values
      ('free', 9),
      ('student', 50),
      ('pro', 250),
      ('business', 750),
      ('enterprise', 2500);

    insert into public.folio_profiles (id, email, name, role, plan, status)
    values
      ('11111111-1111-4111-8111-111111111111', 'existing@folio.test', 'Existing User', 'analyst', 'free', 'active'),
      ('22222222-2222-4222-8222-222222222222', 'second@folio.test', 'Second User', 'analyst', 'pro', 'active'),
      ('33333333-3333-4333-8333-333333333333', 'third@folio.test', 'Third User', 'analyst', 'business', 'active');

    insert into public.folio_promo_offers (id, title, plan_id, promo_price_inr, regular_price_inr, duration_months, max_redemptions, redemptions_count, expires_at, terms, enabled)
    values
      ('offer-student-launch', 'Student Launch Offer', 'student', 49, 99, 3, 100, 0, '2028-03-31T23:59:59Z', 'Launch offer', true),
      ('offer-pro-launch', 'Pro Launch Offer', 'pro', 199, 299, 3, 100, 0, '2028-03-31T23:59:59Z', 'Launch offer', true);

    insert into public.folio_promo_codes (code, description, applicable_plans, discount_type, discount_value, max_redemptions, redemptions_count, expires_at, enabled)
    values
      ('STUDENT49', 'Student launch', array['student'], 'override_inr', 49, 2, 0, '2028-03-31T23:59:59Z', true),
      ('EXPIRED10', 'Expired code', array['pro'], 'percent', 10, 100, 0, '2020-01-01T00:00:00Z', true),
      ('DISABLED10', 'Disabled code', array['pro'], 'percent', 10, 100, 0, '2028-01-01T00:00:00Z', false);

    insert into public.folio_payment_orders (order_id, user_id, plan_id, billing_cycle, amount_paise, discount_paise, currency, provider, status, payment_id, paid_at)
    values ('order_pre_0001', '22222222-2222-4222-8222-222222222222', 'pro', 'monthly', 29900, 0, 'INR', 'sandbox', 'paid', 'pay_pre_0001', now());

    insert into public.folio_invoices (id, invoice_number, user_id, order_id, plan_or_service, billing_cycle, subtotal_paise, discount_paise, total_paise, currency, status)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'INV-2026-0001-PRE1', '22222222-2222-4222-8222-222222222222', 'order_pre_0001', 'Folio Analyst Pro Plan', 'monthly', 29900, 0, 29900, 'INR', 'paid');
  `);

  return db;
}

export async function runRealPostgresVerification() {
  const summary = {
    pgVersion: '',
    tablesVerified: 0,
    rlsEnabledOnAll20Tables: false,
    migrationIdempotent: false,
    adminLimitsPreservedOnRerun: false,
    anonAndAuthenticatedBlockedOnAllRpcs: false,
    serviceRoleAllowedOnRpcs: false,
    rpcsTested: [],
  };

  const db = await createBaselineDatabase();
  try {
    const verRes = await db.query('select version() as v');
    summary.pgVersion = verRes.rows[0].v;

    const mig4Sql = fs.readFileSync(path.join(ROOT, 'supabase/migrations/004_production_persistence.sql'), 'utf8');

    // Test 1: Run migration 004 on pre-004 baseline (002 skipped)
    await db.exec(mig4Sql);

    const tablesRes = await db.query(`
      select tablename, rowsecurity
      from pg_tables
      where schemaname = 'public' and tablename like 'folio_%'
      order by tablename;
    `);
    assert.equal(tablesRes.rows.length, 20);
    assert.equal(tablesRes.rows.every((r) => r.rowsecurity === true), true);
    summary.tablesVerified = tablesRes.rows.length;
    summary.rlsEnabledOnAll20Tables = true;

    // Admin-configured AI query limits from baseline preserved
    const plansRes = await db.query(`select id, ai_queries_per_month, pdf_fair_use_cap from public.folio_subscription_plans`);
    assert.equal(plansRes.rows.find((r) => r.id === 'free').ai_queries_per_month, 9);
    assert.equal(plansRes.rows.find((r) => r.id === 'pro').ai_queries_per_month, 250);

    // Update limits post-migration and rerun 004 -> limits must NOT be reset
    await db.exec(`update public.folio_subscription_plans set ai_queries_per_month = 15, pdf_fair_use_cap = 12 where id = 'free'`);
    await db.exec(mig4Sql);
    summary.migrationIdempotent = true;

    const freeAfter = (await db.query(`select ai_queries_per_month, pdf_fair_use_cap from public.folio_subscription_plans where id = 'free'`)).rows[0];
    assert.equal(freeAfter.ai_queries_per_month, 15);
    assert.equal(freeAfter.pdf_fair_use_cap, 12);
    summary.adminLimitsPreservedOnRerun = true;

    // Pre-004 order subtotal_paise backfilled
    const preOrd = (await db.query(`select subtotal_paise from public.folio_payment_orders where order_id = 'order_pre_0001'`)).rows[0];
    assert.equal(preOrd.subtotal_paise, 29900);

    // Verify anon and authenticated are blocked on all 8 SECURITY DEFINER RPCs
    const rpcCalls = [
      `select public.folio_next_invoice_number('ord1')`,
      `select public.folio_add_pdf_credit('11111111-1111-4111-8111-111111111111', 1)`,
      `select * from public.folio_consume_usage('11111111-1111-4111-8111-111111111111', '2026-12', 'pdf', 3, false, false)`,
      `select public.folio_redeem_promo_coupon('STUDENT49')`,
      `select * from public.folio_mark_order_paid_atomic('ord1', 'pay1', now(), null)`,
      `select * from public.folio_finalize_paid_order('ord1', 'pay1', now(), 'Plan', 30)`,
      `select * from public.folio_record_ai_usage('11111111-1111-4111-8111-111111111111', '2026-12', '2026-12-10', 10, 10, 0, false, 5, 100)`,
      `select * from public.folio_invite_team_member('44444444-4444-4444-8444-444444444444', 'x@test.com', 'viewer', 5)`,
    ];
    for (const role of ['anon', 'authenticated']) {
      for (const sql of rpcCalls) {
        let failed = false;
        try {
          await db.transaction(async (tx) => {
            await tx.exec(`set local role ${role};`);
            await tx.query(sql);
          });
        } catch (err) {
          assert.match(String(err), /permission denied/i);
          failed = true;
        }
        assert.equal(failed, true, `Expected ${role} to be denied for: ${sql}`);
      }
    }
    summary.anonAndAuthenticatedBlockedOnAllRpcs = true;

    // Verify service_role CAN invoke RPCs
    const svcInv = await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      return tx.query(`select public.folio_next_invoice_number('abcd') as inv`);
    });
    assert.match(svcInv.rows[0].inv, /^INV-\d{4}-0002-ABCD$/);
    summary.serviceRoleAllowedOnRpcs = true;

    // Test all 8 RPCs thoroughly
    const u1 = '11111111-1111-4111-8111-111111111111';
    const u2 = '22222222-2222-4222-8222-222222222222';
    const u3 = '33333333-3333-4333-8333-333333333333';
    const year = new Date().getUTCFullYear();

    // 1. folio_next_invoice_number (>9999 non-truncation + collision skipping)
    await db.exec(`
      insert into public.folio_payment_orders (order_id, user_id, plan_id, billing_cycle, amount_paise, currency, provider, status)
      values ('order_coll_1', '${u1}', 'pro', 'monthly', 29900, 'INR', 'sandbox', 'paid');

      insert into public.folio_invoices (id, invoice_number, user_id, order_id, plan_or_service, billing_cycle, subtotal_paise, discount_paise, total_paise, currency, status)
      values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'INV-${year}-10000-ABCD', '${u1}', 'order_coll_1', 'Test', 'monthly', 29900, 0, 29900, 'INR', 'paid');

      select setval('public.folio_invoice_seq', 9999, false);
    `);
    assert.equal((await db.query(`select public.folio_next_invoice_number('abcd') as n`)).rows[0].n, `INV-${year}-9999-ABCD`);
    assert.equal((await db.query(`select public.folio_next_invoice_number('abcd') as n`)).rows[0].n, `INV-${year}-10001-ABCD`);
    summary.rpcsTested.push('folio_next_invoice_number');

    // 2. folio_add_pdf_credit
    assert.equal((await db.query(`select public.folio_add_pdf_credit('${u1}', 2) as c`)).rows[0].c, 2);
    assert.equal((await db.query(`select public.folio_add_pdf_credit('${u1}', -99) as c`)).rows[0].c, 0);
    await assert.rejects(() => db.query(`select public.folio_add_pdf_credit('99999999-9999-4999-8999-999999999999', 1)`), /USER_NOT_FOUND/);
    summary.rpcsTested.push('folio_add_pdf_credit');

    // 3. folio_consume_usage (no column ambiguity, credit fallback, excel/cleaning, invalid kind)
    await db.query(`select public.folio_add_pdf_credit('${u1}', 1)`);
    for (let i = 1; i <= 3; i++) {
      const r = (await db.query(`select * from public.folio_consume_usage('${u1}', '2026-12', 'pdf', 3, false, false)`)).rows[0];
      assert.equal(r.allowed, true);
      assert.equal(r.used_credit, false);
      assert.equal(r.pdf_reports_count, i);
    }
    const creditUse = (await db.query(`select * from public.folio_consume_usage('${u1}', '2026-12', 'pdf', 3, false, false)`)).rows[0];
    assert.equal(creditUse.allowed, true);
    assert.equal(creditUse.used_credit, true);
    assert.equal(creditUse.one_time_pdf_credits, 0);
    assert.equal(creditUse.pdf_reports_count, 4);
    assert.equal((await db.query(`select allowed from public.folio_consume_usage('${u1}', '2026-12', 'pdf', 3, false, false)`)).rows[0].allowed, false);
    assert.equal((await db.query(`select allowed from public.folio_consume_usage('${u1}', '2026-12', 'excel', 3, false, false)`)).rows[0].allowed, false);
    assert.equal((await db.query(`select allowed from public.folio_consume_usage('${u1}', '2026-12', 'excel', 3, true, false)`)).rows[0].allowed, true);
    assert.equal((await db.query(`select allowed from public.folio_consume_usage('${u1}', '2026-12', 'cleaning', 3, true, true)`)).rows[0].allowed, true);
    assert.equal((await db.query(`select allowed from public.folio_consume_usage('${u1}', '2026-12', 'bad', 3, true, true)`)).rows[0].allowed, false);
    summary.rpcsTested.push('folio_consume_usage');

    // 4. folio_redeem_promo_coupon
    assert.equal((await db.query(`select public.folio_redeem_promo_coupon('student49') as ok`)).rows[0].ok, true);
    assert.equal((await db.query(`select public.folio_redeem_promo_coupon('EXPIRED10') as ok`)).rows[0].ok, false);
    assert.equal((await db.query(`select public.folio_redeem_promo_coupon('DISABLED10') as ok`)).rows[0].ok, false);
    assert.equal((await db.query(`select public.folio_redeem_promo_coupon('MISSING') as ok`)).rows[0].ok, false);
    summary.rpcsTested.push('folio_redeem_promo_coupon');

    // 5. folio_finalize_paid_order (ACID order + coupon + invoice + subscription + credit + idempotency)
    await db.exec(`
      insert into public.folio_payment_orders (order_id, user_id, plan_id, service_id, billing_cycle, subtotal_paise, discount_paise, amount_paise, promo_code, currency, provider, status)
      values
        ('ord_sub_1', '${u1}', 'student', null, 'monthly', 9900, 5000, 4900, 'STUDENT49', 'INR', 'sandbox', 'authorized'),
        ('ord_pdf_1', '${u1}', 'service', 'premium-pdf', 'one_time', 4900, 0, 4900, null, 'INR', 'sandbox', 'created');
    `);
    const fin = (await db.query(`select * from public.folio_finalize_paid_order('ord_sub_1', 'pay_sub_1', now(), 'Folio Student Plan', 30)`)).rows[0];
    assert.equal(fin.finalized, true);
    assert.ok(fin.invoice_number);
    assert.ok(fin.subscription_id);
    assert.equal((await db.query(`select * from public.folio_finalize_paid_order('ord_sub_1', 'pay_sub_1', now(), 'Folio Student Plan', 30)`)).rows.length, 0);
    assert.equal((await db.query(`select plan from public.folio_profiles where id = '${u1}'`)).rows[0].plan, 'student');
    assert.equal((await db.query(`select redemptions_count from public.folio_promo_codes where code = 'STUDENT49'`)).rows[0].redemptions_count, 2);
    assert.equal((await db.query(`select public.folio_redeem_promo_coupon('STUDENT49') as ok`)).rows[0].ok, false);

    const finPdf = (await db.query(`select * from public.folio_finalize_paid_order('ord_pdf_1', 'pay_pdf_1', now(), 'Premium PDF Report', 30)`)).rows[0];
    assert.equal(finPdf.finalized, true);
    assert.equal((await db.query(`select one_time_pdf_credits from public.folio_profiles where id = '${u1}'`)).rows[0].one_time_pdf_credits, 1);

    // Transactional rollback check: invalid user/constraint mid-transaction rolls back cleanly
    await assert.rejects(() =>
      db.transaction(async (tx) => {
        await tx.query(`select public.folio_add_pdf_credit('${u1}', 5)`);
        await tx.query(`select public.folio_add_pdf_credit('99999999-9999-4999-8999-999999999999', 1)`);
      })
    );
    assert.equal((await db.query(`select one_time_pdf_credits from public.folio_profiles where id = '${u1}'`)).rows[0].one_time_pdf_credits, 1);
    summary.rpcsTested.push('folio_finalize_paid_order');

    // 6. folio_mark_order_paid_atomic
    await db.exec(`
      insert into public.folio_payment_orders (order_id, user_id, plan_id, billing_cycle, subtotal_paise, discount_paise, amount_paise, currency, provider, status)
      values ('ord_mark_1', '${u1}', 'pro', 'monthly', 29900, 0, 29900, 'INR', 'sandbox', 'authorized');
    `);
    assert.equal((await db.query(`select * from public.folio_mark_order_paid_atomic('ord_mark_1', 'pay_mark_1', now(), null)`)).rows.length, 1);
    assert.equal((await db.query(`select * from public.folio_mark_order_paid_atomic('ord_mark_1', 'pay_mark_1', now(), null)`)).rows.length, 0);
    summary.rpcsTested.push('folio_mark_order_paid_atomic');

    // 7. folio_record_ai_usage (zero ambiguity, zero cap blocks paid AI, concurrent quota & multi-user global spend cap)
    const zeroPaid = (await db.query(`select allowed, code from public.folio_record_ai_usage('${u1}', '2026-12', '2026-12-10', 100, 100, 0.25, false, 5, 0)`)).rows[0];
    assert.deepEqual(zeroPaid, { allowed: false, code: 'SPENDING_LIMIT' });
    const zeroLocal = (await db.query(`select allowed, queries_count from public.folio_record_ai_usage('${u1}', '2026-12', '2026-12-10', 50, 50, 0, false, 2, 0)`)).rows[0];
    assert.deepEqual(zeroLocal, { allowed: true, queries_count: 1 });
    const failedAi = (await db.query(`select allowed, queries_count, failed_count from public.folio_record_ai_usage('${u1}', '2026-12', '2026-12-10', 0, 0, 0, true, 2, 0)`)).rows[0];
    assert.deepEqual(failedAi, { allowed: true, queries_count: 1, failed_count: 1 });

    // Concurrent single-user quota race (remaining = 1 out of limit 2, fire 4 concurrent)
    const aiQuotaRace = await Promise.all(
      Array.from({ length: 4 }, () =>
        db.query(`select allowed, code from public.folio_record_ai_usage('${u1}', '2026-12', '2026-12-10', 10, 10, 0, false, 2, 100)`)
      )
    );
    assert.equal(aiQuotaRace.filter((r) => r.rows[0].allowed).length, 1);
    assert.equal(aiQuotaRace.filter((r) => r.rows[0].code === 'AI_QUOTA_EXCEEDED').length, 3);

    // Concurrent multi-user global spending cap race (cap 10.00 INR, 5 concurrent @ 4.00 INR across u1/u2/u3)
    const spendRace = await Promise.all([
      db.query(`select allowed, code from public.folio_record_ai_usage('${u2}', '2027-01', '2027-01-10', 100, 100, 4.00, false, 50, 10.00)`),
      db.query(`select allowed, code from public.folio_record_ai_usage('${u3}', '2027-01', '2027-01-10', 100, 100, 4.00, false, 50, 10.00)`),
      db.query(`select allowed, code from public.folio_record_ai_usage('${u1}', '2027-01', '2027-01-10', 100, 100, 4.00, false, 50, 10.00)`),
      db.query(`select allowed, code from public.folio_record_ai_usage('${u2}', '2027-01', '2027-01-10', 100, 100, 4.00, false, 50, 10.00)`),
      db.query(`select allowed, code from public.folio_record_ai_usage('${u3}', '2027-01', '2027-01-10', 100, 100, 4.00, false, 50, 10.00)`),
    ]);
    assert.equal(spendRace.filter((r) => r.rows[0].allowed).length, 2);
    assert.equal(spendRace.filter((r) => r.rows[0].code === 'SPENDING_LIMIT').length, 3);
    const totalSpend = Number((await db.query(`select sum(cost_inr)::text as t from public.folio_ai_usage_records where period_ym = '2027-01'`)).rows[0].t);
    assert.equal(totalSpend, 8);
    summary.rpcsTested.push('folio_record_ai_usage');

    // 8. folio_invite_team_member
    const orgId = '55555555-5555-4555-8555-555555555555';
    await db.exec(`
      insert into public.folio_organizations (id, name, owner_id, plan_id, seat_limit, brand_name)
      values ('${orgId}', 'Org', '${u1}', 'business', 2, 'OrgBrand');
      insert into public.folio_team_members (id, organization_id, email, role, status)
      values (gen_random_uuid(), '${orgId}', 'existing@folio.test', 'owner', 'active');
    `);
    const m1 = (await db.query(`select id, email, status from public.folio_invite_team_member('${orgId}', 'Peer@Org.Test', 'analyst', 2)`)).rows[0];
    assert.equal(m1.email, 'peer@org.test');
    assert.equal(m1.status, 'invited');
    await assert.rejects(() => db.query(`select * from public.folio_invite_team_member('${orgId}', 'peer@org.test', 'analyst', 2)`), /ALREADY_MEMBER/);
    await assert.rejects(() => db.query(`select * from public.folio_invite_team_member('${orgId}', 'third@org.test', 'viewer', 2)`), /SEAT_LIMIT_REACHED/);
    await db.exec(`update public.folio_team_members set status = 'removed' where id = '${m1.id}'`);
    const reInv = (await db.query(`select role, status from public.folio_invite_team_member('${orgId}', 'peer@org.test', 'admin', 2)`)).rows[0];
    assert.deepEqual(reInv, { role: 'admin', status: 'invited' });
    await assert.rejects(() => db.query(`select * from public.folio_invite_team_member('99999999-9999-4999-8999-999999999999', 'a@b.com', 'viewer', 5)`), /ORG_NOT_FOUND/);
    summary.rpcsTested.push('folio_invite_team_member');

    return summary;
  } finally {
    await db.close();
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('verify_postgres_004.mjs')) {
  const res = await runRealPostgresVerification();
  console.log(JSON.stringify(res, null, 2));
}
