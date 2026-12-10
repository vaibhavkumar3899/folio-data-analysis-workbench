import React, { useEffect, useState } from 'react';
import {
  Check,
  CreditCard,
  Download,
  History,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { getPlanEntitlements } from '../engine/entitlements';
import {
  deleteAnalysisEntry,
  loadAnalysisHistory,
  type AnalysisHistoryEntry,
} from '../engine/history';
import {
  cancelSubscription,
  deleteAccount,
  downloadInvoiceReceipt,
  fetchBillingHistory,
  fetchTeamOverview,
  inviteTeamMember,
  removeTeamMember,
  updateTeamBrand,
  type AiStatusPayload,
  type InvoiceRecord,
  type OrganizationRecord,
  type PaymentOrderRecord,
  type SubscriptionRecord,
  type TeamMemberRecord,
  type UsageRecord,
  type UserProfile,
} from '../lib/supabase';

interface AccountDashboardProps {
  currentUser: UserProfile;
  usage: UsageRecord | null;
  aiStatus?: AiStatusPayload | null;
  onSessionRefresh: () => Promise<void>;
  onAccountDeleted: () => void;
  onNavigatePricing: () => void;
  onBack: () => void;
}

export const AccountDashboard: React.FC<AccountDashboardProps> = ({
  currentUser,
  usage,
  aiStatus,
  onSessionRefresh,
  onAccountDeleted,
  onNavigatePricing,
  onBack,
}) => {
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [orders, setOrders] = useState<PaymentOrderRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [org, setOrg] = useState<OrganizationRecord | null>(null);
  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [history, setHistory] = useState<AnalysisHistoryEntry[]>(() =>
    loadAnalysisHistory(currentUser.id)
  );

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'analyst' | 'viewer'>('analyst');
  const [brandName, setBrandName] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const plan = getPlanEntitlements(currentUser.plan);
  const pdfLimit = plan.pdfReportsPerMonth ?? plan.pdfFairUseCap;
  const pdfUsed = usage?.pdfReportsCount ?? 0;
  const pdfPct = Math.min(100, Math.round((pdfUsed / Math.max(1, pdfLimit)) * 100));

  useEffect(() => {
    setHistory(loadAnalysisHistory(currentUser.id));
    fetchBillingHistory()
      .then((res) => {
        setSubscription(res.subscription);
        setOrders(res.orders);
        setInvoices(res.invoices);
      })
      .catch(() => {});

    if (currentUser.plan === 'business' || currentUser.plan === 'enterprise') {
      fetchTeamOverview()
        .then((res) => {
          setOrg(res.organization);
          setMembers(res.members);
          setBrandName(res.organization.brandName);
        })
        .catch(() => {});
    }
  }, [currentUser]);

  const handleCancel = async () => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await cancelSubscription(false);
      await onSessionRefresh();
      const hist = await fetchBillingHistory();
      setSubscription(hist.subscription);
      setMessage('Subscription cancelled at period end. Your data and history remain safe.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel subscription.');
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await inviteTeamMember(inviteEmail, inviteRole);
      setMembers(res.members);
      setInviteEmail('');
      setMessage(`Invited ${res.member.email} as ${res.member.role}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to invite team member.');
    }
  };

  const handleSaveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await updateTeamBrand(brandName);
      setOrg(res.organization);
      setMessage(`Updated company PDF report brand to "${res.organization.brandName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save brand name.');
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== 'DELETE') {
      setError('Type DELETE in the confirmation box to permanently delete your account.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await deleteAccount();
      onAccountDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
      setBusy(false);
    }
  };

  const featureEntries = [
    ['Basic statistical analysis & overview', plan.features.basicAnalytics],
    ['Correlations, outliers & advanced profiling', plan.features.correlations],
    ['Educational dashboard templates', plan.features.educationalTemplates],
    ['Rule-based natural language queries', plan.features.naturalLanguageQueries],
    ['Automatic data cleaning & Excel (.xlsx) export', plan.features.autoDataCleaning],
    ['Watermark-free PDF reports', plan.features.watermarkFreeReports],
    ['Sales/Inventory/Marketing & linear forecasting', plan.features.revenueForecasting],
    ['Team collaboration & company-branded PDFs', plan.features.teamCollaboration],
  ] as [string, boolean][];

  return (
    <div className="container">
      <div className="dataset-header">
        <div>
          <div className="landing-eyebrow">Folio · Account, Billing &amp; Usage</div>
          <h1 className="dataset-title">Subscription &amp; Workspace</h1>
          <div className="dataset-subtitle">
            Signed in as <span className="mono">{currentUser.email}</span> · Current Plan:{' '}
            <strong>{plan.name}</strong>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={onNavigatePricing}>
            Upgrade / Change Plan
          </button>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            Back to workbench
          </button>
        </div>
      </div>

      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}
      {message && <div className="success-banner" style={{ marginBottom: 16 }}>{message}</div>}

      {/* Summary Strip */}
      <div className="ledger-strip">
        <div className="ledger-cell">
          <div className="ledger-label">Subscription Plan</div>
          <div className="ledger-value">{plan.name}</div>
          <div className="ledger-sub">
            Status: <span className="mono">{subscription?.status ?? 'active'}</span> · Cycle:{' '}
            <span className="mono">{subscription?.billingCycle ?? 'forever'}</span>
          </div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Monthly PDF Usage</div>
          <div className="ledger-value">
            {pdfUsed} / {plan.pdfReportsPerMonth === null ? '∞' : pdfLimit}
          </div>
          <div className="ledger-sub">
            {currentUser.oneTimePdfCredits > 0
              ? `+${currentUser.oneTimePdfCredits} one-time PDF credit(s)`
              : plan.pdfReportsPerMonth === null
                ? `Fair-use cap ${plan.pdfFairUseCap}/mo`
                : `${Math.max(0, pdfLimit - pdfUsed)} remaining this month`}
          </div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Next Payment / Expiry</div>
          <div className="ledger-value" style={{ fontSize: 17 }}>
            {subscription?.expiryDate ? subscription.expiryDate.slice(0, 10) : 'No expiry'}
          </div>
          <div className="ledger-sub">
            {subscription?.nextBillingDate
              ? `Next charge: ${subscription.nextBillingDate.slice(0, 10)}`
              : subscription?.trialStatus === 'active'
                ? '7-day trial · No auto-charge'
                : 'No recurring charge scheduled'}
          </div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">File Capacity</div>
          <div className="ledger-value">{plan.maxFileMb} MB</div>
          <div className="ledger-sub">Up to {plan.maxRows.toLocaleString()} rows/sheet</div>
        </div>
      </div>

      <div className="two-col-grid">
        {/* Usage & Entitlements */}
        <div className="panel" style={{ padding: 18 }}>
          <h2 className="panel-title" style={{ marginBottom: 12 }}>Monthly Usage &amp; Available Features</h2>

          <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5 }}>
              <span>PDF reports generated ({usage?.periodYm ?? 'current month'})</span>
              <span className="mono">
                {pdfUsed} / {plan.pdfReportsPerMonth ?? plan.pdfFairUseCap} ({pdfPct}%)
              </span>
            </div>
            <div style={{ height: 8, background: 'var(--surface-subtle)', borderRadius: 4, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.max(2, pdfPct)}%`,
                  height: '100%',
                  background: pdfPct >= 90 ? 'var(--warning)' : 'var(--accent)',
                }}
              />
            </div>
          </div>

          <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5 }}>
              <span>Folio AI queries ({usage?.periodYm ?? 'current month'})</span>
              <span className="mono">
                {aiStatus?.used ?? 0} / {aiStatus?.limit ?? plan.aiQueriesPerMonth} ({aiStatus?.remaining ?? plan.aiQueriesPerMonth} left)
              </span>
            </div>
            <div style={{ height: 8, background: 'var(--surface-subtle)', borderRadius: 4, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.min(100, Math.max(2, Math.round(((aiStatus?.used ?? 0) / Math.max(1, aiStatus?.limit ?? plan.aiQueriesPerMonth)) * 100)))}%`,
                  height: '100%',
                  background: 'var(--positive)',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 18, fontSize: 12.5, color: 'var(--ink-secondary)', marginBottom: 16 }}>
            <span>Excel exports: <strong className="mono">{usage?.excelExportsCount ?? 0}</strong></span>
            <span>Auto-clean runs: <strong className="mono">{usage?.cleaningRunsCount ?? 0}</strong></span>
          </div>

          <div className="section-label">Plan Capabilities</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13 }}>
            {featureEntries.map(([label, enabled]) => (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, color: enabled ? 'var(--ink)' : 'var(--ink-muted)' }}>
                <Check size={14} color={enabled ? '#1f6b4e' : '#c8c3b8'} />
                <span>{label}</span>
              </div>
            ))}
          </div>

          {currentUser.plan !== 'free' && subscription?.cancellationStatus === 'none' && (
            <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void handleCancel()}
              >
                Cancel Subscription
              </button>
            </div>
          )}
        </div>

        {/* Payment History & Invoices */}
        <div className="panel">
          <div className="panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CreditCard size={16} />
              <h2 className="panel-title">Payment History &amp; Invoices</h2>
            </div>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Item</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Invoice</th>
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--ink-muted)' }}>
                      No payment transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => {
                    const inv = invoices.find((i) => i.orderId === o.orderId);
                    return (
                      <tr key={o.orderId}>
                        <td className="mono" style={{ fontSize: 12 }}>{o.createdAt.slice(0, 10)}</td>
                        <td>{o.serviceId || `${o.planId} (${o.billingCycle})`}</td>
                        <td>
                          <span className={`insight-tag ${o.status === 'paid' ? 'tag-highlight' : o.status === 'failed' ? 'tag-warning' : 'tag-notice'}`} style={{ marginBottom: 0 }}>
                            {o.status}
                          </span>
                        </td>
                        <td className="num-cell">₹{(o.amountPaise / 100).toLocaleString('en-IN')}</td>
                        <td>
                          {inv ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => downloadInvoiceReceipt(inv, currentUser)}
                            >
                              <Download size={12} /> {inv.invoiceNumber}
                            </button>
                          ) : (
                            <span className="panel-sub">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Team Collaboration & Branded PDFs (Business / Enterprise) */}
      {(currentUser.plan === 'business' || currentUser.plan === 'enterprise') && org && (
        <div className="panel" style={{ marginTop: 20, padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={16} />
              <h2 className="panel-title">Team Collaboration &amp; Report Branding ({members.length} / {org.seatLimit} seats)</h2>
            </div>
          </div>

          <div className="two-col-grid" style={{ marginTop: 0 }}>
            <form onSubmit={(e) => void handleSaveBrand(e)}>
              <label className="form-label" htmlFor="brand-name">Company Name on Branded PDF Reports</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="brand-name"
                  className="text-control"
                  style={{ flex: 1 }}
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                />
                <button type="submit" className="btn btn-sm">Save Brand</button>
              </div>
            </form>

            <form onSubmit={(e) => void handleInvite(e)}>
              <label className="form-label" htmlFor="invite-email">Invite Team Member (up to {org.seatLimit} seats)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="invite-email"
                  type="email"
                  className="text-control"
                  style={{ flex: 1 }}
                  placeholder="teammate@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                />
                <select
                  className="select-control"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'analyst' | 'viewer')}
                >
                  <option value="analyst">analyst</option>
                  <option value="admin">admin</option>
                  <option value="viewer">viewer</option>
                </select>
                <button type="submit" className="btn btn-primary btn-sm">
                  <UserPlus size={13} /> Invite
                </button>
              </div>
            </form>
          </div>

          <div className="table-scroll" style={{ marginTop: 14 }}>
            <table className="data-table">
              <thead>
                <tr><th>Member Email</th><th>Role</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="mono" style={{ fontSize: 12 }}>{m.email}</td>
                    <td>{m.role}</td>
                    <td>{m.status}</td>
                    <td>
                      {m.role !== 'owner' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void removeTeamMember(m.id).then((r) => setMembers(r.members))}
                        >
                          Remove
                        </button>
                      ) : (
                        <span className="panel-sub">Owner</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Saved Analysis History */}
      <div className="panel" style={{ marginTop: 20 }}>
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={16} />
            <h2 className="panel-title">Saved Analysis History (Browser Local)</h2>
          </div>
          <span className="panel-sub">Preserved even if your subscription expires</span>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr><th>Saved</th><th>Dataset</th><th>Dimensions</th><th>Completeness</th><th>Top Finding</th><th></th></tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 20, color: 'var(--ink-muted)' }}>
                    No analysis snapshots saved yet. Use &ldquo;Save snapshot&rdquo; on any loaded dataset (Analyst Pro / Business).
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id}>
                    <td className="mono" style={{ fontSize: 12 }}>{h.savedAt.slice(0, 16).replace('T', ' ')}</td>
                    <td style={{ fontWeight: 500 }}>{h.fileName} ({h.sheetName})</td>
                    <td className="mono">{h.rowCount.toLocaleString()} × {h.columnCount}</td>
                    <td className="mono">{h.completenessScore}%</td>
                    <td style={{ fontSize: 12 }}>{h.topInsight}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setHistory(deleteAnalysisEntry(h.id, currentUser.id))}
                        aria-label="Remove snapshot"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Account Deletion */}
      <div className="panel" style={{ marginTop: 20, padding: 18, borderColor: '#ecc6c6' }}>
        <h2 className="panel-title" style={{ color: 'var(--danger)', marginBottom: 6 }}>
          Delete Account
        </h2>
        <p className="panel-sub" style={{ margin: '0 0 12px' }}>
          Permanently deletes your account profile and active subscription session. Type <span className="mono">DELETE</span> to confirm.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <input
            type="text"
            className="text-control"
            placeholder="Type DELETE"
            value={deleteConfirm}
            onChange={(e) => setDeleteConfirm(e.target.value)}
            style={{ width: 180 }}
          />
          <button
            type="button"
            className="btn btn-sm"
            style={{ borderColor: '#d99b9b', color: 'var(--danger)' }}
            disabled={busy}
            onClick={() => void handleDeleteAccount()}
          >
            <Trash2 size={13} /> Permanently Delete Account
          </button>
        </div>
      </div>
    </div>
  );
};
