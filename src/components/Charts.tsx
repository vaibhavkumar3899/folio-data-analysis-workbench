import React, { useEffect, useRef, useState } from 'react';
import { formatMetricValue } from '../engine/formatters';
import type { ColumnProfile, CorrelationPair, HistogramBin } from '../engine/types';

function useContainerWidth(defaultWidth = 520): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = el.clientWidth;
      if (next > 0) setWidth(next);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return [ref, width];
}

function niceTicks(minVal: number, maxVal: number, count = 4): number[] {
  if (minVal === maxVal) return [minVal];
  const range = maxVal - minVal;
  const rawStep = range / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const stepNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = stepNorm * mag;
  const start = Math.floor(minVal / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= maxVal + step * 0.5; v += step) {
    ticks.push(Number(v.toPrecision(10)));
    if (ticks.length > 10) break;
  }
  return ticks;
}

function formatCompactAxis(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(1);
}

/* -------------------------------------------------------------------------- */
/* Line / Trend Chart                                                         */
/* -------------------------------------------------------------------------- */
export interface LinePoint {
  label: string;
  value: number;
  subLabel?: string;
}

export const LineTrendChart: React.FC<{
  points: LinePoint[];
  col?: ColumnProfile;
  height?: number;
}> = ({ points, col, height = 240 }) => {
  const [ref, width] = useContainerWidth(540);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return <div className="panel-sub" style={{ padding: 24 }}>No time-series points available.</div>;
  }

  const pad = { top: 18, right: 18, bottom: 34, left: 54 };
  const plotW = Math.max(120, width - pad.left - pad.right);
  const plotH = Math.max(100, height - pad.top - pad.bottom);

  const vals = points.map((p) => p.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const minVal = rawMin > 0 ? 0 : rawMin;
  const maxVal = rawMax === minVal ? minVal + 1 : rawMax * 1.05;
  const ticks = niceTicks(minVal, maxVal, 4);
  const tickMin = Math.min(minVal, ticks[0]);
  const tickMax = Math.max(maxVal, ticks[ticks.length - 1]);

  const getX = (i: number) =>
    points.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (points.length - 1)) * plotW;
  const getY = (v: number) =>
    pad.top + plotH - ((v - tickMin) / (tickMax - tickMin || 1)) * plotH;

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(p.value).toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L ${getX(points.length - 1).toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${getX(0).toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

  const xLabelStep = Math.max(1, Math.ceil(points.length / 6));
  const hovered = hoverIdx !== null ? points[hoverIdx] : null;

  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={width} height={height} style={{ display: 'block', overflow: 'visible' }}>
        {ticks.map((t, idx) => {
          const y = getY(t);
          return (
            <g key={idx}>
              <line
                x1={pad.left}
                x2={pad.left + plotW}
                y1={y}
                y2={y}
                stroke="#e8e5dd"
                strokeDasharray={idx === 0 ? undefined : '3 3'}
              />
              <text
                x={pad.left - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize={11}
                fill="#7f7b72"
                fontFamily="IBM Plex Mono, monospace"
              >
                {formatCompactAxis(t)}
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="rgba(29, 78, 107, 0.08)" />
        <path d={linePath} fill="none" stroke="#1d4e6b" strokeWidth={2} strokeLinejoin="round" />

        {points.map((p, i) => {
          const x = getX(i);
          const y = getY(p.value);
          const isHover = hoverIdx === i;
          return (
            <g key={i}>
              {i % xLabelStep === 0 || i === points.length - 1 ? (
                <text
                  x={x}
                  y={pad.top + plotH + 18}
                  textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
                  fontSize={11}
                  fill="#7f7b72"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {p.label.length > 10 ? p.label.slice(0, 10) : p.label}
                </text>
              ) : null}
              {isHover && (
                <line
                  x1={x}
                  x2={x}
                  y1={pad.top}
                  y2={pad.top + plotH}
                  stroke="#b4afa3"
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={x}
                cy={y}
                r={isHover ? 4.5 : points.length <= 24 ? 2.5 : 0}
                fill={isHover ? '#1d4e6b' : '#ffffff'}
                stroke="#1d4e6b"
                strokeWidth={1.75}
              />
              <rect
                x={x - plotW / Math.max(2, points.length * 2)}
                y={pad.top}
                width={plotW / Math.max(1, points.length)}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            </g>
          );
        })}
      </svg>

      {hovered && hoverIdx !== null && (
        <div
          style={{
            position: 'absolute',
            top: 6,
            right: 12,
            background: '#171715',
            color: '#ffffff',
            padding: '5px 10px',
            borderRadius: 4,
            fontSize: 12,
            pointerEvents: 'none',
          }}
        >
          <span style={{ opacity: 0.75, marginRight: 8 }}>{hovered.label}</span>
          <span className="mono">{formatMetricValue(hovered.value, col)}</span>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Horizontal Category Bar Chart                                              */
/* -------------------------------------------------------------------------- */
export interface BarDatum {
  label: string;
  value: number;
  count?: number;
}

export const HorizontalBarChart: React.FC<{
  data: BarDatum[];
  col?: ColumnProfile;
  maxBars?: number;
}> = ({ data, col, maxBars = 8 }) => {
  const slice = data.slice(0, maxBars);
  if (slice.length === 0) {
    return <div className="panel-sub" style={{ padding: 20 }}>No grouped values available.</div>;
  }

  const maxVal = Math.max(...slice.map((d) => Math.abs(d.value)), 1);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {slice.map((item, idx) => {
        const pct = Math.max(2, (Math.abs(item.value) / maxVal) * 100);
        return (
          <div key={`${item.label}-${idx}`} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 86px', alignItems: 'center', gap: 12 }}>
            <div
              title={item.label}
              style={{
                fontSize: 12,
                color: 'var(--ink-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {item.label}
            </div>
            <div style={{ height: 18, background: 'var(--surface-subtle)', borderRadius: 3, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  background: idx === 0 ? '#1d4e6b' : '#537b94',
                  borderRadius: 3,
                  transition: 'width 0.25s ease',
                }}
              />
            </div>
            <div className="mono" style={{ fontSize: 12, textAlign: 'right', color: 'var(--ink)' }}>
              {formatMetricValue(item.value, col)}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Histogram Distribution Chart                                               */
/* -------------------------------------------------------------------------- */
export const HistogramChart: React.FC<{
  bins: HistogramBin[];
  height?: number;
}> = ({ bins, height = 210 }) => {
  const [ref, width] = useContainerWidth(480);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (bins.length === 0) return null;

  const pad = { top: 18, right: 14, bottom: 34, left: 40 };
  const plotW = Math.max(120, width - pad.left - pad.right);
  const plotH = Math.max(90, height - pad.top - pad.bottom);
  const maxCount = Math.max(...bins.map((b) => b.count), 1);
  const barW = plotW / bins.length;
  const hovered = hoverIdx !== null ? bins[hoverIdx] : null;

  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={width} height={height} style={{ display: 'block' }}>
        <line
          x1={pad.left}
          x2={pad.left + plotW}
          y1={pad.top + plotH}
          y2={pad.top + plotH}
          stroke="#d8d4ca"
        />
        <text
          x={pad.left - 6}
          y={pad.top + 8}
          textAnchor="end"
          fontSize={11}
          fill="#7f7b72"
          fontFamily="IBM Plex Mono, monospace"
        >
          {maxCount}
        </text>
        <text
          x={pad.left - 6}
          y={pad.top + plotH}
          textAnchor="end"
          fontSize={11}
          fill="#7f7b72"
          fontFamily="IBM Plex Mono, monospace"
        >
          0
        </text>

        {bins.map((bin, i) => {
          const h = (bin.count / maxCount) * plotH;
          const x = pad.left + i * barW + 2;
          const y = pad.top + plotH - h;
          const isHover = hoverIdx === i;
          return (
            <g
              key={i}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <rect
                x={x}
                y={y}
                width={Math.max(4, barW - 4)}
                height={Math.max(1, h)}
                rx={2}
                fill={isHover ? '#1d4e6b' : '#4a7791'}
              />
              {(i === 0 || i === bins.length - 1 || i === Math.floor(bins.length / 2)) && (
                <text
                  x={x + (barW - 4) / 2}
                  y={pad.top + plotH + 18}
                  textAnchor="middle"
                  fontSize={10.5}
                  fill="#7f7b72"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {bin.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered && (
        <div
          style={{
            position: 'absolute',
            top: 4,
            right: 10,
            background: '#171715',
            color: '#ffffff',
            padding: '4px 9px',
            borderRadius: 4,
            fontSize: 12,
            pointerEvents: 'none',
          }}
        >
          <span className="mono">{hovered.label}</span>
          <span style={{ marginLeft: 8, opacity: 0.85 }}>{hovered.count} rows</span>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Scatter Plot with Least-Squares Trend Line                                 */
/* -------------------------------------------------------------------------- */
export interface ScatterPoint {
  x: number;
  y: number;
  label?: string;
}

export const ScatterPlotChart: React.FC<{
  points: ScatterPoint[];
  xLabel: string;
  yLabel: string;
  xCol?: ColumnProfile;
  yCol?: ColumnProfile;
  height?: number;
}> = ({ points, xLabel, yLabel, xCol, yCol, height = 250 }) => {
  const [ref, width] = useContainerWidth(520);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return <div className="panel-sub" style={{ padding: 20 }}>No paired numeric rows available.</div>;
  }

  const sample = points.slice(0, 500);
  const pad = { top: 18, right: 20, bottom: 38, left: 56 };
  const plotW = Math.max(120, width - pad.left - pad.right);
  const plotH = Math.max(100, height - pad.top - pad.bottom);

  const xs = sample.map((p) => p.x);
  const ys = sample.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;

  const px = (v: number) => pad.left + ((v - minX) / spanX) * plotW;
  const py = (v: number) => pad.top + plotH - ((v - minY) / spanY) * plotH;

  // Compute linear regression line
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < sample.length; i++) {
    num += (sample[i].x - meanX) * (sample[i].y - meanY);
    den += (sample[i].x - meanX) ** 2;
  }
  const slope = den > 0 ? num / den : 0;
  const intercept = meanY - slope * meanX;
  const yStart = Math.max(minY, Math.min(maxY, slope * minX + intercept));
  const yEnd = Math.max(minY, Math.min(maxY, slope * maxX + intercept));

  const xTicks = niceTicks(minX, maxX, 4);
  const yTicks = niceTicks(minY, maxY, 4);
  const hovered = hoverIdx !== null ? sample[hoverIdx] : null;

  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={width} height={height} style={{ display: 'block', overflow: 'visible' }}>
        {yTicks.map((t, i) => {
          const y = py(t);
          if (y < pad.top - 5 || y > pad.top + plotH + 5) return null;
          return (
            <g key={`y-${i}`}>
              <line x1={pad.left} x2={pad.left + plotW} y1={y} y2={y} stroke="#ece9e1" />
              <text
                x={pad.left - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize={10.5}
                fill="#7f7b72"
                fontFamily="IBM Plex Mono, monospace"
              >
                {formatCompactAxis(t)}
              </text>
            </g>
          );
        })}

        {xTicks.map((t, i) => {
          const x = px(t);
          if (x < pad.left - 5 || x > pad.left + plotW + 5) return null;
          return (
            <text
              key={`x-${i}`}
              x={x}
              y={pad.top + plotH + 16}
              textAnchor="middle"
              fontSize={10.5}
              fill="#7f7b72"
              fontFamily="IBM Plex Mono, monospace"
            >
              {formatCompactAxis(t)}
            </text>
          );
        })}

        <line
          x1={px(minX)}
          y1={py(yStart)}
          x2={px(maxX)}
          y2={py(yEnd)}
          stroke="#a1540a"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          opacity={0.75}
        />

        {sample.map((pt, i) => (
          <circle
            key={i}
            cx={px(pt.x)}
            cy={py(pt.y)}
            r={hoverIdx === i ? 5.5 : 3.5}
            fill={hoverIdx === i ? '#a1540a' : 'rgba(29, 78, 107, 0.72)'}
            stroke="#ffffff"
            strokeWidth={0.8}
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
          />
        ))}

        <text
          x={pad.left + plotW / 2}
          y={height - 4}
          textAnchor="middle"
          fontSize={11}
          fill="#535049"
        >
          {xLabel}
        </text>
      </svg>

      {hovered && (
        <div
          style={{
            position: 'absolute',
            top: 4,
            right: 10,
            background: '#171715',
            color: '#ffffff',
            padding: '5px 10px',
            borderRadius: 4,
            fontSize: 12,
            pointerEvents: 'none',
          }}
        >
          {hovered.label ? <div style={{ opacity: 0.75, marginBottom: 2 }}>{hovered.label}</div> : null}
          <div className="mono">
            {xLabel}: {formatMetricValue(hovered.x, xCol)} · {yLabel}: {formatMetricValue(hovered.y, yCol)}
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Correlation Matrix Heatmap                                                 */
/* -------------------------------------------------------------------------- */
export const CorrelationMatrix: React.FC<{
  columns: string[];
  pairs: CorrelationPair[];
  onSelectPair?: (colA: string, colB: string) => void;
}> = ({ columns, pairs, onSelectPair }) => {
  const limited = columns.slice(0, 8);
  const lookup = new Map<string, number>();
  for (const p of pairs) {
    lookup.set(`${p.colA}|${p.colB}`, p.r);
    lookup.set(`${p.colB}|${p.colA}`, p.r);
  }

  if (limited.length < 2) {
    return <div className="panel-sub" style={{ padding: 20 }}>Need at least 2 numeric columns to compute a correlation matrix.</div>;
  }

  return (
    <div className="table-scroll">
      <table className="data-table" style={{ fontSize: 12 }}>
        <thead>
          <tr>
            <th>Column</th>
            {limited.map((c) => (
              <th key={c} style={{ textAlign: 'right' }}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {limited.map((rowCol) => (
            <tr key={rowCol}>
              <td style={{ fontWeight: 500 }}>{rowCol}</td>
              {limited.map((colCol) => {
                const isDiag = rowCol === colCol;
                const r = isDiag ? 1 : (lookup.get(`${rowCol}|${colCol}`) ?? 0);
                const alpha = Math.min(0.32, Math.abs(r) * 0.34);
                const bg = isDiag
                  ? 'var(--surface-subtle)'
                  : r >= 0
                    ? `rgba(29, 78, 107, ${alpha.toFixed(2)})`
                    : `rgba(168, 36, 36, ${alpha.toFixed(2)})`;
                return (
                  <td
                    key={colCol}
                    className="num-cell"
                    onClick={() => !isDiag && onSelectPair?.(rowCol, colCol)}
                    style={{
                      background: bg,
                      cursor: isDiag || !onSelectPair ? 'default' : 'pointer',
                      fontWeight: Math.abs(r) >= 0.6 && !isDiag ? 600 : 400,
                    }}
                    title={isDiag ? rowCol : `${rowCol} vs ${colCol}: r = ${r.toFixed(3)} (click to plot)`}
                  >
                    {r.toFixed(2)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
