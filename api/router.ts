import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  applySecurityHeaders,
  buildCookieHeader,
  computeHmacSha256Hex,
  CSRF_COOKIE_NAME,
  generateCsrfToken,
  getClientIp,
  getSigningSecret,
  isProductionEnvironment,
  isSecureRequest,
  isSigningSecretConfigured,
  logServerEvent,
  parseCookies,
  rateLimiter,
  readRawBody,
  readSafeJsonBody,
  sanitizeDisplayName,
  sanitizeEmail,
  sendJson,
  SESSION_COOKIE_NAME,
  signSessionToken,
  validatePasswordStrength,
  verifyCsrf,
  verifyHmacSha256Hex,
  verifySessionToken,
} from './security.js';
import { aiStore } from './ai/aiStore.js';
import { DatabasePersistenceError } from './db.js';
import {
  ALLOWED_AI_TOOLS,
  containsPromptInjection,
  hasExternalKeyForProvider,
  planAnalyticalWorkflow,
  synthesizeVerifiedExplanation,
} from './ai/providers.js';
import {
  store,
  type BillingCycle,
  type PlanId,
  type PublicUser,
  type UserRole,
  type UserStatus,
} from './store.js';

function sanitizeCsvField(raw: string): string {
  const safe = /^[\t\r ]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function isLocalAuthAllowed(): boolean {
  if (store.isSupabaseAdminConfigured()) return false;
  if (isProductionEnvironment()) return false;
  return true;
}

function getPublicSupabaseRuntimeConfig(): {
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  supabaseConfigured: boolean;
} {
  const url = (process.env.VITE_SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim() || '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim() || '');
  if (!url || !anonKey) {
    return { supabaseUrl: null, supabaseAnonKey: null, supabaseConfigured: false };
  }
  if (url.includes('your-project') || anonKey.includes('your-anon-key')) {
    return { supabaseUrl: null, supabaseAnonKey: null, supabaseConfigured: false };
  }
  // Never serve a secret or service-role key via public config endpoint
  if (/^sb_secret_/i.test(anonKey)) {
    return { supabaseUrl: null, supabaseAnonKey: null, supabaseConfigured: false };
  }
  try {
    const parsed = new URL(url);
    const validScheme = parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost');
    if (!validScheme) {
      return { supabaseUrl: null, supabaseAnonKey: null, supabaseConfigured: false };
    }
    return { supabaseUrl: url, supabaseAnonKey: anonKey, supabaseConfigured: true };
  } catch {
    return { supabaseUrl: null, supabaseAnonKey: null, supabaseConfigured: false };
  }
}

async function resolveAuthenticatedUser(req: IncomingMessage): Promise<PublicUser | null> {
  const supabaseMode = store.isSupabaseAdminConfigured();
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      if (supabaseMode) {
        const sbUser = await store.verifySupabaseBearer(token);
        if (sbUser) return sbUser;
        return null;
      }
      const claims = verifySessionToken(token);
      if (claims) {
        const user = await store.getUserById(claims.sub);
        if (user && user.status === 'active') {
          return user;
        }
        return null;
      }
    }
  }

  if (supabaseMode || isProductionEnvironment()) {
    return null;
  }

  const cookies = parseCookies(req);
  const sessionToken = cookies[SESSION_COOKIE_NAME];
  if (sessionToken) {
    const claims = verifySessionToken(sessionToken);
    if (claims) {
      const user = await store.getUserById(claims.sub);
      if (user && user.status === 'active') {
        return user;
      }
    }
  }

  return null;
}

export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const rawUrl = req.url || '/';
  const pathname = rawUrl.split('?')[0];

  if (!pathname.startsWith('/api/') && pathname !== '/api') {
    return false;
  }

  await store.ensureInitialized();

  if (!applyCorsHeaders(req, res)) {
    sendJson(res, 403, { error: 'Origin not allowed.' });
    return true;
  }

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    applySecurityHeaders(res, true);
    res.writeHead(204);
    res.end();
    return true;
  }

  const ip = getClientIp(req);
  const globalLimit = rateLimiter.check(`api:${ip}`, 150, 60_000);
  if (!globalLimit.allowed) {
    res.setHeader('Retry-After', String(globalLimit.retryAfterSec));
    sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
    return true;
  }

  const isWebhookRoute = pathname === '/api/billing/webhook' && method === 'POST';
  if (!isWebhookRoute && !verifyCsrf(req)) {
    await store.recordAudit({
      action: 'security.csrf_blocked',
      actorId: null,
      actorEmail: null,
      ip,
      outcome: 'blocked',
      detail: `Blocked ${method} ${pathname} due to missing or mismatched CSRF token.`,
    });
    sendJson(res, 403, { error: 'Security validation failed (CSRF). Refresh and try again.' });
    return true;
  }

  try {
    // 1. Health & security posture summary
    if (pathname === '/api/health' && method === 'GET') {
      const pubSb = getPublicSupabaseRuntimeConfig();
      sendJson(res, 200, {
        ok: true,
        service: 'folio-workbench-api',
        authMode: store.isSupabaseAdminConfigured() ? 'supabase+postgres' : 'local-hmac',
        localAuthAllowed: isLocalAuthAllowed(),
        frontendSupabaseEnvConfigured: pubSb.supabaseConfigured,
        razorpayMode: process.env.RAZORPAY_KEY_ID?.startsWith('rzp_live_') ? 'live' : 'test_or_sandbox',
        internationalPaymentsEnabled: process.env.ENABLE_INTERNATIONAL_PAYMENTS === 'true',
        timestamp: new Date().toISOString(),
      });
      return true;
    }

    // 1b. Public browser-safe auth runtime config (never returns service role or secrets)
    if (pathname === '/api/auth/config' && method === 'GET') {
      const pubSb = getPublicSupabaseRuntimeConfig();
      sendJson(res, 200, {
        authMode: store.isSupabaseAdminConfigured() ? 'supabase+postgres' : 'local-hmac',
        localAuthAllowed: isLocalAuthAllowed(),
        supabaseConfigured: pubSb.supabaseConfigured,
        supabaseUrl: pubSb.supabaseUrl,
        supabaseAnonKey: pubSb.supabaseAnonKey,
      });
      return true;
    }

    // 2. CSRF token issuance
    if (pathname === '/api/auth/csrf' && method === 'GET') {
      const cookies = parseCookies(req);
      const token = cookies[CSRF_COOKIE_NAME] || generateCsrfToken();
      const secure = isSecureRequest(req);
      const csrfCookie = buildCookieHeader(CSRF_COOKIE_NAME, token, {
        httpOnly: false,
        maxAge: 60 * 60 * 8,
        isSecure: secure,
      });
      sendJson(res, 200, { csrfToken: token }, [csrfCookie]);
      return true;
    }

    // 3. Public plans, services & launch offers catalog
    if (pathname === '/api/billing/plans' && method === 'GET') {
      const [catalog, offers, aiQueryLimits] = await Promise.all([
        store.getPlanCatalogAsync(),
        store.listPromoOffersAsync(false),
        aiStore.getQueryLimitsAsync(),
      ]);
      sendJson(res, 200, {
        plans: Object.values(catalog),
        services: store.listServices().filter((s) => s.enabled),
        offers,
        aiQueryLimits,
        internationalPaymentsEnabled: process.env.ENABLE_INTERNATIONAL_PAYMENTS === 'true',
      });
      return true;
    }

    // 4. Sign up (local dev/test only; always blocked in production or Supabase mode)
    if (pathname === '/api/auth/signup' && method === 'POST') {
      if (!isLocalAuthAllowed()) {
        const supabaseActive = store.isSupabaseAdminConfigured();
        logServerEvent('warn', 'auth.local_signup_blocked', {
          supabaseActive,
          production: isProductionEnvironment(),
          ip,
        });
        await store.recordAudit({
          action: 'auth.local_disabled',
          actorId: null,
          actorEmail: null,
          ip,
          outcome: 'blocked',
          detail: supabaseActive
            ? 'Blocked local /api/auth/signup while Supabase Authentication is active.'
            : 'Blocked local /api/auth/signup in production without Supabase configuration.',
        });
        sendJson(res, supabaseActive ? 403 : 503, {
          error: supabaseActive
            ? 'Direct local signup is disabled because Supabase Authentication is active. Please refresh the page and try again.'
            : 'Authentication service is unavailable until Supabase is configured.',
        });
        return true;
      }

      const signupLimit = rateLimiter.check(`signup:${ip}`, 5, 15 * 60_000);
      if (!signupLimit.allowed) {
        res.setHeader('Retry-After', String(signupLimit.retryAfterSec));
        await store.recordAudit({
          action: 'auth.rate_limited',
          actorId: null,
          actorEmail: null,
          ip,
          outcome: 'blocked',
          detail: 'Signup rate limit exceeded.',
        });
        sendJson(res, 429, { error: 'Too many signup attempts. Please try again later.' });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const email = sanitizeEmail(body.email);
      const name = sanitizeDisplayName(body.name);
      const password = typeof body.password === 'string' ? body.password : '';

      if (!email) {
        sendJson(res, 400, { error: 'Please provide a valid email address.' });
        return true;
      }
      if (name.length < 2) {
        sendJson(res, 400, { error: 'Name must be at least 2 characters.' });
        return true;
      }
      const pwErr = validatePasswordStrength(password);
      if (pwErr) {
        sendJson(res, 400, { error: pwErr });
        return true;
      }

      if (store.getLocalUserByEmail(email)) {
        await store.recordAudit({
          action: 'auth.signup_duplicate',
          actorId: null,
          actorEmail: email,
          ip,
          outcome: 'failure',
          detail: 'Signup attempted for an already registered email.',
        });
        sendJson(res, 409, { error: 'Unable to create account with the provided details.' });
        return true;
      }

      const user = await store.createLocalUser({
        email,
        name,
        password,
        role: 'analyst',
        plan: 'free',
      });
      store.markLoginSuccess(user.id);

      const sessionToken = signSessionToken({
        sub: user.id,
        email: user.email,
        role: user.role,
      });
      const csrfToken = generateCsrfToken();
      const secure = isSecureRequest(req);

      await store.recordAudit({
        action: 'auth.signup',
        actorId: user.id,
        actorEmail: user.email,
        ip,
        outcome: 'success',
        detail: 'New analyst account registered on Free plan.',
      });

      sendJson(
        res,
        201,
        { user: store.toPublicUser(user), csrfToken },
        [
          buildCookieHeader(SESSION_COOKIE_NAME, sessionToken, {
            httpOnly: true,
            maxAge: 60 * 60 * 8,
            isSecure: secure,
          }),
          buildCookieHeader(CSRF_COOKIE_NAME, csrfToken, {
            httpOnly: false,
            maxAge: 60 * 60 * 8,
            isSecure: secure,
          }),
        ]
      );
      return true;
    }

    // 5. Login (local dev/test only; always blocked in production or Supabase mode)
    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!isLocalAuthAllowed()) {
        const supabaseActive = store.isSupabaseAdminConfigured();
        logServerEvent('warn', 'auth.local_login_blocked', {
          supabaseActive,
          production: isProductionEnvironment(),
          ip,
        });
        await store.recordAudit({
          action: 'auth.local_disabled',
          actorId: null,
          actorEmail: null,
          ip,
          outcome: 'blocked',
          detail: supabaseActive
            ? 'Blocked local /api/auth/login while Supabase Authentication is active.'
            : 'Blocked local /api/auth/login in production without Supabase configuration.',
        });
        sendJson(res, supabaseActive ? 403 : 503, {
          error: supabaseActive
            ? 'Direct local login is disabled because Supabase Authentication is active. Please refresh the page and sign in again.'
            : 'Authentication service is unavailable until Supabase is configured.',
        });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const email = sanitizeEmail(body.email);
      const password = typeof body.password === 'string' ? body.password : '';

      const ipLimit = rateLimiter.check(`login-ip:${ip}`, 10, 15 * 60_000);
      const acctLimit = email
        ? rateLimiter.check(`login-acct:${email}`, 6, 15 * 60_000)
        : { allowed: true, retryAfterSec: 0 };

      if (!ipLimit.allowed || !acctLimit.allowed) {
        const retry = Math.max(ipLimit.retryAfterSec, acctLimit.retryAfterSec);
        res.setHeader('Retry-After', String(retry));
        await store.recordAudit({
          action: 'auth.rate_limited',
          actorId: null,
          actorEmail: email,
          ip,
          outcome: 'blocked',
          detail: 'Login rate limit exceeded.',
        });
        sendJson(res, 429, {
          error: `Too many sign-in attempts. Wait ${retry} seconds before retrying.`,
        });
        return true;
      }

      if (!email || !password) {
        sendJson(res, 401, { error: 'Invalid email or password.' });
        return true;
      }

      const user = await store.authenticateLocal(email, password);
      if (!user || user.status === 'suspended') {
        await store.recordAudit({
          action: 'auth.login_failure',
          actorId: user?.id ?? null,
          actorEmail: email,
          ip,
          outcome: 'failure',
          detail: user?.status === 'suspended' ? 'Suspended account login blocked.' : 'Invalid credentials.',
        });
        sendJson(res, 401, { error: 'Invalid email or password.' });
        return true;
      }

      store.markLoginSuccess(user.id);
      const reconciled = await store.reconcileSubscriptionExpiry(store.toPublicUser(user));
      const sessionToken = signSessionToken({
        sub: reconciled.id,
        email: reconciled.email,
        role: reconciled.role,
      });
      const csrfToken = generateCsrfToken();
      const secure = isSecureRequest(req);

      await store.recordAudit({
        action: 'auth.login_success',
        actorId: reconciled.id,
        actorEmail: reconciled.email,
        ip,
        outcome: 'success',
        detail: `Authenticated via local session (${reconciled.role}).`,
      });

      sendJson(
        res,
        200,
        { user: reconciled, csrfToken },
        [
          buildCookieHeader(SESSION_COOKIE_NAME, sessionToken, {
            httpOnly: true,
            maxAge: 60 * 60 * 8,
            isSecure: secure,
          }),
          buildCookieHeader(CSRF_COOKIE_NAME, csrfToken, {
            httpOnly: false,
            maxAge: 60 * 60 * 8,
            isSecure: secure,
          }),
        ]
      );
      return true;
    }

    // 6. Logout
    if (pathname === '/api/auth/logout' && method === 'POST') {
      const current = await resolveAuthenticatedUser(req);
      if (current) {
        await store.recordAudit({
          action: 'auth.logout',
          actorId: current.id,
          actorEmail: current.email,
          ip,
          outcome: 'success',
          detail: 'User signed out.',
        });
      }
      const secure = isSecureRequest(req);
      sendJson(
        res,
        200,
        { ok: true },
        [
          buildCookieHeader(SESSION_COOKIE_NAME, '', {
            httpOnly: true,
            maxAge: 0,
            isSecure: secure,
          }),
        ]
      );
      return true;
    }

    // 7. Current authenticated session + subscription + usage + org
    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      const [planLimits, subscription, usage, organization, aiConfig, freeLimit, aiQuota, aiUsage] = await Promise.all([
        store.getPlanAsync(user?.plan ?? 'free'),
        user ? store.getSubscriptionForUser(user.id) : Promise.resolve(null),
        user ? store.getUsage(user.id) : Promise.resolve(null),
        user && (user.plan === 'business' || user.plan === 'enterprise')
          ? store.getOrCreateOrganization(user)
          : Promise.resolve(null),
        aiStore.getConfigAsync(),
        aiStore.getLimitForPlanAsync('free'),
        user ? aiStore.checkCanRunQuery(user.id, user.plan) : Promise.resolve(null),
        user ? aiStore.getUsage(user.id) : Promise.resolve(null),
      ]);
      sendJson(res, 200, {
        user,
        limits: planLimits,
        subscription,
        usage,
        organization,
        ai: {
          enabled: aiConfig.aiEnabled,
          provider: hasExternalKeyForProvider(aiConfig.activeProvider) ? aiConfig.activeProvider : 'deterministic-local',
          model: hasExternalKeyForProvider(aiConfig.activeProvider) ? aiConfig.activeModel : 'folio-agent-v1',
          externalProviderReady: hasExternalKeyForProvider(aiConfig.activeProvider),
          limit: aiQuota?.limit ?? freeLimit,
          remaining: aiQuota?.remaining ?? freeLimit,
          used: aiUsage?.queriesCount ?? 0,
          tokensUsed: (aiUsage?.promptTokens ?? 0) + (aiUsage?.completionTokens ?? 0),
        },
      });
      return true;
    }

    // 7b. Account Deletion (GDPR / user self-service)
    if (pathname === '/api/auth/account' && method === 'DELETE') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }

      const body = await readSafeJsonBody(req);
      if (body.confirm !== 'DELETE') {
        sendJson(res, 400, { error: 'Type DELETE to confirm permanent account deletion.' });
        return true;
      }

      await store.deleteUserAccount(user.id);
      await store.recordAudit({
        action: 'auth.account_deleted',
        actorId: user.id,
        actorEmail: user.email,
        ip,
        outcome: 'success',
        detail: 'User deleted their own account.',
      });

      const secure = isSecureRequest(req);
      sendJson(
        res,
        200,
        { deleted: true },
        [
          buildCookieHeader(SESSION_COOKIE_NAME, '', {
            httpOnly: true,
            maxAge: 0,
            isSecure: secure,
          }),
        ]
      );
      return true;
    }

    // 8. Validate Promo Coupon
    if (pathname === '/api/billing/validate-coupon' && method === 'POST') {
      const body = await readSafeJsonBody(req);
      const code = typeof body.code === 'string' ? body.code : '';
      const billingCycle: BillingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
      let planId = body.planId as PlanId | undefined;
      if (!planId) {
        const coupons = await store.listPromoCouponsAsync();
        const match = coupons.find((c) => c.code === code.trim().toUpperCase());
        planId = match?.applicablePlans.find((p) => p === 'student' || p === 'pro' || p === 'business') ?? 'pro';
      }
      if (planId !== 'student' && planId !== 'pro' && planId !== 'business') {
        sendJson(res, 400, { error: 'Promo codes apply to Student, Analyst Pro, or Business plans.' });
        return true;
      }
      const result = await store.validateCoupon(code, planId, billingCycle);
      if (!result.valid) {
        sendJson(res, 400, { error: result.reason || 'Invalid coupon code.' });
        return true;
      }
      sendJson(res, 200, {
        valid: true,
        code: result.coupon!.code,
        planId,
        description: result.coupon!.description,
        subtotalInr: result.subtotalInr,
        discountInr: result.discountInr,
        finalInr: result.finalInr,
      });
      return true;
    }

    // 8a. 7-day Analyst Pro Free Trial (no automatic charge)
    if (pathname === '/api/billing/trial' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Sign in to start your 7-day Analyst Pro trial.' });
        return true;
      }
      const offers = await store.listPromoOffersAsync(true);
      const offer = offers.find((o) => o.id === 'offer-pro-trial');
      if (offer && !offer.enabled) {
        sendJson(res, 400, { error: 'Free trial offer is currently paused.' });
        return true;
      }

      try {
        const result = await store.startProFreeTrial(user.id);
        await store.recordAudit({
          action: 'billing.trial_started',
          actorId: user.id,
          actorEmail: user.email,
          ip,
          outcome: 'success',
          detail: 'Started 7-day Analyst Pro free trial (auto-renew disabled).',
        });
        sendJson(res, 200, {
          user: result.user,
          subscription: result.subscription,
          limits: await store.getPlanAsync('pro'),
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'TRIAL_ALREADY_USED') {
          sendJson(res, 409, { error: 'The 7-day free trial has already been used on this account.' });
          return true;
        }
        throw err;
      }
      return true;
    }

    // 8b. Cancel active subscription
    if (pathname === '/api/billing/cancel' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const immediate = body.immediate === true;
      const resCancel = await store.cancelSubscription(user.id, immediate);
      await store.recordAudit({
        action: 'billing.subscription_cancelled',
        actorId: user.id,
        actorEmail: user.email,
        ip,
        outcome: 'success',
        detail: immediate ? 'Subscription cancelled immediately.' : 'Subscription set to cancel at period end.',
      });
      sendJson(res, 200, {
        user: resCancel.user,
        subscription: resCancel.subscription,
        limits: await store.getPlanAsync(resCancel.user?.plan ?? 'free'),
      });
      return true;
    }

    // 8c. Authenticated downgrade to Free (paid upgrades require verified checkout)
    if (pathname === '/api/billing/plan' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required to manage subscription plans.' });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const planId = body.planId;
      if (planId !== 'free' && planId !== 'student' && planId !== 'pro' && planId !== 'business' && planId !== 'enterprise') {
        sendJson(res, 400, { error: 'Unsupported plan identifier.' });
        return true;
      }

      if (planId !== 'free') {
        await store.recordAudit({
          action: 'billing.unpaid_upgrade_blocked',
          actorId: user.id,
          actorEmail: user.email,
          ip,
          outcome: 'blocked',
          detail: `Blocked direct unpaid switch to ${planId}.`,
        });
        sendJson(res, 402, {
          error: 'Paid plans require verified checkout via /api/billing/create-order.',
        });
        return true;
      }

      const cancelled = await store.cancelSubscription(user.id, true);
      await store.recordAudit({
        action: 'billing.plan_changed',
        actorId: user.id,
        actorEmail: user.email,
        targetId: user.id,
        ip,
        outcome: 'success',
        detail: `Plan downgraded from ${user.plan} to free.`,
      });

      sendJson(res, 200, {
        user: cancelled.user,
        subscription: cancelled.subscription,
        plan: await store.getPlanAsync('free'),
      });
      return true;
    }

    // 8d. Create server-authoritative INR checkout order (Plans or Services)
    if (pathname === '/api/billing/create-order' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required to start checkout.' });
        return true;
      }

      const orderLimit = rateLimiter.check(`billing-order:${user.id}:${ip}`, 15, 15 * 60_000);
      if (!orderLimit.allowed) {
        res.setHeader('Retry-After', String(orderLimit.retryAfterSec));
        sendJson(res, 429, { error: 'Too many checkout attempts. Please wait a moment.' });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const requestedCurrency = typeof body.currency === 'string' ? body.currency.toUpperCase() : 'INR';
      if (requestedCurrency !== 'INR' && process.env.ENABLE_INTERNATIONAL_PAYMENTS !== 'true') {
        sendJson(res, 400, {
          error: 'International currency checkout is disabled until merchant currency eligibility is enabled. Switch currency to INR (₹) to proceed.',
        });
        return true;
      }

      const serviceId = typeof body.serviceId === 'string' ? body.serviceId.trim() : '';
      let targetPlanId: PlanId | 'service' = 'service';
      let billingCycle: BillingCycle | 'one_time' = body.billingCycle === 'annual' ? 'annual' : 'monthly';
      let subtotalInr = 0;
      let discountInr = 0;
      let finalInr = 0;
      let appliedCode: string | null = null;
      let label = '';

      if (serviceId) {
        const svc = store.listServices().find((s) => s.id === serviceId && s.enabled);
        if (!svc) {
          sendJson(res, 400, { error: 'Requested service offering is not available.' });
          return true;
        }
        targetPlanId = 'service';
        billingCycle = 'one_time';
        subtotalInr = svc.startingPriceInr;
        finalInr = svc.startingPriceInr;
        label = svc.name;
      } else {
        const planId = body.planId;
        if (planId !== 'student' && planId !== 'pro' && planId !== 'business') {
          sendJson(res, 400, { error: 'Select Student, Analyst Pro, or Business for checkout.' });
          return true;
        }
        targetPlanId = planId;
        const planDef = await store.getPlanAsync(planId);
        subtotalInr = billingCycle === 'annual' ? planDef.annualInr : planDef.monthlyInr;
        finalInr = subtotalInr;
        label = `${planDef.name} (${billingCycle})`;

        const promoCodeRaw = typeof body.promoCode === 'string' ? body.promoCode.trim() : '';
        if (promoCodeRaw) {
          const promoCheck = await store.validateCoupon(promoCodeRaw, planId, billingCycle);
          if (!promoCheck.valid) {
            sendJson(res, 400, { error: promoCheck.reason || 'Invalid promo code.' });
            return true;
          }
          discountInr = promoCheck.discountInr;
          finalInr = promoCheck.finalInr;
          appliedCode = promoCheck.coupon!.code;
        }
      }

      const subtotalPaise = subtotalInr * 100;
      const discountPaise = discountInr * 100;
      const amountPaise = Math.max(100, finalInr * 100);

      const rzpKeyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
      const rzpKeySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
      const hasRazorpay =
        Boolean(rzpKeyId && rzpKeySecret) &&
        !rzpKeyId.includes('xxxx') &&
        !rzpKeySecret.includes('your_');

      let orderId: string;
      let provider: 'razorpay' | 'sandbox' = 'sandbox';

      if (hasRazorpay) {
        const auth = Buffer.from(`${rzpKeyId}:${rzpKeySecret}`).toString('base64');
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: 'INR',
            receipt: `folio_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
            notes: {
              userId: user.id,
              planId: targetPlanId,
              billingCycle,
              serviceId: serviceId || undefined,
              promoCode: appliedCode || undefined,
            },
          }),
        });
        if (!rzpRes.ok) {
          sendJson(res, 502, { error: 'Payment gateway failed to create order.' });
          return true;
        }
        const rzpOrder = (await rzpRes.json()) as { id?: string };
        if (!rzpOrder.id) {
          sendJson(res, 502, { error: 'Payment gateway returned an invalid order.' });
          return true;
        }
        orderId = rzpOrder.id;
        provider = 'razorpay';
      } else {
        orderId = `order_sbx_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      }

      await store.createPaymentOrder({
        orderId,
        userId: user.id,
        planId: targetPlanId,
        serviceId: serviceId || null,
        billingCycle,
        subtotalPaise,
        discountPaise,
        amountPaise,
        currency: 'INR',
        promoCode: appliedCode,
        provider,
        status: 'created',
        refundStatus: 'none',
        refundAmountPaise: 0,
        createdAt: new Date().toISOString(),
      });

      await store.recordAudit({
        action: 'billing.order_created',
        actorId: user.id,
        actorEmail: user.email,
        ip,
        outcome: 'success',
        detail: `Created ${provider} order ${orderId} for ${label} (INR ${finalInr}${appliedCode ? `, coupon ${appliedCode}` : ''}).`,
      });

      sendJson(res, 201, {
        orderId,
        amountPaise,
        amountInr: finalInr,
        subtotalInr,
        discountInr,
        promoCode: appliedCode,
        currency: 'INR',
        planId: targetPlanId,
        serviceId: serviceId || null,
        billingCycle,
        planName: label,
        provider,
        keyId: hasRazorpay ? rzpKeyId : null,
      });
      return true;
    }

    // 8e. Sandbox payment authorization
    if (pathname === '/api/billing/sandbox-authorize' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      const order = await store.getPaymentOrder(orderId);
      if (!order) {
        sendJson(res, 404, { error: 'Order not found.' });
        return true;
      }
      if (order.userId !== user.id) {
        sendJson(res, 403, { error: 'Forbidden: order belongs to another account.' });
        return true;
      }
      if (order.provider !== 'sandbox') {
        sendJson(res, 400, { error: 'Sandbox authorization is disabled for live gateway orders.' });
        return true;
      }
      if (order.status === 'paid') {
        sendJson(res, 409, { error: 'Order has already been paid.' });
        return true;
      }

      const paymentId = `pay_sbx_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      await store.markOrderAuthorized(orderId, paymentId);
      const signature = computeHmacSha256Hex(`${orderId}|${paymentId}`, getSigningSecret());

      sendJson(res, 200, { orderId, paymentId, signature });
      return true;
    }

    // 8f. Record failed payment attempt
    if (pathname === '/api/billing/fail' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason : 'Checkout cancelled or declined.';
      const order = await store.getPaymentOrder(orderId);
      if (!order || order.userId !== user.id) {
        sendJson(res, 404, { error: 'Order not found.' });
        return true;
      }
      await store.markOrderFailed(orderId, reason);
      await store.recordAudit({
        action: 'billing.payment_failed',
        actorId: user.id,
        actorEmail: user.email,
        ip,
        outcome: 'failure',
        detail: `Payment failed for ${orderId}: ${reason.slice(0, 120)}`,
      });
      sendJson(res, 200, { recorded: true });
      return true;
    }

    // 8g. Cryptographic payment verification & subscription activation
    if (pathname === '/api/billing/verify' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      const paymentId = typeof body.paymentId === 'string' ? body.paymentId.trim() : '';
      const signature = typeof body.signature === 'string' ? body.signature.trim() : '';

      if (!orderId || !paymentId || !signature) {
        sendJson(res, 400, { error: 'Missing orderId, paymentId, or signature.' });
        return true;
      }

      const order = await store.getPaymentOrder(orderId);
      if (!order) {
        sendJson(res, 404, { error: 'Checkout order not found.' });
        return true;
      }

      if (order.userId !== user.id) {
        await store.recordAudit({
          action: 'billing.order_hijack_blocked',
          actorId: user.id,
          actorEmail: user.email,
          ip,
          outcome: 'blocked',
          detail: `User attempted to verify order ${orderId} owned by another user.`,
        });
        sendJson(res, 403, { error: 'Forbidden: order belongs to another account.' });
        return true;
      }

      if (order.status === 'paid' || (await store.isPaymentIdUsed(paymentId))) {
        await store.recordAudit({
          action: 'billing.payment_replay_blocked',
          actorId: user.id,
          actorEmail: user.email,
          ip,
          outcome: 'blocked',
          detail: `Replay attempt blocked for order ${orderId} / payment ${paymentId}.`,
        });
        sendJson(res, 409, { error: 'Payment has already been processed.' });
        return true;
      }

      let sigValid = false;
      if (order.provider === 'razorpay') {
        const rzpSecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
        sigValid = verifyHmacSha256Hex(`${orderId}|${paymentId}`, signature, rzpSecret);
      } else if (order.status === 'authorized' && order.paymentId === paymentId) {
        sigValid = verifyHmacSha256Hex(`${orderId}|${paymentId}`, signature, getSigningSecret());
      }

      if (!sigValid) {
        await store.recordAudit({
          action: 'billing.signature_invalid',
          actorId: user.id,
          actorEmail: user.email,
          ip,
          outcome: 'blocked',
          detail: `Invalid payment signature submitted for order ${orderId}.`,
        });
        sendJson(res, 400, { error: 'Payment signature verification failed.' });
        return true;
      }

      const settled = await store.finalizePaidOrder(orderId, paymentId);
      if (!settled) {
        sendJson(res, 409, { error: 'Unable to finalize order.' });
        return true;
      }

      const { order: paidOrder, invoice, subscription, user: updatedUser } = settled;
      if (!updatedUser) {
        sendJson(res, 404, { error: 'Account record not found.' });
        return true;
      }

      await store.recordAudit({
        action: 'billing.payment_verified',
        actorId: user.id,
        actorEmail: user.email,
        targetId: user.id,
        ip,
        outcome: 'success',
        detail: `Verified ${paidOrder.provider} payment ${paymentId} (${paidOrder.planId}, INR ${paidOrder.amountPaise / 100}).`,
      });

      sendJson(res, 200, {
        user: updatedUser,
        subscription,
        plan: await store.getPlanAsync(updatedUser.plan),
        invoice,
        orderId,
        paymentId,
      });
      return true;
    }

    // 8h. Razorpay Webhook
    if (pathname === '/api/billing/webhook' && method === 'POST') {
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
      if (!webhookSecret || webhookSecret.includes('your_')) {
        sendJson(res, 503, { error: 'Webhook secret not configured.' });
        return true;
      }

      const rawBody = await readRawBody(req);
      const sigHeader = req.headers['x-razorpay-signature'];
      const sig = typeof sigHeader === 'string' ? sigHeader : '';

      if (!verifyHmacSha256Hex(rawBody, sig, webhookSecret)) {
        await store.recordAudit({
          action: 'billing.webhook_signature_invalid',
          actorId: null,
          actorEmail: null,
          ip,
          outcome: 'blocked',
          detail: 'Rejected webhook with invalid X-Razorpay-Signature.',
        });
        sendJson(res, 401, { error: 'Invalid webhook signature.' });
        return true;
      }

      let eventPayload: {
        event?: string;
        payload?: {
          payment?: { entity?: { id?: string; order_id?: string; amount?: number } };
          refund?: { entity?: { payment_id?: string; amount?: number } };
        };
      };
      try {
        eventPayload = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON webhook body.' });
        return true;
      }

      const evt = eventPayload.event;
      if (evt === 'payment.captured' || evt === 'order.paid' || evt === 'subscription.charged') {
        const entity = eventPayload.payload?.payment?.entity;
        const orderId = entity?.order_id;
        const paymentId = entity?.id;
        if (orderId && paymentId) {
          const order = await store.getPaymentOrder(orderId);
          if (
            order &&
            order.status !== 'paid' &&
            !(await store.isPaymentIdUsed(paymentId)) &&
            entity.amount === order.amountPaise
          ) {
            const settled = await store.finalizePaidOrder(orderId, paymentId);
            if (settled) {
              const paidOrder = settled.order;
              await store.recordAudit({
                action: 'billing.webhook_captured',
                actorId: paidOrder.userId,
                actorEmail: null,
                targetId: paidOrder.userId,
                ip,
                outcome: 'success',
                detail: `Webhook (${evt}) confirmed payment ${paymentId} for order ${orderId}.`,
              });
            }
          }
        }
      } else if (evt === 'refund.processed') {
        const refundEntity = eventPayload.payload?.refund?.entity;
        const payId = refundEntity?.payment_id;
        if (payId) {
          const allOrders = await store.listAllOrders();
          const match = allOrders.find((o) => o.paymentId === payId);
          if (match) {
            await store.markOrderRefunded(match.orderId, refundEntity?.amount);
          }
        }
      }

      sendJson(res, 200, { received: true });
      return true;
    }

    // 8i. Billing History & Invoices
    if (pathname === '/api/billing/history' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const [orders, invoices, subscription] = await Promise.all([
        store.listOrdersForUser(user.id),
        store.listInvoicesForUser(user.id),
        store.getSubscriptionForUser(user.id),
      ]);
      sendJson(res, 200, { orders, invoices, subscription });
      return true;
    }

    // 9. Usage Consumption Enforcement
    if (pathname === '/api/usage/consume' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const kind = body.kind;
      if (kind !== 'pdf' && kind !== 'excel' && kind !== 'cleaning') {
        sendJson(res, 400, { error: 'Invalid usage type.' });
        return true;
      }
      const result = await store.consumeUsage(user.id, kind);
      if (!result.allowed) {
        sendJson(res, 403, { error: result.reason || 'Plan limit reached.', code: 'LIMIT_REACHED', usage: result.usage });
        return true;
      }
      const updatedUser = await store.getUserById(user.id);
      sendJson(res, 200, { allowed: true, usage: result.usage, usedCredit: Boolean(result.usedCredit), user: updatedUser });
      return true;
    }

    // 10. Team & Organization Management (Business & Enterprise)
    if (pathname === '/api/team' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      if (user.plan !== 'business' && user.plan !== 'enterprise') {
        sendJson(res, 403, { error: 'Team collaboration requires Business or Enterprise.' });
        return true;
      }
      const org = await store.getOrCreateOrganization(user);
      const members = await store.getTeamMembers(org.id);
      sendJson(res, 200, { organization: org, members });
      return true;
    }

    if (pathname === '/api/team/members' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      if (user.plan !== 'business' && user.plan !== 'enterprise') {
        sendJson(res, 403, { error: 'Team collaboration requires Business or Enterprise.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const email = sanitizeEmail(body.email);
      const role = body.role === 'admin' || body.role === 'viewer' ? body.role : 'analyst';
      if (!email) {
        sendJson(res, 400, { error: 'Provide a valid teammate email address.' });
        return true;
      }
      const org = await store.getOrCreateOrganization(user);
      try {
        const member = await store.addTeamMember(org.id, email, role);
        sendJson(res, 201, { member, members: await store.getTeamMembers(org.id) });
      } catch (err) {
        if (err instanceof DatabasePersistenceError) throw err;
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Unable to add team member.' });
      }
      return true;
    }

    if (pathname.startsWith('/api/team/members/') && method === 'DELETE') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      if (user.plan !== 'business' && user.plan !== 'enterprise') {
        sendJson(res, 403, { error: 'Team collaboration requires Business or Enterprise.' });
        return true;
      }
      const org = await store.getOrCreateOrganization(user);
      const memberId = pathname.split('/').pop() || '';
      const removed = await store.removeTeamMember(org.id, memberId);
      if (!removed) {
        sendJson(res, 404, { error: 'Team member not found or cannot remove owner.' });
        return true;
      }
      sendJson(res, 200, { members: await store.getTeamMembers(org.id) });
      return true;
    }

    if (pathname === '/api/team/brand' && method === 'PATCH') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      if (user.plan !== 'business' && user.plan !== 'enterprise') {
        sendJson(res, 403, { error: 'Company-branded reports require Business or Enterprise.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const brandName = sanitizeDisplayName(body.brandName);
      const orgName = sanitizeDisplayName(body.name);
      const org = await store.getOrCreateOrganization(user);
      const updatedOrg = await store.updateOrganizationBrand(org.id, brandName, orgName);
      sendJson(res, 200, { organization: updatedOrg });
      return true;
    }

    // 11. Enterprise & Custom Services Enquiry
    if (pathname === '/api/enterprise/enquiries' && method === 'POST') {
      const limit = rateLimiter.check(`enquiry:${ip}`, 5, 15 * 60_000);
      if (!limit.allowed) {
        sendJson(res, 429, { error: 'Too many enquiry submissions. Please try again later.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const name = sanitizeDisplayName(body.name);
      const companyName = sanitizeDisplayName(body.companyName);
      const businessEmail = sanitizeEmail(body.businessEmail);
      const teamSize = sanitizeDisplayName(body.teamSize).slice(0, 40);
      const requirements = typeof body.requirements === 'string'
        ? body.requirements.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 1000)
        : '';
      const rawType = body.enquiryType;
      const enquiryType =
        rawType === 'college' ||
        rawType === 'custom-dashboard' ||
        rawType === 'custom-analysis' ||
        rawType === 'whitelabel'
          ? rawType
          : 'enterprise';

      if (name.length < 2 || companyName.length < 2 || !businessEmail || requirements.length < 10) {
        sendJson(res, 400, { error: 'Please complete all enquiry fields (requirements min 10 chars).' });
        return true;
      }

      const enquiry = await store.createEnterpriseEnquiry({
        name,
        companyName,
        businessEmail,
        teamSize: teamSize || '10-50',
        requirements,
        enquiryType,
      });

      await store.recordAudit({
        action: 'sales.enquiry_created',
        actorId: null,
        actorEmail: businessEmail,
        ip,
        outcome: 'success',
        detail: `${enquiryType} enquiry from ${companyName} (${teamSize || 'unspecified'}).`,
      });

      sendJson(res, 201, { enquiry });
      return true;
    }

    // 11b. Folio AI Agent Endpoints
    if (pathname === '/api/ai/status' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      const [cfg, freeLimit] = await Promise.all([
        aiStore.getConfigAsync(),
        aiStore.getLimitForPlanAsync('free'),
      ]);
      const externalReady = hasExternalKeyForProvider(cfg.activeProvider);
      if (!user) {
        sendJson(res, 200, {
          authenticated: false,
          enabled: cfg.aiEnabled,
          provider: externalReady ? cfg.activeProvider : 'deterministic-local',
          model: externalReady ? cfg.activeModel : 'folio-agent-v1',
          externalProviderReady: externalReady,
          limit: freeLimit,
          remaining: freeLimit,
          used: 0,
        });
        return true;
      }
      const [quota, usage] = await Promise.all([
        aiStore.checkCanRunQuery(user.id, user.plan),
        aiStore.getUsage(user.id),
      ]);
      sendJson(res, 200, {
        authenticated: true,
        enabled: cfg.aiEnabled,
        provider: externalReady ? cfg.activeProvider : 'deterministic-local',
        model: externalReady ? cfg.activeModel : 'folio-agent-v1',
        externalProviderReady: externalReady,
        limit: quota.limit,
        remaining: quota.remaining,
        used: usage.queriesCount,
        tokensUsed: usage.promptTokens + usage.completionTokens,
      });
      return true;
    }

    if (pathname === '/api/ai/plan' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Sign in to run Folio AI queries.' });
        return true;
      }

      const aiUserLimit = rateLimiter.check(`ai-user:${user.id}`, 20, 60_000);
      if (!aiUserLimit.allowed) {
        res.setHeader('Retry-After', String(aiUserLimit.retryAfterSec));
        sendJson(res, 429, { error: 'AI rate limit exceeded. Wait a few seconds before sending another query.' });
        return true;
      }

      const quotaCheck = await aiStore.checkCanRunQuery(user.id, user.plan);
      if (!quotaCheck.allowed) {
        sendJson(res, 403, {
          error: quotaCheck.reason || 'AI query quota reached.',
          code: quotaCheck.code || 'AI_QUOTA_EXCEEDED',
          remaining: quotaCheck.remaining,
          limit: quotaCheck.limit,
        });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1000) : '';
      if (!prompt) {
        sendJson(res, 400, { error: 'Please enter a dataset question or prompt.' });
        return true;
      }

      if (containsPromptInjection(prompt)) {
        await aiStore.recordQueryUsage({ userId: user.id, planId: user.plan, promptTokens: 0, completionTokens: 0, costInr: 0, failed: true });
        await store.recordAudit({
          action: 'ai.prompt_injection_blocked',
          actorId: user.id,
          actorEmail: user.email,
          ip,
          outcome: 'blocked',
          detail: 'Blocked prompt-injection attempt in Folio AI chat.',
        });
        sendJson(res, 400, {
          error: 'Prompt blocked by Folio AI security policy. Ask analytical questions about your dataset without system override instructions.',
        });
        return true;
      }

      const schema = body.schema && typeof body.schema === 'object' && !Array.isArray(body.schema)
        ? (body.schema as Record<string, unknown>)
        : {};
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId : undefined;
      const allowExternalAi = body.allowExternalAi === true;
      const datasetName = typeof schema.fileName === 'string' ? schema.fileName : null;

      let conv;
      try {
        conv = await aiStore.ensureConversation(user.id, conversationId, prompt, datasetName);
      } catch (err) {
        if (err instanceof DatabasePersistenceError) throw err;
        sendJson(res, 403, { error: 'Forbidden conversation reference.' });
        return true;
      }

      const [history, cfg] = await Promise.all([
        aiStore.getConversationHistory(user.id, conv.id),
        aiStore.getConfigAsync(),
      ]);
      await aiStore.appendMessage({
        conversationId: conv.id,
        userId: user.id,
        role: 'user',
        content: prompt,
        planSteps: [],
        toolCalls: [],
        artifacts: {},
        followUps: [],
        provider: 'deterministic-local',
        model: 'user',
        promptTokens: 0,
        completionTokens: 0,
        costInr: 0,
        latencyMs: 0,
      });

      const planOut = await planAnalyticalWorkflow({
        prompt,
        schema,
        history,
        config: cfg,
        allowExternalAi: cfg.monthlySpendingLimitInr > 0 ? allowExternalAi : false,
      });

      if (body.stream === true) {
        applySecurityHeaders(res, true);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
        });
        res.write(`event: plan\ndata: ${JSON.stringify({ conversationId: conv.id, ...planOut })}\n\n`);
        res.end();
        return true;
      }

      sendJson(res, 200, {
        conversationId: conv.id,
        ...planOut,
      });
      return true;
    }

    if (pathname === '/api/ai/complete' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }

      const quotaCheck = await aiStore.checkCanRunQuery(user.id, user.plan);
      if (!quotaCheck.allowed) {
        sendJson(res, 403, {
          error: quotaCheck.reason || 'AI query quota reached.',
          code: quotaCheck.code || 'AI_QUOTA_EXCEEDED',
          remaining: quotaCheck.remaining,
          limit: quotaCheck.limit,
        });
        return true;
      }

      const body = await readSafeJsonBody(req);
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId : '';
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1000) : '';
      const allowExternalAi = body.allowExternalAi === true;
      const latencyMs = Math.max(1, Math.min(120_000, Number(body.latencyMs ?? 15)));
      const planTokensIn = Math.max(0, Number(body.planPromptTokens ?? 0));
      const planTokensOut = Math.max(0, Number(body.planCompletionTokens ?? 0));
      const planCostInr = Math.max(0, Number(body.planCostInr ?? 0));
      const planSteps = Array.isArray(body.steps) ? (body.steps as string[]).slice(0, 10) : [];
      const rawResults = Array.isArray(body.toolResults) ? body.toolResults : [];

      let conv;
      try {
        conv = await aiStore.ensureConversation(user.id, conversationId || undefined, prompt, null);
      } catch (err) {
        if (err instanceof DatabasePersistenceError) throw err;
        sendJson(res, 403, { error: 'Forbidden conversation reference.' });
        return true;
      }

      const sanitizedResults = [] as {
        tool: string;
        ok: boolean;
        summary: string;
        verifiedData?: Record<string, unknown>;
      }[];
      for (const r of rawResults.slice(0, 6)) {
        const rec = (r && typeof r === 'object' ? r : {}) as {
          tool?: unknown;
          ok?: unknown;
          summary?: unknown;
          verifiedData?: unknown;
          durationMs?: unknown;
        };
        const rawTool = typeof rec.tool === 'string' ? rec.tool : 'analyze_dataset';
        const toolName = ALLOWED_AI_TOOLS.has(rawTool) ? rawTool : 'analyze_dataset';
        const ok = rec.ok !== false && ALLOWED_AI_TOOLS.has(rawTool);
        await aiStore.recordToolExecution({
          userId: user.id,
          conversationId: conv.id,
          toolName,
          outcome: ok ? 'success' : 'blocked',
          durationMs: Math.max(0, Number(rec.durationMs ?? 5)),
        });
        sanitizedResults.push({
          tool: toolName,
          ok,
          summary: typeof rec.summary === 'string' ? rec.summary.slice(0, 600) : '',
          verifiedData:
            rec.verifiedData && typeof rec.verifiedData === 'object'
              ? (rec.verifiedData as Record<string, unknown>)
              : undefined,
        });
      }

      const cfg = await aiStore.getConfigAsync();
      const explained = await synthesizeVerifiedExplanation({
        prompt,
        toolResults: sanitizedResults,
        config: cfg,
        allowExternalAi: cfg.monthlySpendingLimitInr > 0 ? allowExternalAi : false,
      });

      const totalPromptTokens = planTokensIn + explained.promptTokens;
      const totalCompletionTokens = planTokensOut + explained.completionTokens;
      const totalCostInr = Number((planCostInr + explained.costInr).toFixed(4));

      const usageResult = await aiStore.recordQueryUsage({
        userId: user.id,
        planId: user.plan,
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        costInr: totalCostInr,
      });

      const limit = await aiStore.getLimitForPlanAsync(user.plan);
      if (!usageResult.allowed) {
        sendJson(res, 403, {
          error: usageResult.reason || 'AI query quota reached.',
          code: usageResult.code || 'AI_QUOTA_EXCEEDED',
          remaining: Math.max(0, limit - usageResult.usage.queriesCount),
          limit,
        });
        return true;
      }
      const usage = usageResult.usage;

      const artifacts = body.artifacts && typeof body.artifacts === 'object'
        ? (body.artifacts as Record<string, unknown>)
        : {};

      const message = await aiStore.appendMessage({
        conversationId: conv.id,
        userId: user.id,
        role: 'assistant',
        content: explained.answer,
        planSteps,
        toolCalls: sanitizedResults.map((r) => ({ tool: r.tool, summary: r.summary, ok: r.ok })),
        artifacts,
        followUps: explained.followUps,
        provider: explained.provider,
        model: explained.model,
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        costInr: totalCostInr,
        latencyMs,
      });

      const remaining = Math.max(0, limit - usage.queriesCount);

      if (body.stream === true) {
        applySecurityHeaders(res, true);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
        });
        const chunks = explained.answer.match(/.{1,48}(\s|$)|\S+/g) || [explained.answer];
        for (const chunk of chunks) {
          res.write(`event: delta\ndata: ${JSON.stringify({ text: chunk })}\n\n`);
        }
        res.write(`event: done\ndata: ${JSON.stringify({ message, usage, remaining, limit })}\n\n`);
        res.end();
        return true;
      }

      sendJson(res, 200, { message, usage, remaining, limit });
      return true;
    }

    if (pathname === '/api/ai/conversations' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      sendJson(res, 200, { conversations: await aiStore.listConversations(user.id) });
      return true;
    }

    if (pathname.startsWith('/api/ai/conversations/') && method === 'DELETE') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const id = pathname.split('/').pop() || '';
      const deleted = await aiStore.deleteConversation(user.id, id);
      if (!deleted) {
        sendJson(res, 404, { error: 'Conversation not found or unauthorized.' });
        return true;
      }
      sendJson(res, 200, { deleted: true });
      return true;
    }

    if (pathname === '/api/ai/dashboards' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      sendJson(res, 200, { dashboards: await aiStore.listDashboards(user.id) });
      return true;
    }

    if (pathname === '/api/ai/dashboards' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const title = sanitizeDisplayName(body.title) || 'AI Generated Dashboard';
      const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 500) : '';
      const datasetName = sanitizeDisplayName(body.datasetName) || 'dataset';
      const layout = body.layout && typeof body.layout === 'object' ? (body.layout as Record<string, unknown>) : {};
      const saved = await aiStore.saveDashboard(user.id, {
        id: typeof body.id === 'string' ? body.id : undefined,
        title,
        prompt,
        datasetName,
        layout,
      });
      sendJson(res, 201, { dashboard: saved });
      return true;
    }

    if (pathname.startsWith('/api/ai/dashboards/') && method === 'DELETE') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const id = pathname.split('/').pop() || '';
      if (!(await aiStore.deleteDashboard(user.id, id))) {
        sendJson(res, 404, { error: 'Dashboard not found.' });
        return true;
      }
      sendJson(res, 200, { deleted: true });
      return true;
    }

    if (pathname === '/api/ai/reports' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      sendJson(res, 200, { reports: await aiStore.listReports(user.id) });
      return true;
    }

    if (pathname === '/api/ai/reports' && method === 'POST') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const body = await readSafeJsonBody(req);
      const rawType = body.reportType;
      const reportType =
        rawType === 'pdf' || rawType === 'excel' || rawType === 'markdown' ? rawType : 'ai-summary';
      const saved = await aiStore.saveReport(user.id, {
        title: sanitizeDisplayName(body.title) || 'AI Analysis Report',
        reportType,
        datasetName: sanitizeDisplayName(body.datasetName) || 'dataset',
        summary: typeof body.summary === 'string' ? body.summary.slice(0, 1000) : '',
      });
      sendJson(res, 201, { report: saved });
      return true;
    }

    // 12. Admin RBAC Gate for /api/admin/*
    if (pathname.startsWith('/api/admin/')) {
      const actor = await resolveAuthenticatedUser(req);
      if (!actor) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      if (actor.role !== 'admin') {
        await store.recordAudit({
          action: 'admin.access_denied',
          actorId: actor.id,
          actorEmail: actor.email,
          ip,
          outcome: 'blocked',
          detail: `Non-admin role (${actor.role}) attempted ${method} ${pathname}.`,
        });
        sendJson(res, 403, { error: 'Administrator privileges required.' });
        return true;
      }

      if (pathname === '/api/admin/overview' && method === 'GET') {
        const analytics = await store.getAdminAnalytics();
        const aiAnalytics = await aiStore.getAiAdminAnalytics(
          analytics.users.map((u) => ({ id: u.id, plan: u.plan })),
          analytics.metrics.actualRevenueCollectedInr
        );
        sendJson(res, 200, {
          ...analytics,
          aiAnalytics,
          securityPosture: {
            csrfProtection: true,
            httpOnlySessionCookie: true,
            scryptPasswordHashing: true,
            rateLimitingActive: true,
            csvFormulaSanitization: true,
            prototypePollutionGuard: true,
            supabaseAdminConfigured: store.isSupabaseAdminConfigured(),
            authSecretConfigured: isSigningSecretConfigured(),
          },
        });
        return true;
      }

      if (pathname === '/api/admin/ai-config' && method === 'PATCH') {
        const body = await readSafeJsonBody(req);
        const updated = await aiStore.updateConfig({
          activeProvider: typeof body.activeProvider === 'string' ? (body.activeProvider as never) : undefined,
          activeModel: typeof body.activeModel === 'string' ? body.activeModel : undefined,
          aiEnabled: typeof body.aiEnabled === 'boolean' ? body.aiEnabled : undefined,
          maxTokensPerQuery: typeof body.maxTokensPerQuery === 'number' ? body.maxTokensPerQuery : undefined,
          monthlySpendingLimitInr: typeof body.monthlySpendingLimitInr === 'number' ? body.monthlySpendingLimitInr : undefined,
          timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        });
        await store.recordAudit({
          action: 'admin.ai_config_updated',
          actorId: actor.id,
          actorEmail: actor.email,
          ip,
          outcome: 'success',
          detail: `Updated AI config: provider=${updated.activeProvider}, model=${updated.activeModel}, enabled=${updated.aiEnabled}.`,
        });
        sendJson(res, 200, { config: updated });
        return true;
      }

      if (pathname === '/api/admin/ai-limits' && method === 'PATCH') {
        const body = await readSafeJsonBody(req);
        const planId = body.planId as PlanId;
        const limit = Number(body.limit);
        const catalog = await store.getPlanCatalogAsync();
        if (!planId || !(planId in catalog) || !Number.isFinite(limit) || limit < 0) {
          sendJson(res, 400, { error: 'Valid planId and non-negative limit required.' });
          return true;
        }
        const limits = await aiStore.setLimitForPlan(planId, limit);
        await store.recordAudit({
          action: 'admin.ai_limit_updated',
          actorId: actor.id,
          actorEmail: actor.email,
          ip,
          outcome: 'success',
          detail: `Updated AI query limit for ${planId} to ${limit}/month.`,
        });
        sendJson(res, 200, { queryLimits: limits });
        return true;
      }

      if (pathname === '/api/admin/audit' && method === 'GET') {
        const auditLogs = await store.listAuditEvents(150);
        sendJson(res, 200, { auditLogs });
        return true;
      }

      if (pathname === '/api/admin/users' && method === 'PATCH') {
        const body = await readSafeJsonBody(req);
        const targetId = typeof body.userId === 'string' ? body.userId.trim() : '';
        if (!targetId) {
          sendJson(res, 400, { error: 'Target userId is required.' });
          return true;
        }

        const role = body.role;
        const plan = body.plan;
        const status = body.status;

        if (role !== undefined && role !== 'analyst' && role !== 'admin') {
          sendJson(res, 400, { error: 'Invalid role value.' });
          return true;
        }
        if (plan !== undefined && plan !== 'free' && plan !== 'student' && plan !== 'pro' && plan !== 'business' && plan !== 'enterprise') {
          sendJson(res, 400, { error: 'Invalid plan value.' });
          return true;
        }
        if (status !== undefined && status !== 'active' && status !== 'suspended') {
          sendJson(res, 400, { error: 'Invalid status value.' });
          return true;
        }

        if (targetId === actor.id && (role === 'analyst' || status === 'suspended')) {
          sendJson(res, 400, {
            error: 'Administrators cannot demote or suspend their own active account.',
          });
          return true;
        }

        const updated = await store.updateUser(targetId, {
          role: role as UserRole | undefined,
          plan: plan as PlanId | undefined,
          status: status as UserStatus | undefined,
        });

        if (!updated) {
          sendJson(res, 404, { error: 'User not found.' });
          return true;
        }

        await store.recordAudit({
          action: 'admin.user_updated',
          actorId: actor.id,
          actorEmail: actor.email,
          targetId: updated.id,
          ip,
          outcome: 'success',
          detail: `Updated ${updated.email}: role=${updated.role}, plan=${updated.plan}, status=${updated.status}.`,
        });

        sendJson(res, 200, { user: updated });
        return true;
      }

      if (pathname === '/api/admin/plans' && method === 'PATCH') {
        const body = await readSafeJsonBody(req);
        const planId = body.planId as PlanId;
        const catalog = await store.getPlanCatalogAsync();
        if (!planId || !(planId in catalog)) {
          sendJson(res, 400, { error: 'Invalid planId.' });
          return true;
        }
        const updatedPlan = await store.updatePlanConfig(planId, {
          monthlyInr: typeof body.monthlyInr === 'number' ? body.monthlyInr : undefined,
          annualInr: typeof body.annualInr === 'number' ? body.annualInr : undefined,
          monthlyUsd: typeof body.monthlyUsd === 'number' ? body.monthlyUsd : undefined,
          annualUsd: typeof body.annualUsd === 'number' ? body.annualUsd : undefined,
          maxFileMb: typeof body.maxFileMb === 'number' ? body.maxFileMb : undefined,
          maxRows: typeof body.maxRows === 'number' ? body.maxRows : undefined,
          pdfLimitPerMonth: body.pdfLimitPerMonth === null || typeof body.pdfLimitPerMonth === 'number' ? body.pdfLimitPerMonth : undefined,
          teamSeats: typeof body.teamSeats === 'number' ? body.teamSeats : undefined,
        });
        await store.recordAudit({
          action: 'admin.plan_config_updated',
          actorId: actor.id,
          actorEmail: actor.email,
          ip,
          outcome: 'success',
          detail: `Updated ${planId} pricing/limits config.`,
        });
        sendJson(res, 200, { plan: updatedPlan });
        return true;
      }

      if (pathname === '/api/admin/offers' && method === 'PATCH') {
        const body = await readSafeJsonBody(req);
        const offerId = typeof body.offerId === 'string' ? body.offerId : '';
        const updatedOffer = await store.updatePromoOffer(offerId, {
          title: typeof body.title === 'string' ? body.title : undefined,
          promoPriceInr: typeof body.promoPriceInr === 'number' ? body.promoPriceInr : undefined,
          durationMonths: typeof body.durationMonths === 'number' ? body.durationMonths : undefined,
          maxRedemptions: typeof body.maxRedemptions === 'number' ? body.maxRedemptions : undefined,
          expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : undefined,
          terms: typeof body.terms === 'string' ? body.terms : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        });
        if (!updatedOffer) {
          sendJson(res, 404, { error: 'Offer not found.' });
          return true;
        }
        await store.recordAudit({
          action: 'admin.offer_updated',
          actorId: actor.id,
          actorEmail: actor.email,
          ip,
          outcome: 'success',
          detail: `Updated promo offer ${offerId} (enabled=${updatedOffer.enabled}).`,
        });
        sendJson(res, 200, { offer: updatedOffer });
        return true;
      }

      if (pathname === '/api/admin/coupons' && method === 'POST') {
        const body = await readSafeJsonBody(req);
        const code = typeof body.code === 'string' ? body.code : '';
        const description = sanitizeDisplayName(body.description) || 'Promotional discount';
        const discountType =
          body.discountType === 'fixed_inr' || body.discountType === 'override_inr'
            ? body.discountType
            : 'percent';
        const discountValue = Number(body.discountValue ?? 10);
        const maxRedemptions = Math.max(1, Number(body.maxRedemptions ?? 100));
        const expiresAt = typeof body.expiresAt === 'string' && !Number.isNaN(Date.parse(body.expiresAt))
          ? body.expiresAt
          : new Date(Date.now() + 90 * 86400_000).toISOString();
        const applicablePlans = Array.isArray(body.applicablePlans)
          ? (body.applicablePlans as PlanId[])
          : (['student', 'pro', 'business'] as PlanId[]);

        if (!code.trim() || !Number.isFinite(discountValue) || discountValue < 0) {
          sendJson(res, 400, { error: 'Provide a valid coupon code and discount value.' });
          return true;
        }

        const coupon = await store.upsertPromoCoupon({
          code,
          description,
          applicablePlans,
          discountType,
          discountValue: Math.round(discountValue),
          maxRedemptions: Math.round(maxRedemptions),
          redemptionsCount: Number(body.redemptionsCount ?? 0),
          expiresAt,
          enabled: body.enabled !== false,
        });

        await store.recordAudit({
          action: 'admin.coupon_saved',
          actorId: actor.id,
          actorEmail: actor.email,
          ip,
          outcome: 'success',
          detail: `Saved promo coupon ${coupon.code} (${coupon.discountType} ${coupon.discountValue}).`,
        });
        sendJson(res, 200, { coupon });
        return true;
      }

      if (pathname === '/api/admin/subscriptions' && method === 'POST') {
        const body = await readSafeJsonBody(req);
        const userId = typeof body.userId === 'string' ? body.userId : '';
        const action = body.action;
        if (!userId) {
          sendJson(res, 400, { error: 'userId is required.' });
          return true;
        }
        if (action === 'cancel') {
          const out = await store.cancelSubscription(userId, true);
          sendJson(res, 200, out);
          return true;
        }
        if (action === 'renew') {
          const sub = await store.renewSubscription(userId, `admin_renew_${Date.now()}`);
          if (!sub) {
            sendJson(res, 400, { error: 'No renewable paid subscription found for user.' });
            return true;
          }
          sendJson(res, 200, { subscription: sub });
          return true;
        }
        sendJson(res, 400, { error: 'Unsupported subscription action.' });
        return true;
      }

      if (pathname === '/api/admin/refunds' && method === 'POST') {
        const body = await readSafeJsonBody(req);
        const orderId = typeof body.orderId === 'string' ? body.orderId : '';
        const amountPaise = typeof body.amountPaise === 'number' ? body.amountPaise : undefined;
        const refunded = await store.markOrderRefunded(orderId, amountPaise);
        if (!refunded) {
          sendJson(res, 404, { error: 'Paid order not found for refund.' });
          return true;
        }
        await store.recordAudit({
          action: 'admin.refund_recorded',
          actorId: actor.id,
          actorEmail: actor.email,
          targetId: refunded.userId,
          ip,
          outcome: 'success',
          detail: `Recorded refund of INR ${refunded.refundAmountPaise / 100} for order ${orderId}.`,
        });
        sendJson(res, 200, { order: refunded });
        return true;
      }

      if (pathname === '/api/admin/enquiries' && method === 'PATCH') {
        const body = await readSafeJsonBody(req);
        const id = typeof body.id === 'string' ? body.id : '';
        const status = body.status;
        if (status !== 'new' && status !== 'contacted' && status !== 'qualified' && status !== 'closed') {
          sendJson(res, 400, { error: 'Invalid enquiry status.' });
          return true;
        }
        const updated = await store.updateEnterpriseEnquiryStatus(id, status);
        if (!updated) {
          sendJson(res, 404, { error: 'Enquiry not found.' });
          return true;
        }
        sendJson(res, 200, { enquiry: updated });
        return true;
      }

      if (pathname === '/api/admin/revenue-export' && method === 'GET') {
        const orders = await store.listAllOrders();
        const header = ['Order ID', 'User ID', 'Plan / Service', 'Billing Cycle', 'Provider', 'Status', 'Subtotal (INR)', 'Discount (INR)', 'Paid (INR)', 'Refunded (INR)', 'Promo Code', 'Created At'].map(sanitizeCsvField).join(',');
        const rows = orders.map((o) =>
          [
            o.orderId,
            o.userId,
            o.serviceId || o.planId,
            o.billingCycle,
            o.provider,
            o.status,
            (o.subtotalPaise / 100).toFixed(2),
            (o.discountPaise / 100).toFixed(2),
            (o.amountPaise / 100).toFixed(2),
            ((o.refundAmountPaise || 0) / 100).toFixed(2),
            o.promoCode || '',
            o.createdAt,
          ]
            .map((v) => sanitizeCsvField(String(v)))
            .join(',')
        );
        applySecurityHeaders(res, true);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="folio_revenue_report.csv"',
        });
        res.end([header, ...rows].join('\n'));
        return true;
      }
    }

    sendJson(res, 404, { error: 'API endpoint not found.' });
    return true;
  } catch (err) {
    if (err instanceof DatabasePersistenceError) {
      logServerEvent('error', 'api.db_persistence_error', {
        method,
        pathname,
        detail: err.causeMessage || err.message,
      });
      sendJson(res, err.statusCode, { error: 'Database persistence error. Please try again.' });
      return true;
    }
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode: unknown }).statusCode) || 500
        : 500;
    if (statusCode >= 500) {
      logServerEvent('error', 'api.unhandled_error', {
        method,
        pathname,
        statusCode,
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
    const message =
      statusCode >= 400 && statusCode < 500 && err instanceof Error
        ? err.message
        : 'Internal server error.';
    sendJson(res, statusCode, { error: message });
    return true;
  }
}
