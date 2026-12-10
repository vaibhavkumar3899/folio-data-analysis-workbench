import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { getLegalConfig, getUnconfiguredLegalFields } from '../config/legal';

export type SupportLegalTab =
  | 'privacy'
  | 'terms'
  | 'refunds'
  | 'cancellation'
  | 'subscription'
  | 'contact'
  | 'support';

interface SupportAndLegalViewProps {
  tab: SupportLegalTab;
  onChangeTab: (tab: SupportLegalTab) => void;
  onClose: () => void;
}

const TABS: [SupportLegalTab, string][] = [
  ['privacy', 'Privacy Policy'],
  ['terms', 'Terms & Conditions'],
  ['refunds', 'Refund Policy'],
  ['cancellation', 'Cancellation Policy'],
  ['subscription', 'Subscription Terms'],
  ['contact', 'Contact Us'],
  ['support', 'Help & Support'],
];

export const SupportAndLegalView: React.FC<SupportAndLegalViewProps> = ({
  tab,
  onChangeTab,
  onClose,
}) => {
  const cfg = getLegalConfig();
  const unconfigured = getUnconfiguredLegalFields(cfg);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Legal and Support Templates">
      <div className="panel modal-card" style={{ maxWidth: 740 }}>
        <div className="panel-header" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`btn btn-sm ${tab === key ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => onChangeTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close legal and support modal"
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: '18px 22px', maxHeight: '72vh', overflowY: 'auto', fontSize: 13.5, lineHeight: 1.6, color: 'var(--ink-secondary)' }}>
          {unconfigured.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                padding: '10px 12px',
                marginBottom: 16,
                background: 'var(--warning-soft)',
                border: '1px solid #ead3b7',
                borderRadius: 'var(--radius-md)',
                color: 'var(--warning)',
                fontSize: 12,
              }}
            >
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                <strong>Template Notice:</strong> {unconfigured.length} configurable legal/business field(s) currently use
                placeholder values (e.g. <span className="mono">{cfg.legalEntityName}</span>,{' '}
                <span className="mono">{cfg.supportEmail}</span>, <span className="mono">{cfg.businessAddress}</span>).
                Configure <span className="mono">VITE_LEGAL_*</span> / <span className="mono">VITE_SUPPORT_*</span> and
                obtain professional legal review before commercial launch.
              </span>
            </div>
          )}

          {tab === 'privacy' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Privacy Policy</h3>
              <p><strong>Effective Date:</strong> {cfg.effectiveDate}</p>
              <p><strong>Data Controller:</strong> {cfg.legalEntityName}, {cfg.businessAddress}. Contact: {cfg.privacyEmail}.</p>
              <p><strong>Client-Side Dataset Architecture:</strong> Spreadsheets, CSV, TSV, and JSON files opened in Folio Data Workbench are processed locally in your browser. Raw file contents are not uploaded to Folio servers or sent to external generative AI services.</p>
              <p><strong>Account &amp; Billing Metadata:</strong> We collect account name, email, salted password hashes, subscription tier, payment order IDs, and security audit events (login timestamps, IP addresses) to operate authentication and billing.</p>
              <p><strong>Data Retention &amp; Sub-Processors:</strong> {cfg.privacySummaryNote} You may permanently delete your account from your Subscription &amp; Account Dashboard at any time.</p>
            </div>
          )}

          {tab === 'terms' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Terms &amp; Conditions</h3>
              <p><strong>Effective Date:</strong> {cfg.effectiveDate}</p>
              <p><strong>Service Provider:</strong> {cfg.legalEntityName} (&ldquo;Folio&rdquo;). Governing law: {cfg.governingJurisdiction}.</p>
              <p><strong>Permitted Use:</strong> You warrant that you have lawful authority to analyze datasets loaded into your browser. Circumventing rate limits, forging payment callbacks, or scraping APIs is prohibited.</p>
              <p><strong>Accuracy Disclaimer:</strong> Statistical metrics, linear trend forecasts, and rule-based query outputs are provided &ldquo;as-is&rdquo;; verify mission-critical financial or regulatory outputs independently.</p>
              <p><strong>Commercial Liability &amp; Counsel Review:</strong> {cfg.termsSummaryNote}</p>
            </div>
          )}

          {tab === 'refunds' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Refund Policy</h3>
              <p><strong>Duplicate or Failed Charges:</strong> If you are charged twice or funds are debited without subscription activation, submit your Order ID and Payment ID to {cfg.billingEmail} within 7 days for a full refund.</p>
              <p><strong>Discretionary Refund Window:</strong> {cfg.refundWindowPolicy} Approved refunds return to the original payment source within 5–7 business days via Razorpay.</p>
            </div>
          )}

          {tab === 'cancellation' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Cancellation Policy</h3>
              <p><strong>Self-Service Cancellation:</strong> You may cancel renewal at any time from your Account &amp; Billing Dashboard or Pricing page.</p>
              <p><strong>Effect of Cancellation:</strong> Paid access continues until the end of your current billing period unless you request immediate downgrade. Trials automatically expire after 7 days with zero automatic charges. Existing saved browser analysis history is never deleted on cancellation.</p>
              <p><strong>Policy Confirmation:</strong> {cfg.cancellationPolicyNote}</p>
            </div>
          )}

          {tab === 'subscription' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Subscription Terms</h3>
              <p><strong>Plans &amp; Fair Use:</strong> Free (₹0), Student (₹99/mo or ₹999/yr), Analyst Pro (₹299/mo or ₹2,999/yr), and Business (₹999/mo or ₹9,999/yr). &ldquo;Unlimited&rdquo; PDF exports on Pro/Business are subject to reasonable automated fair-use caps (500/2,000 per month) to prevent abuse.</p>
              <p><strong>Promotional Offers:</strong> Launch discounts (e.g., Student ₹49/mo and Analyst Pro ₹199/mo for the first 3 months) apply to the first 100 eligible redemptions before the offer expiry date and renew at standard rates thereafter.</p>
              <p><strong>Taxes:</strong> {cfg.gstTaxDisclosure}</p>
            </div>
          )}

          {tab === 'contact' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Contact Us</h3>
              <p><strong>Business Name:</strong> {cfg.legalEntityName}</p>
              <p><strong>Support Email:</strong> {cfg.supportEmail}</p>
              <p><strong>Billing Support:</strong> {cfg.billingEmail}</p>
              <p><strong>Sales &amp; Enterprise:</strong> Use the Contact Sales form on the Pricing page or email {cfg.salesEmail}.</p>
              <p><strong>Registered Office:</strong> {cfg.businessAddress}</p>
              <p><strong>Support Hours:</strong> {cfg.supportHours}</p>
            </div>
          )}

          {tab === 'support' && (
            <div>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>Help &amp; Support</h3>
              <p><strong>1. Large workbooks fail to load:</strong> Check your plan&apos;s file-size and row limit on the Account Dashboard (`10 MB` Free, `25 MB` Student, `50 MB` Pro, `100 MB` Business).</p>
              <p><strong>2. Rule-based Natural Query tips:</strong> Use explicit column names with patterns like <span className="mono">average Revenue by Region</span>, <span className="mono">top 5 Product by Profit</span>, <span className="mono">Revenue &gt; 4000</span>, or <span className="mono">correlation between Revenue and Profit</span>.</p>
              <p><strong>3. Priority Support:</strong> Analyst Pro includes priority email support; Business includes priority customer support via {cfg.supportEmail}.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
