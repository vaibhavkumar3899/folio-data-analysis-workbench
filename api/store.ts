import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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
import { hashPassword, verifyPassword } from './security.js';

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
  created_at: string;
  last_login_at: string | null;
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

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.bootstrapPromise) return this.bootstrapPromise;

    this.bootstrapPromise = (async () => {
      const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
      if (url && serviceKey && /^https?:\/\//i.test(url)) {
        this.supabaseAdmin = createClient(url, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
      }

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
      this.initialized = true;
    })();

    await this.bootstrapPromise;
  }

  isSupabaseAdminConfigured(): boolean {
    return this.supabaseAdmin !== null;
  }

  getPlanCatalog(): Record<PlanId, ServerPlanDefinition> {
    return this.plans;
  }

  getPlan(planId: PlanId): ServerPlanDefinition {
    return this.plans[planId] ?? this.plans.free;
  }

  updatePlanConfig(
    planId: PlanId,
    patch: Partial<Pick<ServerPlanDefinition, 'monthlyInr' | 'annualInr' | 'monthlyUsd' | 'annualUsd' | 'maxFileMb' | 'maxRows' | 'pdfLimitPerMonth' | 'teamSeats'>>
  ): ServerPlanDefinition {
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
    return existing;
  }

  listServices(): ServiceOffering[] {
    return this.services;
  }

  listPromoOffers(includeDisabled = false): PromoOffer[] {
    return includeDisabled ? this.promoOffers : this.promoOffers.filter((o) => o.enabled);
  }

  updatePromoOffer(
    offerId: string,
    patch: Partial<Pick<PromoOffer, 'promoPriceInr' | 'durationMonths' | 'maxRedemptions' | 'expiresAt' | 'terms' | 'enabled' | 'title'>>
  ): PromoOffer | null {
    const offer = this.promoOffers.find((o) => o.id === offerId);
    if (!offer) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) offer.title = patch.title.trim().slice(0, 120);
    if (typeof patch.promoPriceInr === 'number' && patch.promoPriceInr >= 0) offer.promoPriceInr = Math.round(patch.promoPriceInr);
    if (typeof patch.durationMonths === 'number' && patch.durationMonths >= 0) offer.durationMonths = Math.round(patch.durationMonths);
    if (typeof patch.maxRedemptions === 'number' && patch.maxRedemptions >= 1) offer.maxRedemptions = Math.round(patch.maxRedemptions);
    if (typeof patch.expiresAt === 'string' && !Number.isNaN(Date.parse(patch.expiresAt))) offer.expiresAt = patch.expiresAt;
    if (typeof patch.terms === 'string' && patch.terms.trim()) offer.terms = patch.terms.trim().slice(0, 400);
    if (typeof patch.enabled === 'boolean') offer.enabled = patch.enabled;
    return offer;
  }

  listPromoCoupons(): PromoCoupon[] {
    return Array.from(this.promoCoupons.values());
  }

  upsertPromoCoupon(coupon: PromoCoupon): PromoCoupon {
    const code = coupon.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
    if (!code) throw new Error('Coupon code is required.');
    const clean: PromoCoupon = {
      ...coupon,
      code,
      applicablePlans: coupon.applicablePlans.filter((p) => p in this.plans),
    };
    this.promoCoupons.set(code, clean);
    return clean;
  }

  validateCoupon(rawCode: string, planId: PlanId, billingCycle: BillingCycle): {
    valid: boolean;
    coupon?: PromoCoupon;
    discountInr: number;
    finalInr: number;
    subtotalInr: number;
    reason?: string;
  } {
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

  incrementCouponRedemption(code: string | null | undefined): void {
    if (!code) return;
    const coupon = this.promoCoupons.get(code.trim().toUpperCase());
    if (coupon) {
      coupon.redemptionsCount += 1;
    }
    if (code.toUpperCase() === 'STUDENT49') {
      const offer = this.promoOffers.find((o) => o.id === 'offer-student-launch');
      if (offer) offer.redemptionsCount += 1;
    } else if (code.toUpperCase() === 'PRO199') {
      const offer = this.promoOffers.find((o) => o.id === 'offer-pro-launch');
      if (offer) offer.redemptionsCount += 1;
    }
  }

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
      oneTimePdfCredits: 0,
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
      subtotalPaise: row.amount_paise + (row.discount_paise || 0),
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

  async verifySupabaseBearer(token: string): Promise<PublicUser | null> {
    await this.ensureInitialized();
    if (!this.supabaseAdmin) return null;

    try {
      const { data, error } = await this.supabaseAdmin.auth.getUser(token);
      if (error || !data?.user || !data.user.email) return null;
      const sbUser = data.user;
      const email = data.user.email.toLowerCase();

      const appRole: UserRole = sbUser.app_metadata?.role === 'admin' ? 'admin' : 'analyst';
      const appPlanRaw = sbUser.app_metadata?.plan as PlanId | undefined;
      const appPlan: PlanId = appPlanRaw && appPlanRaw in this.plans ? appPlanRaw : 'free';
      const displayName =
        typeof sbUser.user_metadata?.full_name === 'string'
          ? sbUser.user_metadata.full_name.slice(0, 80)
          : email.split('@')[0];
      const nowIso = new Date().toISOString();

      const { data: existingRow } = await this.supabaseAdmin
        .from('folio_profiles')
        .select('*')
        .eq('id', sbUser.id)
        .maybeSingle<ProfileRow>();

      if (existingRow) {
        const effectiveRole: UserRole = appRole === 'admin' ? 'admin' : existingRow.role;
        await this.supabaseAdmin
          .from('folio_profiles')
          .update({ last_login_at: nowIso, role: effectiveRole })
          .eq('id', sbUser.id);
        const pub = this.rowToPublicUser({
          ...existingRow,
          role: effectiveRole,
          last_login_at: nowIso,
        });
        if (pub.status === 'suspended') return null;
        return await this.reconcileSubscriptionExpiry(pub);
      }

      const { data: insertedRow } = await this.supabaseAdmin
        .from('folio_profiles')
        .insert({
          id: sbUser.id,
          email,
          name: displayName,
          role: appRole,
          plan: appPlan,
          status: 'active',
          created_at: sbUser.created_at || nowIso,
          last_login_at: nowIso,
        })
        .select('*')
        .maybeSingle<ProfileRow>();

      if (insertedRow) {
        return this.rowToPublicUser(insertedRow);
      }

      let existingId = this.userIdByEmail.get(email);
      let record = existingId ? this.usersById.get(existingId) : undefined;
      if (!record) {
        record = {
          id: sbUser.id,
          email,
          name: displayName,
          role: appRole,
          plan: appPlan,
          status: 'active',
          organizationId: null,
          oneTimePdfCredits: 0,
          passwordHash: '',
          createdAt: sbUser.created_at || nowIso,
          lastLoginAt: nowIso,
        };
        this.usersById.set(record.id, record);
        this.userIdByEmail.set(email, record.id);
      }
      if (record.status === 'suspended') return null;
      return await this.reconcileSubscriptionExpiry(this.toPublicUser(record));
    } catch {
      return null;
    }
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
    const local = this.usersById.get(id);
    if (local) return await this.reconcileSubscriptionExpiry(this.toPublicUser(local));

    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_profiles')
        .select('*')
        .eq('id', id)
        .maybeSingle<ProfileRow>();
      if (data) return await this.reconcileSubscriptionExpiry(this.rowToPublicUser(data));
    }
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
    const local = this.usersById.get(targetUserId);
    if (local) {
      if (patch.role) local.role = patch.role;
      if (patch.plan) local.plan = patch.plan;
      if (patch.status) local.status = patch.status;
      if (patch.organizationId !== undefined) local.organizationId = patch.organizationId;
      if (typeof patch.oneTimePdfCredits === 'number') local.oneTimePdfCredits = Math.max(0, patch.oneTimePdfCredits);
    }

    if (this.supabaseAdmin) {
      const dbPatch: Record<string, string | null> = {};
      if (patch.role) dbPatch.role = patch.role;
      if (patch.plan) dbPatch.plan = patch.plan;
      if (patch.status) dbPatch.status = patch.status;
      if (patch.organizationId !== undefined) dbPatch.organization_id = patch.organizationId;

      if (Object.keys(dbPatch).length > 0) {
        const { data } = await this.supabaseAdmin
          .from('folio_profiles')
          .update(dbPatch)
          .eq('id', targetUserId)
          .select('*')
          .maybeSingle<ProfileRow>();

        if (patch.role) {
          await this.supabaseAdmin.auth.admin
            .updateUserById(targetUserId, { app_metadata: { role: patch.role } })
            .catch(() => {});
        }
        if (data) return this.rowToPublicUser(data);
      }
    }

    return local ? this.toPublicUser(local) : null;
  }

  async deleteUserAccount(userId: string): Promise<boolean> {
    await this.ensureInitialized();
    const local = this.usersById.get(userId);
    if (local) {
      this.userIdByEmail.delete(local.email);
      this.usersById.delete(userId);
    }
    this.subscriptionsByUser.delete(userId);

    if (this.supabaseAdmin) {
      await this.supabaseAdmin.from('folio_profiles').delete().eq('id', userId).then(() => {}, () => {});
      await this.supabaseAdmin.auth.admin.deleteUser(userId).catch(() => {});
    }
    return Boolean(local || this.supabaseAdmin);
  }

  async listPublicUsers(): Promise<PublicUser[]> {
    await this.ensureInitialized();
    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_profiles')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(250);
      if (data && Array.isArray(data)) {
        return (data as ProfileRow[]).map((r) => this.rowToPublicUser(r));
      }
    }
    return Array.from(this.usersById.values())
      .map((u) => this.toPublicUser(u))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /* ---------------------- Subscriptions & Trials ---------------------- */

  async getSubscriptionForUser(userId: string): Promise<SubscriptionRecord | null> {
    const local = this.subscriptionsByUser.get(userId);
    if (local) return local;

    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_subscriptions')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle<SubscriptionRow>();
      if (data) {
        const sub = this.rowToSubscription(data);
        this.subscriptionsByUser.set(userId, sub);
        return sub;
      }
    }
    return null;
  }

  async saveSubscription(sub: SubscriptionRecord): Promise<SubscriptionRecord> {
    this.subscriptionsByUser.set(sub.userId, sub);
    if (this.supabaseAdmin) {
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
        .then(() => {}, () => {});
    }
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

    await this.saveSubscription(sub);
    await this.updateUser(input.userId, { plan: input.planId });
    return sub;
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

    await this.saveSubscription(sub);
    const updatedUser = await this.updateUser(userId, { plan: 'pro' });
    if (!updatedUser) throw new Error('USER_NOT_FOUND');
    return { subscription: sub, user: updatedUser };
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
      await this.saveSubscription(existing);
      const updated = await this.updateUser(userId, { plan: 'free' });
      return { subscription: existing, user: updated };
    }

    existing.cancellationStatus = 'cancel_at_period_end';
    existing.autoRenew = false;
    existing.nextBillingDate = null;
    existing.updatedAt = nowIso;
    await this.saveSubscription(existing);
    const user = await this.getUserById(userId);
    return { subscription: existing, user };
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
    await this.saveSubscription(existing);
    await this.updateUser(userId, { plan: existing.planId });
    return existing;
  }

  async listAllSubscriptions(): Promise<SubscriptionRecord[]> {
    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_subscriptions')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(500);
      if (data && Array.isArray(data)) {
        return (data as SubscriptionRow[]).map((r) => this.rowToSubscription(r));
      }
    }
    return Array.from(this.subscriptionsByUser.values());
  }

  /* ---------------------- Orders, Invoices & Refunds ------------------ */

  async createPaymentOrder(order: PaymentOrderRecord): Promise<PaymentOrderRecord> {
    this.paymentOrders.set(order.orderId, order);
    if (this.paymentOrders.size > 5000) {
      const oldestKey = this.paymentOrders.keys().next().value;
      if (oldestKey) this.paymentOrders.delete(oldestKey);
    }

    if (this.supabaseAdmin) {
      await this.supabaseAdmin
        .from('folio_payment_orders')
        .insert({
          order_id: order.orderId,
          user_id: order.userId,
          plan_id: order.planId,
          service_id: order.serviceId ?? null,
          billing_cycle: order.billingCycle,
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
        .then(() => {}, () => {});
    }
    return order;
  }

  async getPaymentOrder(orderId: string): Promise<PaymentOrderRecord | null> {
    const local = this.paymentOrders.get(orderId);
    if (local) return local;

    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_payment_orders')
        .select('*')
        .eq('order_id', orderId)
        .maybeSingle<OrderRow>();
      if (data) return this.rowToOrder(data);
    }
    return null;
  }

  async isPaymentIdUsed(paymentId: string): Promise<boolean> {
    if (this.usedPaymentIds.has(paymentId)) return true;
    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_payment_orders')
        .select('order_id')
        .eq('payment_id', paymentId)
        .maybeSingle();
      if (data) return true;
    }
    return false;
  }

  async markOrderAuthorized(orderId: string, paymentId: string): Promise<PaymentOrderRecord | null> {
    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status === 'paid') return null;
    order.status = 'authorized';
    order.paymentId = paymentId;
    this.paymentOrders.set(orderId, order);

    if (this.supabaseAdmin) {
      await this.supabaseAdmin
        .from('folio_payment_orders')
        .update({ status: 'authorized', payment_id: paymentId })
        .eq('order_id', orderId)
        .neq('status', 'paid');
    }
    return order;
  }

  async markOrderFailed(orderId: string, reason: string): Promise<PaymentOrderRecord | null> {
    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status === 'paid') return null;
    order.status = 'failed';
    order.failureReason = reason.slice(0, 240);
    this.paymentOrders.set(orderId, order);
    if (this.supabaseAdmin) {
      await this.supabaseAdmin
        .from('folio_payment_orders')
        .update({ status: 'failed', failure_reason: order.failureReason })
        .eq('order_id', orderId);
    }
    return order;
  }

  async markOrderPaid(orderId: string, paymentId: string, subscriptionId?: string | null): Promise<PaymentOrderRecord | null> {
    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status === 'paid' || (await this.isPaymentIdUsed(paymentId))) {
      return null;
    }
    const paidAt = new Date().toISOString();
    order.status = 'paid';
    order.paymentId = paymentId;
    order.paidAt = paidAt;
    order.subscriptionId = subscriptionId ?? order.subscriptionId ?? null;
    this.paymentOrders.set(orderId, order);
    this.usedPaymentIds.add(paymentId);

    if (this.supabaseAdmin) {
      const { data, error } = await this.supabaseAdmin
        .from('folio_payment_orders')
        .update({
          status: 'paid',
          payment_id: paymentId,
          paid_at: paidAt,
          subscription_id: order.subscriptionId,
        })
        .eq('order_id', orderId)
        .neq('status', 'paid')
        .select('*')
        .maybeSingle<OrderRow>();
      if (error || !data) {
        return null;
      }
      return this.rowToOrder(data);
    }

    return order;
  }

  async markOrderRefunded(orderId: string, refundAmountPaise?: number): Promise<PaymentOrderRecord | null> {
    const order = await this.getPaymentOrder(orderId);
    if (!order || order.status !== 'paid') return null;
    const amt = typeof refundAmountPaise === 'number' && refundAmountPaise > 0
      ? Math.min(order.amountPaise, refundAmountPaise)
      : order.amountPaise;

    order.status = 'refunded';
    order.refundStatus = 'processed';
    order.refundAmountPaise = amt;
    this.paymentOrders.set(orderId, order);

    const inv = this.invoicesByOrder.get(orderId);
    if (inv) inv.status = 'refunded';

    if (this.supabaseAdmin) {
      await this.supabaseAdmin
        .from('folio_payment_orders')
        .update({ status: 'refunded', refund_status: 'processed', refund_amount_paise: amt })
        .eq('order_id', orderId);
      await this.supabaseAdmin
        .from('folio_invoices')
        .update({ status: 'refunded' })
        .eq('order_id', orderId);
    }
    return order;
  }

  async createInvoiceForOrder(order: PaymentOrderRecord): Promise<InvoiceRecord> {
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

    if (this.supabaseAdmin) {
      await this.supabaseAdmin
        .from('folio_invoices')
        .insert({
          id: invoice.id,
          invoice_number: invoice.invoiceNumber,
          user_id: invoice.userId,
          order_id: invoice.orderId,
          plan_or_service: invoice.planOrService,
          billing_cycle: invoice.billingCycle,
          subtotal_paise: invoice.subtotalPaise,
          discount_paise: invoice.discountPaise,
          total_paise: invoice.totalPaise,
          currency: invoice.currency,
          status: invoice.status,
          issued_at: invoice.issuedAt,
        })
        .then(() => {}, () => {});
    }

    return invoice;
  }

  async listOrdersForUser(userId: string): Promise<PaymentOrderRecord[]> {
    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_payment_orders')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (data && Array.isArray(data)) {
        return (data as OrderRow[]).map((r) => this.rowToOrder(r));
      }
    }
    return Array.from(this.paymentOrders.values())
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listAllOrders(): Promise<PaymentOrderRecord[]> {
    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_payment_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
      if (data && Array.isArray(data)) {
        return (data as OrderRow[]).map((r) => this.rowToOrder(r));
      }
    }
    return Array.from(this.paymentOrders.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listInvoicesForUser(userId: string): Promise<InvoiceRecord[]> {
    return Array.from(this.invoicesByOrder.values())
      .filter((i) => i.userId === userId)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  }

  async getInvoiceById(invoiceId: string): Promise<InvoiceRecord | null> {
    for (const inv of this.invoicesByOrder.values()) {
      if (inv.id === invoiceId) return inv;
    }
    return null;
  }

  /* ---------------------- Usage Tracking ------------------------------ */

  async getUsage(userId: string, periodYm = currentPeriodYm()): Promise<UsageRecord> {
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

    const plan = this.getPlan(user.plan);
    const usage = await this.getUsage(userId);

    if (kind === 'pdf') {
      const cap = plan.pdfLimitPerMonth ?? plan.pdfFairUseCap;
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

  getTeamMembers(organizationId: string): TeamMemberRecord[] {
    return (this.teamMembersByOrg.get(organizationId) ?? []).filter((m) => m.status !== 'removed');
  }

  addTeamMember(organizationId: string, email: string, role: 'admin' | 'analyst' | 'viewer'): TeamMemberRecord {
    const org = this.organizationsById.get(organizationId);
    if (!org) throw new Error('Organization not found.');
    const active = this.getTeamMembers(organizationId);
    if (active.length >= org.seatLimit) {
      throw new Error(`Team seat limit (${org.seatLimit}) reached for your current plan.`);
    }
    const cleanEmail = email.trim().toLowerCase();
    if (active.some((m) => m.email === cleanEmail)) {
      throw new Error('Team member is already part of this workspace.');
    }
    const member: TeamMemberRecord = {
      id: crypto.randomUUID(),
      organizationId,
      email: cleanEmail,
      role,
      status: 'invited',
      createdAt: new Date().toISOString(),
    };
    const list = this.teamMembersByOrg.get(organizationId) ?? [];
    list.push(member);
    this.teamMembersByOrg.set(organizationId, list);
    return member;
  }

  removeTeamMember(organizationId: string, memberId: string): boolean {
    const list = this.teamMembersByOrg.get(organizationId);
    if (!list) return false;
    const target = list.find((m) => m.id === memberId);
    if (!target || target.role === 'owner') return false;
    target.status = 'removed';
    return true;
  }

  updateOrganizationBrand(organizationId: string, brandName: string, name?: string): OrganizationRecord | null {
    const org = this.organizationsById.get(organizationId);
    if (!org) return null;
    if (brandName.trim()) org.brandName = brandName.trim().slice(0, 80);
    if (name && name.trim()) org.name = name.trim().slice(0, 80);
    return org;
  }

  /* ---------------------- Enterprise Enquiries ------------------------ */

  createEnterpriseEnquiry(input: Omit<EnterpriseEnquiry, 'id' | 'status' | 'createdAt'>): EnterpriseEnquiry {
    const entry: EnterpriseEnquiry = {
      id: crypto.randomUUID(),
      ...input,
      status: 'new',
      createdAt: new Date().toISOString(),
    };
    this.enquiries.unshift(entry);
    return entry;
  }

  listEnterpriseEnquiries(): EnterpriseEnquiry[] {
    return this.enquiries;
  }

  updateEnterpriseEnquiryStatus(id: string, status: EnterpriseEnquiry['status']): EnterpriseEnquiry | null {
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
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > MAX_AUDIT_LOGS) {
      this.auditLogs.length = MAX_AUDIT_LOGS;
    }

    if (this.supabaseAdmin) {
      await this.supabaseAdmin
        .from('folio_audit_logs')
        .insert({
          id: entry.id,
          timestamp: entry.timestamp,
          action: entry.action,
          actor_id: entry.actorId,
          actor_email: entry.actorEmail,
          target_id: entry.targetId ?? null,
          ip: entry.ip,
          outcome: entry.outcome,
          detail: entry.detail,
        })
        .then(() => {}, () => {});
    }

    return entry;
  }

  async listAuditEvents(limit = 100): Promise<AuditEvent[]> {
    await this.ensureInitialized();
    if (this.supabaseAdmin) {
      const { data } = await this.supabaseAdmin
        .from('folio_audit_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(Math.min(limit, 250));
      if (data && Array.isArray(data)) {
        return (data as AuditRow[]).map((r) => ({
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
    }
    return this.auditLogs.slice(0, Math.min(limit, 250));
  }

  async getAdminAnalytics() {
    const [users, subs, orders, logs] = await Promise.all([
      this.listPublicUsers(),
      this.listAllSubscriptions(),
      this.listAllOrders(),
      this.listAuditEvents(250),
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
      const plan = this.getPlan(sub.planId);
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
      enquiries: this.enquiries,
      plans: Object.values(this.plans),
      offers: this.promoOffers,
      coupons: Array.from(this.promoCoupons.values()),
      auditLogs: logs,
    };
  }

  resetForTests(): void {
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
  }
}

export const store = new WorkbenchStore();
