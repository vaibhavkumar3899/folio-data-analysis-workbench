import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { BillingCycle, PlanId } from '../engine/entitlements';
import { triggerDownload } from '../engine/exportReport';

export type { BillingCycle, PlanId };

export type UserRole = 'analyst' | 'admin';
export type UserStatus = 'active' | 'suspended';
export type SubscriptionStatus = 'active' | 'trialing' | 'expired' | 'cancelled';

export interface UserProfile {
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

export interface PlanDefinition {
  id: PlanId;
  name: string;
  monthlyInr: number;
  annualInr: number;
  monthlyUsd: number;
  annualUsd: number;
  maxFileMb: number;
  maxRows: number;
  pdfLimitPerMonth: number | null;
  pdfFairUseCap: number;
  aiQueriesPerMonth: number;
  teamSeats: number;
  features: Record<string, boolean>;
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
  trialStatus: 'none' | 'active' | 'expired' | 'converted';
  cancellationStatus: 'none' | 'cancel_at_period_end' | 'cancelled';
  autoRenew: boolean;
  updatedAt: string;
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

export interface ServiceOffering {
  id: string;
  name: string;
  startingPriceInr: number;
  billingType: 'one_time' | 'annual' | 'monthly';
  deliverables: string[];
  terms: string;
  enabled: boolean;
}

export interface PromoOffer {
  id: string;
  title: string;
  planId: PlanId | 'service';
  promoPriceInr: number;
  regularPriceInr: number;
  durationMonths: number;
  maxRedemptions: number;
  redemptionsCount: number;
  expiresAt: string;
  terms: string;
  enabled: boolean;
}

export interface PromoCoupon {
  code: string;
  description: string;
  applicablePlans: PlanId[];
  discountType: 'percent' | 'fixed_inr' | 'override_inr';
  discountValue: number;
  maxRedemptions: number;
  redemptionsCount: number;
  expiresAt: string;
  enabled: boolean;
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
  provider: 'razorpay' | 'sandbox';
  status: 'created' | 'authorized' | 'paid' | 'failed' | 'refunded';
  paymentId?: string;
  refundStatus: 'none' | 'requested' | 'processed' | 'failed';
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

export interface AuditEventRecord {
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

export interface AdminOverviewPayload {
  metrics: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    adminCount: number;
    freeUsers: number;
    studentSubscribers: number;
    proSubscribers: number;
    businessSubscribers: number;
    enterpriseSubscribers: number;
    activeSubscriptions: number;
    expiredSubscriptions: number;
    cancelledSubscriptions: number;
    trialUsers: number;
    mrrInr: number;
    arrInr: number;
    actualRevenueCollectedInr: number;
    conversionRatePct: number;
    churnRatePct: number;
    paymentSuccessRatePct: number;
    failedLoginsRecent: number;
    blockedRequestsRecent: number;
    auditCount: number;
    planBreakdown: Record<PlanId, number>;
  };
  revenueSeries: { label: string; value: number }[];
  users: UserProfile[];
  subscriptions: SubscriptionRecord[];
  transactions: PaymentOrderRecord[];
  enquiries: EnterpriseEnquiry[];
  plans: PlanDefinition[];
  offers: PromoOffer[];
  coupons: PromoCoupon[];
  auditLogs: AuditEventRecord[];
  aiAnalytics?: AiAdminAnalytics;
  securityPosture: {
    csrfProtection: boolean;
    httpOnlySessionCookie: boolean;
    scryptPasswordHashing: boolean;
    rateLimitingActive: boolean;
    csvFormulaSanitization: boolean;
    prototypePollutionGuard: boolean;
    supabaseAdminConfigured: boolean;
  };
}

export interface CheckoutOrderResponse {
  orderId: string;
  amountPaise: number;
  amountInr: number;
  subtotalInr: number;
  discountInr: number;
  promoCode: string | null;
  currency: 'INR';
  planId: PlanId | 'service';
  serviceId: string | null;
  billingCycle: BillingCycle | 'one_time';
  planName: string;
  provider: 'razorpay' | 'sandbox';
  keyId: string | null;
}

const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const rawSupabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

function isValidSupabaseConfig(url: string, key: string): boolean {
  if (!url || !key) return false;
  if (url.includes('your-project') || key.includes('your-anon-key')) return false;
  if (/^sb_secret_/i.test(key)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost');
  } catch {
    return false;
  }
}

export const supabaseConfigured = isValidSupabaseConfig(rawSupabaseUrl, rawSupabaseAnonKey);

const defaultSupabaseClient: SupabaseClient | null = supabaseConfigured
  ? createClient(rawSupabaseUrl, rawSupabaseAnonKey, {
      auth: {
        flowType: 'pkce',
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export let supabase: SupabaseClient | null = defaultSupabaseClient;

interface AuthRuntimeResolution {
  client: SupabaseClient | null;
  authMode: 'supabase+postgres' | 'local-hmac';
  localAuthAllowed: boolean;
}

let cachedRuntimeConfig: AuthRuntimeResolution | null = null;
let inflightRuntimePromise: Promise<AuthRuntimeResolution> | null = null;

function isLocalDevOrTestHost(): boolean {
  if (import.meta.env.MODE === 'test' || import.meta.env.DEV) return true;
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

export function isSupabaseAuthActive(): boolean {
  return supabase !== null;
}

export function setSupabaseClientForTests(client: SupabaseClient | null): void {
  if (import.meta.env.MODE !== 'test') return;
  supabase = client;
  cachedRuntimeConfig = null;
  inflightRuntimePromise = null;
}

async function resolveAuthRuntime(): Promise<AuthRuntimeResolution> {
  if (supabase) {
    return { client: supabase, authMode: 'supabase+postgres', localAuthAllowed: false };
  }
  if (import.meta.env.MODE !== 'test' && cachedRuntimeConfig) {
    return cachedRuntimeConfig;
  }
  if (inflightRuntimePromise) {
    return inflightRuntimePromise;
  }

  inflightRuntimePromise = (async (): Promise<AuthRuntimeResolution> => {
    try {
      const res = await fetch('/api/auth/config', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (res.ok) {
        const cfg = (await res.json()) as {
          authMode?: 'supabase+postgres' | 'local-hmac';
          localAuthAllowed?: boolean;
          supabaseConfigured?: boolean;
          supabaseUrl?: string | null;
          supabaseAnonKey?: string | null;
        };
        if (
          cfg.supabaseConfigured &&
          cfg.supabaseUrl &&
          cfg.supabaseAnonKey &&
          isValidSupabaseConfig(cfg.supabaseUrl, cfg.supabaseAnonKey)
        ) {
          supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
            auth: {
              flowType: 'pkce',
              autoRefreshToken: true,
              persistSession: true,
              detectSessionInUrl: true,
            },
          });
          const resolved: AuthRuntimeResolution = {
            client: supabase,
            authMode: 'supabase+postgres',
            localAuthAllowed: false,
          };
          cachedRuntimeConfig = resolved;
          return resolved;
        }
        if (cfg.authMode === 'supabase+postgres' || cfg.authMode === 'local-hmac') {
          const resolved: AuthRuntimeResolution = {
            client: null,
            authMode: cfg.authMode,
            localAuthAllowed: Boolean(cfg.localAuthAllowed) && isLocalDevOrTestHost(),
          };
          if (import.meta.env.MODE !== 'test') cachedRuntimeConfig = resolved;
          return resolved;
        }
      }
    } catch {
      // Fall through cleanly
    } finally {
      inflightRuntimePromise = null;
    }

    if (isLocalDevOrTestHost() && import.meta.env.MODE === 'test') {
      return { client: null, authMode: 'local-hmac', localAuthAllowed: true };
    }
    return {
      client: null,
      authMode: 'supabase+postgres',
      localAuthAllowed: isLocalDevOrTestHost(),
    };
  })();

  return inflightRuntimePromise;
}

let cachedCsrfToken: string | null = null;

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

async function ensureCsrfToken(): Promise<string | null> {
  const fromCookie = readCookie('folio_csrf');
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (cachedCsrfToken) return cachedCsrfToken;

  const res = await fetch('/api/auth/csrf', {
    method: 'GET',
    credentials: 'same-origin',
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { csrfToken?: string };
  if (data.csrfToken) {
    cachedCsrfToken = data.csrfToken;
    return data.csrfToken;
  }
  return null;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);

  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      headers.set('X-CSRF-Token', csrf);
    }
  }

  if (supabase && !headers.has('Authorization')) {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) {
      headers.set('Authorization', `Bearer ${data.session.access_token}`);
    }
  }

  const res = await fetch(path, {
    ...init,
    method,
    headers,
    credentials: 'same-origin',
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export interface AiStatusPayload {
  authenticated?: boolean;
  enabled: boolean;
  provider: 'openai' | 'gemini' | 'claude' | 'ollama' | 'deterministic-local';
  model: string;
  externalProviderReady: boolean;
  limit: number;
  remaining: number;
  used: number;
  tokensUsed?: number;
}

export interface AiAdminAnalytics {
  totalAiUsers: number;
  totalAiQueries: number;
  dailyAiUsage: number;
  monthlyAiUsage: number;
  totalTokens: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalAiExpensesInr: number;
  avgCostPerQueryInr: number;
  usageByPlan: Record<PlanId, number>;
  topTools: { tool: string; count: number }[];
  failedAiRequests: number;
  avgResponseTimeMs: number;
  subscriptionRevenueInr: number;
  estimatedOperatingMarginInr: number;
  config: {
    activeProvider: 'openai' | 'gemini' | 'claude' | 'ollama' | 'deterministic-local';
    activeModel: string;
    aiEnabled: boolean;
    maxTokensPerQuery: number;
    monthlySpendingLimitInr: number;
    timeoutMs: number;
  };
  queryLimits: Record<PlanId, number>;
}

export interface AiConversationDto {
  id: string;
  title: string;
  datasetName: string | null;
  createdAt: string;
  updatedAt: string;
  messages: {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    planSteps: string[];
    toolCalls: { tool: string; summary: string; ok: boolean }[];
    artifacts: Record<string, unknown>;
    followUps: string[];
    provider: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    costInr: number;
    latencyMs: number;
    createdAt: string;
  }[];
}

export interface SavedDashboardDto {
  id: string;
  title: string;
  prompt: string;
  datasetName: string;
  layout: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export async function fetchAiStatus(): Promise<AiStatusPayload> {
  return apiFetch('/api/ai/status', { method: 'GET' });
}

export async function requestAiPlan(payload: {
  prompt: string;
  schema: Record<string, unknown>;
  conversationId?: string;
  allowExternalAi?: boolean;
}) {
  return apiFetch<{
    conversationId: string;
    steps: string[];
    toolCalls: { tool: string; args: Record<string, unknown>; reason: string }[];
    provider: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    costInr: number;
  }>('/api/ai/plan', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function completeAiTurn(payload: {
  conversationId: string;
  prompt: string;
  steps: string[];
  toolResults: { tool: string; ok: boolean; summary: string; verifiedData?: Record<string, unknown>; durationMs?: number }[];
  artifacts: Record<string, unknown>;
  allowExternalAi?: boolean;
  latencyMs: number;
  planPromptTokens: number;
  planCompletionTokens: number;
  planCostInr: number;
}) {
  return apiFetch<{
    message: AiConversationDto['messages'][number];
    remaining: number;
    limit: number;
  }>('/api/ai/complete', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAiConversations(): Promise<{ conversations: AiConversationDto[] }> {
  return apiFetch('/api/ai/conversations', { method: 'GET' });
}

export async function deleteAiConversation(id: string): Promise<void> {
  await apiFetch(`/api/ai/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchSavedDashboards(): Promise<{ dashboards: SavedDashboardDto[] }> {
  return apiFetch('/api/ai/dashboards', { method: 'GET' });
}

export async function saveAiDashboard(payload: {
  id?: string;
  title: string;
  prompt: string;
  datasetName: string;
  layout: Record<string, unknown>;
}): Promise<{ dashboard: SavedDashboardDto }> {
  return apiFetch('/api/ai/dashboards', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteAiDashboard(id: string): Promise<void> {
  await apiFetch(`/api/ai/dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function saveAiReportRecord(payload: {
  title: string;
  reportType: 'pdf' | 'excel' | 'markdown' | 'ai-summary';
  datasetName: string;
  summary: string;
}) {
  return apiFetch('/api/ai/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminAiConfig(patch: Partial<AiAdminAnalytics['config']>) {
  return apiFetch('/api/admin/ai-config', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function updateAdminAiLimit(planId: PlanId, limit: number) {
  return apiFetch('/api/admin/ai-limits', {
    method: 'PATCH',
    body: JSON.stringify({ planId, limit }),
  });
}

export async function fetchCurrentSession(): Promise<{
  user: UserProfile | null;
  limits: PlanDefinition;
  subscription: SubscriptionRecord | null;
  usage: UsageRecord | null;
  organization: OrganizationRecord | null;
  ai?: AiStatusPayload;
}> {
  await resolveAuthRuntime();
  return apiFetch('/api/auth/me', { method: 'GET' });
}

export async function fetchPublicCatalog(): Promise<{
  plans: PlanDefinition[];
  services: ServiceOffering[];
  offers: PromoOffer[];
  internationalPaymentsEnabled: boolean;
}> {
  return apiFetch('/api/billing/plans', { method: 'GET' });
}

export async function loginWithCredentials(
  email: string,
  password: string
): Promise<{ user: UserProfile }> {
  const runtime = await resolveAuthRuntime();
  const activeClient = runtime.client;
  if (activeClient) {
    const { data, error } = await activeClient.auth.signInWithPassword({ email, password });
    if (error || !data.session) {
      if (error && /email not confirmed/i.test(error.message || '')) {
        throw new Error('Please confirm your email address via the verification link sent to your inbox before signing in.');
      }
      throw new Error('Invalid email or password.');
    }
    const me = await apiFetch<{ user: UserProfile | null }>('/api/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${data.session.access_token}` },
    });
    if (!me.user) {
      await activeClient.auth.signOut();
      throw new Error('Unable to verify account session.');
    }
    return { user: me.user };
  }

  if (!runtime.localAuthAllowed) {
    throw new Error(
      'Supabase Authentication is not configured in this build. Please verify VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel and redeploy.'
    );
  }

  const res = await apiFetch<{ user: UserProfile; csrfToken?: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  if (res.csrfToken) cachedCsrfToken = res.csrfToken;
  return { user: res.user };
}

export async function signupWithCredentials(
  name: string,
  email: string,
  password: string
): Promise<{ user: UserProfile | null; requiresEmailVerification?: boolean }> {
  const runtime = await resolveAuthRuntime();
  const activeClient = runtime.client;
  if (activeClient) {
    const redirectOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { data, error } = await activeClient.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: name },
        ...(redirectOrigin ? { emailRedirectTo: redirectOrigin } : {}),
      },
    });
    if (error) {
      const code = (error as { code?: string; status?: number }).code || '';
      const status = (error as { status?: number }).status;
      if (status === 429 || /rate limit|over_email_send_rate_limit/i.test(`${code} ${error.message}`)) {
        throw new Error('Too many verification emails requested. Please wait a few minutes and try again.');
      }
      if (/error sending confirmation|smtp|unexpected_failure/i.test(error.message || '')) {
        throw new Error('Unable to send verification email right now. Please try again shortly or contact support.');
      }
      throw new Error('Unable to create account with the provided details.');
    }
    // Supabase obfuscates duplicate-email signups when email confirmation is enabled
    // by returning a user object with an empty identities array and no session.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Unable to create account with the provided details.');
    }
    if (!data.session) {
      return { user: null, requiresEmailVerification: true };
    }
    const me = await apiFetch<{ user: UserProfile | null }>('/api/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${data.session.access_token}` },
    });
    if (!me.user) {
      await activeClient.auth.signOut().catch(() => {});
      throw new Error('Unable to initialize your analyst account.');
    }
    return { user: me.user };
  }

  if (!runtime.localAuthAllowed) {
    throw new Error(
      'Supabase Authentication is not configured in this build. Please verify VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel and redeploy.'
    );
  }

  const res = await apiFetch<{ user: UserProfile; csrfToken?: string }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });
  if (res.csrfToken) cachedCsrfToken = res.csrfToken;
  return { user: res.user };
}

export async function resendVerificationEmail(email: string): Promise<void> {
  const runtime = await resolveAuthRuntime();
  if (!runtime.client) {
    throw new Error('Email verification is only required when Supabase Authentication is active.');
  }
  const redirectOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await runtime.client.auth.resend({
    type: 'signup',
    email,
    options: redirectOrigin ? { emailRedirectTo: redirectOrigin } : undefined,
  });
  if (error) {
    if (/rate limit|over_email_send_rate_limit/i.test(error.message || '')) {
      throw new Error('Please wait a few minutes before requesting another verification email.');
    }
    throw new Error('Unable to resend verification email right now.');
  }
}

export async function requestPasswordReset(email: string): Promise<void> {
  const runtime = await resolveAuthRuntime();
  if (!runtime.client) {
    throw new Error('Password reset requires Supabase Authentication to be configured.');
  }
  const redirectTo =
    typeof window !== 'undefined' ? `${window.location.origin}/login` : undefined;
  const { error } = await runtime.client.auth.resetPasswordForEmail(
    email,
    redirectTo ? { redirectTo } : undefined
  );
  if (error) {
    const status = (error as { status?: number }).status;
    if (status === 429 || /rate limit|over_email_send_rate_limit/i.test(error.message || '')) {
      throw new Error('Too many password reset requests. Please wait a few minutes before retrying.');
    }
    throw new Error('Unable to send password reset email right now.');
  }
}

export async function updateAuthenticatedPassword(newPassword: string): Promise<void> {
  const runtime = await resolveAuthRuntime();
  if (!runtime.client) {
    throw new Error('Password reset requires Supabase Authentication to be configured.');
  }
  const { error } = await runtime.client.auth.updateUser({ password: newPassword });
  if (error) {
    throw new Error(error.message || 'Unable to update password.');
  }
}

export async function subscribeToAuthStateChanges(
  handler: (event: string) => void
): Promise<() => void> {
  const runtime = await resolveAuthRuntime();
  if (!runtime.client || typeof runtime.client.auth.onAuthStateChange !== 'function') {
    return () => {};
  }
  const { data } = runtime.client.auth.onAuthStateChange((event) => {
    handler(event);
  });
  return () => {
    data?.subscription?.unsubscribe();
  };
}

export async function logoutSession(): Promise<void> {
  const runtime = await resolveAuthRuntime();
  if (runtime.client) {
    await runtime.client.auth.signOut();
  }
  await apiFetch('/api/auth/logout', { method: 'POST' });
}

export async function deleteAccount(): Promise<void> {
  await apiFetch('/api/auth/account', {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'DELETE' }),
  });
  if (supabase) {
    await supabase.auth.signOut().catch(() => {});
  }
}

export async function validatePromoCoupon(
  code: string,
  planId: PlanId | undefined,
  billingCycle: BillingCycle
): Promise<{ valid: boolean; code: string; planId?: PlanId; description: string; subtotalInr: number; discountInr: number; finalInr: number }> {
  return apiFetch('/api/billing/validate-coupon', {
    method: 'POST',
    body: JSON.stringify({ code, planId, billingCycle }),
  });
}

export async function startFreeTrial(): Promise<{
  user: UserProfile;
  subscription: SubscriptionRecord;
  limits: PlanDefinition;
}> {
  return apiFetch('/api/billing/trial', { method: 'POST' });
}

export async function cancelSubscription(immediate = false): Promise<{
  user: UserProfile;
  subscription: SubscriptionRecord | null;
  limits: PlanDefinition;
}> {
  return apiFetch('/api/billing/cancel', {
    method: 'POST',
    body: JSON.stringify({ immediate }),
  });
}

export async function updateSubscriptionPlan(
  planId: PlanId
): Promise<{ user: UserProfile; plan: PlanDefinition }> {
  return apiFetch('/api/billing/plan', {
    method: 'POST',
    body: JSON.stringify({ planId }),
  });
}

export async function createBillingOrder(payload: {
  planId?: 'student' | 'pro' | 'business';
  serviceId?: string;
  billingCycle?: BillingCycle;
  promoCode?: string;
  currency?: 'INR' | 'USD';
}): Promise<CheckoutOrderResponse> {
  return apiFetch('/api/billing/create-order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function authorizeSandboxPayment(
  orderId: string
): Promise<{ orderId: string; paymentId: string; signature: string }> {
  return apiFetch('/api/billing/sandbox-authorize', {
    method: 'POST',
    body: JSON.stringify({ orderId }),
  });
}

export async function recordPaymentFailure(orderId: string, reason: string): Promise<void> {
  await apiFetch('/api/billing/fail', {
    method: 'POST',
    body: JSON.stringify({ orderId, reason }),
  });
}

export async function verifyBillingPayment(payload: {
  orderId: string;
  paymentId: string;
  signature: string;
}): Promise<{
  user: UserProfile;
  subscription: SubscriptionRecord | null;
  plan: PlanDefinition;
  invoice: InvoiceRecord;
  orderId: string;
  paymentId: string;
}> {
  return apiFetch('/api/billing/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchBillingHistory(): Promise<{
  orders: PaymentOrderRecord[];
  invoices: InvoiceRecord[];
  subscription: SubscriptionRecord | null;
}> {
  return apiFetch('/api/billing/history', { method: 'GET' });
}

export async function consumeUsage(kind: 'pdf' | 'excel' | 'cleaning'): Promise<{
  allowed: boolean;
  usage: UsageRecord;
  usedCredit?: boolean;
  user?: UserProfile;
}> {
  return apiFetch('/api/usage/consume', {
    method: 'POST',
    body: JSON.stringify({ kind }),
  });
}

export async function fetchTeamOverview(): Promise<{
  organization: OrganizationRecord;
  members: TeamMemberRecord[];
}> {
  return apiFetch('/api/team', { method: 'GET' });
}

export async function inviteTeamMember(email: string, role: 'admin' | 'analyst' | 'viewer'): Promise<{
  member: TeamMemberRecord;
  members: TeamMemberRecord[];
}> {
  return apiFetch('/api/team/members', {
    method: 'POST',
    body: JSON.stringify({ email, role }),
  });
}

export async function removeTeamMember(memberId: string): Promise<{ members: TeamMemberRecord[] }> {
  return apiFetch(`/api/team/members/${encodeURIComponent(memberId)}`, { method: 'DELETE' });
}

export async function updateTeamBrand(brandName: string, name?: string): Promise<{ organization: OrganizationRecord }> {
  return apiFetch('/api/team/brand', {
    method: 'PATCH',
    body: JSON.stringify({ brandName, name }),
  });
}

export async function submitEnterpriseEnquiry(payload: {
  name: string;
  companyName: string;
  businessEmail: string;
  teamSize: string;
  requirements: string;
  enquiryType?: EnterpriseEnquiry['enquiryType'];
}): Promise<{ enquiry: EnterpriseEnquiry }> {
  return apiFetch('/api/enterprise/enquiries', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminOverview(): Promise<AdminOverviewPayload> {
  return apiFetch('/api/admin/overview', { method: 'GET' });
}

export async function updateAdminUser(payload: {
  userId: string;
  role?: UserRole;
  plan?: PlanId;
  status?: UserStatus;
}): Promise<{ user: UserProfile }> {
  return apiFetch('/api/admin/users', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminPlanConfig(
  planId: PlanId,
  patch: Partial<PlanDefinition>
): Promise<{ plan: PlanDefinition }> {
  return apiFetch('/api/admin/plans', {
    method: 'PATCH',
    body: JSON.stringify({ planId, ...patch }),
  });
}

export async function updateAdminOffer(
  offerId: string,
  patch: Partial<PromoOffer>
): Promise<{ offer: PromoOffer }> {
  return apiFetch('/api/admin/offers', {
    method: 'PATCH',
    body: JSON.stringify({ offerId, ...patch }),
  });
}

export async function saveAdminCoupon(coupon: PromoCoupon): Promise<{ coupon: PromoCoupon }> {
  return apiFetch('/api/admin/coupons', {
    method: 'POST',
    body: JSON.stringify(coupon),
  });
}

export async function manageAdminSubscription(
  userId: string,
  action: 'cancel' | 'renew'
): Promise<{ subscription: SubscriptionRecord | null }> {
  return apiFetch('/api/admin/subscriptions', {
    method: 'POST',
    body: JSON.stringify({ userId, action }),
  });
}

export async function recordAdminRefund(orderId: string, amountPaise?: number): Promise<{ order: PaymentOrderRecord }> {
  return apiFetch('/api/admin/refunds', {
    method: 'POST',
    body: JSON.stringify({ orderId, amountPaise }),
  });
}

export async function updateAdminEnquiryStatus(
  id: string,
  status: EnterpriseEnquiry['status']
): Promise<{ enquiry: EnterpriseEnquiry }> {
  return apiFetch('/api/admin/enquiries', {
    method: 'PATCH',
    body: JSON.stringify({ id, status }),
  });
}

function escapeHtmlText(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function downloadInvoiceReceipt(invoice: InvoiceRecord, user: UserProfile): void {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Invoice ${escapeHtmlText(invoice.invoiceNumber)}</title>
<style>
  body { font-family: Inter, -apple-system, sans-serif; color: #171715; max-width: 680px; margin: 40px auto; padding: 24px; border: 1px solid #e2dfd7; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .meta { color: #535049; font-size: 13px; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e2dfd7; }
  .num { text-align: right; font-family: monospace; }
  .total { font-weight: 600; font-size: 16px; }
</style>
</head>
<body>
  <h1>Folio Data Workbench — Tax Receipt / Invoice</h1>
  <div class="meta">
    Invoice: <strong>${escapeHtmlText(invoice.invoiceNumber)}</strong><br/>
    Issued: ${escapeHtmlText(invoice.issuedAt.slice(0, 19).replace('T', ' '))} UTC<br/>
    Billed To: ${escapeHtmlText(user.name)} (${escapeHtmlText(user.email)})<br/>
    Order ID: ${escapeHtmlText(invoice.orderId)} · Status: ${escapeHtmlText(invoice.status.toUpperCase())}
  </div>
  <table>
    <thead><tr><th>Description</th><th>Cycle</th><th class="num">Amount (INR)</th></tr></thead>
    <tbody>
      <tr><td>${escapeHtmlText(invoice.planOrService)}</td><td>${escapeHtmlText(invoice.billingCycle)}</td><td class="num">₹${(invoice.subtotalPaise / 100).toFixed(2)}</td></tr>
      ${invoice.discountPaise > 0 ? `<tr><td>Promotional Discount</td><td>—</td><td class="num">-₹${(invoice.discountPaise / 100).toFixed(2)}</td></tr>` : ''}
      <tr class="total"><td colspan="2">Total Paid</td><td class="num">₹${(invoice.totalPaise / 100).toFixed(2)}</td></tr>
    </tbody>
  </table>
  <p style="font-size:12px;color:#7f7b72;">Processed securely via Folio Billing. Open this HTML file in your browser and use Print → Save as PDF if needed.</p>
</body>
</html>`;
  triggerDownload(html, `${invoice.invoiceNumber}.html`, 'text/html;charset=utf-8');
}
