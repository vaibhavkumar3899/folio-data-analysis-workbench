import React, { useMemo } from 'react';
import { formatCellDisplay, formatMetricValue } from '../engine/formatters';
import { tryParseDate, tryParseNumeric } from '../engine/profiler';
import type { AggregationType, DatasetProfile, ParsedSheet } from '../engine/types';
import {
  CorrelationMatrix,
  HistogramChart,
  HorizontalBarChart,
  LineTrendChart,
  ScatterPlotChart,
} from './Charts';

export type ExploreChartType = 'bar' | 'line' | 'scatter' | 'histogram' | 'matrix';

export interface ExploreState {
  chartType: ExploreChartType;
  xCol: string;
  yCol: string;
  agg: AggregationType;
}

interface ExploreViewProps {
  sheet: ParsedSheet;
  profile: DatasetProfile;
  state: ExploreState;
  onChange: (next: ExploreState) => void;
}

function aggregate(values: number[], agg: AggregationType): number {
  if (values.length === 0) return 0;
  if (agg === 'count') return values.length;
  if (agg === 'sum') return values.reduce((a, b) => a + b, 0);
  if (agg === 'mean') return values.reduce((a, b) => a + b, 0) / values.length;
  if (agg === 'min') return Math.min(...values);
  if (agg === 'max') return Math.max(...values);
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export const ExploreView: React.FC<ExploreViewProps> = ({
  sheet,
  profile,
  state,
  onChange,
}) => {
  const { chartType, xCol, yCol, agg } = state;

  const xProfile = profile.columns.find((c) => c.name === xCol);
  const yProfile = profile.columns.find((c) => c.name === yCol);

  const barData = useMemo(() => {
    if (chartType !== 'bar' || !xCol) return [];
    const groups = new Map<string, number[]>();
    const counts = new Map<string, number>();

    for (const row of sheet.rows) {
      const rawX = row[xCol];
      if (rawX === null || rawX === undefined) continue;
      const key = formatCellDisplay(rawX);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (yCol && agg !== 'count') {
        const n = tryParseNumeric(row[yCol]);
        if (n) {
          const arr = groups.get(key) ?? [];
          arr.push(n.value);
          groups.set(key, arr);
        }
      }
    }

    return Array.from(counts.entries())
      .map(([label, count]) => ({
        label,
        value: agg === 'count' || !yCol ? count : aggregate(groups.get(label) ?? [], agg),
        count,
      }))
      .sort((a, b) => b.value - a.value);
  }, [chartType, xCol, yCol, agg, sheet]);

  const lineData = useMemo(() => {
    if (chartType !== 'line' || !xCol || !yCol) return [];
    const buckets = new Map<string, { sortVal: number; vals: number[] }>();

    for (let i = 0; i < sheet.rows.length; i++) {
      const row = sheet.rows[i];
      const rawX = row[xCol];
      const numY = tryParseNumeric(row[yCol]);
      if (rawX === null || rawX === undefined || !numY) continue;

      const d = tryParseDate(rawX);
      let label: string;
      let sortVal: number;
      if (d) {
        label = d.toISOString().slice(0, 10);
        sortVal = d.getTime();
      } else {
        label = formatCellDisplay(rawX);
        const asNum = tryParseNumeric(rawX);
        sortVal = asNum ? asNum.value : i;
      }

      const existing = buckets.get(label);
      if (existing) {
        existing.vals.push(numY.value);
      } else {
        buckets.set(label, { sortVal, vals: [numY.value] });
      }
    }

    return Array.from(buckets.entries())
      .sort((a, b) => a[1].sortVal - b[1].sortVal)
      .map(([label, b]) => ({
        label,
        value: aggregate(b.vals, agg),
      }));
  }, [chartType, xCol, yCol, agg, sheet]);

  const scatterData = useMemo(() => {
    if (chartType !== 'scatter' || !xCol || !yCol) return [];
    const labelCol = profile.categoricalColumns[0];
    const pts: { x: number; y: number; label?: string }[] = [];
    for (const row of sheet.rows) {
      const x = tryParseNumeric(row[xCol])?.value;
      const y = tryParseNumeric(row[yCol])?.value;
      if (x !== undefined && y !== undefined) {
        pts.push({
          x,
          y,
          label: labelCol && row[labelCol] ? formatCellDisplay(row[labelCol]) : undefined,
        });
      }
    }
    return pts;
  }, [chartType, xCol, yCol, sheet, profile.categoricalColumns]);

  const numCols = profile.numericColumns;
  const allCols = profile.columns.map((c) => c.name);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Controls Bar */}
      <div className="panel" style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
          <div>
            <div className="ledger-label">Chart type</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {(
                [
                  ['bar', 'Bar'],
                  ['line', 'Line'],
                  ['scatter', 'Scatter'],
                  ['histogram', 'Distribution'],
                  ['matrix', 'Correlations'],
                ] as [ExploreChartType, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  className={`btn btn-sm ${chartType === t ? 'btn-primary' : ''}`}
                  onClick={() => {
                    let nextX = xCol;
                    let nextY = yCol;
                    if (t === 'scatter' || t === 'histogram') {
                      if (!numCols.includes(nextX)) nextX = numCols[0] ?? allCols[0] ?? '';
                      if (t === 'scatter' && (!numCols.includes(nextY) || nextY === nextX)) {
                        nextY = numCols.find((c) => c !== nextX) ?? numCols[0] ?? '';
                      }
                    } else if (t === 'line') {
                      nextX = profile.dateColumns[0] ?? allCols[0] ?? '';
                      if (!numCols.includes(nextY)) nextY = numCols[0] ?? '';
                    }
                    onChange({ ...state, chartType: t, xCol: nextX, yCol: nextY });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {chartType !== 'matrix' && (
            <div>
              <div className="ledger-label">
                {chartType === 'histogram' ? 'Numeric column' : 'X-Axis / Group'}
              </div>
              <select
                className="select-control"
                value={xCol}
                onChange={(e) => onChange({ ...state, xCol: e.target.value })}
              >
                {(chartType === 'scatter' || chartType === 'histogram' ? numCols : allCols).map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  )
                )}
              </select>
            </div>
          )}

          {(chartType === 'bar' || chartType === 'line' || chartType === 'scatter') && (
            <div>
              <div className="ledger-label">Y-Axis / Metric</div>
              <select
                className="select-control"
                value={yCol}
                onChange={(e) => onChange({ ...state, yCol: e.target.value })}
              >
                {numCols.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(chartType === 'bar' || chartType === 'line') && (
            <div>
              <div className="ledger-label">Aggregation</div>
              <select
                className="select-control"
                value={agg}
                onChange={(e) => onChange({ ...state, agg: e.target.value as AggregationType })}
              >
                <option value="sum">Sum</option>
                <option value="mean">Average</option>
                <option value="median">Median</option>
                <option value="count">Row count</option>
                <option value="min">Minimum</option>
                <option value="max">Maximum</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Main Chart Canvas */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              {chartType === 'bar' && `${agg === 'count' ? 'Row count' : `${agg.toUpperCase()}(${yCol})`} by ${xCol}`}
              {chartType === 'line' && `${yCol} across ${xCol}`}
              {chartType === 'scatter' && `${xCol} vs. ${yCol}`}
              {chartType === 'histogram' && `${xCol} distribution`}
              {chartType === 'matrix' && 'Numeric correlation matrix'}
            </h2>
            <span className="panel-sub">
              {chartType === 'bar' && `Showing top ${Math.min(14, barData.length)} of ${barData.length} groups`}
              {chartType === 'line' && `${lineData.length} ordered points`}
              {chartType === 'scatter' && `${scatterData.length} paired records with least-squares trend line`}
              {chartType === 'histogram' &&
                xProfile?.numeric &&
                `Mean ${formatMetricValue(xProfile.numeric.mean, xProfile)} · Median ${formatMetricValue(xProfile.numeric.median, xProfile)} · Std dev ${formatMetricValue(xProfile.numeric.stdDev, xProfile)}`}
              {chartType === 'matrix' && 'Click any off-diagonal cell to inspect the scatter plot'}
            </span>
          </div>
        </div>

        <div style={{ padding: '20px 22px' }}>
          {chartType === 'bar' && (
            <HorizontalBarChart
              data={barData}
              col={agg === 'count' ? undefined : yProfile}
              maxBars={14}
            />
          )}

          {chartType === 'line' && (
            <LineTrendChart
              points={lineData}
              col={yProfile}
              height={320}
            />
          )}

          {chartType === 'scatter' && (
            <ScatterPlotChart
              points={scatterData}
              xLabel={xCol}
              yLabel={yCol}
              xCol={xProfile}
              yCol={yProfile}
              height={320}
            />
          )}

          {chartType === 'histogram' && xProfile?.numeric && (
            <HistogramChart bins={xProfile.numeric.histogram} height={290} />
          )}

          {chartType === 'histogram' && !xProfile?.numeric && (
            <div className="panel-sub">Select a numeric column to inspect its histogram.</div>
          )}

          {chartType === 'matrix' && (
            <CorrelationMatrix
              columns={numCols}
              pairs={profile.correlations}
              onSelectPair={(a, b) =>
                onChange({ ...state, chartType: 'scatter', xCol: a, yCol: b })
              }
            />
          )}
        </div>
      </div>
    </div>
  );
};
