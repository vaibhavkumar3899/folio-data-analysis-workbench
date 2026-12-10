import { tryParseNumeric } from './profiler';
import type { DatasetProfile, ParsedSheet, TimeSeriesSummary } from './types';

export interface PredictiveForecastPoint {
  periodLabel: string;
  projectedValue: number;
  lowerBound: number;
  upperBound: number;
}

export interface PredictiveModelMetrics {
  rSquared: number;
  mae: number;
  rmse: number;
  mapePct: number | null;
  sampleSize: number;
}

export interface PredictiveForecastResult {
  suitable: boolean;
  reason?: string;
  method: string;
  metricColumn: string;
  dateColumn: string;
  slopePerPeriod: number;
  trendDirection: 'upward' | 'downward' | 'flat';
  projectedTotal: number;
  metrics?: PredictiveModelMetrics;
  assumptions: string[];
  points: PredictiveForecastPoint[];
}

export interface RegressionAnalysisResult {
  suitable: boolean;
  reason?: string;
  xColumn: string;
  yColumn: string;
  slope: number;
  intercept: number;
  pearsonR: number;
  rSquared: number;
  rmse: number;
  sampleSize: number;
  equation: string;
}

export function runPredictiveForecast(
  ts: TimeSeriesSummary | null,
  horizon = 3
): PredictiveForecastResult {
  if (!ts) {
    return {
      suitable: false,
      reason: 'No valid date + numeric time-series column pair was detected in this dataset.',
      method: 'OLS Linear Trend + Exponential Smoothing Blend',
      metricColumn: '',
      dateColumn: '',
      slopePerPeriod: 0,
      trendDirection: 'flat',
      projectedTotal: 0,
      assumptions: [],
      points: [],
    };
  }

  if (ts.points.length < 4) {
    return {
      suitable: false,
      reason: `At least 4 ordered time periods are required to evaluate a reliable forecast (found ${ts.points.length}). Refusing to fabricate predictions.`,
      method: 'OLS Linear Trend + Exponential Smoothing Blend',
      metricColumn: ts.metricColumn,
      dateColumn: ts.dateColumn,
      slopePerPeriod: 0,
      trendDirection: ts.slopeDirection,
      projectedTotal: 0,
      assumptions: [],
      points: [],
    };
  }

  const safeHorizon = Math.max(1, Math.min(12, Math.round(horizon)));
  const y = ts.points.map((p) => p.value);
  const n = y.length;
  const meanX = (n - 1) / 2;
  const meanY = y.reduce((a, b) => a + b, 0) / n;

  const variance = y.reduce((acc, v) => acc + (v - meanY) ** 2, 0);
  if (variance === 0) {
    return {
      suitable: false,
      reason: `All ${n} periods in ${ts.metricColumn} have identical values (${meanY}); variance is zero.`,
      method: 'OLS Linear Trend',
      metricColumn: ts.metricColumn,
      dateColumn: ts.dateColumn,
      slopePerPeriod: 0,
      trendDirection: 'flat',
      projectedTotal: 0,
      assumptions: [],
      points: [],
    };
  }

  // Fit OLS linear regression y = slope * t + intercept
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - meanX;
    num += dx * (y[i] - meanY);
    den += dx * dx;
  }
  const slope = den > 0 ? num / den : 0;
  const intercept = meanY - slope * meanX;

  // Exponential smoothing (Holt-style level check, alpha=0.35)
  let smoothed = y[0];
  const alpha = 0.35;
  for (let i = 1; i < n; i++) {
    smoothed = alpha * y[i] + (1 - alpha) * smoothed;
  }

  // Evaluate in-sample metrics
  let ssRes = 0;
  let absErr = 0;
  let apeSum = 0;
  let apeCount = 0;
  for (let i = 0; i < n; i++) {
    const pred = slope * i + intercept;
    const err = y[i] - pred;
    ssRes += err * err;
    absErr += Math.abs(err);
    if (Math.abs(y[i]) > 1e-9) {
      apeSum += Math.abs(err / y[i]);
      apeCount++;
    }
  }

  const rSquared = Math.max(0, Math.min(1, 1 - ssRes / variance));
  const rmse = Math.sqrt(ssRes / Math.max(1, n - 2));
  const mae = absErr / n;
  const mapePct = apeCount > 0 ? Number(((apeSum / apeCount) * 100).toFixed(1)) : null;

  const points: PredictiveForecastPoint[] = [];
  for (let h = 1; h <= safeHorizon; h++) {
    const idx = n - 1 + h;
    const olsVal = slope * idx + intercept;
    // Blend OLS trend with damped recent level for stability on noisy series
    const weight = Math.max(0.55, rSquared);
    const projectedValue = weight * olsVal + (1 - weight) * (smoothed + slope * h * 0.5);
    // 95% approximate prediction band widening with forecast horizon
    const margin = 1.96 * rmse * Math.sqrt(1 + 1 / n + ((idx - meanX) ** 2) / (den || 1));
    points.push({
      periodLabel: `Period +${h} (${ts.bucketLabel})`,
      projectedValue,
      lowerBound: projectedValue - margin,
      upperBound: projectedValue + margin,
    });
  }

  return {
    suitable: true,
    method: 'OLS Linear Trend + Damped Exponential Level Blend',
    metricColumn: ts.metricColumn,
    dateColumn: ts.dateColumn,
    slopePerPeriod: slope,
    trendDirection: ts.slopeDirection,
    projectedTotal: points.reduce((s, p) => s + p.projectedValue, 0),
    metrics: {
      rSquared: Number(rSquared.toFixed(3)),
      mae: Number(mae.toFixed(2)),
      rmse: Number(rmse.toFixed(2)),
      mapePct,
      sampleSize: n,
    },
    assumptions: [
      `Evaluated across ${n} historical ${ts.bucketLabel} buckets (${ts.dateColumn}).`,
      'Assumes historical linear trajectory continues without sudden external shocks or structural breaks.',
      `95% uncertainty bands widen with horizon distance based on historical RMSE (${rmse.toFixed(2)}).`,
    ],
    points,
  };
}

export function runRegressionAnalysis(
  sheet: ParsedSheet,
  xColumn: string,
  yColumn: string
): RegressionAnalysisResult {
  const pairs: { x: number; y: number }[] = [];
  for (const row of sheet.rows) {
    const x = tryParseNumeric(row[xColumn])?.value;
    const y = tryParseNumeric(row[yColumn])?.value;
    if (x !== undefined && y !== undefined) {
      pairs.push({ x, y });
    }
  }

  if (pairs.length < 5) {
    return {
      suitable: false,
      reason: `Need at least 5 paired numeric observations between "${xColumn}" and "${yColumn}" (found ${pairs.length}).`,
      xColumn,
      yColumn,
      slope: 0,
      intercept: 0,
      pearsonR: 0,
      rSquared: 0,
      rmse: 0,
      sampleSize: pairs.length,
      equation: '',
    };
  }

  const n = pairs.length;
  const meanX = pairs.reduce((s, p) => s + p.x, 0) / n;
  const meanY = pairs.reduce((s, p) => s + p.y, 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const p of pairs) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  if (denX === 0 || denY === 0) {
    return {
      suitable: false,
      reason: 'Zero variance detected in predictor or target column.',
      xColumn,
      yColumn,
      slope: 0,
      intercept: 0,
      pearsonR: 0,
      rSquared: 0,
      rmse: 0,
      sampleSize: n,
      equation: '',
    };
  }

  const slope = num / denX;
  const intercept = meanY - slope * meanX;
  const pearsonR = Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
  const rSquared = pearsonR * pearsonR;

  let ssErr = 0;
  for (const p of pairs) {
    const err = p.y - (slope * p.x + intercept);
    ssErr += err * err;
  }
  const rmse = Math.sqrt(ssErr / Math.max(1, n - 2));

  return {
    suitable: true,
    xColumn,
    yColumn,
    slope: Number(slope.toFixed(4)),
    intercept: Number(intercept.toFixed(4)),
    pearsonR: Number(pearsonR.toFixed(4)),
    rSquared: Number(rSquared.toFixed(4)),
    rmse: Number(rmse.toFixed(2)),
    sampleSize: n,
    equation: `${yColumn} = ${slope.toFixed(3)} * ${xColumn} ${intercept >= 0 ? '+' : '-'} ${Math.abs(intercept).toFixed(2)}`,
  };
}

export function detectStatisticalAnomalies(profile: DatasetProfile) {
  const anomalies: {
    column: string;
    outlierCount: number;
    topExamples: { rowNumber: number; value: number; zScore: number; direction: 'high' | 'low' }[];
  }[] = [];

  for (const col of profile.columns) {
    if (!col.numeric || col.numeric.outliers.length === 0) continue;
    anomalies.push({
      column: col.name,
      outlierCount: col.numeric.outliers.length,
      topExamples: col.numeric.outliers.slice(0, 5).map((o) => ({
        rowNumber: o.rowIndex + 1,
        value: o.value,
        zScore: Number(o.zScore.toFixed(2)),
        direction: o.direction,
      })),
    });
  }

  return anomalies;
}
