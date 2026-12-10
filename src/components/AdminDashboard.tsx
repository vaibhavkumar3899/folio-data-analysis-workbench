import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  fetchAdminOverview,
  manageAdminSubscription,
  recordAdminRefund,
  saveAdminCoupon,
  updateAdminAiConfig,
  updateAdminAiLimit,
  updateAdminEnquiryStatus,
  updateAdminOffer,
  updateAdminPlanConfig,
  updateAdminUser,
  type AdminOverviewPayload,
  type EnterpriseEnquiry,
  type PlanDefinition,
  type PlanId,
  type PromoOffer,
  type UserProfile,
  type UserRole,
  type UserStatus,
} from '../lib/supabase';
import { HorizontalBarChart, LineTrendChart } from './Charts';

interface AdminDashboardProps {
  currentUser: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onBack: () => void;
}

type AdminSection =
  | 'overview'
  | 'ai'
  | 'users'
  | 'transactions'
  | 'plans'
  | 'promos'
  | 'enquiries'
  | 'audit';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  onUserUpdated,
  onBack,
}) => {
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');

  // New coupon form
  const [newCode, setNewCode] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDiscountType, setNewDiscountType] = useState<'percent' | 'fixed_inr' | 'override_inr'>('percent');
  const [newDiscountVal, setNewDiscountVal] = useState(20);
  const [newMaxRedemptions, setNewMaxRedemptions] = useState(100);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchAdminOverview();
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleUserPatch = async (
    userId: string,
    patch: { role?: UserRole; plan?: PlanId; status?: UserStatus }
  ) => {
    setBusyId(userId);
    setError(null);
    try {
      const res = await updateAdminUser({ userId, ...patch });
      if (res.user.id === currentUser.id) onUserUpdated(res.user);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubAction = async (userId: string, action: 'cancel' | 'renew') => {
    setBusyId(userId);
    setError(null);
    try {
      await manageAdminSubscription(userId, action);
      setNotice(`Subscription ${action} applied.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update subscription.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePlanSave = async (plan: PlanDefinition) => {
    setBusyId(plan.id);
    setError(null);
    try {
      await updateAdminPlanConfig(plan.id, {
        monthlyInr: plan.monthlyInr,
        annualInr: plan.annualInr,
        maxFileMb: plan.maxFileMb,
        maxRows: plan.maxRows,
        pdfLimitPerMonth: plan.pdfLimitPerMonth,
        teamSeats: plan.teamSeats,
      });
      setNotice(`Saved pricing and limits for ${plan.name}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plan config.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOfferToggle = async (offer: PromoOffer) => {
    setBusyId(offer.id);
    try {
      await updateAdminOffer(offer.id, { enabled: !offer.enabled });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update offer.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await saveAdminCoupon({
        code: newCode,
        description: newDesc || 'Custom promotional coupon',
        applicablePlans: ['student', 'pro', 'business'],
        discountType: newDiscountType,
        discountValue: Number(newDiscountVal),
        maxRedemptions: Number(newMaxRedemptions),
        redemptionsCount: 0,
        expiresAt: new Date(Date.now() + 90 * 86400_000).toISOString(),
        enabled: true,
      });
      setNewCode('');
      setNewDesc('');
      setNotice('Saved promotional coupon.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create coupon.');
    }
  };

  const handleRefund = async (orderId: string) => {
    setBusyId(orderId);
    setError(null);
    try {
      await recordAdminRefund(orderId);
      setNotice(`Recorded refund for order ${orderId}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record refund.');
    } finally {
      setBusyId(null);
    }
  };

  if (currentUser.role !== 'admin') {
    return (
      <div className="container" style={{ maxWidth: 720 }}>
        <div className="panel" style={{ padding: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--danger)' }}>
            <ShieldAlert size={18} />
            <h2 className="panel-title">Access Denied</h2>
          </div>
          <p className="panel-sub" style={{ marginTop: 8 }}>
            Administrator privileges verified by the server are required to view this console.
          </p>
          <button type="button" className="btn btn-sm" onClick={onBack} style={{ marginTop: 12 }}>
            Return to workbench
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="container">
      <div className="dataset-header">
        <div>
          <div className="landing-eyebrow">Folio · SaaS Revenue &amp; Governance Console</div>
          <h1 className="dataset-title">Admin Dashboard</h1>
          <div className="dataset-subtitle">
            Metrics computed from actual subscription &amp; payment records · Signed in as{' '}
            <span className="mono">{currentUser.email}</span>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <a
            href="/api/admin/revenue-export"
            download="folio_revenue_report.csv"
            className="btn btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <Download size={13} /> Export Revenue CSV
          </a>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void loadOverview()}
            disabled={loading}
          >
            <RefreshCw size={13} /> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            Back to workbench
          </button>
        </div>
      </div>

      {/* Admin Sub-navigation */}
      <div className="admin-tabs">
        {(
          [
            ['overview', 'Overview & Revenue'],
            ['ai', 'Folio AI & Limits'],
            ['users', 'Users & Subscriptions'],
            ['transactions', 'Transactions & Refunds'],
            ['plans', 'Plans & Limits'],
            ['promos', 'Offers & Coupons'],
            ['enquiries', `Enquiries (${data?.enquiries.length ?? 0})`],
            ['audit', 'Audit Logs'],
          ] as [AdminSection, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`btn btn-sm ${section === key ? 'btn-primary' : ''}`}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="error-banner" role="alert" style={{ marginBottom: 16 }}>{error}</div>}
      {notice && <div className="success-banner" role="status" style={{ marginBottom: 16 }}>{notice}</div>}

      {data && section === 'overview' && (
        <>
          {/* Revenue KPIs */}
          <div className="ledger-strip">
            <div className="ledger-cell">
              <div className="ledger-label">MRR / ARR (INR)</div>
              <div className="ledger-value">₹{data.metrics.mrrInr.toLocaleString('en-IN')}</div>
              <div className="ledger-sub">ARR: ₹{data.metrics.arrInr.toLocaleString('en-IN')}</div>
            </div>
            <div className="ledger-cell">
              <div className="ledger-label">Revenue Collected</div>
              <div className="ledger-value">₹{data.metrics.actualRevenueCollectedInr.toLocaleString('en-IN')}</div>
              <div className="ledger-sub">Net of refunds</div>
            </div>
            <div className="ledger-cell">
              <div className="ledger-label">Total Users ({data.metrics.totalUsers})</div>
              <div className="ledger-value">{data.metrics.activeSubscriptions} paid</div>
              <div className="ledger-sub">
                Free {data.metrics.freeUsers} · Stu {data.metrics.studentSubscribers} · Pro {data.metrics.proSubscribers} · Biz {data.metrics.businessSubscribers}
              </div>
            </div>
            <div className="ledger-cell">
              <div className="ledger-label">Conversion / Churn / Pay OK</div>
              <div className="ledger-value">{data.metrics.conversionRatePct}%</div>
              <div className="ledger-sub">
                Churn {data.metrics.churnRatePct}% · Pay success {data.metrics.paymentSuccessRatePct}%
              </div>
            </div>
          </div>

          <div className="ledger-strip" style={{ marginTop: -8 }}>
            <div className="ledger-cell">
              <div className="ledger-label">Active Subs</div>
              <div className="ledger-value">{data.metrics.activeSubscriptions}</div>
            </div>
            <div className="ledger-cell">
              <div className="ledger-label">Trial Users</div>
              <div className="ledger-value">{data.metrics.trialUsers}</div>
            </div>
            <div className="ledger-cell">
              <div className="ledger-label">Cancelled / Expired</div>
              <div className="ledger-value">{data.metrics.cancelledSubscriptions} / {data.metrics.expiredSubscriptions}</div>
            </div>
            <div className="ledger-cell">
              <div className="ledger-label">Security Alerts</div>
              <div className="ledger-value">{data.metrics.failedLoginsRecent}</div>
              <div className="ledger-sub">{data.metrics.blockedRequestsRecent} blocked requests</div>
            </div>
          </div>

          {/* Charts */}
          <div className="two-col-grid">
            <div className="panel">
              <div className="panel-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <TrendingUp size={15} />
                  <h2 className="panel-title">Collected Revenue Over Time (₹)</h2>
                </div>
                <span className="panel-sub">Calculated from verified transactions</span>
              </div>
              <div style={{ padding: '14px 18px' }}>
                {data.revenueSeries.length === 0 ? (
                  <div className="panel-sub" style={{ padding: 20 }}>
                    No paid transactions recorded yet. Real payments appear here automatically.
                  </div>
                ) : (
                  <LineTrendChart points={data.revenueSeries} height={220} />
                )}
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <h2 className="panel-title">Users by Plan Tier</h2>
                <span className="panel-sub">Live subscriber distribution</span>
              </div>
              <div style={{ padding: '16px 18px' }}>
                <HorizontalBarChart
                  data={[
                    { label: 'Free', value: data.metrics.freeUsers },
                    { label: 'Student', value: data.metrics.studentSubscribers },
                    { label: 'Analyst Pro', value: data.metrics.proSubscribers },
                    { label: 'Business', value: data.metrics.businessSubscribers },
                    { label: 'Enterprise', value: data.metrics.enterpriseSubscribers },
                  ]}
                />
              </div>
            </div>
          </div>

          <div className="panel" style={{ marginTop: 20 }}>
            <div className="panel-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={16} color="#1f6b4e" />
                <h2 className="panel-title">Security Posture Verification</h2>
              </div>
            </div>
            <div className="posture-grid">
              {[
                ['CSRF Double-Submit Tokens', data.securityPosture.csrfProtection],
                ['HttpOnly SameSite=Strict Cookies', data.securityPosture.httpOnlySessionCookie],
                ['Salted scrypt Password Hashing', data.securityPosture.scryptPasswordHashing],
                ['Sliding-Window Rate Limiting', data.securityPosture.rateLimitingActive],
                ['CSV Formula Injection Guard', data.securityPosture.csvFormulaSanitization],
                ['Prototype Pollution Guard', data.securityPosture.prototypePollutionGuard],
                ['Supabase Postgres Persistence', data.securityPosture.supabaseAdminConfigured],
              ].map(([label, enabled]) => (
                <div key={String(label)} className="posture-item">
                  <span style={{ fontSize: 13 }}>{label}</span>
                  <span className={`insight-tag ${enabled ? 'tag-highlight' : 'tag-notice'}`} style={{ marginBottom: 0 }}>
                    {enabled ? 'Active' : 'Local Mode'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {data && section === 'ai' && data.aiAnalytics && (
        <AiAdminPanel
          ai={data.aiAnalytics}
          onSaveConfig={async (cfg) => {
            await updateAdminAiConfig(cfg);
            setNotice('Saved Folio AI provider & spending configuration.');
            await loadOverview();
          }}
          onSaveLimit={async (planId, limit) => {
            await updateAdminAiLimit(planId, limit);
            setNotice(`Updated AI monthly query limit for ${planId} to ${limit}.`);
            await loadOverview();
          }}
        />
      )}

      {data && section === 'users' && (
        <div className="panel">
          <div className="panel-header" style={{ flexWrap: 'wrap' }}>
            <div>
              <h2 className="panel-title">User Accounts &amp; Subscriptions</h2>
              <span className="panel-sub">Self-demotion &amp; self-suspension are blocked</span>
            </div>
            <input
              type="search"
              className="text-control"
              placeholder="Search users by name or email…"
              aria-label="Search users"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              style={{ width: 240, height: 30, fontSize: 12 }}
            />
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Plan</th>
                  <th>Sub Status</th>
                  <th>Status</th>
                  <th>Subscription Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.users
                  .filter((u) => {
                    const q = userSearch.trim().toLowerCase();
                    if (!q) return true;
                    return u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q);
                  })
                  .map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const busy = busyId === u.id;
                  const sub = data.subscriptions.find((s) => s.userId === u.id);
                  return (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 500 }}>
                        {u.name} {isSelf && <span className="sample-badge">You</span>}
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>{u.email}</td>
                      <td>
                        <select
                          className="select-control"
                          style={{ height: 28, fontSize: 12 }}
                          value={u.role}
                          disabled={busy || isSelf}
                          onChange={(e) => void handleUserPatch(u.id, { role: e.target.value as UserRole })}
                        >
                          <option value="analyst">analyst</option>
                          <option value="admin">admin</option>
                        </select>
                      </td>
                      <td>
                        <select
                          className="select-control"
                          style={{ height: 28, fontSize: 12 }}
                          value={u.plan}
                          disabled={busy}
                          onChange={(e) => void handleUserPatch(u.id, { plan: e.target.value as PlanId })}
                        >
                          <option value="free">free</option>
                          <option value="student">student</option>
                          <option value="pro">pro</option>
                          <option value="business">business</option>
                          <option value="enterprise">enterprise</option>
                        </select>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {sub ? `${sub.status} (${sub.billingCycle})` : 'none'}
                      </td>
                      <td>
                        <select
                          className="select-control"
                          style={{ height: 28, fontSize: 12 }}
                          value={u.status}
                          disabled={busy || isSelf}
                          onChange={(e) => void handleUserPatch(u.id, { status: e.target.value as UserStatus })}
                        >
                          <option value="active">active</option>
                          <option value="suspended">suspended</option>
                        </select>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm" disabled={busy || u.plan === 'free'} onClick={() => void handleSubAction(u.id, 'renew')}>
                            Renew
                          </button>
                          <button type="button" className="btn btn-sm" disabled={busy || u.plan === 'free'} onClick={() => void handleSubAction(u.id, 'cancel')}>
                            Cancel
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && section === 'transactions' && (
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Transactions &amp; Refund Tracking</h2>
            <span className="panel-sub">{data.transactions.length} recorded order(s)</span>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order ID</th>
                  <th>Plan / Service</th>
                  <th>Cycle</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Refund Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.length === 0 ? (
                  <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: 'var(--ink-muted)' }}>No transactions recorded yet.</td></tr>
                ) : (
                  data.transactions.map((t) => (
                    <tr key={t.orderId}>
                      <td className="mono" style={{ fontSize: 11.5 }}>{t.orderId}</td>
                      <td>{t.serviceId || t.planId}</td>
                      <td>{t.billingCycle}</td>
                      <td>
                        <span className={`insight-tag ${t.status === 'paid' ? 'tag-highlight' : t.status === 'failed' || t.status === 'refunded' ? 'tag-warning' : 'tag-notice'}`} style={{ marginBottom: 0 }}>
                          {t.status}
                        </span>
                      </td>
                      <td className="num-cell">₹{(t.amountPaise / 100).toLocaleString('en-IN')}</td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {t.refundStatus} {t.refundAmountPaise > 0 ? `(₹${t.refundAmountPaise / 100})` : ''}
                      </td>
                      <td>
                        {t.status === 'paid' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyId === t.orderId}
                            onClick={() => void handleRefund(t.orderId)}
                          >
                            Mark Refunded
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && section === 'plans' && (
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Manage Pricing Plans &amp; Feature Limits</h2>
            <span className="panel-sub">Changes take effect immediately on server entitlement checks</span>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Monthly (₹)</th>
                  <th>Annual (₹)</th>
                  <th>Max File (MB)</th>
                  <th>Max Rows</th>
                  <th>PDF / mo</th>
                  <th>Seats</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.plans.map((p) => (
                  <PlanEditorRow key={p.id} plan={p} busy={busyId === p.id} onSave={handlePlanSave} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && section === 'promos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Introductory Launch Offers</h2>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr><th>Offer</th><th>Promo (₹)</th><th>Redemptions</th><th>Expires</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {data.offers.map((o) => (
                    <tr key={o.id}>
                      <td style={{ fontWeight: 500 }}>{o.title}</td>
                      <td className="mono">₹{o.promoPriceInr}</td>
                      <td className="mono">{o.redemptionsCount} / {o.maxRedemptions}</td>
                      <td className="mono" style={{ fontSize: 12 }}>{o.expiresAt.slice(0, 10)}</td>
                      <td>{o.enabled ? 'Enabled' : 'Disabled'}</td>
                      <td>
                        <button type="button" className="btn btn-sm" disabled={busyId === o.id} onClick={() => void handleOfferToggle(o)}>
                          {o.enabled ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ padding: 18 }}>
            <h2 className="panel-title" style={{ marginBottom: 12 }}>Promotional Coupons</h2>
            <form onSubmit={(e) => void handleCreateCoupon(e)} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              <input className="text-control" placeholder="CODE (e.g. LAUNCH50)" required value={newCode} onChange={(e) => setNewCode(e.target.value)} />
              <input className="text-control" placeholder="Description" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
              <select className="select-control" value={newDiscountType} onChange={(e) => setNewDiscountType(e.target.value as 'percent' | 'fixed_inr' | 'override_inr')}>
                <option value="percent">% Off</option>
                <option value="fixed_inr">₹ Flat Off</option>
                <option value="override_inr">₹ Override Price</option>
              </select>
              <input type="number" className="text-control" style={{ width: 90 }} value={newDiscountVal} onChange={(e) => setNewDiscountVal(Number(e.target.value))} />
              <input type="number" className="text-control" style={{ width: 90 }} value={newMaxRedemptions} onChange={(e) => setNewMaxRedemptions(Number(e.target.value))} />
              <button type="submit" className="btn btn-primary btn-sm">Save Coupon</button>
            </form>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr><th>Code</th><th>Type / Value</th><th>Usage</th><th>Status</th><th>Description</th></tr>
                </thead>
                <tbody>
                  {data.coupons.map((c) => (
                    <tr key={c.code}>
                      <td className="mono" style={{ fontWeight: 600 }}>{c.code}</td>
                      <td className="mono">{c.discountType}: {c.discountValue}</td>
                      <td className="mono">{c.redemptionsCount} / {c.maxRedemptions}</td>
                      <td>{c.enabled ? 'Active' : 'Disabled'}</td>
                      <td style={{ fontSize: 12 }}>{c.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {data && section === 'enquiries' && (
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Enterprise &amp; Custom Service Enquiries</h2>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr><th>Date</th><th>Company</th><th>Contact</th><th>Team Size</th><th>Requirements</th><th>Status</th></tr>
              </thead>
              <tbody>
                {data.enquiries.length === 0 ? (
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--ink-muted)' }}>No enquiries submitted yet.</td></tr>
                ) : (
                  data.enquiries.map((eq) => (
                    <tr key={eq.id}>
                      <td className="mono" style={{ fontSize: 11.5 }}>{eq.createdAt.slice(0, 10)}</td>
                      <td style={{ fontWeight: 500 }}>{eq.companyName}</td>
                      <td style={{ fontSize: 12 }}>{eq.name} ({eq.businessEmail})</td>
                      <td className="mono">{eq.teamSize}</td>
                      <td style={{ fontSize: 12, maxWidth: 320 }} title={eq.requirements}>{eq.requirements}</td>
                      <td>
                        <select
                          className="select-control"
                          style={{ height: 28, fontSize: 12 }}
                          value={eq.status}
                          onChange={(e) =>
                            void updateAdminEnquiryStatus(eq.id, e.target.value as EnterpriseEnquiry['status']).then(() => loadOverview())
                          }
                        >
                          <option value="new">new</option>
                          <option value="contacted">contacted</option>
                          <option value="qualified">qualified</option>
                          <option value="closed">closed</option>
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && section === 'audit' && (
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Subscription, Payment &amp; Security Audit Log</h2>
            <span className="panel-sub">Most recent {data.auditLogs.length} events</span>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr><th>Time (UTC)</th><th>Outcome</th><th>Action</th><th>Actor</th><th>IP</th><th>Detail</th></tr>
              </thead>
              <tbody>
                {data.auditLogs.map((ev) => (
                  <tr key={ev.id}>
                    <td className="mono" style={{ fontSize: 11.5 }}>{ev.timestamp.slice(0, 19).replace('T', ' ')}</td>
                    <td>
                      <span className={`insight-tag ${ev.outcome === 'success' ? 'tag-highlight' : ev.outcome === 'blocked' ? 'tag-warning' : 'tag-notice'}`} style={{ marginBottom: 0 }}>
                        {ev.outcome}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>{ev.action}</td>
                    <td style={{ fontSize: 12 }}>{ev.actorEmail ?? 'anonymous'}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{ev.ip}</td>
                    <td style={{ fontSize: 12, maxWidth: 340 }} title={ev.detail}>{ev.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

const PlanEditorRow: React.FC<{
  plan: PlanDefinition;
  busy: boolean;
  onSave: (plan: PlanDefinition) => Promise<void>;
}> = ({ plan, busy, onSave }) => {
  const [draft, setDraft] = useState(plan);
  useEffect(() => setDraft(plan), [plan]);

  return (
    <tr>
      <td style={{ fontWeight: 500 }}>{draft.name}</td>
      <td><input type="number" className="text-control" style={{ width: 80, height: 28 }} value={draft.monthlyInr} onChange={(e) => setDraft({ ...draft, monthlyInr: Number(e.target.value) })} /></td>
      <td><input type="number" className="text-control" style={{ width: 90, height: 28 }} value={draft.annualInr} onChange={(e) => setDraft({ ...draft, annualInr: Number(e.target.value) })} /></td>
      <td><input type="number" className="text-control" style={{ width: 70, height: 28 }} value={draft.maxFileMb} onChange={(e) => setDraft({ ...draft, maxFileMb: Number(e.target.value) })} /></td>
      <td><input type="number" className="text-control" style={{ width: 95, height: 28 }} value={draft.maxRows} onChange={(e) => setDraft({ ...draft, maxRows: Number(e.target.value) })} /></td>
      <td>
        <input
          type="number"
          className="text-control"
          style={{ width: 70, height: 28 }}
          placeholder="∞"
          value={draft.pdfLimitPerMonth ?? ''}
          onChange={(e) => setDraft({ ...draft, pdfLimitPerMonth: e.target.value === '' ? null : Number(e.target.value) })}
        />
      </td>
      <td><input type="number" className="text-control" style={{ width: 60, height: 28 }} value={draft.teamSeats} onChange={(e) => setDraft({ ...draft, teamSeats: Number(e.target.value) })} /></td>
      <td>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onSave(draft)}>
          Save
        </button>
      </td>
    </tr>
  );
};

const AiAdminPanel: React.FC<{
  ai: NonNullable<AdminOverviewPayload['aiAnalytics']>;
  onSaveConfig: (patch: Partial<NonNullable<AdminOverviewPayload['aiAnalytics']>['config']>) => Promise<void>;
  onSaveLimit: (planId: PlanId, limit: number) => Promise<void>;
}> = ({ ai, onSaveConfig, onSaveLimit }) => {
  const [cfg, setCfg] = useState(ai.config);
  const [limits, setLimits] = useState(ai.queryLimits);
  useEffect(() => {
    setCfg(ai.config);
    setLimits(ai.queryLimits);
  }, [ai]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="ledger-strip">
        <div className="ledger-cell">
          <div className="ledger-label">AI Users / Queries</div>
          <div className="ledger-value">{ai.totalAiQueries}</div>
          <div className="ledger-sub">{ai.totalAiUsers} active AI user(s)</div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Daily / Monthly Queries</div>
          <div className="ledger-value">{ai.dailyAiUsage} / {ai.monthlyAiUsage}</div>
          <div className="ledger-sub">{ai.failedAiRequests} failed · avg {ai.avgResponseTimeMs} ms</div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Tokens &amp; AI Expense</div>
          <div className="ledger-value">₹{ai.totalAiExpensesInr.toFixed(2)}</div>
          <div className="ledger-sub">{ai.totalTokens.toLocaleString()} tokens · avg ₹{ai.avgCostPerQueryInr}/q</div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Sub Revenue / AI Margin</div>
          <div className="ledger-value">₹{ai.estimatedOperatingMarginInr.toLocaleString('en-IN')}</div>
          <div className="ledger-sub">Revenue ₹{ai.subscriptionRevenueInr.toLocaleString('en-IN')}</div>
        </div>
      </div>

      <div className="two-col-grid" style={{ marginTop: 0 }}>
        <div className="panel" style={{ padding: 16 }}>
          <h3 className="panel-title" style={{ marginBottom: 10 }}>AI Usage by Plan</h3>
          <HorizontalBarChart
            data={[
              { label: 'Free', value: ai.usageByPlan.free },
              { label: 'Student', value: ai.usageByPlan.student },
              { label: 'Analyst Pro', value: ai.usageByPlan.pro },
              { label: 'Business', value: ai.usageByPlan.business },
              { label: 'Enterprise', value: ai.usageByPlan.enterprise },
            ]}
          />
        </div>

        <div className="panel" style={{ padding: 16 }}>
          <h3 className="panel-title" style={{ marginBottom: 10 }}>Most Used Analytical Tools</h3>
          {ai.topTools.length === 0 ? (
            <div className="panel-sub">No AI tool executions recorded yet.</div>
          ) : (
            <HorizontalBarChart
              data={ai.topTools.map((t) => ({ label: t.tool, value: t.count }))}
            />
          )}
        </div>
      </div>

      <div className="two-col-grid" style={{ marginTop: 0 }}>
        <div className="panel" style={{ padding: 18 }}>
          <h3 className="panel-title" style={{ marginBottom: 12 }}>AI Provider &amp; Spending Configuration</h3>
          <div className="two-col-form">
            <div className="form-field">
              <label className="form-label">Active Provider</label>
              <select
                className="select-control form-input"
                value={cfg.activeProvider}
                onChange={(e) => setCfg({ ...cfg, activeProvider: e.target.value as typeof cfg.activeProvider })}
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="claude">Anthropic Claude</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="deterministic-local">Deterministic Local (₹0)</option>
              </select>
            </div>
            <div className="form-field">
              <label className="form-label">Model ID</label>
              <input
                className="text-control form-input"
                value={cfg.activeModel}
                onChange={(e) => setCfg({ ...cfg, activeModel: e.target.value })}
              />
            </div>
            <div className="form-field">
              <label className="form-label">Max Tokens / Query</label>
              <input
                type="number"
                className="text-control form-input"
                value={cfg.maxTokensPerQuery}
                onChange={(e) => setCfg({ ...cfg, maxTokensPerQuery: Number(e.target.value) })}
              />
            </div>
            <div className="form-field">
              <label className="form-label">Monthly Spending Limit (₹)</label>
              <input
                type="number"
                className="text-control form-input"
                value={cfg.monthlySpendingLimitInr}
                onChange={(e) => setCfg({ ...cfg, monthlySpendingLimitInr: Number(e.target.value) })}
              />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={cfg.aiEnabled}
                onChange={(e) => setCfg({ ...cfg, aiEnabled: e.target.checked })}
              />
              Enable Folio AI for users
            </label>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void onSaveConfig(cfg)}>
              Save AI Config
            </button>
          </div>
        </div>

        <div className="panel" style={{ padding: 18 }}>
          <h3 className="panel-title" style={{ marginBottom: 12 }}>AI Monthly Query Limits by Plan</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(['free', 'student', 'pro', 'business', 'enterprise'] as PlanId[]).map((pid) => (
              <div key={pid} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ textTransform: 'capitalize', fontWeight: 500, width: 100 }}>{pid}</span>
                <input
                  type="number"
                  className="text-control"
                  style={{ width: 110, height: 30 }}
                  value={limits[pid]}
                  onChange={(e) => setLimits({ ...limits, [pid]: Number(e.target.value) })}
                />
                <button type="button" className="btn btn-sm" onClick={() => void onSaveLimit(pid, limits[pid])}>
                  Update
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
