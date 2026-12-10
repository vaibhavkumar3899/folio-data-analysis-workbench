import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Download,
  Edit3,
  Trash2,
} from 'lucide-react';
import type { AiChartSpec, AiDashboardSpec } from '../engine/aiTools';
import { triggerDownload } from '../engine/exportReport';
import {
  HistogramChart,
  HorizontalBarChart,
  LineTrendChart,
  ScatterPlotChart,
} from './Charts';

interface AiDashboardBuilderProps {
  dashboard: AiDashboardSpec;
  onSave?: (updated: AiDashboardSpec) => Promise<void> | void;
  compact?: boolean;
}

export const AiChartRenderer: React.FC<{ chart: AiChartSpec; height?: number }> = ({
  chart,
  height = 200,
}) => {
  if (chart.chartType === 'line' && chart.lineData) {
    return <LineTrendChart points={chart.lineData} height={height} />;
  }
  if (chart.chartType === 'bar' && chart.barData) {
    return <HorizontalBarChart data={chart.barData} maxBars={8} />;
  }
  if (chart.chartType === 'scatter' && chart.scatterData) {
    return (
      <ScatterPlotChart
        points={chart.scatterData}
        xLabel={chart.xCol || 'X'}
        yLabel={chart.yCol || 'Y'}
        height={height}
      />
    );
  }
  if (chart.chartType === 'histogram' && chart.histogramBins) {
    return <HistogramChart bins={chart.histogramBins} height={height} />;
  }
  return <div className="panel-sub">No chart points available.</div>;
};

export const AiDashboardBuilder: React.FC<AiDashboardBuilderProps> = ({
  dashboard,
  onSave,
  compact = false,
}) => {
  const [draft, setDraft] = useState<AiDashboardSpec>(dashboard);
  const [editingTitle, setEditingTitle] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraft(dashboard);
  }, [dashboard]);

  const moveChart = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= draft.charts.length) return;
    const copy = [...draft.charts];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setDraft({ ...draft, charts: copy });
  };

  const removeChart = (id: string) => {
    setDraft({ ...draft, charts: draft.charts.filter((c) => c.id !== id) });
  };

  const handleSave = async () => {
    if (!onSave || saving) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      await onSave(draft);
      setSavedNotice('Dashboard saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => {
    const lines = [
      `# ${draft.title}`,
      `Dataset: ${draft.datasetName}`,
      '',
      '## Key KPIs',
      ...draft.kpis.map((k) => `- **${k.label}:** ${k.value} (${k.sub})`),
      '',
      '## Charts',
      ...draft.charts.map((c) => `- ${c.title} (${c.chartType})`),
      '',
      '## Analytical Notes',
      ...draft.explanations.map((e) => `- ${e}`),
    ];
    triggerDownload(lines.join('\n'), `${draft.id}_dashboard.md`, 'text/markdown;charset=utf-8');
  };

  return (
    <div className="panel" style={{ marginTop: 12, padding: compact ? 12 : 16, background: 'var(--bg)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {editingTitle ? (
            <input
              type="text"
              className="text-control"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              onBlur={() => setEditingTitle(false)}
              autoFocus
            />
          ) : (
            <h4 className="panel-title" style={{ fontSize: 14 }}>
              {draft.title}
            </h4>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setEditingTitle((v) => !v)}
            title="Edit dashboard title"
          >
            <Edit3 size={12} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn btn-sm" onClick={handleExport}>
            <Download size={12} /> Export
          </button>
          {onSave && (
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleSave()}>
              <Bookmark size={12} /> {saving ? 'Saving…' : 'Save dashboard'}
            </button>
          )}
        </div>
      </div>

      {savedNotice && <div className="success-banner" style={{ marginBottom: 10 }}>{savedNotice}</div>}

      {/* KPIs */}
      <div className="ai-kpi-grid">
        {draft.kpis.map((kpi) => (
          <div key={kpi.id} className="panel" style={{ padding: '10px 12px' }}>
            <div className="ledger-label">{kpi.label}</div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 600 }}>{kpi.value}</div>
            <div className="panel-sub" style={{ fontSize: 11 }}>{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className={compact ? 'ai-charts-col' : 'two-col-grid'} style={{ marginTop: 12 }}>
        {draft.charts.map((chart, idx) => (
          <div key={chart.id} className="panel" style={{ padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{chart.title}</div>
                {chart.subtitle && <div className="panel-sub" style={{ fontSize: 11 }}>{chart.subtitle}</div>}
              </div>
              <div style={{ display: 'flex', gap: 2 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={idx === 0}
                  onClick={() => moveChart(idx, -1)}
                  aria-label="Move chart earlier"
                >
                  <ArrowLeft size={12} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={idx === draft.charts.length - 1}
                  onClick={() => moveChart(idx, 1)}
                  aria-label="Move chart later"
                >
                  <ArrowRight size={12} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => removeChart(chart.id)}
                  aria-label="Remove chart"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
            <AiChartRenderer chart={chart} height={compact ? 175 : 210} />
          </div>
        ))}
      </div>

      {draft.explanations.length > 0 && (
        <div className="panel" style={{ marginTop: 12, padding: '10px 12px' }}>
          <div className="section-label" style={{ marginBottom: 4 }}>Analytical Explanations</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            {draft.explanations.map((exp) => (
              <li key={exp}>{exp}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
