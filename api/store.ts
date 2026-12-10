import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { aiStore } from './ai/aiStore.js';
import { assertDbRow, assertDbSuccess, DatabasePersistenceError, isUniqueViolationError } from './db.js';
import {
  DEFAULT_PROMO_COUPONS,
  DEFAULT_PROMO_OFFERS,
  DEFAULT_SERVER_PLANS,
  DEFAULT_SERVICES,
  type BillingCycle,
  type PlanId,
  type PromoCoupon,
  type PromoOffer,
  type ServerPlanDefinition,
  type ServiceOffering,
} from './plans.js';
import { hashPassword, logServerEvent, verifyPassword } from './security.js';

export type { BillingCycle, PlanId, PromoCoupon, PromoOffer, ServerPlanDefinition, ServiceOffering };

export type UserRole = 'analyst' | 'admin';
export type UserStatus = 'active' | 'suspended';
export type SubscriptionStatus = 'active' | 'trialing' | 'expired' | 'cancelled';
export type TrialStatus = 'none' | 'active' | 'expired' | 'converted';
export type CancellationStatus = 'none' | 'cancel_at_period_end' | 'cancelled';
export type PaymentProvider = 'razorpay' | 'sandbox';
export type PaymentOrderStatus = 'created' | 'authorized' | 'paid' | 'failed' | 'refunded';
export type RefundStatus = 'none' | 'requested' | 'processed' | 'failed';

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  plan: PlanId;
  status: UserStatus;
  organizationId: string | null;
  oneTimePdfCredits: number;
  passwordHash: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  plan: PlanId;
  status: UserStatus;
  organizationId: string | null;
  oneTimePdfCredits: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  planId: PlanId;
  billingCycle: BillingCycle | 'trial' | 'forever';
  status: SubscriptionStatus;
  startDate: string;
  expiryDate: string | null;
  nextBillingDate: string | null;
  paymentId: string | null;
  gatewaySubscriptionId: string | null;
  trialStatus: TrialStatus;
  cancellationStatus: CancellationStatus;
  autoRenew: boolean;
  updatedAt: string;
}

export interface PaymentOrderRecord {
  orderId: string;
  userId: string;
  planId: PlanId | 'service';
  serviceId?: string | null;
  billingCycle: BillingCycle | 'one_time';
  subtotalPaise: number;
  discountPaise: number;
  amountPaise: number;
  currency: 'INR';
  promoCode?: string | null;
  provider: PaymentProvider;
  status: PaymentOrderStatus;
  paymentId?: string;
  subscriptionId?: string | null;
  refundStatus: RefundStatus;
  refundAmountPaise: number;
  failureReason?: string | null;
  createdAt: string;
  paidAt?: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  userId: string;
  orderId: string;
  planOrService: string;
  billingCycle: string;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  currency: 'INR';
  status: 'paid' | 'refunded';
  issuedAt: string;
}

export interface UsageRecord {
  userId: string;
  periodYm: string;
  pdfReportsCount: number;
  excelExportsCount: number;
  cleaningRunsCount: number;
  updatedAt: string;
}

export interface OrganizationRecord {
  id: string;
  name: string;
  ownerId: string;
  planId: 'business' | 'enterprise';
  seatLimit: number;
  brandName: string;
  createdAt: string;
}

export interface TeamMemberRecord {
  id: string;
  organizationId: string;
  email: string;
  role: 'owner' | 'admin' | 'analyst' | 'viewer';
  status: 'active' | 'invited' | 'removed';
  createdAt: string;
}

export interface EnterpriseEnquiry {
  id: string;
  name: string;
  companyName: string;
  businessEmail: string;
  teamSize: string;
  requirements: string;
  enquiryType: 'enterprise' | 'college' | 'custom-dashboard' | 'custom-analysis' | 'whitelabel';
  status: 'new' | 'contacted' | 'qualified' | 'closed';
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  action: string;
  actorId: string | null;
  actorEmail: string | null;
  targetId?: string | null;
  ip: string;
  outcome: 'success' | 'failure' | 'blocked';
  detail: string;
}

const MAX_AUDIT_LOGS = 1000;

interface ProfileRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  plan: PlanId;
  status: UserStatus;
  organization_id: string | null;
  one_time_pdf_credits?: number | null;
  created_at: string;
  last_login_at: string | null;
}

interface PlanRow {
  id: PlanId;
  name: string;
  monthly_inr: number;
  annual_inr: number;
  monthly_usd: number;
  annual_usd: number;
  max_file_mb: number;
  max_rows: number;
  pdf_limit_per_month: number | null;
  pdf_fair_use_cap?: number | null;
  ai_queries_per_month?: number | null;
  team_seats: number;
  features: ServerPlanDefinition['features'] | null;
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  plan_id: PlanId;
  billing_cycle: BillingCycle | 'trial' | 'forever';
  status: SubscriptionStatus;
  start_date: string;
  expiry_date: string | null;
  next_billing_date: string | null;
  payment_id: string | null;
  gateway_subscription_id: string | null;
  trial_status: TrialStatus;
  cancellation_status: CancellationStatus;
  auto_renew: boolean;
  updated_at: string;
}

interface OrderRow {
  order_id: string;
  user_id: string;
  plan_id: PlanId | 'service';
  service_id: string | null;
  billing_cycle: BillingCycle | 'one_time';
  subtotal_paise?: number | null;
  discount_paise: number;
  amount_paise: number;
  currency: 'INR';
  promo_code: string | null;
  provider: PaymentProvider;
  status: PaymentOrderStatus;
  payment_id: string | null;
  subscription_id: string | null;
  refund_status: RefundStatus;
  refund_amount_paise: number;
  failure_reason: string | null;
  created_at: string;
  paid_at: string | null;
}

interface InvoiceRow {
  id: string;
  invoice_number: string;
  user_id: string;
  order_id: string;
  plan_or_service: string;
  billing_cycle: string;
  subtotal_paise: number;
  discount_paise: number;
  total_paise: number;
  currency: 'INR';
  status: 'paid' | 'refunded';
  issued_at: string;
}

interface UsageRow {
  id: string;
  user_id: string;
  period_ym: string;
  pdf_reports_count: number;
  excel_exports_count: number;
  cleaning_runs_count: number;
  updated_at: string;
}

interface PromoOfferRow {
  id: string;
  title: string;
  plan_id: PlanId | 'service';
  promo_price_inr: number;
  regular_price_inr: number;
  duration_months: number;
  max_redemptions: number;
  redemptions_count: number;
  expires_at: string;
  terms: string;
  enabled: boolean;
}

interface PromoCodeRow {
  code: string;
  description: string;
  applicable_plans: PlanId[];
  discount_type: 'percent' | 'fixed_inr' | 'override_inr';
  discount_value: number;
  max_redemptions: number;
  redemptions_count: number;
  expires_at: string;
  enabled: boolean;
}

interface OrganizationRow {
  id: string;
  name: string;
  owner_id: string;
  plan_id: 'business' | 'enterprise';
  seat_limit: number;
  brand_name: string | null;
  created_at: string;
}

interface TeamMemberRow {
  id: string;
  organization_id: string;
  email: string;
  role: 'owner' | 'admin' | 'analyst' | 'viewer';
  status: 'active' | 'invited' | 'removed';
  created_at: string;
}

interface EnquiryRow {
  id: string;
  name: string;
  company_name: string;
  business_email: string;
  team_size: string;
  requirements: string;
  enquiry_type: EnterpriseEnquiry['enquiryType'];
  status: EnterpriseEnquiry['status'];
  created_at: string;
}

interface AuditRow {
  id: string;
  timestamp: string;
  action: string;
  actor_id: string | null;
  actor_email: string | null;
  target_id: string | null;
  ip: string;
  outcome: 'success' | 'failure' | 'blocked';
  detail: string;
}

function currentPeriodYm(): string {
  return new Date().toISOString().slice(0, 7);
}

function cloneDefaultPlans(): Record<PlanId, ServerPlanDefinition> {
  return JSON.parse(JSON.stringify(DEFAULT_SERVER_PLANS)) as Record<PlanId, ServerPlanDefinition>;
}

class WorkbenchStore {
  private usersById = new Map<string, StoredUser>();
  private userIdByEmail = new Map<string, string>();
  private plans: Record<PlanId, ServerPlanDefinition> = cloneDefaultPlans();
  private services: ServiceOffering[] = JSON.parse(JSON.stringify(DEFAULT_SERVICES)) as ServiceOffering[];
  private promoOffers: PromoOffer[] = JSON.parse(JSON.stringify(DEFAULT_PROMO_OFFERS)) as PromoOffer[];
  private promoCoupons = new Map<string, PromoCoupon>();
  private subscriptionsByUser = new Map<string, SubscriptionRecord>();
  private paymentOrders = new Map<string, PaymentOrderRecord>();
  private invoicesByOrder = new Map<string, InvoiceRecord>();
  private usedPaymentIds = new Set<string>();
  private usageByKey = new Map<string, UsageRecord>();
  private organizationsById = new Map<string, OrganizationRecord>();
  private teamMembersByOrg = new Map<string, TeamMemberRecord[]>();
  private enquiries: EnterpriseEnquiry[] = [];
  private auditLogs: AuditEvent[] = [];
  private invoiceSeq = 1;
  private supabaseAdmin: SupabaseClient | null = null;
  private initialized = false;
  private bootstrapPromise: Promise<void> | null = null;

  constructor() {
    for (const c of DEFAULT_PROMO_COUPONS) {
      this.promoCoupons.set(c.code.toUpperCase(), { ...c, applicablePlans: [...c.applicablePlans] });
    }
  }

  setSupabaseAdminForTests(client: SupabaseClient | null): void {
    this.supabaseAdmin = client;
    aiStore.setSupabaseAdmin(client);
    this.initialized = false;
    this.bootstrapPromise = null;
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.bootstrapPromise) return this.bootstrapPromise;

    this.bootstrapPromise = (async () => {
      if (!this.supabaseAdmin) {
        const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
        const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
        if (url && serviceKey && /^https?:\/\//i.test(url)) {
          this.supabaseAdmin = createClient(url, serviceKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
        }
      }

      if (this.supabaseAdmin) {
        aiStore.setSupabaseAdmin(this.supabaseAdmin);
        await this.seedAndHydrateCatalog();
        await aiStore.ensureInitialized();
      } else {
        aiStore.setSupabaseAdmin(null);
        const adminEmail = process.env.FOLIO_BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
        const adminPassword = process.env.FOLIO_BOOTSTRAP_ADMIN_PASSWORD;
        if (adminEmail && adminPassword && adminPassword.length >= 10) {
          if (!this.userIdByEmail.has(adminEmail)) {
            await this.createLocalUser({
              email: adminEmail,
              name: 'Workspace Admin',
              password: adminPassword,
              role: 'admin',
              plan: 'business',
            });
          }
        }
      }
      this.initialized = true;
    })();

    try {
      await this.bootstrapPromise;
    } catch (err) {
      this.bootstrapPromise = null;
      throw err;
    }
  }

  private async seedAndHydrateCatalog(): Promise<void> {
    if (!this.supabaseAdmin) return;

    const defaultPlans = Object.values(DEFAULT_SERVER_PLANS).map((p) => ({
      id: p.id,
      name: p.name,
      monthly_inr: p.monthlyInr,
      annual_inr: p.annualInr,
      monthly_usd: p.monthlyUsd,
      annual_usd: p.annualUsd,
      max_file_mb: p.maxFileMb,
      max_rows: p.maxRows,
      pdf_limit_per_month: p.pdfLimitPerMonth,
      pdf_fair_use_cap: p.pdfFairUseCap,
      ai_queries_per_month: p.aiQueriesPerMonth,
      team_seats: p.teamSeats,
      features: p.features,
    }));
    assertDbSuccess(
      await this.supabaseAdmin
        .from('folio_subscription_plans')
        .upsert(defaultPlans, { onConflict: 'id', ignoreDuplicates: true }),
      'seed folio_subscription_plans'
    );

    const defaultOffers = DEFAULT_PROMO_OFFERS.map((o) => ({
      id: o.id,
      title: o.title,
      plan_id: o.planId,
      promo_price_inr: o.promoPriceInr,
      regular_price_inr: o.regularPriceInr,
      duration_months: o.durationMonths,
      max_redemptions: o.maxRedemptions,
      redemptions_count: o.redemptionsCount,
      expires_at: o.expiresAt,
      terms: o.terms,
      enabled: o.enabled,
    }));
    assertDbSuccess(
      await this.supabaseAdmin
        .from('folio_promo_offers')
        .upsert(defaultOffers, { onConflict: 'id', ignoreDuplicates: true }),
      'seed folio_promo_offers'
    );

    const defaultCodes = DEFAULT_PROMO_COUPONS.map((c) => ({
      code: c.code,
      description: c.description,
      applicable_plans: c.applicablePlans,
      discount_type: c.discountType,
      discount_value: c.discountValue,
      max_redemptions: c.maxRedemptions,
      redemptions_count: c.redemptionsCount,
      expires_at: c.expiresAt,
      enabled: c.enabled,
    }));
    assertDbSuccess(
      await this.supabaseAdmin
        .from('folio_promo_codes')
        .upsert(defaultCodes, { onConflict: 'code', ignoreDuplicates: true }),
      'seed folio_promo_codes'
    );

    await Promise.all([
      this.getPlanCatalogAsync(),
      this.listPromoOffersAsync(true),
      this.listPromoCouponsAsync(),
    ]);
  }

  isSupabaseAdminConfigured(): boolean {
    return this.supabaseAdmin !== null;
  }

  /* ---------------------- Plans, Offers & Coupons --------------------- */

  getPlanCatalog(): Record<PlanId, ServerPlanDefinition> {
    return this.plans;
  }

  async getPlanCatalogAsync(): Promise<Record<PlanId, ServerPlanDefinition>> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin.from('folio_subscription_plans').select('*'),
        'read folio_subscription_plans'
      ) as PlanRow[];

      if (rows.length > 0) {
        const next = cloneDefaultPlans();
        for (const r of rows) {
          if (r.id in next) {
            const def = next[r.id];
            next[r.id] = {
              id: r.id,
              name: r.name || def.name,
              monthlyInr: r.monthly_inr,
              annualInr: r.annual_inr,
              monthlyUsd: r.monthly_usd,
              annualUsd: r.annual_usd,
              maxFileMb: r.max_file_mb,
              maxRows: r.max_rows,
              pdfLimitPerMonth: r.pdf_limit_per_month,
              pdfFairUseCap: r.pdf_fair_use_cap ?? def.pdfFairUseCap,
              aiQueriesPerMonth: r.ai_queries_per_month ?? def.aiQueriesPerMonth,
              teamSeats: r.team_seats,
              features: r.features ? { ...def.features, ...r.features } : def.features,
            };
          }
        }
        this.plans = next;
      }
    }
    return this.plans;
  }

  getPlan(planId: PlanId): ServerPlanDefinition {
    return this.plans[planId] ?? this.plans.free;
  }

  async getPlanAsync(planId: PlanId): Promise<ServerPlanDefinition> {
    const catalog = await this.getPlanCatalogAsync();
    return catalog[planId] ?? catalog.free;
  }

  async updatePlanConfig(
    planId: PlanId,
    patch: Partial<Pick<ServerPlanDefinition, 'monthlyInr' | 'annualInr' | 'monthlyUsd' | 'annualUsd' | 'maxFileMb' | 'maxRows' | 'pdfLimitPerMonth' | 'teamSeats'>>
  ): Promise<ServerPlanDefinition> {
    await this.getPlanCatalogAsync();
    const existing = this.plans[planId];
    if (!existing) throw new Error('Invalid planId');
    if (typeof patch.monthlyInr === 'number' && patch.monthlyInr >= 0) existing.monthlyInr = Math.round(patch.monthlyInr);
    if (typeof patch.annualInr === 'number' && patch.annualInr >= 0) existing.annualInr = Math.round(patch.annualInr);
    if (typeof patch.monthlyUsd === 'number' && patch.monthlyUsd >= 0) existing.monthlyUsd = Math.round(patch.monthlyUsd);
    if (typeof patch.annualUsd === 'number' && patch.annualUsd >= 0) existing.annualUsd = Math.round(patch.annualUsd);
    if (typeof patch.maxFileMb === 'number' && patch.maxFileMb >= 1) existing.maxFileMb = Math.round(patch.maxFileMb);
    if (typeof patch.maxRows === 'number' && patch.maxRows >= 100) existing.maxRows = Math.round(patch.maxRows);
    if (patch.pdfLimitPerMonth === null || (typeof patch.pdfLimitPerMonth === 'number' && patch.pdfLimitPerMonth >= 1)) {
      existing.pdfLimitPerMonth = patch.pdfLimitPerMonth;
    }
    if (typeof patch.teamSeats === 'number' && patch.teamSeats >= 1) existing.teamSeats = Math.round(patch.teamSeats);

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_subscription_plans')
          .update({
            monthly_inr: existing.monthlyInr,
            annual_inr: existing.annualInr,
            monthly_usd: existing.monthlyUsd,
            annual_usd: existing.annualUsd,
            max_file_mb: existing.maxFileMb,
            max_rows: existing.maxRows,
            pdf_limit_per_month: existing.pdfLimitPerMonth,
            team_seats: existing.teamSeats,
            updated_at: new Date().toISOString(),
          })
          .eq('id', planId),
        'update folio_subscription_plans'
      );
    }

    return existing;
  }

  listServices(): ServiceOffering[] {
    return this.services;
  }

  listPromoOffers(includeDisabled = false): PromoOffer[] {
    return includeDisabled ? this.promoOffers : this.promoOffers.filter((o) => o.enabled);
  }

  async listPromoOffersAsync(includeDisabled = false): Promise<PromoOffer[]> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin.from('folio_promo_offers').select('*'),
        'read folio_promo_offers'
      ) as PromoOfferRow[];
      if (rows.length > 0) {
        const orderIndex = new Map(DEFAULT_PROMO_OFFERS.map((o, idx) => [o.id, idx]));
        this.promoOffers = rows
          .map((r) => ({
            id: r.id,
            title: r.title,
            planId: r.plan_id,
            promoPriceInr: r.promo_price_inr,
            regularPriceInr: r.regular_price_inr,
            durationMonths: r.duration_months,
            maxRedemptions: r.max_redemptions,
            redemptionsCount: r.redemptions_count,
            expiresAt: r.expires_at,
            terms: r.terms,
            enabled: r.enabled,
          }))
          .sort((a, b) => (orderIndex.get(a.id) ?? 99) - (orderIndex.get(b.id) ?? 99));
      }
    }
    return this.listPromoOffers(includeDisabled);
  }

  async updatePromoOffer(
    offerId: string,
    patch: Partial<Pick<PromoOffer, 'promoPriceInr' | 'durationMonths' | 'maxRedemptions' | 'expiresAt' | 'terms' | 'enabled' | 'title'>>
  ): Promise<PromoOffer | null> {
    await this.listPromoOffersAsync(true);
    const offer = this.promoOffers.find((o) => o.id === offerId);
    if (!offer) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) offer.title = patch.title.trim().slice(0, 120);
    if (typeof patch.promoPriceInr === 'number' && patch.promoPriceInr >= 0) offer.promoPriceInr = Math.round(patch.promoPriceInr);
    if (typeof patch.durationMonths === 'number' && patch.durationMonths >= 0) offer.durationMonths = Math.round(patch.durationMonths);
    if (typeof patch.maxRedemptions === 'number' && patch.maxRedemptions >= 1) offer.maxRedemptions = Math.round(patch.maxRedemptions);
    if (typeof patch.expiresAt === 'string' && !Number.isNaN(Date.parse(patch.expiresAt))) offer.expiresAt = patch.expiresAt;
    if (typeof patch.terms === 'string' && patch.terms.trim()) offer.terms = patch.terms.trim().slice(0, 400);
    if (typeof patch.enabled === 'boolean') offer.enabled = patch.enabled;

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_promo_offers')
          .update({
            title: offer.title,
            promo_price_inr: offer.promoPriceInr,
            duration_months: offer.durationMonths,
            max_redemptions: offer.maxRedemptions,
            expires_at: offer.expiresAt,
            terms: offer.terms,
            enabled: offer.enabled,
            updated_at: new Date().toISOString(),
          })
          .eq('id', offerId),
        'update folio_promo_offers'
      );
    }

    return offer;
  }

  listPromoCoupons(): PromoCoupon[] {
    return Array.from(this.promoCoupons.values());
  }

  async listPromoCouponsAsync(): Promise<PromoCoupon[]> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin.from('folio_promo_codes').select('*'),
        'read folio_promo_codes'
      ) as PromoCodeRow[];
      this.promoCoupons.clear();
      for (const r of rows) {
        this.promoCoupons.set(r.code.toUpperCase(), {
          code: r.code.toUpperCase(),
          description: r.description,
          applicablePlans: Array.isArray(r.applicable_plans) ? r.applicable_plans : [],
          discountType: r.discount_type,
          discountValue: r.discount_value,
          maxRedemptions: r.max_redemptions,
          redemptionsCount: r.redemptions_count,
          expiresAt: r.expires_at,
          enabled: r.enabled,
        });
      }
    }
    return this.listPromoCoupons();
  }

  async upsertPromoCoupon(coupon: PromoCoupon): Promise<PromoCoupon> {
    const code = coupon.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
    if (!code) throw new Error('Coupon code is required.');
    const clean: PromoCoupon = {
      ...coupon,
      code,
      applicablePlans: coupon.applicablePlans.filter((p) => p in this.plans),
    };

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin.from('folio_promo_codes').upsert({
          code: clean.code,
          description: clean.description,
          applicable_plans: clean.applicablePlans,
          discount_type: clean.discountType,
          discount_value: clean.discountValue,
          max_redemptions: clean.maxRedemptions,
          redemptions_count: clean.redemptionsCount,
          expires_at: clean.expiresAt,
          enabled: clean.enabled,
        }),
        'upsert folio_promo_codes'
      );
    }

    this.promoCoupons.set(code, clean);
    return clean;
  }

  async validateCoupon(
    rawCode: string,
    planId: PlanId,
    billingCycle: BillingCycle
  ): Promise<{
    valid: boolean;
    coupon?: PromoCoupon;
    discountInr: number;
    finalInr: number;
    subtotalInr: number;
    reason?: string;
  }> {
    if (this.supabaseAdmin) {
      await Promise.all([this.getPlanCatalogAsync(), this.listPromoCouponsAsync()]);
    }
    const plan = this.getPlan(planId);
    const subtotalInr = billingCycle === 'annual' ? plan.annualInr : plan.monthlyInr;
    const code = rawCode.trim().toUpperCase();
    const coupon = this.promoCoupons.get(code);
    if (!coupon || !coupon.enabled) {
      return { valid: false, discountInr: 0, finalInr: subtotalInr, subtotalInr, reason: 'Invalid or disabled promo code.' };
    }
    if (Date.parse(coupon.expiresAt) <= Date.now()) {
      return { valid: false, discountInr: 0, finalInr: subtotalInr, subtotalInr, reason: 'This promo code has expired.' };
    }
    if (coupon.redemptionsCount >= coupon.maxRedemptions) {
      return { valid: false, discountInr: 0, finalInr: subtotalInr, subtotalInr, reason: 'Promotional redemption cap reached.' };
    }
    if (coupon.applicablePlans.length > 0 && !coupon.applicablePlans.includes(planId)) {
      return { valid: false, discountInr: 0, finalInr: subtotalInr, subtotalInr, reason: `Code ${code} is not valid for the ${plan.name} plan.` };
    }
    if (coupon.discountType === 'override_inr' && billingCycle === 'annual') {
      return { valid: false, discountInr: 0, finalInr: subtotalInr, subtotalInr, reason: `Launch offer ${code} applies to monthly billing.` };
    }

    let finalInr = subtotalInr;
    if (coupon.discountType === 'percent') {
      finalInr = Math.max(1, Math.round(subtotalInr * (1 - coupon.discountValue / 100)));
    } else if (coupon.discountType === 'fixed_inr') {
      finalInr = Math.max(1, subtotalInr - coupon.discountValue);
    } else if (coupon.discountType === 'override_inr') {
      finalInr = Math.min(subtotalInr, Math.max(1, coupon.discountValue));
    }

    return {
      valid: true,
      coupon,
      subtotalInr,
      discountInr: Math.max(0, subtotalInr - finalInr),
      finalInr,
    };
  }

  async incrementCouponRedemption(code: string | null | undefined): Promise<void> {
    if (!code) return;
    const upper = code.trim().toUpperCase();

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_redeem_promo_coupon', { p_code: upper }),
        'rpc folio_redeem_promo_coupon'
      );
      await Promise.all([this.listPromoCouponsAsync(), this.listPromoOffersAsync(true)]);
      return;
    }

    const coupon = this.promoCoupons.get(upper);
    if (coupon && coupon.redemptionsCount < coupon.maxRedemptions) {
      coupon.redemptionsCount += 1;
    }
    if (upper === 'STUDENT49') {
      const offer = this.promoOffers.find((o) => o.id === 'offer-student-launch');
      if (offer && offer.redemptionsCount < offer.maxRedemptions) offer.redemptionsCount += 1;
    } else if (upper === 'PRO199') {
      const offer = this.promoOffers.find((o) => o.id === 'offer-pro-launch');
      if (offer && offer.redemptionsCount < offer.maxRedemptions) offer.redemptionsCount += 1;
    }
  }

  /* ---------------------- User Profiles & Auth ------------------------ */

  toPublicUser(user: StoredUser): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      plan: user.plan,
      status: user.status,
      organizationId: user.organizationId,
      oneTimePdfCredits: user.oneTimePdfCredits,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
    };
  }

  private rowToPublicUser(row: ProfileRow): PublicUser {
    const validPlan: PlanId = row.plan in this.plans ? row.plan : 'free';
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role === 'admin' ? 'admin' : 'analyst',
      plan: validPlan,
      status: row.status === 'suspended' ? 'suspended' : 'active',
      organizationId: row.organization_id ?? null,
      oneTimePdfCredits: Math.max(0, Number(row.one_time_pdf_credits ?? 0)),
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    };
  }

  private rowToSubscription(row: SubscriptionRow): SubscriptionRecord {
    return {
      id: row.id,
      userId: row.user_id,
      planId: row.plan_id,
      billingCycle: row.billing_cycle,
      status: row.status,
      startDate: row.start_date,
      expiryDate: row.expiry_date,
      nextBillingDate: row.next_billing_date,
      paymentId: row.payment_id,
      gatewaySubscriptionId: row.gateway_subscription_id,
      trialStatus: row.trial_status,
      cancellationStatus: row.cancellation_status,
      autoRenew: row.auto_renew,
      updatedAt: row.updated_at,
    };
  }

  private rowToOrder(row: OrderRow): PaymentOrderRecord {
    return {
      orderId: row.order_id,
      userId: row.user_id,
      planId: row.plan_id,
      serviceId: row.service_id,
      billingCycle: row.billing_cycle || 'monthly',
      subtotalPaise:
        typeof row.subtotal_paise === 'number'
          ? row.subtotal_paise
          : row.amount_paise + (row.discount_paise || 0),
      discountPaise: row.discount_paise || 0,
      amountPaise: row.amount_paise,
      currency: 'INR',
      promoCode: row.promo_code,
      provider: row.provider,
      status: row.status,
      paymentId: row.payment_id ?? undefined,
      subscriptionId: row.subscription_id,
      refundStatus: row.refund_status || 'none',
      refundAmountPaise: row.refund_amount_paise || 0,
      failureReason: row.failure_reason,
      createdAt: row.created_at,
      paidAt: row.paid_at ?? undefined,
    };
  }

  private rowToInvoice(row: InvoiceRow): InvoiceRecord {
    return {
      id: row.id,
      invoiceNumber: row.invoice_number,
      userId: row.user_id,
      orderId: row.order_id,
      planOrService: row.plan_or_service,
      billingCycle: row.billing_cycle,
      subtotalPaise: row.subtotal_paise,
      discountPaise: row.discount_paise,
      totalPaise: row.total_paise,
      currency: 'INR',
      status: row.status,
      issuedAt: row.issued_at,
    };
  }

  private rowToOrganization(row: OrganizationRow): OrganizationRecord {
    return {
      id: row.id,
      name: row.name,
      ownerId: row.owner_id,
      planId: row.plan_id,
      seatLimit: row.seat_limit,
      brandName: row.brand_name || row.name,
      createdAt: row.created_at,
    };
  }

  private rowToTeamMember(row: TeamMemberRow): TeamMemberRecord {
    return {
      id: row.id,
      organizationId: row.organization_id,
      email: row.email,
      role: row.role,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  private rowToEnquiry(row: EnquiryRow): EnterpriseEnquiry {
    return {
      id: row.id,
      name: row.name,
      companyName: row.company_name,
      businessEmail: row.business_email,
      teamSize: row.team_size,
      requirements: row.requirements,
      enquiryType: row.enquiry_type,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  async createLocalUser(input: {
    email: string;
    name: string;
    password: string;
    role?: UserRole;
    plan?: PlanId;
  }): Promise<StoredUser> {
    const email = input.email.trim().toLowerCase();
    if (this.userIdByEmail.has(email)) {
      throw new Error('ACCOUNT_EXISTS');
    }
    const now = new Date().toISOString();
    const user: StoredUser = {
      id: crypto.randomUUID(),
      email,
      name: input.name || email.split('@')[0],
      role: input.role ?? 'analyst',
      plan: input.plan ?? 'free',
      status: 'active',
      organizationId: null,
      oneTimePdfCredits: 0,
      passwordHash: await hashPassword(input.password),
      createdAt: now,
      lastLoginAt: null,
    };
    this.usersById.set(user.id, user);
    this.userIdByEmail.set(email, user.id);

    this.subscriptionsByUser.set(user.id, {
      id: crypto.randomUUID(),
      userId: user.id,
      planId: user.plan,
      billingCycle: 'forever',
      status: 'active',
      startDate: now,
      expiryDate: null,
      nextBillingDate: null,
      paymentId: null,
      gatewaySubscriptionId: null,
      trialStatus: 'none',
      cancellationStatus: 'none',
      autoRenew: false,
      updatedAt: now,
    });
    return user;
  }

  async authenticateLocal(email: string, password: string): Promise<StoredUser | null> {
    await this.ensureInitialized();
    const id = this.userIdByEmail.get(email.trim().toLowerCase());
    if (!id) {
      await verifyPassword(password, `scrypt:${'00'.repeat(16)}:${'00'.repeat(64)}`);
      return null;
    }
    const user = this.usersById.get(id);
    if (!user) return null;
    const valid = await verifyPassword(password, user.passwordHash);
    return valid ? user : null;
  }

  private async ensureBaselineSubscription(
    userId: string,
    planId: PlanId,
    nowIso: string
  ): Promise<void> {
    const existingSub = await this.getSubscriptionForUser(userId);
    if (existingSub) return;
    await this.saveSubscription({
      id: crypto.randomUUID(),
      userId,
      planId,
      billingCycle: 'forever',
      status: 'active',
      startDate: nowIso,
      expiryDate: null,
      nextBillingDate: null,
      paymentId: null,
      gatewaySubscriptionId: null,
      trialStatus: 'none',
      cancellationStatus: 'none',
      autoRenew: false,
      updatedAt: nowIso,
    });
  }

  async verifySupabaseBearer(token: string): Promise<PublicUser | null> {
    await this.ensureInitialized();
    if (!this.supabaseAdmin) return null;

    const { data, error } = await this.supabaseAdmin.auth.getUser(token);
    if (error || !data?.user || !data.user.email) {
      logServerEvent('warn', 'auth.supabase_bearer_rejected', {
        reason: error?.message ?? 'missing_user_or_email',
      });
      return null;
    }

    const sbUser = data.user;
    const email = data.user.email.toLowerCase();
    const appRole: UserRole = sbUser.app_metadata?.role === 'admin' ? 'admin' : 'analyst';
    const appPlanRaw = sbUser.app_metadata?.plan as PlanId | undefined;
    const appPlan: PlanId = appPlanRaw && appPlanRaw in this.plans ? appPlanRaw : 'free';
    const displayName =
      typeof sbUser.user_metadata?.full_name === 'string' && sbUser.user_metadata.full_name.trim()
        ? sbUser.user_metadata.full_name.trim().slice(0, 80)
        : email.split('@')[0];
    const nowIso = new Date().toISOString();

    const existingRow = assertDbSuccess(
      await this.supabaseAdmin
        .from('folio_profiles')
        .select('*')
        .eq('id', sbUser.id)
        .maybeSingle<ProfileRow>(),
      'read folio_profiles'
    );

    if (existingRow) {
      const effectiveRole: UserRole = appRole === 'admin' ? 'admin' : existingRow.role;
      assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_profiles')
          .update({ last_login_at: nowIso, role: effectiveRole })
          .eq('id', sbUser.id),
        'update folio_profiles last_login_at'
      );
      await this.ensureBaselineSubscription(existingRow.id, existingRow.plan, nowIso);
      const pub = this.rowToPublicUser({
        ...existingRow,
        role: effectiveRole,
        last_login_at: nowIso,
      });
      if (pub.status === 'suspended') return null;
      return await this.reconcileSubscriptionExpiry(pub);
    }

    const insertRes = await this.supabaseAdmin
      .from('folio_profiles')
      .insert({
        id: sbUser.id,
        email,
        name: displayName,
        role: appRole,
        plan: appPlan,
        status: 'active',
        one_time_pdf_credits: 0,
        created_at: sbUser.created_at || nowIso,
        last_login_at: nowIso,
      })
      .select('*')
      .single<ProfileRow>();

    let profileRow: ProfileRow | null = insertRes.data ?? null;
    if (insertRes.error) {
      if (!isUniqueViolationError(insertRes.error)) {
        logServerEvent('error', 'auth.profile_insert_failed', {
          userId: sbUser.id,
          email,
          code: insertRes.error.code ?? 'unknown',
          message: insertRes.error.message,
        });
        throw new DatabasePersistenceError('insert folio_profiles', insertRes.error.message);
      }

      // 1. Concurrent request for the exact same Supabase user ID -> re-read idempotently
      const racedRow = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_profiles')
          .select('*')
          .eq('id', sbUser.id)
          .maybeSingle<ProfileRow>(),
        'read raced folio_profiles'
      );
      if (racedRow) {
        profileRow = racedRow;
      } else {
        // 2. Email uniqueness collision: check whether it belongs to another active Auth user or an orphan
        const emailOwner = assertDbSuccess(
          await this.supabaseAdmin
            .from('folio_profiles')
            .select('id')
            .eq('email', email)
            .maybeSingle<{ id: string }>(),
          'read folio_profiles by email'
        );
        logServerEvent('warn', 'auth.profile_email_collision', {
          userId: sbUser.id,
          conflictingProfileId: emailOwner?.id ?? 'unknown',
          email,
        });
        return null;
      }
    }

    if (!profileRow) {
      throw new DatabasePersistenceError('insert folio_profiles', 'Expected profile row was not returned.');
    }

    await this.ensureBaselineSubscription(profileRow.id, profileRow.plan, nowIso);
    logServerEvent('info', 'auth.supabase_profile_initialized', {
      userId: profileRow.id,
      email,
      plan: profileRow.plan,
    });

    return this.rowToPublicUser(profileRow);
  }

  async reconcileSubscriptionExpiry(user: PublicUser): Promise<PublicUser> {
    const sub = await this.getSubscriptionForUser(user.id);
    if (!sub || sub.planId === 'free') return user;
    if (sub.expiryDate && Date.parse(sub.expiryDate) <= Date.now() && (sub.status === 'active' || sub.status === 'trialing')) {
      sub.status = 'expired';
      if (sub.trialStatus === 'active') sub.trialStatus = 'expired';
      sub.autoRenew = false;
      sub.updatedAt = new Date().toISOString();
      await this.saveSubscription(sub);

      // Revert user's effective plan to free while preserving all user data/history
      const updated = await this.updateUser(user.id, { plan: 'free' });
      return updated ?? { ...user, plan: 'free' };
    }
    return user;
  }

  async getUserById(id: string): Promise<PublicUser | null> {
    await this.ensureInitialized();
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_profiles')
          .select('*')
          .eq('id', id)
          .maybeSingle<ProfileRow>(),
        'getUserById folio_profiles'
      );
      if (data) return await this.reconcileSubscriptionExpiry(this.rowToPublicUser(data));
      return null;
    }

    const local = this.usersById.get(id);
    if (local) return await this.reconcileSubscriptionExpiry(this.toPublicUser(local));
    return null;
  }

  getLocalUserByEmail(email: string): StoredUser | null {
    const id = this.userIdByEmail.get(email.trim().toLowerCase());
    return id ? (this.usersById.get(id) ?? null) : null;
  }

  markLoginSuccess(userId: string): void {
    const user = this.usersById.get(userId);
    if (user) {
      user.lastLoginAt = new Date().toISOString();
    }
  }

  async updateUser(
    targetUserId: string,
    patch: { role?: UserRole; plan?: PlanId; status?: UserStatus; organizationId?: string | null; oneTimePdfCredits?: number }
  ): Promise<PublicUser | null> {
    await this.ensureInitialized();

    if (this.supabaseAdmin) {
      const dbPatch: Record<string, string | number | null> = {};
      if (patch.role) dbPatch.role = patch.role;
      if (patch.plan) dbPatch.plan = patch.plan;
      if (patch.status) dbPatch.status = patch.status;
      if (patch.organizationId !== undefined) dbPatch.organization_id = patch.organizationId;
      if (typeof patch.oneTimePdfCredits === 'number') {
        dbPatch.one_time_pdf_credits = Math.max(0, Math.round(patch.oneTimePdfCredits));
      }

      if (Object.keys(dbPatch).length === 0) {
        return this.getUserById(targetUserId);
      }

      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_profiles')
          .update(dbPatch)
          .eq('id', targetUserId)
          .select('*')
          .maybeSingle<ProfileRow>(),
        'update folio_profiles'
      );

      if (patch.role && data) {
        await this.supabaseAdmin.auth.admin
          .updateUserById(targetUserId, { app_metadata: { role: patch.role } })
          .catch(() => {});
      }
      return data ? this.rowToPublicUser(data) : null;
    }

    const local = this.usersById.get(targetUserId);
    if (local) {
      if (patch.role) local.role = patch.role;
      if (patch.plan) local.plan = patch.plan;
      if (patch.status) local.status = patch.status;
      if (patch.organizationId !== undefined) local.organizationId = patch.organizationId;
      if (typeof patch.oneTimePdfCredits === 'number') local.oneTimePdfCredits = Math.max(0, patch.oneTimePdfCredits);
      return this.toPublicUser(local);
    }

    return null;
  }

  async addOneTimePdfCredit(userId: string, delta = 1): Promise<number> {
    await this.ensureInitialized();
    if (this.supabaseAdmin) {
      const credits = assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_add_pdf_credit', {
          p_user_id: userId,
          p_delta: Math.round(delta),
        }),
        'rpc folio_add_pdf_credit'
      );
      return Number(credits ?? 0);
    }

    const local = this.usersById.get(userId);
    if (!local) throw new Error('USER_NOT_FOUND');
    local.oneTimePdfCredits = Math.max(0, local.oneTimePdfCredits + Math.round(delta));
    return local.oneTimePdfCredits;
  }

  async deleteUserAccount(userId: string): Promise<boolean> {
    await this.ensureInitialized();

    if (this.supabaseAdmin) {
      const deleted = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_profiles')
          .delete()
          .eq('id', userId)
          .select('id'),
        'delete folio_profiles'
      ) as { id: string }[];
      await this.supabaseAdmin.auth.admin.deleteUser(userId).catch(() => {});
      return deleted.length > 0;
    }

    const local = this.usersById.get(userId);
    if (local) {
      this.userIdByEmail.delete(local.email);
      this.usersById.delete(userId);
    }
    this.subscriptionsByUser.delete(userId);
    return Boolean(local);
  }

  async listPublicUsers(): Promise<PublicUser[]> {
    await this.ensureInitialized();
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_profiles')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(250),
        'list folio_profiles'
      ) as ProfileRow[];
      return data.map((r) => this.rowToPublicUser(r));
    }
    return Array.from(this.usersById.values())
      .map((u) => this.toPublicUser(u))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /* ---------------------- Subscriptions & Trials ---------------------- */

  async getSubscriptionForUser(userId: string): Promise<SubscriptionRecord | null> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_subscriptions')
          .select('*')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle<SubscriptionRow>(),
        'read folio_subscriptions'
      );
      return data ? this.rowToSubscription(data) : null;
    }

    return this.subscriptionsByUser.get(userId) ?? null;
  }

  async saveSubscription(sub: SubscriptionRecord): Promise<SubscriptionRecord> {
    if (this.supabaseAdmin) {
      const saved = assertDbRow(
        await this.supabaseAdmin
          .from('folio_subscriptions')
          .upsert({
            id: sub.id,
            user_id: sub.userId,
            plan_id: sub.planId,
            billing_cycle: sub.billingCycle,
            status: sub.status,
            start_date: sub.startDate,
            expiry_date: sub.expiryDate,
            next_billing_date: sub.nextBillingDate,
            payment_id: sub.paymentId,
            gateway_subscription_id: sub.gatewaySubscriptionId,
            trial_status: sub.trialStatus,
            cancellation_status: sub.cancellationStatus,
            auto_renew: sub.autoRenew,
            updated_at: sub.updatedAt,
          })
          .select('*')
          .single<SubscriptionRow>(),
        'upsert folio_subscriptions'
      );
      return this.rowToSubscription(saved);
    }

    this.subscriptionsByUser.set(sub.userId, sub);
    return sub;
  }

  async activatePaidSubscription(input: {
    userId: string;
    planId: PlanId;
    billingCycle: BillingCycle;
    paymentId: string;
    gatewaySubscriptionId?: string | null;
  }): Promise<SubscriptionRecord> {
    const existing = await this.getSubscriptionForUser(input.userId);
    const now = new Date();
    const durationDays = input.billingCycle === 'annual' ? 365 : 30;
    const expiry = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000).toISOString();

    const sub: SubscriptionRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      userId: input.userId,
      planId: input.planId,
      billingCycle: input.billingCycle,
      status: 'active',
      startDate: now.toISOString(),
      expiryDate: expiry,
      nextBillingDate: expiry,
      paymentId: input.paymentId,
      gatewaySubscriptionId: input.gatewaySubscriptionId ?? existing?.gatewaySubscriptionId ?? null,
      trialStatus: existing?.trialStatus === 'active' ? 'converted' : (existing?.trialStatus ?? 'none'),
      cancellationStatus: 'none',
      autoRenew: true,
      updatedAt: now.toISOString(),
    };

    const saved = await this.saveSubscription(sub);
    await this.updateUser(input.userId, { plan: input.planId });
    return saved;
  }

  async startProFreeTrial(userId: string): Promise<{ subscription: SubscriptionRecord; user: PublicUser }> {
    const existing = await this.getSubscriptionForUser(userId);
    if (existing && (existing.trialStatus !== 'none' || (existing.planId !== 'free' && existing.status === 'active'))) {
      throw new Error('TRIAL_ALREADY_USED');
    }

    const now = new Date();
    const expiry = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const sub: SubscriptionRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      userId,
      planId: 'pro',
      billingCycle: 'trial',
      status: 'trialing',
      startDate: now.toISOString(),
      expiryDate: expiry,
      nextBillingDate: null, // No automatic charging on trial end
      paymentId: null,
      gatewaySubscriptionId: null,
      trialStatus: 'active',
      cancellationStatus: 'none',
      autoRenew: false,
      updatedAt: now.toISOString(),
    };

    const saved = await this.saveSubscription(sub);
    const updatedUser = await this.updateUser(userId, { plan: 'pro' });
    if (!updatedUser) throw new Error('USER_NOT_FOUND');
    return { subscription: saved, user: updatedUser };
  }

  async cancelSubscription(userId: string, immediate = false): Promise<{ subscription: SubscriptionRecord | null; user: PublicUser | null }> {
    const existing = await this.getSubscriptionForUser(userId);
    const nowIso = new Date().toISOString();

    if (!existing) {
      const updated = await this.updateUser(userId, { plan: 'free' });
      return { subscription: null, user: updated };
    }

    if (immediate || existing.status === 'trialing' || existing.planId === 'free') {
      existing.status = 'cancelled';
      existing.cancellationStatus = 'cancelled';
      existing.autoRenew = false;
      existing.nextBillingDate = null;
      existing.expiryDate = nowIso;
      if (existing.trialStatus === 'active') existing.trialStatus = 'expired';
      existing.updatedAt = nowIso;
      const saved = await this.saveSubscription(existing);
      const updated = await this.updateUser(userId, { plan: 'free' });
      return { subscription: saved, user: updated };
    }

    existing.cancellationStatus = 'cancel_at_period_end';
    existing.autoRenew = false;
    existing.nextBillingDate = null;
    existing.updatedAt = nowIso;
    const saved = await this.saveSubscription(existing);
    const user = await this.getUserById(userId);
    return { subscription: saved, user };
  }

  async renewSubscription(userId: string, paymentId: string): Promise<SubscriptionRecord | null> {
    const existing = await this.getSubscriptionForUser(userId);
    if (!existing || existing.planId === 'free') return null;

    const baseTime = existing.expiryDate && Date.parse(existing.expiryDate) > Date.now()
      ? Date.parse(existing.expiryDate)
      : Date.now();
    const durationDays = existing.billingCycle === 'annual' ? 365 : 30;
    const nextExpiry = new Date(baseTime + durationDays * 24 * 60 * 60 * 1000).toISOString();

    existing.status = 'active';
    existing.cancellationStatus = 'none';
    existing.autoRenew = true;
    existing.paymentId = paymentId;
    existing.expiryDate = nextExpiry;
    existing.nextBillingDate = nextExpiry;
    existing.updatedAt = new Date().toISOString();
    const saved = await this.saveSubscription(existing);
    await this.updateUser(userId, { plan: existing.planId });
    return saved;
  }

  async listAllSubscriptions(): Promise<SubscriptionRecord[]> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_subscriptions')
          .select('*')
          .order('updated_at', { ascending: false })
          .limit(500),
        'list folio_subscriptions'
      ) as SubscriptionRow[];
      return data.map((r) => this.rowToSubscription(r));
    }
    return Array.from(this.subscriptionsByUser.values());
  }

  /* ---------------------- Orders, Invoices & Refunds ------------------ */

  async createPaymentOrder(order: PaymentOrderRecord): Promise<PaymentOrderRecord> {
    if (this.supabaseAdmin) {
      const row = assertDbRow(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .insert({
            order_id: order.orderId,
            user_id: order.userId,
            plan_id: order.planId,
            service_id: order.serviceId ?? null,
            billing_cycle: order.billingCycle,
            subtotal_paise: order.subtotalPaise,
            discount_paise: order.discountPaise,
            amount_paise: order.amountPaise,
            currency: order.currency,
            promo_code: order.promoCode ?? null,
            provider: order.provider,
            status: order.status,
            refund_status: order.refundStatus,
            refund_amount_paise: order.refundAmountPaise,
            created_at: order.createdAt,
          })
          .select('*')
          .single<OrderRow>(),
        'insert folio_payment_orders'
      );
      return this.rowToOrder(row);
    }

    this.paymentOrders.set(order.orderId, order);
    if (this.paymentOrders.size > 5000) {
      const oldestKey = this.paymentOrders.keys().next().value;
      if (oldestKey) this.paymentOrders.delete(oldestKey);
    }
    return order;
  }

  async getPaymentOrder(orderId: string): Promise<PaymentOrderRecord | null> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .select('*')
          .eq('order_id', orderId)
          .maybeSingle<OrderRow>(),
        'read folio_payment_orders'
      );
      return data ? this.rowToOrder(data) : null;
    }

    return this.paymentOrders.get(orderId) ?? null;
  }

  async isPaymentIdUsed(paymentId: string): Promise<boolean> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .select('order_id')
          .eq('payment_id', paymentId)
          .in('status', ['paid', 'refunded'])
          .maybeSingle(),
        'check isPaymentIdUsed'
      );
      return Boolean(data);
    }

    return this.usedPaymentIds.has(paymentId);
  }

  async markOrderAuthorized(orderId: string, paymentId: string): Promise<PaymentOrderRecord | null> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .update({ status: 'authorized', payment_id: paymentId })
          .eq('order_id', orderId)
          .neq('status', 'paid')
          .select('*')
          .maybeSingle<OrderRow>(),
        'authorize folio_payment_orders'
      );
      return data ? this.rowToOrder(data) : null;
    }

    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status === 'paid') return null;
    order.status = 'authorized';
    order.paymentId = paymentId;
    this.paymentOrders.set(orderId, order);
    return order;
  }

  async markOrderFailed(orderId: string, reason: string): Promise<PaymentOrderRecord | null> {
    const cleanReason = reason.slice(0, 240);
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .update({ status: 'failed', failure_reason: cleanReason })
          .eq('order_id', orderId)
          .neq('status', 'paid')
          .select('*')
          .maybeSingle<OrderRow>(),
        'fail folio_payment_orders'
      );
      return data ? this.rowToOrder(data) : null;
    }

    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status === 'paid') return null;
    order.status = 'failed';
    order.failureReason = cleanReason;
    this.paymentOrders.set(orderId, order);
    return order;
  }

  async markOrderPaid(orderId: string, paymentId: string, subscriptionId?: string | null): Promise<PaymentOrderRecord | null> {
    const paidAt = new Date().toISOString();

    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_mark_order_paid_atomic', {
          p_order_id: orderId,
          p_payment_id: paymentId,
          p_paid_at: paidAt,
          p_subscription_id: subscriptionId ?? null,
        }),
        'rpc folio_mark_order_paid_atomic'
      ) as OrderRow[];

      const row = Array.isArray(rows) ? rows[0] : rows;
      return row ? this.rowToOrder(row) : null;
    }

    const order = this.paymentOrders.get(orderId);
    if (!order || order.status === 'paid' || this.usedPaymentIds.has(paymentId)) {
      return null;
    }
    order.status = 'paid';
    order.paymentId = paymentId;
    order.paidAt = paidAt;
    order.subscriptionId = subscriptionId ?? order.subscriptionId ?? null;
    this.paymentOrders.set(orderId, order);
    this.usedPaymentIds.add(paymentId);
    return order;
  }

  /**
   * Single-transaction ACID payment settlement: atomically finalizes order,
   * redeems coupon, generates invoice, and activates subscription or grants
   * one-time PDF credits. Returns null if the order or paymentId was already processed.
   */
  async finalizePaidOrder(
    orderId: string,
    paymentId: string
  ): Promise<{
    order: PaymentOrderRecord;
    invoice: InvoiceRecord;
    subscription: SubscriptionRecord | null;
    user: PublicUser | null;
  } | null> {
    const paidAt = new Date().toISOString();

    if (this.supabaseAdmin) {
      const preOrder = await this.getPaymentOrder(orderId);
      if (!preOrder) return null;
      await this.getPlanCatalogAsync();

      const label =
        preOrder.planId === 'service'
          ? (this.services.find((s) => s.id === preOrder.serviceId)?.name ?? 'Folio Add-on Service')
          : `Folio ${this.getPlan(preOrder.planId).name} Plan`;
      const durationDays = preOrder.billingCycle === 'annual' ? 365 : 30;

      const rows = assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_finalize_paid_order', {
          p_order_id: orderId,
          p_payment_id: paymentId,
          p_paid_at: paidAt,
          p_plan_or_service: label,
          p_duration_days: durationDays,
        }),
        'rpc folio_finalize_paid_order'
      ) as {
        finalized: boolean;
        order_id: string;
        user_id: string;
        plan_id: PlanId | 'service';
        service_id: string | null;
        billing_cycle: BillingCycle | 'one_time';
        subtotal_paise: number;
        discount_paise: number;
        amount_paise: number;
        promo_code: string | null;
        payment_id: string;
        paid_at: string;
        subscription_id: string | null;
        invoice_id: string;
        invoice_number: string;
      }[];

      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row || !row.finalized) return null;

      if (row.promo_code) {
        await Promise.all([this.listPromoCouponsAsync(), this.listPromoOffersAsync(true)]);
      }

      const [subscription, user] = await Promise.all([
        this.getSubscriptionForUser(row.user_id),
        this.getUserById(row.user_id),
      ]);

      const order: PaymentOrderRecord = {
        ...preOrder,
        status: 'paid',
        paymentId: row.payment_id,
        paidAt: row.paid_at,
        subscriptionId: row.subscription_id,
      };
      const invoice: InvoiceRecord = {
        id: row.invoice_id,
        invoiceNumber: row.invoice_number,
        userId: row.user_id,
        orderId: row.order_id,
        planOrService: label,
        billingCycle: row.billing_cycle,
        subtotalPaise: row.subtotal_paise,
        discountPaise: row.discount_paise,
        totalPaise: row.amount_paise,
        currency: 'INR',
        status: 'paid',
        issuedAt: row.paid_at,
      };

      return { order, invoice, subscription, user };
    }

    const paidOrder = await this.markOrderPaid(orderId, paymentId);
    if (!paidOrder) return null;

    await this.incrementCouponRedemption(paidOrder.promoCode);
    const invoice = await this.createInvoiceForOrder(paidOrder);

    let subscription = await this.getSubscriptionForUser(paidOrder.userId);
    if (paidOrder.planId === 'service') {
      if (paidOrder.serviceId === 'premium-pdf') {
        await this.addOneTimePdfCredit(paidOrder.userId, 1);
      }
    } else {
      const cycle: BillingCycle = paidOrder.billingCycle === 'annual' ? 'annual' : 'monthly';
      subscription = await this.activatePaidSubscription({
        userId: paidOrder.userId,
        planId: paidOrder.planId,
        billingCycle: cycle,
        paymentId,
      });
    }

    const user = await this.getUserById(paidOrder.userId);
    return { order: paidOrder, invoice, subscription, user };
  }

  async markOrderRefunded(orderId: string, refundAmountPaise?: number): Promise<PaymentOrderRecord | null> {
    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status !== 'paid') return null;
    const amt = typeof refundAmountPaise === 'number' && refundAmountPaise > 0
      ? Math.min(order.amountPaise, refundAmountPaise)
      : order.amountPaise;

    if (this.supabaseAdmin) {
      const updatedOrder = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .update({ status: 'refunded', refund_status: 'processed', refund_amount_paise: amt })
          .eq('order_id', orderId)
          .eq('status', 'paid')
          .select('*')
          .maybeSingle<OrderRow>(),
        'refund folio_payment_orders'
      );
      if (!updatedOrder) return null;

      assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_invoices')
          .update({ status: 'refunded' })
          .eq('order_id', orderId),
        'refund folio_invoices'
      );
      return this.rowToOrder(updatedOrder);
    }

    order.status = 'refunded';
    order.refundStatus = 'processed';
    order.refundAmountPaise = amt;
    this.paymentOrders.set(orderId, order);

    const inv = this.invoicesByOrder.get(orderId);
    if (inv) inv.status = 'refunded';
    return order;
  }

  async createInvoiceForOrder(order: PaymentOrderRecord): Promise<InvoiceRecord> {
    if (this.supabaseAdmin) {
      const existing = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_invoices')
          .select('*')
          .eq('order_id', order.orderId)
          .maybeSingle<InvoiceRow>(),
        'check existing folio_invoices'
      );
      if (existing) return this.rowToInvoice(existing);

      const invoiceNumber = assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_next_invoice_number', {
          p_order_id: order.orderId,
        }),
        'rpc folio_next_invoice_number'
      );

      await this.getPlanCatalogAsync();
      const label =
        order.planId === 'service'
          ? (this.services.find((s) => s.id === order.serviceId)?.name ?? 'Folio Add-on Service')
          : `Folio ${this.getPlan(order.planId).name} Plan`;

      const { data, error } = await this.supabaseAdmin
        .from('folio_invoices')
        .insert({
          id: crypto.randomUUID(),
          invoice_number: String(invoiceNumber),
          user_id: order.userId,
          order_id: order.orderId,
          plan_or_service: label,
          billing_cycle: order.billingCycle,
          subtotal_paise: order.subtotalPaise,
          discount_paise: order.discountPaise,
          total_paise: order.amountPaise,
          currency: 'INR',
          status: order.status === 'refunded' ? 'refunded' : 'paid',
          issued_at: order.paidAt || new Date().toISOString(),
        })
        .select('*')
        .maybeSingle<InvoiceRow>();

      if (error) {
        // Unique conflict due to concurrent webhook + verify race -> return existing
        if (error.code === '23505') {
          const raced = assertDbRow(
            await this.supabaseAdmin
              .from('folio_invoices')
              .select('*')
              .eq('order_id', order.orderId)
              .single<InvoiceRow>(),
            're-read folio_invoices after conflict'
          );
          return this.rowToInvoice(raced);
        }
        throw new DatabasePersistenceError('insert folio_invoices', error.message);
      }

      if (!data) {
        throw new DatabasePersistenceError('insert folio_invoices', 'No invoice row returned');
      }
      return this.rowToInvoice(data);
    }

    const existing = this.invoicesByOrder.get(order.orderId);
    if (existing) return existing;

    const num = String(this.invoiceSeq++).padStart(4, '0');
    const year = new Date().getUTCFullYear();
    const label =
      order.planId === 'service'
        ? (this.services.find((s) => s.id === order.serviceId)?.name ?? 'Folio Add-on Service')
        : `Folio ${this.getPlan(order.planId).name} Plan`;

    const invoice: InvoiceRecord = {
      id: crypto.randomUUID(),
      invoiceNumber: `INV-${year}-${num}-${order.orderId.slice(-4).toUpperCase()}`,
      userId: order.userId,
      orderId: order.orderId,
      planOrService: label,
      billingCycle: order.billingCycle,
      subtotalPaise: order.subtotalPaise,
      discountPaise: order.discountPaise,
      totalPaise: order.amountPaise,
      currency: 'INR',
      status: order.status === 'refunded' ? 'refunded' : 'paid',
      issuedAt: order.paidAt || new Date().toISOString(),
    };
    this.invoicesByOrder.set(order.orderId, invoice);
    return invoice;
  }

  async listOrdersForUser(userId: string): Promise<PaymentOrderRecord[]> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(100),
        'list user folio_payment_orders'
      ) as OrderRow[];
      return data.map((r) => this.rowToOrder(r));
    }
    return Array.from(this.paymentOrders.values())
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listAllOrders(): Promise<PaymentOrderRecord[]> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_payment_orders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500),
        'list all folio_payment_orders'
      ) as OrderRow[];
      return data.map((r) => this.rowToOrder(r));
    }
    return Array.from(this.paymentOrders.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listInvoicesForUser(userId: string): Promise<InvoiceRecord[]> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_invoices')
          .select('*')
          .eq('user_id', userId)
          .order('issued_at', { ascending: false })
          .limit(100),
        'list user folio_invoices'
      ) as InvoiceRow[];
      return data.map((r) => this.rowToInvoice(r));
    }

    return Array.from(this.invoicesByOrder.values())
      .filter((i) => i.userId === userId)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  }

  async getInvoiceById(invoiceId: string): Promise<InvoiceRecord | null> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_invoices')
          .select('*')
          .eq('id', invoiceId)
          .maybeSingle<InvoiceRow>(),
        'read folio_invoices by id'
      );
      return data ? this.rowToInvoice(data) : null;
    }

    for (const inv of this.invoicesByOrder.values()) {
      if (inv.id === invoiceId) return inv;
    }
    return null;
  }

  /* ---------------------- Usage Tracking ------------------------------ */

  async getUsage(userId: string, periodYm = currentPeriodYm()): Promise<UsageRecord> {
    if (this.supabaseAdmin) {
      const row = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_usage_tracking')
          .select('*')
          .eq('user_id', userId)
          .eq('period_ym', periodYm)
          .maybeSingle<UsageRow>(),
        'read folio_usage_tracking'
      );
      if (row) {
        return {
          userId: row.user_id,
          periodYm: row.period_ym,
          pdfReportsCount: row.pdf_reports_count,
          excelExportsCount: row.excel_exports_count,
          cleaningRunsCount: row.cleaning_runs_count,
          updatedAt: row.updated_at,
        };
      }
      return {
        userId,
        periodYm,
        pdfReportsCount: 0,
        excelExportsCount: 0,
        cleaningRunsCount: 0,
        updatedAt: new Date().toISOString(),
      };
    }

    const key = `${userId}:${periodYm}`;
    const local = this.usageByKey.get(key);
    if (local) return local;

    const empty: UsageRecord = {
      userId,
      periodYm,
      pdfReportsCount: 0,
      excelExportsCount: 0,
      cleaningRunsCount: 0,
      updatedAt: new Date().toISOString(),
    };
    this.usageByKey.set(key, empty);
    return empty;
  }

  async consumeUsage(
    userId: string,
    kind: 'pdf' | 'excel' | 'cleaning'
  ): Promise<{ allowed: boolean; usage: UsageRecord; usedCredit?: boolean; reason?: string }> {
    const user = await this.getUserById(userId);
    if (!user) {
      return { allowed: false, usage: await this.getUsage(userId), reason: 'Account not found.' };
    }

    const plan = await this.getPlanAsync(user.plan);
    const periodYm = currentPeriodYm();
    const cap = plan.pdfLimitPerMonth ?? plan.pdfFairUseCap;

    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_consume_usage', {
          p_user_id: userId,
          p_period_ym: periodYm,
          p_kind: kind,
          p_pdf_cap: cap,
          p_allow_excel: Boolean(plan.features.excelReportExport),
          p_allow_cleaning: Boolean(plan.features.autoDataCleaning),
        }),
        'rpc folio_consume_usage'
      );

      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row) {
        throw new DatabasePersistenceError('rpc folio_consume_usage', 'Empty RPC response');
      }

      const usage: UsageRecord = {
        userId,
        periodYm,
        pdfReportsCount: Number(row.pdf_reports_count ?? 0),
        excelExportsCount: Number(row.excel_exports_count ?? 0),
        cleaningRunsCount: Number(row.cleaning_runs_count ?? 0),
        updatedAt: String(row.updated_at || new Date().toISOString()),
      };
      return {
        allowed: Boolean(row.allowed),
        usedCredit: Boolean(row.used_credit),
        reason: row.reason || undefined,
        usage,
      };
    }

    const usage = await this.getUsage(userId, periodYm);
    if (kind === 'pdf') {
      if (usage.pdfReportsCount >= cap) {
        if (user.oneTimePdfCredits > 0) {
          await this.updateUser(userId, { oneTimePdfCredits: user.oneTimePdfCredits - 1 });
          usage.pdfReportsCount += 1;
          usage.updatedAt = new Date().toISOString();
          return { allowed: true, usage, usedCredit: true };
        }
        return {
          allowed: false,
          usage,
          reason: `Monthly PDF report limit (${cap}) reached on the ${plan.name} plan.`,
        };
      }
      usage.pdfReportsCount += 1;
    } else if (kind === 'excel') {
      if (!plan.features.excelReportExport) {
        return { allowed: false, usage, reason: 'Excel report export requires Analyst Pro or Business.' };
      }
      usage.excelExportsCount += 1;
    } else if (kind === 'cleaning') {
      if (!plan.features.autoDataCleaning) {
        return { allowed: false, usage, reason: 'Automatic data cleaning requires Analyst Pro or Business.' };
      }
      usage.cleaningRunsCount += 1;
    }

    usage.updatedAt = new Date().toISOString();
    this.usageByKey.set(`${userId}:${usage.periodYm}`, usage);
    return { allowed: true, usage };
  }

  /* ---------------------- Organizations & Teams ----------------------- */

  async getOrCreateOrganization(owner: PublicUser, orgName?: string): Promise<OrganizationRecord> {
    if (this.supabaseAdmin) {
      if (owner.organizationId) {
        const byId = assertDbSuccess(
          await this.supabaseAdmin
            .from('folio_organizations')
            .select('*')
            .eq('id', owner.organizationId)
            .maybeSingle<OrganizationRow>(),
          'read folio_organizations by id'
        );
        if (byId) return this.rowToOrganization(byId);
      }

      const byOwner = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_organizations')
          .select('*')
          .eq('owner_id', owner.id)
          .limit(1)
          .maybeSingle<OrganizationRow>(),
        'read folio_organizations by owner'
      );
      if (byOwner) {
        if (owner.organizationId !== byOwner.id) {
          await this.updateUser(owner.id, { organizationId: byOwner.id });
        }
        return this.rowToOrganization(byOwner);
      }

      const planId: 'business' | 'enterprise' = owner.plan === 'enterprise' ? 'enterprise' : 'business';
      const seatLimit = (await this.getPlanAsync(planId)).teamSeats;
      const now = new Date().toISOString();
      const orgId = crypto.randomUUID();
      const inserted = assertDbRow(
        await this.supabaseAdmin
          .from('folio_organizations')
          .insert({
            id: orgId,
            name: orgName?.trim() || `${owner.name}'s Workspace`,
            owner_id: owner.id,
            plan_id: planId,
            seat_limit: seatLimit,
            brand_name: orgName?.trim() || `${owner.name} Analytics`,
            created_at: now,
          })
          .select('*')
          .single<OrganizationRow>(),
        'insert folio_organizations'
      );

      assertDbSuccess(
        await this.supabaseAdmin.from('folio_team_members').insert({
          id: crypto.randomUUID(),
          organization_id: orgId,
          email: owner.email.toLowerCase(),
          role: 'owner',
          status: 'active',
          created_at: now,
        }),
        'insert owner in folio_team_members'
      );

      await this.updateUser(owner.id, { organizationId: orgId });
      return this.rowToOrganization(inserted);
    }

    if (owner.organizationId && this.organizationsById.has(owner.organizationId)) {
      return this.organizationsById.get(owner.organizationId)!;
    }
    const planId: 'business' | 'enterprise' = owner.plan === 'enterprise' ? 'enterprise' : 'business';
    const seatLimit = this.getPlan(planId).teamSeats;
    const org: OrganizationRecord = {
      id: crypto.randomUUID(),
      name: orgName?.trim() || `${owner.name}'s Workspace`,
      ownerId: owner.id,
      planId,
      seatLimit,
      brandName: orgName?.trim() || `${owner.name} Analytics`,
      createdAt: new Date().toISOString(),
    };
    this.organizationsById.set(org.id, org);
    this.teamMembersByOrg.set(org.id, [
      {
        id: crypto.randomUUID(),
        organizationId: org.id,
        email: owner.email,
        role: 'owner',
        status: 'active',
        createdAt: org.createdAt,
      },
    ]);
    await this.updateUser(owner.id, { organizationId: org.id });
    return org;
  }

  async getTeamMembers(organizationId: string): Promise<TeamMemberRecord[]> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_team_members')
          .select('*')
          .eq('organization_id', organizationId)
          .neq('status', 'removed')
          .order('created_at', { ascending: true }),
        'list folio_team_members'
      ) as TeamMemberRow[];
      return rows.map((r) => this.rowToTeamMember(r));
    }

    return (this.teamMembersByOrg.get(organizationId) ?? []).filter((m) => m.status !== 'removed');
  }

  async addTeamMember(
    organizationId: string,
    email: string,
    role: 'admin' | 'analyst' | 'viewer'
  ): Promise<TeamMemberRecord> {
    const cleanEmail = email.trim().toLowerCase();

    if (this.supabaseAdmin) {
      const org = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_organizations')
          .select('*')
          .eq('id', organizationId)
          .maybeSingle<OrganizationRow>(),
        'read folio_organizations for invite'
      );
      if (!org) throw new Error('Organization not found.');

      const { data, error } = await this.supabaseAdmin.rpc('folio_invite_team_member', {
        p_org_id: organizationId,
        p_email: cleanEmail,
        p_role: role,
        p_seat_limit: org.seat_limit,
      });

      if (error) {
        if (error.message.includes('ALREADY_MEMBER')) {
          throw new Error('Team member is already part of this workspace.');
        }
        if (error.message.includes('SEAT_LIMIT_REACHED')) {
          throw new Error(`Team seat limit (${org.seat_limit}) reached for your current plan.`);
        }
        if (error.message.includes('ORG_NOT_FOUND')) {
          throw new Error('Organization not found.');
        }
        throw new DatabasePersistenceError('rpc folio_invite_team_member', error.message);
      }

      const row = (Array.isArray(data) ? data[0] : data) as TeamMemberRow | undefined;
      if (!row) {
        throw new DatabasePersistenceError('rpc folio_invite_team_member', 'Empty RPC result');
      }
      return this.rowToTeamMember(row);
    }

    const org = this.organizationsById.get(organizationId);
    if (!org) throw new Error('Organization not found.');
    const active = await this.getTeamMembers(organizationId);
    if (active.some((m) => m.email === cleanEmail)) {
      throw new Error('Team member is already part of this workspace.');
    }
    if (active.length >= org.seatLimit) {
      throw new Error(`Team seat limit (${org.seatLimit}) reached for your current plan.`);
    }
    const list = this.teamMembersByOrg.get(organizationId) ?? [];
    const previouslyRemoved = list.find((m) => m.email === cleanEmail && m.status === 'removed');
    if (previouslyRemoved) {
      previouslyRemoved.role = role;
      previouslyRemoved.status = 'invited';
      return previouslyRemoved;
    }

    const member: TeamMemberRecord = {
      id: crypto.randomUUID(),
      organizationId,
      email: cleanEmail,
      role,
      status: 'invited',
      createdAt: new Date().toISOString(),
    };
    list.push(member);
    this.teamMembersByOrg.set(organizationId, list);
    return member;
  }

  async removeTeamMember(organizationId: string, memberId: string): Promise<boolean> {
    if (this.supabaseAdmin) {
      const updated = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_team_members')
          .update({ status: 'removed' })
          .eq('id', memberId)
          .eq('organization_id', organizationId)
          .neq('role', 'owner')
          .neq('status', 'removed')
          .select('id'),
        'remove folio_team_members'
      ) as { id: string }[];
      return updated.length > 0;
    }

    const list = this.teamMembersByOrg.get(organizationId);
    if (!list) return false;
    const target = list.find((m) => m.id === memberId);
    if (!target || target.role === 'owner' || target.status === 'removed') return false;
    target.status = 'removed';
    return true;
  }

  async updateOrganizationBrand(
    organizationId: string,
    brandName: string,
    name?: string
  ): Promise<OrganizationRecord | null> {
    if (this.supabaseAdmin) {
      const patch: Record<string, string> = {};
      if (brandName.trim()) patch.brand_name = brandName.trim().slice(0, 80);
      if (name && name.trim()) patch.name = name.trim().slice(0, 80);
      if (Object.keys(patch).length === 0) {
        const current = assertDbSuccess(
          await this.supabaseAdmin
            .from('folio_organizations')
            .select('*')
            .eq('id', organizationId)
            .maybeSingle<OrganizationRow>(),
          'read folio_organizations'
        );
        return current ? this.rowToOrganization(current) : null;
      }

      const updated = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_organizations')
          .update(patch)
          .eq('id', organizationId)
          .select('*')
          .maybeSingle<OrganizationRow>(),
        'update folio_organizations brand'
      );
      return updated ? this.rowToOrganization(updated) : null;
    }

    const org = this.organizationsById.get(organizationId);
    if (!org) return null;
    if (brandName.trim()) org.brandName = brandName.trim().slice(0, 80);
    if (name && name.trim()) org.name = name.trim().slice(0, 80);
    return org;
  }

  /* ---------------------- Enterprise Enquiries ------------------------ */

  async createEnterpriseEnquiry(
    input: Omit<EnterpriseEnquiry, 'id' | 'status' | 'createdAt'>
  ): Promise<EnterpriseEnquiry> {
    const entry: EnterpriseEnquiry = {
      id: crypto.randomUUID(),
      ...input,
      status: 'new',
      createdAt: new Date().toISOString(),
    };

    if (this.supabaseAdmin) {
      const inserted = assertDbRow(
        await this.supabaseAdmin
          .from('folio_enterprise_enquiries')
          .insert({
            id: entry.id,
            name: entry.name,
            company_name: entry.companyName,
            business_email: entry.businessEmail,
            team_size: entry.teamSize,
            requirements: entry.requirements,
            enquiry_type: entry.enquiryType,
            status: entry.status,
            created_at: entry.createdAt,
          })
          .select('*')
          .single<EnquiryRow>(),
        'insert folio_enterprise_enquiries'
      );
      return this.rowToEnquiry(inserted);
    }

    this.enquiries.unshift(entry);
    return entry;
  }

  async listEnterpriseEnquiries(): Promise<EnterpriseEnquiry[]> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_enterprise_enquiries')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200),
        'list folio_enterprise_enquiries'
      ) as EnquiryRow[];
      return rows.map((r) => this.rowToEnquiry(r));
    }

    return this.enquiries;
  }

  async updateEnterpriseEnquiryStatus(
    id: string,
    status: EnterpriseEnquiry['status']
  ): Promise<EnterpriseEnquiry | null> {
    if (this.supabaseAdmin) {
      const updated = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_enterprise_enquiries')
          .update({ status })
          .eq('id', id)
          .select('*')
          .maybeSingle<EnquiryRow>(),
        'update folio_enterprise_enquiries'
      );
      return updated ? this.rowToEnquiry(updated) : null;
    }

    const item = this.enquiries.find((e) => e.id === id);
    if (!item) return null;
    item.status = status;
    return item;
  }

  /* ---------------------- Audit Logs & Admin Metrics ------------------ */

  async recordAudit(event: Omit<AuditEvent, 'id' | 'timestamp'>): Promise<AuditEvent> {
    const entry: AuditEvent = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...event,
    };

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin.from('folio_audit_logs').insert({
          id: entry.id,
          timestamp: entry.timestamp,
          action: entry.action,
          actor_id: entry.actorId,
          actor_email: entry.actorEmail,
          target_id: entry.targetId ?? null,
          ip: entry.ip,
          outcome: entry.outcome,
          detail: entry.detail,
        }),
        'insert folio_audit_logs'
      );
      return entry;
    }

    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > MAX_AUDIT_LOGS) {
      this.auditLogs.length = MAX_AUDIT_LOGS;
    }
    return entry;
  }

  async listAuditEvents(limit = 100): Promise<AuditEvent[]> {
    await this.ensureInitialized();
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_audit_logs')
          .select('*')
          .order('timestamp', { ascending: false })
          .limit(Math.min(limit, 250)),
        'list folio_audit_logs'
      ) as AuditRow[];
      return data.map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        action: r.action,
        actorId: r.actor_id,
        actorEmail: r.actor_email,
        targetId: r.target_id,
        ip: r.ip,
        outcome: r.outcome,
        detail: r.detail,
      }));
    }
    return this.auditLogs.slice(0, Math.min(limit, 250));
  }

  async getAdminAnalytics() {
    const [users, subs, orders, logs, enquiries, plansCatalog, offers, coupons] = await Promise.all([
      this.listPublicUsers(),
      this.listAllSubscriptions(),
      this.listAllOrders(),
      this.listAuditEvents(250),
      this.listEnterpriseEnquiries(),
      this.getPlanCatalogAsync(),
      this.listPromoOffersAsync(true),
      this.listPromoCouponsAsync(),
    ]);

    const freeUsers = users.filter((u) => u.plan === 'free').length;
    const studentSubscribers = users.filter((u) => u.plan === 'student').length;
    const proSubscribers = users.filter((u) => u.plan === 'pro').length;
    const businessSubscribers = users.filter((u) => u.plan === 'business').length;
    const enterpriseSubscribers = users.filter((u) => u.plan === 'enterprise').length;

    const activeSubscriptions = subs.filter((s) => s.status === 'active' && s.planId !== 'free').length;
    const expiredSubscriptions = subs.filter((s) => s.status === 'expired').length;
    const cancelledSubscriptions = subs.filter((s) => s.status === 'cancelled' || s.cancellationStatus === 'cancel_at_period_end').length;
    const trialUsers = subs.filter((s) => s.status === 'trialing' && s.trialStatus === 'active').length;

    // MRR strictly from actual active paid subscriptions (excluding trials, free, cancelled, expired)
    let mrrInr = 0;
    for (const sub of subs) {
      if (sub.status !== 'active' || sub.planId === 'free') continue;
      const plan = plansCatalog[sub.planId] ?? plansCatalog.free;
      if (sub.billingCycle === 'annual') {
        mrrInr += plan.annualInr / 12;
      } else if (sub.billingCycle === 'monthly') {
        mrrInr += plan.monthlyInr;
      }
    }
    mrrInr = Math.round(mrrInr);
    const arrInr = mrrInr * 12;

    const paidOrders = orders.filter((o) => o.status === 'paid' || o.status === 'refunded');
    const failedOrders = orders.filter((o) => o.status === 'failed');
    const netCollectedPaise = paidOrders.reduce(
      (sum, o) => sum + Math.max(0, o.amountPaise - (o.refundAmountPaise || 0)),
      0
    );
    const actualRevenueCollectedInr = Number((netCollectedPaise / 100).toFixed(2));

    const totalAccounts = Math.max(1, users.length);
    const paidUsersCount = studentSubscribers + proSubscribers + businessSubscribers + enterpriseSubscribers;
    const conversionRatePct = Number(((paidUsersCount / totalAccounts) * 100).toFixed(1));

    const everSubscribed = Math.max(1, activeSubscriptions + expiredSubscriptions + cancelledSubscriptions);
    const churnRatePct = Number((((expiredSubscriptions + cancelledSubscriptions) / everSubscribed) * 100).toFixed(1));

    const totalAttempts = paidOrders.length + failedOrders.length;
    const paymentSuccessRatePct = totalAttempts > 0
      ? Number(((paidOrders.length / totalAttempts) * 100).toFixed(1))
      : 100;

    // Group actual revenue collected by day (YYYY-MM-DD)
    const revByDay = new Map<string, number>();
    for (const o of paidOrders) {
      const day = (o.paidAt || o.createdAt).slice(0, 10);
      const netInr = Math.max(0, o.amountPaise - (o.refundAmountPaise || 0)) / 100;
      revByDay.set(day, (revByDay.get(day) ?? 0) + netInr);
    }
    const revenueSeries = Array.from(revByDay.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([label, value]) => ({ label, value }));

    const failedLoginsRecent = logs.filter(
      (e) => e.action === 'auth.login_failure' || e.action === 'auth.rate_limited'
    ).length;
    const blockedRequestsRecent = logs.filter((e) => e.outcome === 'blocked').length;

    return {
      metrics: {
        totalUsers: users.length,
        activeUsers: users.filter((u) => u.status === 'active').length,
        suspendedUsers: users.filter((u) => u.status === 'suspended').length,
        adminCount: users.filter((u) => u.role === 'admin').length,
        freeUsers,
        studentSubscribers,
        proSubscribers,
        businessSubscribers,
        enterpriseSubscribers,
        activeSubscriptions,
        expiredSubscriptions,
        cancelledSubscriptions,
        trialUsers,
        mrrInr,
        arrInr,
        actualRevenueCollectedInr,
        conversionRatePct,
        churnRatePct,
        paymentSuccessRatePct,
        failedLoginsRecent,
        blockedRequestsRecent,
        auditCount: logs.length,
        planBreakdown: {
          free: freeUsers,
          student: studentSubscribers,
          pro: proSubscribers,
          business: businessSubscribers,
          enterprise: enterpriseSubscribers,
        },
      },
      revenueSeries,
      users,
      subscriptions: subs,
      transactions: orders,
      enquiries,
      plans: Object.values(plansCatalog),
      offers,
      coupons,
      auditLogs: logs,
    };
  }

  /**
   * Simulates a Vercel serverless cold start by wiping only in-memory caches while
   * keeping the configured Supabase client intact.
   */
  resetCacheForColdStart(): void {
    this.usersById.clear();
    this.userIdByEmail.clear();
    this.plans = cloneDefaultPlans();
    this.services = JSON.parse(JSON.stringify(DEFAULT_SERVICES)) as ServiceOffering[];
    this.promoOffers = JSON.parse(JSON.stringify(DEFAULT_PROMO_OFFERS)) as PromoOffer[];
    this.promoCoupons.clear();
    for (const c of DEFAULT_PROMO_COUPONS) {
      this.promoCoupons.set(c.code.toUpperCase(), { ...c, applicablePlans: [...c.applicablePlans] });
    }
    this.subscriptionsByUser.clear();
    this.paymentOrders.clear();
    this.invoicesByOrder.clear();
    this.usedPaymentIds.clear();
    this.usageByKey.clear();
    this.organizationsById.clear();
    this.teamMembersByOrg.clear();
    this.enquiries = [];
    this.auditLogs = [];
    this.invoiceSeq = 1;
    this.initialized = false;
    this.bootstrapPromise = null;
    aiStore.resetCacheForColdStart();
  }

  resetForTests(): void {
    this.supabaseAdmin = null;
    aiStore.setSupabaseAdmin(null);
    this.resetCacheForColdStart();
    aiStore.resetForTests();
  }
}

export const store = new WorkbenchStore();
