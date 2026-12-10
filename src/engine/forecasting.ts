import type { TimeSeriesSummary } from './types';

export interface ForecastPoint {
  periodLabel: string;
  projectedValue: number;
  lowerBound: number;
  upperBound: number;
}

export interface ForecastSummary {
  metricColumn: string;
  dateColumn: string;
  slopePerPeriod: number;
  trendDirection: 'upward' | 'downward' | 'flat';
  projectedTotalNext3: number;
  points: ForecastPoint[];
}

export function computeLinearForecast(
  ts: TimeSeriesSummary | null,
  horizon = 3
): ForecastSummary | null {
  if (!ts || ts.points.length < 3) return null;

  const n = ts.points.length;
  const meanX = (n - 1) / 2;
  const meanY = ts.points.reduce((acc, p) => acc + p.value, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - meanX;
    num += dx * (ts.points[i].value - meanY);
    den += dx * dx;
  }

  const slope = den > 0 ? num / den : 0;
  const intercept = meanY - slope * meanX;

  let sqErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = slope * i + intercept;
    sqErr += (ts.points[i].value - pred) ** 2;
  }
  const rmse = Math.sqrt(sqErr / Math.max(1, n - 2));

  const points: ForecastPoint[] = [];
  for (let h = 1; h <= horizon; h++) {
    const idx = n - 1 + h;
    const raw = slope * idx + intercept;
    const margin = 1.28 * rmse * Math.sqrt(1 + h / n);
    points.push({
      periodLabel: `Next +${h} (${ts.bucketLabel})`,
      projectedValue: raw,
      lowerBound: raw - margin,
      upperBound: raw + margin,
    });
  }

  return {
    metricColumn: ts.metricColumn,
    dateColumn: ts.dateColumn,
    slopePerPeriod: slope,
    trendDirection: ts.slopeDirection,
    projectedTotalNext3: points.reduce((s, p) => s + p.projectedValue, 0),
    points,
  };
}
