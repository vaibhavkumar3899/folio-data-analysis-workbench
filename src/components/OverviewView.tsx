import React, { useMemo, useState } from 'react';
import { ArrowRight, BookmarkPlus, Lock, Search, Sparkles, TrendingUp } from 'lucide-react';
import { canUseFeature, type PlanId } from '../engine/entitlements';
import { computeLinearForecast } from '../engine/forecasting';
import { formatMetricValue } from '../engine/formatters';
import { tryParseNumeric } from '../engine/profiler';
import { runNaturalQuery } from '../engine/query';
import {
  buildTemplateKpis,
  DASHBOARD_TEMPLATES,
  type TemplateId,
} from '../engine/templates';
import type { DatasetProfile, InsightItem, ParsedSheet, QueryResult } from '../engine/types';
import {
  HistogramChart,
  HorizontalBarChart,
  LineTrendChart,
  ScatterPlotChart,
} from './Charts';

interface OverviewViewProps {
  sheet: ParsedSheet;
  profile: DatasetProfile;
  currentPlan?: PlanId;
  onAutoClean?: () => void;
  onSaveSnapshot?: () => void;
  onRequireUpgrade?: (title: string, reason: string, recommendedPlan: PlanId) => void;
  onNavigateChart: (opts: {
    chartType?: 'line' | 'bar' | 'scatter' | 'histogram';
    xCol?: string;
    yCol?: string;
  }) => void;
  onNavigateTab: (tab: 'overview' | 'explore' | 'columns' | 'table') => void;
}

const CATEGORY_LABEL: Record<InsightItem['category'], string> = {
  trend: 'Trend',
  correlation: 'Relationship',
  concentration: 'Concentration',
  anomaly: 'Outliers',
  distribution: 'Distribution',
  quality: 'Data hygiene',
};

export const OverviewView: React.FC<OverviewViewProps> = React.memo(({
  sheet,
  profile,
  currentPlan = 'free',
  onAutoClean,
  onSaveSnapshot,
  onRequireUpgrade,
  onNavigateChart,
  onNavigateTab,
}) => {
  const [queryText, setQueryText] = useState('');
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [template, setTemplate] = useState<TemplateId>('general');
  const [confirmCleanOpen, setConfirmCleanOpen] = useState(false);

  const canQuery = canUseFeature(currentPlan, 'naturalLanguageQueries');
  const canClean = canUseFeature(currentPlan, 'autoDataCleaning');
  const canSaveHistory = canUseFeature(currentPlan, 'savedAnalysisHistory');
  const canForecast = canUseFeature(currentPlan, 'revenueForecasting');

  const templateKpis = useMemo(
    () => (template === 'general' ? [] : buildTemplateKpis(template, profile)),
    [template, profile]
  );

  const forecast = useMemo(
    () => (canForecast ? computeLinearForecast(profile.timeSeries, 3) : null),
    [canForecast, profile.timeSeries]
  );

  const primaryCat = useMemo(
    () =>
      profile.columns.find(
        (c) => c.type === 'categorical' && c.uniqueCount >= 2 && c.uniqueCount <= 35
      ),
    [profile]
  );
  const primaryNum = useMemo(
    () =>
      profile.columns.find(
        (c) => (c.type === 'currency' || c.type === 'numeric') && c.numeric
      ),
    [profile]
  );

  const categoryBars = useMemo(() => {
    if (!primaryCat) return [];
    const map = new Map<string, number>();
    for (const row of sheet.rows) {
      const k = row[primaryCat.name];
      if (k === null || k === undefined) continue;
      const key = String(k);
      if (primaryNum) {
        const n = tryParseNumeric(row[primaryNum.name]);
        if (n) map.set(key, (map.get(key) ?? 0) + n.value);
      } else {
        map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [sheet, primaryCat, primaryNum]);

  const topCorr = profile.correlations[0];
  const scatterPoints = useMemo(() => {
    if (!topCorr) return [];
    const labelCol = primaryCat?.name;
    const pts: { x: number; y: number; label?: string }[] = [];
    for (const row of sheet.rows) {
      const x = tryParseNumeric(row[topCorr.colA])?.value;
      const y = tryParseNumeric(row[topCorr.colB])?.value;
      if (x !== undefined && y !== undefined) {
        pts.push({
          x,
          y,
          label: labelCol && row[labelCol] ? String(row[labelCol]) : undefined,
        });
      }
    }
    return pts;
  }, [sheet, topCorr, primaryCat]);

  const exampleQueries = useMemo(() => {
    const chips: string[] = [];
    if (primaryNum && primaryCat) {
      chips.push(`average ${primaryNum.name} by ${primaryCat.name}`);
      chips.push(`top 5 ${primaryCat.name} by ${primaryNum.name}`);
    } else if (primaryCat) {
      chips.push(`count by ${primaryCat.name}`);
    }
    if (topCorr) {
      chips.push(`correlation between ${topCorr.colA} and ${topCorr.colB}`);
    }
    if (primaryNum?.numeric) {
      const mid = Math.round(primaryNum.numeric.median);
      chips.push(`${primaryNum.name} > ${mid}`);
    }
    chips.push('show outliers');
    return chips.slice(0, 4);
  }, [primaryNum, primaryCat, topCorr]);

  const executeQuery = (text: string) => {
    if (!canQuery && onRequireUpgrade) {
      onRequireUpgrade(
        'Natural Language Queries (Analyst Pro)',
        'Rule-based natural language dataset queries are included in Analyst Pro (₹299/mo) and Business (₹999/mo).',
        'pro'
      );
      return;
    }
    setQueryText(text);
    setQueryResult(runNaturalQuery(text, sheet, profile));
  };

  const handleTemplateSelect = (nextId: TemplateId, tier: 'free' | 'student' | 'business') => {
    if (tier === 'student' && !canUseFeature(currentPlan, 'educationalTemplates')) {
      onRequireUpgrade?.(
        'Educational Dashboard Templates (Student+)',
        'Academic / Lab Study dashboard templates unlock on the Student plan (₹99/mo) and above.',
        'student'
      );
      return;
    }
    if (tier === 'business' && !canUseFeature(currentPlan, 'businessTemplates')) {
      onRequireUpgrade?.(
        'Business Dashboard Templates (Business)',
        'Sales, Inventory, Marketing templates & revenue forecasting unlock on the Business plan (₹999/mo).',
        'business'
      );
      return;
    }
    setTemplate(nextId);
  };

  const totalOutliers = profile.columns.reduce(
    (sum, c) => sum + (c.numeric?.outliers.length ?? 0),
    0
  );

  return (
    <div>
      {/* Dashboard Template & Quick Actions Bar */}
      <div className="panel" style={{ padding: '10px 14px', marginBottom: 16, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <span className="panel-sub" style={{ marginRight: 4 }}>Template:</span>
          {DASHBOARD_TEMPLATES.map((tpl) => {
            const locked =
              (tpl.tier === 'student' && !canUseFeature(currentPlan, 'educationalTemplates')) ||
              (tpl.tier === 'business' && !canUseFeature(currentPlan, 'businessTemplates'));
            return (
              <button
                key={tpl.id}
                type="button"
                className={`btn btn-sm ${template === tpl.id ? 'btn-primary' : ''}`}
                onClick={() => handleTemplateSelect(tpl.id, tpl.tier)}
                title={tpl.description}
              >
                {locked && <Lock size={11} />}
                {tpl.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {onAutoClean && (
            confirmCleanOpen ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 8px', background: 'var(--warning-soft)', border: '1px solid #ead3b7', borderRadius: 'var(--radius-md)' }}>
                <span style={{ fontSize: 12, color: 'var(--warning)' }}>Modify active sheet?</span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setConfirmCleanOpen(false);
                    onAutoClean();
                  }}
                >
                  Confirm clean
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setConfirmCleanOpen(false)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (!canClean) {
                    onRequireUpgrade?.(
                      'Automatic Data Cleaning (Analyst Pro)',
                      'One-click deduplication, whitespace normalization, and constant-column cleanup unlock on Analyst Pro (₹299/mo).',
                      'pro'
                    );
                    return;
                  }
                  setConfirmCleanOpen(true);
                }}
              >
                {!canClean && <Lock size={11} />}
                <Sparkles size={12} /> Auto-clean sheet
              </button>
            )
          )}
          {onSaveSnapshot && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                if (!canSaveHistory) {
                  onRequireUpgrade?.(
                    'Saved Analysis History (Analyst Pro)',
                    'Saving dataset analysis snapshots to your history unlocks on Analyst Pro (₹299/mo).',
                    'pro'
                  );
                  return;
                }
                onSaveSnapshot();
              }}
            >
              {!canSaveHistory && <Lock size={11} />}
              <BookmarkPlus size={12} /> Save snapshot
            </button>
          )}
        </div>
      </div>

      {/* Specialized Template KPIs if active */}
      {templateKpis.length > 0 && (
        <div className="ledger-strip" style={{ marginBottom: 16 }}>
          {templateKpis.map((kpi) => (
            <div key={kpi.label} className="ledger-cell">
              <div className="ledger-label">{kpi.label}</div>
              <div className="ledger-value" style={{ fontSize: 19 }}>{kpi.value}</div>
              <div className="ledger-sub">{kpi.sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Ledger Strip */}
      <div className="ledger-strip">
        <div className="ledger-cell">
          <div className="ledger-label">Rows</div>
          <div className="ledger-value">{profile.rowCount.toLocaleString()}</div>
          <div className="ledger-sub">
            {profile.quality.duplicateRowCount > 0
              ? `${profile.quality.duplicateRowCount} duplicate rows`
              : 'No duplicate rows'}
          </div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Columns</div>
          <div className="ledger-value">{profile.columnCount}</div>
          <div className="ledger-sub">
            {profile.numericColumns.length} numeric · {profile.categoricalColumns.length} categorical
          </div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Completeness</div>
          <div className="ledger-value">{profile.quality.completenessScore}%</div>
          <div className="ledger-sub">
            {profile.quality.highMissingColumns.length > 0
              ? `${profile.quality.highMissingColumns.length} sparse column(s)`
              : 'Populated cells'}
          </div>
        </div>
        <div className="ledger-cell">
          <div className="ledger-label">Signals</div>
          <div className="ledger-value">{profile.insights.length}</div>
          <div className="ledger-sub">
            {totalOutliers > 0 ? `${totalOutliers} flagged outliers` : 'Clean numeric spread'}
          </div>
        </div>
      </div>

      {/* Automated Insights */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Analytical notes</h2>
            <span className="panel-sub">
              Computed from distributions, correlations, period trends, and missingness
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigateTab('columns')}
          >
            Inspect all columns
          </button>
        </div>

        <div className="insights-list">
          {profile.insights.length === 0 ? (
            <div style={{ padding: 20 }} className="panel-sub">
              No standout anomalies, correlations, or skew patterns were detected in this sheet.
            </div>
          ) : (
            profile.insights.map((ins, i) => (
              <div key={ins.id} className="insight-row">
                <div className="insight-num">{String(i + 1).padStart(2, '0')}</div>
                <div>
                  <span className={`insight-tag tag-${ins.severity}`}>
                    {CATEGORY_LABEL[ins.category]}
                  </span>
                  <h3 className="insight-headline">{ins.headline}</h3>
                  <p className="insight-detail">{ins.detail}</p>
                </div>
                <div className="insight-aside">
                  {ins.metricValue && (
                    <>
                      <div className="insight-metric-val">{ins.metricValue}</div>
                      <div className="insight-metric-label">{ins.metricLabel}</div>
                    </>
                  )}
                  {ins.suggestedView && (
                    <button
                      type="button"
                      className="insight-link"
                      onClick={() => {
                        if (ins.suggestedView?.tab === 'columns') {
                          onNavigateTab('columns');
                        } else {
                          onNavigateChart({
                            chartType: ins.suggestedView?.chartType,
                            xCol: ins.suggestedView?.xCol,
                            yCol: ins.suggestedView?.yCol,
                          });
                        }
                      }}
                    >
                      View chart <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Primary Visuals */}
      <div className="two-col-grid">
        {profile.timeSeries ? (
          <div className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">{profile.timeSeries.metricColumn} over time</h3>
                <span className="panel-sub">
                  Aggregated by {profile.timeSeries.bucketLabel} ({profile.timeSeries.dateColumn})
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  onNavigateChart({
                    chartType: 'line',
                    xCol: profile.timeSeries!.dateColumn,
                    yCol: profile.timeSeries!.metricColumn,
                  })
                }
              >
                Customize
              </button>
            </div>
            <div style={{ padding: '14px 18px 18px' }}>
              <LineTrendChart
                points={profile.timeSeries.points.map((p) => ({
                  label: p.label,
                  value: p.value,
                }))}
                col={profile.columns.find((c) => c.name === profile.timeSeries!.metricColumn)}
              />
            </div>
          </div>
        ) : primaryCat && categoryBars.length > 0 ? (
          <div className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">
                  {primaryNum ? `${primaryNum.name} by ${primaryCat.name}` : `${primaryCat.name} counts`}
                </h3>
                <span className="panel-sub">Top categories</span>
              </div>
            </div>
            <div style={{ padding: '16px 18px' }}>
              <HorizontalBarChart data={categoryBars} col={primaryNum} />
            </div>
          </div>
        ) : null}

        {topCorr && scatterPoints.length >= 4 ? (
          <div className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">
                  {topCorr.colA} vs. {topCorr.colB}
                </h3>
                <span className="panel-sub">
                  r = {topCorr.r.toFixed(2)} ({topCorr.strength} {topCorr.direction})
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  onNavigateChart({
                    chartType: 'scatter',
                    xCol: topCorr.colA,
                    yCol: topCorr.colB,
                  })
                }
              >
                Explore
              </button>
            </div>
            <div style={{ padding: '14px 18px 14px' }}>
              <ScatterPlotChart
                points={scatterPoints}
                xLabel={topCorr.colA}
                yLabel={topCorr.colB}
                xCol={profile.columns.find((c) => c.name === topCorr.colA)}
                yCol={profile.columns.find((c) => c.name === topCorr.colB)}
              />
            </div>
          </div>
        ) : primaryNum?.numeric ? (
          <div className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">{primaryNum.name} distribution</h3>
                <span className="panel-sub">
                  Median {formatMetricValue(primaryNum.numeric.median, primaryNum)} · Mean{' '}
                  {formatMetricValue(primaryNum.numeric.mean, primaryNum)}
                </span>
              </div>
            </div>
            <div style={{ padding: '14px 18px 18px' }}>
              <HistogramChart bins={primaryNum.numeric.histogram} />
            </div>
          </div>
        ) : null}

        {/* Extra category breakdown if time series took slot 1 */}
        {profile.timeSeries && primaryCat && categoryBars.length > 0 && !topCorr ? (
          <div className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">
                  {primaryNum ? `${primaryNum.name} by ${primaryCat.name}` : `${primaryCat.name} breakdown`}
                </h3>
                <span className="panel-sub">Share across top {Math.min(8, categoryBars.length)} groups</span>
              </div>
            </div>
            <div style={{ padding: '16px 18px' }}>
              <HorizontalBarChart data={categoryBars} col={primaryNum} />
            </div>
          </div>
        ) : null}
      </div>

      {/* Linear Forecast Card (Business Plan) */}
      {forecast && (
        <div className="panel" style={{ marginTop: 20, padding: '14px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TrendingUp size={15} color="#1d4e6b" />
              <h3 className="panel-title">Linear Trend Projection: {forecast.metricColumn}</h3>
            </div>
            <span className="panel-sub">
              Least-squares linear projection ({forecast.trendDirection}) · Not generative AI
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            {forecast.points.map((pt) => (
              <div key={pt.periodLabel} style={{ padding: '10px 12px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6 }}>
                <div className="ledger-label">{pt.periodLabel}</div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 600 }}>
                  {formatMetricValue(pt.projectedValue, primaryNum)}
                </div>
                <div className="panel-sub mono" style={{ fontSize: 11 }}>
                  Band: {formatMetricValue(pt.lowerBound, primaryNum)} – {formatMetricValue(pt.upperBound, primaryNum)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Query Scratchpad */}
      <div className="query-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
          <h3 className="panel-title">Query this sheet</h3>
          <span className="panel-sub">
            Rule-based natural language parser (runs locally, zero external AI)
            {!canQuery && ' · Analyst Pro+'}
          </span>
        </div>

        <form
          className="query-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            executeQuery(queryText);
          }}
        >
          <input
            type="text"
            className="query-input"
            placeholder="e.g. average Revenue by Region, top 5 Product by Profit, Discount > 10"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
            <Search size={14} /> Run
          </button>
        </form>

        <div className="query-chips">
          {exampleQueries.map((q) => (
            <button
              key={q}
              type="button"
              className="query-chip"
              onClick={() => executeQuery(q)}
            >
              {q}
            </button>
          ))}
        </div>

        {queryResult && (
          <div className="query-result-box">
            {queryResult.formulaDescription && (
              <div className="formula-bar">{queryResult.formulaDescription}</div>
            )}
            <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>
              {queryResult.interpretation}
            </div>

            {queryResult.scalarValue && (
              <div>
                <div className="mono" style={{ fontSize: 28, fontWeight: 500 }}>
                  {queryResult.scalarValue}
                </div>
                {queryResult.scalarSubtext && (
                  <div className="panel-sub" style={{ marginTop: 4 }}>
                    {queryResult.scalarSubtext}
                  </div>
                )}
              </div>
            )}

            {queryResult.columns && queryResult.rows && queryResult.rows.length > 0 && (
              <div className="table-scroll" style={{ marginTop: 8, border: '1px solid var(--border)', borderRadius: 4 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      {queryResult.columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {queryResult.rows.map((r, idx) => (
                      <tr key={idx}>
                        {queryResult.columns!.map((c) => {
                          const val = r[c];
                          const isNum = typeof val === 'number';
                          return (
                            <td key={c} className={isNum ? 'num-cell' : undefined}>
                              {val === null ? '—' : isNum ? val.toLocaleString() : String(val)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
