import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  Globe,
  HelpCircle,
  Lock,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  X,
  XCircle,
} from 'lucide-react';
import {
  computeAnnualSavingsPct,
  ORDERED_STANDARD_PLANS,
  PLAN_CATALOG,
  type BillingCycle,
  type CurrencyCode,
  type PlanId,
} from '../engine/entitlements';
import {
  authorizeSandboxPayment,
  cancelSubscription,
  createBillingOrder,
  downloadInvoiceReceipt,
  fetchPublicCatalog,
  recordPaymentFailure,
  startFreeTrial,
  submitEnterpriseEnquiry,
  updateSubscriptionPlan,
  validatePromoCoupon,
  verifyBillingPayment,
  type CheckoutOrderResponse,
  type InvoiceRecord,
  type PlanDefinition,
  type PromoOffer,
  type ServiceOffering,
  type SubscriptionRecord,
  type UserProfile,
} from '../lib/supabase';

interface PricingProps {
  currentUser: UserProfile | null;
  subscription: SubscriptionRecord | null;
  onSessionRefresh: () => Promise<void>;
  onRequireAuth: () => void;
  onBack: () => void;
}

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
}

const PLAN_BULLETS: Record<PlanId, string[]> = {
  free: [
    'Max file size: 10 MB · Up to 25,000 rows',
    '5 Folio AI queries / month',
    'CSV, Excel (.xlsx/.xls) & JSON support',
    'Basic statistical summary & visualizations',
    'Dataset overview, missing value & duplicate detection',
    '3 PDF reports per month (Standard Folio branding)',
    'Basic dashboard access',
  ],
  student: [
    'Everything in Free',
    '50 Folio AI queries / month',
    'Max file size: 25 MB · Up to 50,000 rows',
    'Advanced visualizations & data profiling',
    'Pearson correlation analysis & outlier detection',
    '30 PDF reports per month',
    'Educational dashboard templates & ad-free workspace',
  ],
  pro: [
    'Everything in Student',
    '200 Folio AI queries / month + AI Dashboard Builder',
    'Max file size: 50 MB · Up to 100,000 rows',
    'Unlimited PDF reports (fair-use) · Watermark-free',
    'Rule-based natural language queries & trend analysis',
    'Advanced statistical analysis & automatic data cleaning',
    'Dashboard customization, Excel (.xlsx) export & saved history',
    'Priority email support',
  ],
  business: [
    'Everything in Analyst Pro',
    '750 Folio AI queries / month across team',
    'Max file size: 100 MB · Up to 250,000 rows',
    'Up to 5 team members & workspace collaboration',
    'Custom business dashboards & company-branded PDFs',
    'Sales, Inventory & Marketing analytics + linear revenue forecasting',
    'User roles & permissions + priority customer support',
  ],
  enterprise: [],
};

const COMPARISON_ROWS: { label: string; values: Record<PlanId, string | boolean> }[] = [
  { label: 'Folio AI queries / month', values: { free: '5', student: '50', pro: '200', business: '750', enterprise: 'Configurable' } },
  { label: 'Max file size', values: { free: '10 MB', student: '25 MB', pro: '50 MB', business: '100 MB', enterprise: 'Custom' } },
  { label: 'Max dataset rows', values: { free: '25,000', student: '50,000', pro: '100,000', business: '250,000', enterprise: 'Custom' } },
  { label: 'PDF reports / month', values: { free: '3', student: '30', pro: 'Unlimited (fair use)', business: 'Unlimited (fair use)', enterprise: 'Custom' } },
  { label: 'Report branding', values: { free: 'Standard Folio', student: 'Standard Folio', pro: 'Watermark-free', business: 'Company-branded', enterprise: 'White-label' } },
  { label: 'Correlations & Outlier detection', values: { free: false, student: true, pro: true, business: true, enterprise: true } },
  { label: 'Educational templates', values: { free: false, student: true, pro: true, business: true, enterprise: true } },
  { label: 'Rule-based natural queries', values: { free: false, student: false, pro: true, business: true, enterprise: true } },
  { label: 'Automatic data cleaning', values: { free: false, student: false, pro: true, business: true, enterprise: true } },
  { label: 'Excel (.xlsx) report export', values: { free: false, student: false, pro: true, business: true, enterprise: true } },
  { label: 'Saved analysis history', values: { free: false, student: false, pro: true, business: true, enterprise: true } },
  { label: 'Sales / Inventory / Marketing & Forecasting', values: { free: false, student: false, pro: false, business: true, enterprise: true } },
  { label: 'Team members & RBAC roles', values: { free: '1', student: '1', pro: '1', business: 'Up to 5', enterprise: 'Custom' } },
];

const FAQ_ITEMS = [
  {
    q: 'Does Folio upload my spreadsheets or private datasets to the cloud?',
    a: 'No. Dataset parsing, profiling, charts, cleaning, and PDF/Excel exports run locally inside your browser tab. Only account, billing, and usage-count metadata are stored on the server.',
  },
  {
    q: 'How does the 7-day Analyst Pro free trial work?',
    a: 'Eligible accounts can activate 7 days of Analyst Pro without entering card details or automatic charging. At the end of 7 days, your plan returns to Free unless you explicitly choose to upgrade.',
  },
  {
    q: 'Why is USD checkout disabled right now?',
    a: 'Folio displays transparent international pricing in USD for comparison, while live international currency checkout remains disabled until merchant multi-currency eligibility is verified on Razorpay. All active checkouts run in INR (₹).',
  },
  {
    q: 'What happens to my saved analysis history if my subscription expires or is cancelled?',
    a: 'We never delete your account data or saved analysis history on expiry or cancellation. Your workspace reverts to Free tier limits until you renew.',
  },
  {
    q: 'Is the natural language query bar powered by external generative AI?',
    a: 'No. Folio uses a fast, deterministic rule-based query engine that runs locally in your browser so your data is never sent to external LLM APIs.',
  },
];

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    const w = window as RazorpayWindow;
    if (w.Razorpay) return resolve(true);
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as RazorpayWindow).Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean((window as RazorpayWindow).Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export const Pricing: React.FC<PricingProps> = ({
  currentUser,
  subscription,
  onSessionRefresh,
  onRequireAuth,
  onBack,
}) => {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [serverPlans, setServerPlans] = useState<PlanDefinition[]>([]);
  const [services, setServices] = useState<ServiceOffering[]>([]);
  const [offers, setOffers] = useState<PromoOffer[]>([]);
  const [intlEnabled, setIntlEnabled] = useState(false);

  const [promoCode, setPromoCode] = useState('');
  const [promoStatus, setPromoStatus] = useState<string | null>(null);

  const [busyTarget, setBusyTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [sandboxOrder, setSandboxOrder] = useState<CheckoutOrderResponse | null>(null);
  const [sandboxMethod, setSandboxMethod] = useState<'upi' | 'card'>('upi');
  const [verifyingSandbox, setVerifyingSandbox] = useState(false);

  const [paymentResult, setPaymentResult] = useState<
    | { status: 'success'; invoice: InvoiceRecord; paymentId: string; planName: string }
    | { status: 'failure'; reason: string; orderId?: string }
    | null
  >(null);

  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  // Enterprise Contact Sales state
  const [entName, setEntName] = useState(currentUser?.name ?? '');
  const [entCompany, setEntCompany] = useState('');
  const [entEmail, setEntEmail] = useState(currentUser?.email ?? '');
  const [entTeamSize, setEntTeamSize] = useState('10-50');
  const [entRequirements, setEntRequirements] = useState('');
  const [entSubmitting, setEntSubmitting] = useState(false);
  const [entSuccess, setEntSuccess] = useState<string | null>(null);

  useEffect(() => {
    fetchPublicCatalog()
      .then((res) => {
        setServerPlans(res.plans);
        setServices(res.services);
        setOffers(res.offers);
        setIntlEnabled(res.internationalPaymentsEnabled);
      })
      .catch(() => {});
  }, []);

  const getPlanPrices = (id: PlanId) => {
    const srv = serverPlans.find((p) => p.id === id);
    const local = PLAN_CATALOG[id];
    return {
      monthlyInr: srv?.monthlyInr ?? local.monthlyInr,
      annualInr: srv?.annualInr ?? local.annualInr,
      monthlyUsd: srv?.monthlyUsd ?? local.monthlyUsd,
      annualUsd: srv?.annualUsd ?? local.annualUsd,
      maxFileMb: srv?.maxFileMb ?? local.maxFileMb,
      maxRows: srv?.maxRows ?? local.maxRows,
    };
  };

  const handleApplyCoupon = async () => {
    setError(null);
    setPromoStatus(null);
    if (!promoCode.trim()) return;
    const upper = promoCode.trim().toUpperCase();
    try {
      const res = await validatePromoCoupon(upper, undefined, billingCycle);
      setPromoStatus(`Applied ${res.code}${res.planId ? ` (${res.planId})` : ''}: ${res.description} (Final ₹${res.finalInr})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply coupon.');
    }
  };

  const launchCheckout = async (opts: { planId?: 'student' | 'pro' | 'business'; serviceId?: string }) => {
    setError(null);
    setStatusMsg(null);
    setPaymentResult(null);

    if (!currentUser) {
      onRequireAuth();
      return;
    }

    if (currency === 'USD' && !intlEnabled) {
      setError('International USD checkout is currently disabled until merchant currency eligibility is enabled. Switch currency to INR (₹) to complete payment.');
      return;
    }

    const busyKey = opts.serviceId || opts.planId || 'checkout';
    setBusyTarget(busyKey);
    try {
      const order = await createBillingOrder({
        planId: opts.planId,
        serviceId: opts.serviceId,
        billingCycle: opts.serviceId ? undefined : billingCycle,
        promoCode: opts.serviceId ? undefined : promoCode.trim() || undefined,
        currency,
      });

      if (order.provider === 'razorpay' && order.keyId) {
        const loaded = await loadRazorpayScript();
        const RzpCtor = (window as RazorpayWindow).Razorpay;
        if (!loaded || !RzpCtor) {
          setError('Unable to load Razorpay Checkout. Check network or CSP.');
          return;
        }
        const rzp = new RzpCtor({
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: 'Folio Data Workbench',
          description: order.planName,
          order_id: order.orderId,
          prefill: { name: currentUser.name, email: currentUser.email },
          theme: { color: '#1d4e6b' },
          modal: {
            ondismiss: async () => {
              await recordPaymentFailure(order.orderId, 'Checkout dismissed by customer.').catch(() => {});
              setPaymentResult({
                status: 'failure',
                reason: 'Checkout was closed before payment completion.',
                orderId: order.orderId,
              });
            },
          },
          handler: async (resp: {
            razorpay_order_id?: string;
            razorpay_payment_id?: string;
            razorpay_signature?: string;
          }) => {
            try {
              const verified = await verifyBillingPayment({
                orderId: resp.razorpay_order_id || order.orderId,
                paymentId: resp.razorpay_payment_id || '',
                signature: resp.razorpay_signature || '',
              });
              await onSessionRefresh();
              setPaymentResult({
                status: 'success',
                invoice: verified.invoice,
                paymentId: verified.paymentId,
                planName: order.planName,
              });
            } catch (verifyErr) {
              const reason = verifyErr instanceof Error ? verifyErr.message : 'Signature verification failed.';
              await recordPaymentFailure(order.orderId, reason).catch(() => {});
              setPaymentResult({ status: 'failure', reason, orderId: order.orderId });
            }
          },
        });
        rzp.open();
      } else {
        setSandboxOrder(order);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout.');
    } finally {
      setBusyTarget(null);
    }
  };

  const handlePlanClick = async (planId: PlanId) => {
    setError(null);
    setStatusMsg(null);
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (planId === 'free') {
      if (currentUser.plan === 'free') return;
      setBusyTarget('free');
      try {
        await updateSubscriptionPlan('free');
        await onSessionRefresh();
        setStatusMsg('Downgraded to Free plan. Existing data and history have been preserved.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to downgrade.');
      } finally {
        setBusyTarget(null);
      }
      return;
    }
    if (planId === 'student' || planId === 'pro' || planId === 'business') {
      await launchCheckout({ planId });
    }
  };

  const handleStartTrial = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setError(null);
    setBusyTarget('trial');
    try {
      await startFreeTrial();
      await onSessionRefresh();
      setStatusMsg('7-day Analyst Pro free trial activated. Zero automatic charging — reverts to Free after 7 days.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to activate free trial.');
    } finally {
      setBusyTarget(null);
    }
  };

  const handleCancelSub = async () => {
    if (!currentUser) return;
    setError(null);
    setBusyTarget('cancel');
    try {
      await cancelSubscription(false);
      await onSessionRefresh();
      setStatusMsg('Subscription set to cancel at period end (no further renewals).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel subscription.');
    } finally {
      setBusyTarget(null);
    }
  };

  const handleCompleteSandbox = async () => {
    if (!sandboxOrder || verifyingSandbox) return;
    setVerifyingSandbox(true);
    setError(null);
    try {
      const auth = await authorizeSandboxPayment(sandboxOrder.orderId);
      const verified = await verifyBillingPayment(auth);
      await onSessionRefresh();
      setPaymentResult({
        status: 'success',
        invoice: verified.invoice,
        paymentId: verified.paymentId,
        planName: sandboxOrder.planName,
      });
      setSandboxOrder(null);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Verification failed.';
      await recordPaymentFailure(sandboxOrder.orderId, reason).catch(() => {});
      setPaymentResult({ status: 'failure', reason, orderId: sandboxOrder.orderId });
      setSandboxOrder(null);
    } finally {
      setVerifyingSandbox(false);
    }
  };

  const handleSimulateFailure = async () => {
    if (!sandboxOrder) return;
    await recordPaymentFailure(sandboxOrder.orderId, 'Simulated declined test card/UPI').catch(() => {});
    setPaymentResult({
      status: 'failure',
      reason: 'Payment was declined in Test Mode. No funds were charged.',
      orderId: sandboxOrder.orderId,
    });
    setSandboxOrder(null);
  };

  const handleEnterpriseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entSubmitting) return;
    setError(null);
    setEntSuccess(null);
    setEntSubmitting(true);
    try {
      const res = await submitEnterpriseEnquiry({
        name: entName,
        companyName: entCompany,
        businessEmail: entEmail,
        teamSize: entTeamSize,
        requirements: entRequirements,
        enquiryType: 'enterprise',
      });
      setEntSuccess(`Enquiry #${res.enquiry.id.slice(0, 8)} received. Our team will reach out to ${res.enquiry.businessEmail}.`);
      setEntRequirements('');
      setEntCompany('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit enterprise enquiry.');
    } finally {
      setEntSubmitting(false);
    }
  };

  const proPrices = getPlanPrices('pro');
  const annualSavings = computeAnnualSavingsPct(proPrices.monthlyInr, proPrices.annualInr);

  return (
    <div className="container" style={{ maxWidth: 1180 }}>
      <div className="dataset-header" style={{ marginBottom: 20 }}>
        <div>
          <div className="landing-eyebrow">Folio · Plans, Launch Offers &amp; Services</div>
          <h1 className="dataset-title">Affordable analytics built for privacy</h1>
          <p className="dataset-subtitle">
            Client-side dataset analysis with zero raw file uploads. Upgrade only for larger file capacity, PDF branding, and team collaboration.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={onBack}>
          Back to workbench
        </button>
      </div>

      {/* Controls Row: Billing Cycle + Currency + Promo Code */}
      <div className="panel pricing-controls-bar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
          <div className="segmented-toggle" role="group" aria-label="Billing cycle">
            <button
              type="button"
              className={`seg-btn ${billingCycle === 'monthly' ? 'active' : ''}`}
              onClick={() => setBillingCycle('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`seg-btn ${billingCycle === 'annual' ? 'active' : ''}`}
              onClick={() => setBillingCycle('annual')}
            >
              Yearly <span className="savings-pill">Save ~{annualSavings}%</span>
            </button>
          </div>

          <div className="segmented-toggle" role="group" aria-label="Display currency">
            <button
              type="button"
              className={`seg-btn ${currency === 'INR' ? 'active' : ''}`}
              onClick={() => setCurrency('INR')}
            >
              INR (₹)
            </button>
            <button
              type="button"
              className={`seg-btn ${currency === 'USD' ? 'active' : ''}`}
              onClick={() => setCurrency('USD')}
            >
              <Globe size={12} /> USD ($)
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', maxWidth: '100%' }}>
          <Tag size={14} color="#5c5850" />
          <input
            type="text"
            className="text-control"
            placeholder="Promo code (e.g. STUDENT49, PRO199)"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
            style={{ width: 210, maxWidth: '100%', height: 30, fontSize: 12, flex: '1 1 160px' }}
            aria-label="Promotional coupon code"
          />
          <button type="button" className="btn btn-sm" onClick={() => void handleApplyCoupon()}>
            Apply
          </button>
        </div>
      </div>

      {currency === 'USD' && !intlEnabled && (
        <div className="panel" style={{ marginTop: 12, padding: '10px 14px', background: 'var(--warning-soft)', borderColor: '#ead3b7', fontSize: 12.5, color: 'var(--warning)' }}>
          International USD pricing is shown for reference. USD checkout is disabled until international payment provider eligibility is enabled — switch to <strong>INR (₹)</strong> to complete checkout.
        </div>
      )}

      {/* Current Plan Status Strip */}
      {currentUser && (
        <div className="panel" style={{ marginTop: 14, padding: '12px 16px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            Current plan: <strong>{PLAN_CATALOG[currentUser.plan].name}</strong>{' '}
            {subscription && (
              <span className="sample-badge" style={{ marginLeft: 6 }}>
                {subscription.status}
                {subscription.billingCycle !== 'forever' ? ` · ${subscription.billingCycle}` : ''}
                {subscription.expiryDate ? ` · ends ${subscription.expiryDate.slice(0, 10)}` : ''}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {(!subscription || subscription.trialStatus === 'none') && currentUser.plan === 'free' && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyTarget === 'trial'}
                onClick={() => void handleStartTrial()}
              >
                <Sparkles size={13} /> {busyTarget === 'trial' ? 'Activating…' : 'Start 7-day Pro free trial'}
              </button>
            )}
            {currentUser.plan !== 'free' && subscription?.cancellationStatus === 'none' && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyTarget === 'cancel'}
                onClick={() => void handleCancelSub()}
              >
                Cancel renewal
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="error-banner" role="alert" style={{ marginTop: 14 }}>
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="success-banner" role="status" style={{ marginTop: 14 }}>
          {statusMsg}
        </div>
      )}
      {promoStatus && (
        <div className="success-banner" role="status" style={{ marginTop: 14 }}>
          {promoStatus}
        </div>
      )}

      {/* Payment Success / Failure Confirmation Panel */}
      {paymentResult && (
        <div
          className="panel"
          style={{
            marginTop: 16,
            padding: 18,
            borderColor: paymentResult.status === 'success' ? '#bdd9cb' : '#ecc6c6',
            background: paymentResult.status === 'success' ? 'var(--positive-soft)' : 'var(--danger-soft)',
          }}
        >
          {paymentResult.status === 'success' ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <CheckCircle2 size={20} color="#1f6b4e" style={{ marginTop: 2 }} />
                <div>
                  <h3 className="panel-title" style={{ color: 'var(--positive)' }}>
                    Payment Verified &amp; Activated
                  </h3>
                  <p className="panel-sub" style={{ margin: '4px 0 0', color: 'var(--ink)' }}>
                    {paymentResult.planName} · Payment ID <span className="mono">{paymentResult.paymentId}</span> · Invoice{' '}
                    <span className="mono">{paymentResult.invoice.invoiceNumber}</span>
                  </p>
                </div>
              </div>
              {currentUser && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => downloadInvoiceReceipt(paymentResult.invoice, currentUser)}
                >
                  <Download size={13} /> Download Receipt
                </button>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <XCircle size={20} color="#a82424" style={{ marginTop: 2 }} />
              <div>
                <h3 className="panel-title" style={{ color: 'var(--danger)' }}>
                  Payment Failed or Cancelled
                </h3>
                <p className="panel-sub" style={{ margin: '4px 0 0', color: 'var(--ink)' }}>
                  {paymentResult.reason} {paymentResult.orderId ? `(Order ${paymentResult.orderId})` : ''}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4 Standard Pricing Cards */}
      <div className="pricing-grid-4" style={{ marginTop: 20 }}>
        {ORDERED_STANDARD_PLANS.map((id) => {
          const meta = PLAN_CATALOG[id];
          const p = getPlanPrices(id);
          const isCurrent = currentUser?.plan === id;
          const displayPrice =
            currency === 'USD'
              ? billingCycle === 'annual'
                ? `$${p.annualUsd}`
                : `$${p.monthlyUsd}`
              : billingCycle === 'annual'
                ? `₹${p.annualInr.toLocaleString('en-IN')}`
                : `₹${p.monthlyInr.toLocaleString('en-IN')}`;
          const cadence =
            id === 'free'
              ? 'forever'
              : billingCycle === 'annual'
                ? 'per year'
                : 'per month';

          return (
            <div
              key={id}
              className={`panel pricing-card ${meta.popular ? 'pricing-card-featured' : ''}`}
            >
              <div className="pricing-card-top">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <h2 className="panel-title" style={{ fontSize: 16 }}>
                    {meta.name}
                  </h2>
                  {meta.popular && (
                    <span className="insight-tag tag-highlight" style={{ marginBottom: 0 }}>
                      Most Popular
                    </span>
                  )}
                </div>

                <div className="pricing-price-row">
                  <span className="pricing-price">{displayPrice}</span>
                  <span className="panel-sub">/ {cadence}</span>
                </div>
                {billingCycle === 'annual' && id !== 'free' && currency === 'INR' && (
                  <div className="mono" style={{ fontSize: 11, color: 'var(--positive)', marginTop: 3 }}>
                    ~{computeAnnualSavingsPct(p.monthlyInr, p.annualInr)}% annual savings (vs ₹{(p.monthlyInr * 12).toLocaleString('en-IN')})
                  </div>
                )}
                <p className="panel-sub" style={{ margin: '8px 0 0', lineHeight: 1.45 }}>
                  {meta.targetAudience}
                </p>
              </div>

              <ul className="pricing-features">
                {PLAN_BULLETS[id].map((item) => (
                  <li key={item}>
                    <Check size={14} color="#1f6b4e" style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="pricing-card-action">
                <button
                  type="button"
                  className={`btn ${meta.popular && !isCurrent ? 'btn-primary' : ''}`}
                  style={{ width: '100%', justifyContent: 'center', height: 36 }}
                  disabled={isCurrent || busyTarget === id}
                  onClick={() => void handlePlanClick(id)}
                >
                  {!currentUser && id !== 'free' && <Lock size={13} />}
                  {isCurrent
                    ? 'Current Plan'
                    : busyTarget === id
                      ? 'Preparing…'
                      : meta.ctaLabel}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Introductory Launch Offers */}
      {offers.length > 0 && (
        <section style={{ marginTop: 32 }} aria-label="Introductory launch offers">
          <div className="section-label">Introductory Launch Offers</div>
          <div className="offers-grid">
            {offers.map((offer) => (
              <div key={offer.id} className="panel" style={{ padding: '14px 16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{offer.title}</strong>
                  <span className="sample-badge">
                    {offer.promoPriceInr === 0 ? 'Free 7d' : `₹${offer.promoPriceInr.toLocaleString('en-IN')}`}
                  </span>
                </div>
                <p className="panel-sub" style={{ margin: '6px 0 8px', lineHeight: 1.45 }}>
                  {offer.terms}
                </p>
                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  Valid until {offer.expiresAt.slice(0, 10)} · {Math.max(0, offer.maxRedemptions - offer.redemptionsCount)} of {offer.maxRedemptions} spots left
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Separate Enterprise Section + Contact Sales Form */}
      <section className="panel" style={{ marginTop: 32, padding: 22 }} aria-label="Enterprise Plan">
        <div className="enterprise-split">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Building2 size={18} color="#1d4e6b" />
              <span className="landing-eyebrow" style={{ margin: 0 }}>Enterprise Plan · Starting ₹2,499/month</span>
            </div>
            <h2 className="dataset-title" style={{ fontSize: 26, marginBottom: 8 }}>
              Tailored analytics governance for larger teams
            </h2>
            <p className="panel-sub" style={{ marginBottom: 14, lineHeight: 1.5 }}>
              Designed for organizations requiring custom dataset quotas, dedicated onboarding, and white-label deployments.
            </p>
            <ul className="pricing-features" style={{ borderBottom: 'none', marginBottom: 0 }}>
              {[
                'Custom dataset limits & custom integrations',
                'Additional team members beyond 5 seats',
                'White-label dashboards & custom branding',
                'Organization-level access management & dedicated support',
                'Custom reporting solutions',
              ].map((feat) => (
                <li key={feat}>
                  <Check size={14} color="#1f6b4e" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </div>

          <form onSubmit={(e) => void handleEnterpriseSubmit(e)} className="enterprise-form">
            <h3 className="panel-title" style={{ marginBottom: 10 }}>Contact Sales</h3>
            <div className="two-col-form">
              <div className="form-field">
                <label className="form-label" htmlFor="ent-name">Your Name</label>
                <input
                  id="ent-name"
                  className="text-control form-input"
                  required
                  value={entName}
                  onChange={(e) => setEntName(e.target.value)}
                  placeholder="Avery Sharma"
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="ent-company">Company Name</label>
                <input
                  id="ent-company"
                  className="text-control form-input"
                  required
                  value={entCompany}
                  onChange={(e) => setEntCompany(e.target.value)}
                  placeholder="Acme Analytics Pvt Ltd"
                />
              </div>
            </div>

            <div className="two-col-form">
              <div className="form-field">
                <label className="form-label" htmlFor="ent-email">Business Email</label>
                <input
                  id="ent-email"
                  type="email"
                  className="text-control form-input"
                  required
                  value={entEmail}
                  onChange={(e) => setEntEmail(e.target.value)}
                  placeholder="avery@company.com"
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="ent-size">Team Size</label>
                <select
                  id="ent-size"
                  className="select-control form-input"
                  value={entTeamSize}
                  onChange={(e) => setEntTeamSize(e.target.value)}
                >
                  <option value="5-15">5–15 users</option>
                  <option value="16-50">16–50 users</option>
                  <option value="51-200">51–200 users</option>
                  <option value="200+">200+ users</option>
                </select>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="ent-req">Requirements</label>
              <textarea
                id="ent-req"
                className="paste-textarea"
                style={{ minHeight: 74 }}
                required
                value={entRequirements}
                onChange={(e) => setEntRequirements(e.target.value)}
                placeholder="Tell us about your dataset sizes, white-label branding, or integration needs…"
              />
            </div>

            {entSuccess && (
              <div className="success-banner" style={{ marginBottom: 10 }}>
                {entSuccess}
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={entSubmitting} style={{ width: '100%', justifyContent: 'center' }}>
              {entSubmitting ? 'Submitting enquiry…' : 'Contact Sales'}
            </button>
          </form>
        </div>
      </section>

      {/* Additional Paid Services */}
      {services.length > 0 && (
        <section style={{ marginTop: 32 }} aria-label="Additional paid services">
          <div className="section-label">Additional Services &amp; One-Time Add-ons</div>
          <div className="offers-grid">
            {services.map((svc) => (
              <div key={svc.id} className="panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                    <h3 className="panel-title">{svc.name}</h3>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      ₹{svc.startingPriceInr.toLocaleString('en-IN')}
                      {svc.billingType === 'monthly' ? '/mo' : svc.billingType === 'annual' ? '/yr' : ''}
                    </span>
                  </div>
                  <ul className="pricing-features" style={{ margin: '10px 0', padding: '10px 0' }}>
                    {svc.deliverables.map((d) => (
                      <li key={d}>
                        <Check size={13} color="#1f6b4e" style={{ flexShrink: 0, marginTop: 2 }} />
                        <span style={{ fontSize: 12.5 }}>{d}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="panel-sub" style={{ fontSize: 11.5, margin: '0 0 12px' }}>
                    Terms: {svc.terms}
                  </p>
                </div>
                {svc.id === 'premium-pdf' ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busyTarget === svc.id}
                    onClick={() => void launchCheckout({ serviceId: svc.id })}
                  >
                    Buy ₹{svc.startingPriceInr} PDF Credit
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setEntRequirements(`Interested in ${svc.name} (starting at ₹${svc.startingPriceInr.toLocaleString('en-IN')}).`);
                      document.getElementById('ent-req')?.focus();
                    }}
                  >
                    Request Quote
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Feature Comparison Table */}
      <section className="panel" style={{ marginTop: 32 }} aria-label="Feature comparison">
        <div className="panel-header">
          <h2 className="panel-title">Detailed Feature Comparison</h2>
          <span className="panel-sub">Only implemented capabilities are listed</span>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Capability</th>
                <th>Free</th>
                <th>Student</th>
                <th>Analyst Pro</th>
                <th>Business</th>
                <th>Enterprise</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.label}>
                  <td style={{ fontWeight: 500 }}>{row.label}</td>
                  {(['free', 'student', 'pro', 'business', 'enterprise'] as PlanId[]).map((pid) => {
                    const val = row.values[pid];
                    return (
                      <td key={pid}>
                        {typeof val === 'boolean' ? (
                          val ? <Check size={14} color="#1f6b4e" /> : <span style={{ color: 'var(--ink-muted)' }}>—</span>
                        ) : (
                          <span className="mono" style={{ fontSize: 12 }}>{val}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* FAQ Section */}
      <section className="panel" style={{ marginTop: 32 }} aria-label="Frequently Asked Questions">
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <HelpCircle size={16} />
            <h2 className="panel-title">Frequently Asked Questions</h2>
          </div>
        </div>
        <div>
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <div key={item.q} className="faq-row">
                <button
                  type="button"
                  className="faq-trigger"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                >
                  <span>{item.q}</span>
                  {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
                {isOpen && <p className="faq-answer">{item.a}</p>}
              </div>
            );
          })}
        </div>
      </section>

      {/* Sandbox Checkout Modal */}
      {sandboxOrder && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sandbox-checkout-title">
          <div className="panel modal-card">
            <div className="panel-header">
              <div>
                <h3 id="sandbox-checkout-title" className="panel-title">
                  Folio INR Test Checkout (Razorpay Test / Sandbox)
                </h3>
                <span className="panel-sub mono" style={{ fontSize: 11 }}>
                  Order {sandboxOrder.orderId}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSandboxOrder(null)}
                aria-label="Close checkout"
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ padding: 18 }}>
              <div className="checkout-summary">
                <div>
                  <div className="panel-sub">{sandboxOrder.planName}</div>
                  {sandboxOrder.discountInr > 0 && (
                    <div className="mono" style={{ fontSize: 11, color: 'var(--positive)' }}>
                      Coupon {sandboxOrder.promoCode}: -₹{sandboxOrder.discountInr}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="panel-sub">Server-verified total</div>
                  <div className="mono" style={{ fontWeight: 600, fontSize: 20 }}>
                    ₹{sandboxOrder.amountInr.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              <div className="section-label" style={{ marginTop: 16 }}>
                Simulated payment method (no real charge)
              </div>
              <div className="checkout-methods">
                <button
                  type="button"
                  className={`checkout-method-btn ${sandboxMethod === 'upi' ? 'active' : ''}`}
                  onClick={() => setSandboxMethod('upi')}
                >
                  <Smartphone size={15} />
                  <span>Test UPI (success@razorpay)</span>
                </button>
                <button
                  type="button"
                  className={`checkout-method-btn ${sandboxMethod === 'card' ? 'active' : ''}`}
                  onClick={() => setSandboxMethod('card')}
                >
                  <CreditCard size={15} />
                  <span>Test RuPay / Visa (•••• 1111)</span>
                </button>
              </div>

              <div className="auth-security-note" style={{ marginTop: 14 }}>
                <ShieldCheck size={14} color="#1f6b4e" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Verifies payment via <span className="mono">HMAC-SHA256</span> on the server before activating your subscription and issuing an invoice.
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 16 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleSimulateFailure()}
                  disabled={verifyingSandbox}
                >
                  Simulate Failure
                </button>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSandboxOrder(null)}
                    disabled={verifyingSandbox}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleCompleteSandbox()}
                    disabled={verifyingSandbox}
                  >
                    {verifyingSandbox
                      ? 'Verifying…'
                      : `Pay ₹${sandboxOrder.amountInr.toLocaleString('en-IN')}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
