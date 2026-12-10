import React from 'react';
import { ArrowRight, Lock, Sparkles, X } from 'lucide-react';
import { PLAN_CATALOG, type PlanId } from '../engine/entitlements';

interface UpgradeModalProps {
  title: string;
  reason: string;
  currentPlan: PlanId;
  recommendedPlan?: PlanId;
  onUpgrade: () => void;
  onStartTrial?: () => void;
  canStartTrial?: boolean;
  onClose: () => void;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  title,
  reason,
  currentPlan,
  recommendedPlan = 'pro',
  onUpgrade,
  onStartTrial,
  canStartTrial = false,
  onClose,
}) => {
  const target = PLAN_CATALOG[recommendedPlan];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="upgrade-modal-title">
      <div className="panel modal-card" style={{ maxWidth: 480 }}>
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={15} color="#a1540a" />
            <h3 id="upgrade-modal-title" className="panel-title">
              {title}
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close upgrade prompt"
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 18 }}>
          <p style={{ margin: '0 0 12px', fontSize: 13.5, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            {reason}
          </p>

          <div
            style={{
              padding: '12px 14px',
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              marginBottom: 16,
              fontSize: 13,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span className="panel-sub">Current plan</span>
              <span className="mono" style={{ fontWeight: 500 }}>
                {PLAN_CATALOG[currentPlan].name}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="panel-sub">Recommended upgrade</span>
              <span className="mono" style={{ fontWeight: 600, color: 'var(--accent)' }}>
                {target.name} · ₹{target.monthlyInr}/mo
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              Keep current plan
            </button>
            {canStartTrial && onStartTrial && (
              <button type="button" className="btn btn-sm" onClick={onStartTrial}>
                <Sparkles size={13} /> Try Pro 7 days free
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={onUpgrade}>
              View upgrade options <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
