import React, { useState } from 'react';
import { formatMetricValue } from '../engine/formatters';
import type { ColumnProfile, DatasetProfile } from '../engine/types';
import { HistogramChart } from './Charts';

interface ColumnsViewProps {
  profile: DatasetProfile;
}

export const ColumnsView: React.FC<ColumnsViewProps> = ({ profile }) => {
  const [selectedName, setSelectedName] = useState<string>(profile.columns[0]?.name ?? '');
  const selected: ColumnProfile | undefined =
    profile.columns.find((c) => c.name === selectedName) ?? profile.columns[0];

  return (
    <div className="columns-layout">
      {/* Left: Column summary table */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Schema & column profile</h2>
            <span className="panel-sub">Click any row to inspect quartiles, top values, and outliers</span>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Column</th>
                <th>Type</th>
                <th style={{ textAlign: 'right' }}>Missing</th>
                <th style={{ textAlign: 'right' }}>Unique</th>
                <th>Summary / Spread</th>
              </tr>
            </thead>
            <tbody>
              {profile.columns.map((col) => {
                const isSelected = selected?.name === col.name;
                return (
                  <tr
                    key={col.name}
                    onClick={() => setSelectedName(col.name)}
                    style={{
                      cursor: 'pointer',
                      background: isSelected ? 'var(--accent-soft)' : undefined,
                    }}
                  >
                    <td style={{ fontWeight: 500 }}>{col.name}</td>
                    <td>
                      <span className={`type-badge type-${col.type}`}>{col.type}</span>
                    </td>
                    <td className="num-cell">
                      {col.nullCount === 0 ? (
                        <span style={{ color: 'var(--ink-muted)' }}>0%</span>
                      ) : (
                        <span style={{ color: col.nullShare >= 0.15 ? 'var(--warning)' : 'var(--ink)' }}>
                          {(col.nullShare * 100).toFixed(1)}%
                        </span>
                      )}
                    </td>
                    <td className="num-cell">{col.uniqueCount.toLocaleString()}</td>
                    <td style={{ color: 'var(--ink-secondary)', fontSize: 12 }}>
                      {col.numeric ? (
                        <span className="mono">
                          {formatMetricValue(col.numeric.min, col)} →{' '}
                          {formatMetricValue(col.numeric.median, col)} →{' '}
                          {formatMetricValue(col.numeric.max, col)}
                        </span>
                      ) : col.date ? (
                        <span className="mono">
                          {col.date.min.toISOString().slice(0, 10)} to{' '}
                          {col.date.max.toISOString().slice(0, 10)}
                        </span>
                      ) : (
                        col.topValues[0]
                          ? `Top: ${col.topValues[0].value} (${(col.topValues[0].share * 100).toFixed(0)}%)`
                          : '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right: Inspector Panel */}
      {selected && (
        <div className="panel inspector-sticky" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <h3 className="panel-title" style={{ fontSize: 16 }}>{selected.name}</h3>
            <span className={`type-badge type-${selected.type}`}>{selected.type}</span>
          </div>
          <div className="panel-sub" style={{ marginBottom: 16 }}>
            {selected.nonNullCount.toLocaleString()} populated · {selected.nullCount.toLocaleString()} missing ·{' '}
            {selected.uniqueCount.toLocaleString()} distinct
          </div>

          {selected.numeric && (
            <div style={{ marginBottom: 18 }}>
              <div className="section-label" style={{ marginBottom: 8 }}>Distribution</div>
              <HistogramChart bins={selected.numeric.histogram} height={150} />

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px 14px',
                  marginTop: 14,
                  paddingTop: 12,
                  borderTop: '1px solid var(--border)',
                  fontSize: 12,
                }}
              >
                {[
                  ['Sum', formatMetricValue(selected.numeric.sum, selected)],
                  ['Mean', formatMetricValue(selected.numeric.mean, selected)],
                  ['Median', formatMetricValue(selected.numeric.median, selected)],
                  ['Std Dev', formatMetricValue(selected.numeric.stdDev, selected)],
                  ['Q1 / Q3', `${formatMetricValue(selected.numeric.q1, selected)} / ${formatMetricValue(selected.numeric.q3, selected)}`],
                  ['Min / Max', `${formatMetricValue(selected.numeric.min, selected)} / ${formatMetricValue(selected.numeric.max, selected)}`],
                ].map(([label, val]) => (
                  <div key={label} style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--ink-muted)' }}>{label}</span>
                    <span className="mono">{val}</span>
                  </div>
                ))}
              </div>

              {selected.numeric.outliers.length > 0 && (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>
                    Flagged outliers ({selected.numeric.outliers.length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    {selected.numeric.outliers.slice(0, 5).map((o) => (
                      <div key={o.rowIndex} style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--ink-secondary)' }}>Row #{o.rowIndex + 1}</span>
                        <span className="mono">
                          {formatMetricValue(o.value, selected)} ({o.zScore >= 0 ? '+' : ''}
                          {o.zScore.toFixed(1)}σ)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {selected.topValues.length > 0 && (
            <div style={{ paddingTop: selected.numeric ? 12 : 0, borderTop: selected.numeric ? '1px solid var(--border)' : 'none' }}>
              <div className="section-label" style={{ marginBottom: 8 }}>Most frequent values</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {selected.topValues.slice(0, 7).map((tv) => (
                  <div key={tv.value}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}>
                      <span
                        title={tv.value}
                        style={{
                          maxWidth: 210,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {tv.value}
                      </span>
                      <span className="mono" style={{ color: 'var(--ink-secondary)' }}>
                        {tv.count} ({(tv.share * 100).toFixed(1)}%)
                      </span>
                    </div>
                    <div style={{ height: 4, background: 'var(--surface-subtle)', borderRadius: 2 }}>
                      <div
                        style={{
                          width: `${Math.max(3, tv.share * 100)}%`,
                          height: '100%',
                          background: '#4a7791',
                          borderRadius: 2,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
