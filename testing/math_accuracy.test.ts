import { describe, expect, it } from 'vitest';
import { applyAutoCleaning } from '../src/engine/cleaning';
import { computeLinearForecast } from '../src/engine/forecasting';
import { parseRawText } from '../src/engine/parser';
import {
  detectStatisticalAnomalies,
  runPredictiveForecast,
  runRegressionAnalysis,
} from '../src/engine/predictive';
import { profileDataset, tryParseDate, tryParseNumeric } from '../src/engine/profiler';
import { runNaturalQuery } from '../src/engine/query';
import { buildTemplateKpis } from '../src/engine/templates';

/**
 * Independent reference statistical implementation (NumPy / SciPy R-7 quantile + Bessel sample variance)
 * used as a golden oracle against Folio's profiler & predictive engines.
 */
function refStats(nums: number[]) {
  const sorted = [...nums].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = nums.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const r7 = (q: number) => {
    const pos = (n - 1) * q;
    const lo = Math.floor(pos);
    const frac = pos - lo;
    return sorted[lo + 1] !== undefined ? sorted[lo] + frac * (sorted[lo + 1] - sorted[lo]) : sorted[lo];
  };
  const m2 = nums.reduce((a, x) => a + (x - mean) ** 2, 0);
  const m3 = nums.reduce((a, x) => a + (x - mean) ** 3, 0);
  const sampleVar = n > 1 ? m2 / (n - 1) : 0;
  const sampleStd = Math.sqrt(sampleVar);
  const skew = sampleStd > 0 && n > 2 ? (m3 / n) / Math.pow(sampleStd, 3) : 0;
  return {
    count: n,
    sum,
    mean,
    min: sorted[0],
    max: sorted[n - 1],
    q1: r7(0.25),
    median: r7(0.5),
    q3: r7(0.75),
    iqr: r7(0.75) - r7(0.25),
    sampleVar,
    sampleStd,
    skew,
  };
}

function refPearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

describe('Phase 8 & 12: Independent Mathematical, Statistical & Predictive ML Accuracy', () => {
  it('matches independent reference formulas for mean, median, quartiles, IQR, sample SD, and skewness', () => {
    // Hand-constructed skewed distribution with known outlier (500)
    const vals = [10, 12, 14, 15, 18, 20, 22, 24, 28, 500];
    const yVals = vals.map((v, i) => Number((2.5 * v + 10 + (i % 2 === 0 ? 1 : -1)).toFixed(4)));
    const rows = vals.map((v, i) => `2025-0${Math.floor(i / 2) + 1}-${i % 2 === 0 ? '05' : '15'},RegionA,${v},${yVals[i]}`);
    const csv = ['Date,Region,MetricX,MetricY', ...rows].join('\n');

    const ds = parseRawText(csv, 'ref_math.csv');
    const prof = profileDataset(ds.sheets[0]);

    const colX = prof.columns.find((c) => c.name === 'MetricX')!;
    const refX = refStats(vals);

    expect(colX.numeric).toBeDefined();
    expect(colX.numeric!.count).toBe(refX.count);
    expect(colX.numeric!.sum).toBeCloseTo(refX.sum, 8);
    expect(colX.numeric!.mean).toBeCloseTo(refX.mean, 8);
    expect(colX.numeric!.median).toBeCloseTo(refX.median, 8);
    expect(colX.numeric!.q1).toBeCloseTo(refX.q1, 8);
    expect(colX.numeric!.q3).toBeCloseTo(refX.q3, 8);
    expect(colX.numeric!.iqr).toBeCloseTo(refX.iqr, 8);
    expect(colX.numeric!.min).toBeCloseTo(refX.min, 8);
    expect(colX.numeric!.max).toBeCloseTo(refX.max, 8);
    expect(colX.numeric!.stdDev).toBeCloseTo(refX.sampleStd, 8);
    expect(colX.numeric!.skewness).toBeCloseTo(refX.skew, 8);
    expect(colX.numeric!.outliers.some((o) => o.value === 500 && o.direction === 'high')).toBe(true);

    // Pearson correlation oracle
    const pair = prof.correlations.find((c) => c.colA === 'MetricX' && c.colB === 'MetricY')!;
    expect(pair).toBeDefined();
    expect(pair.r).toBeCloseTo(refPearson(vals, yVals), 8);
    expect(pair.strength).toBe('strong');
    expect(pair.direction).toBe('positive');

    // Histogram total bin counts must equal n
    const totalHistCount = colX.numeric!.histogram.reduce((s, b) => s + b.count, 0);
    expect(totalHistCount).toBe(vals.length);
  });

  it('handles null, NaN, Infinity, zero, negative, decimals, constant columns, and division-by-zero safely', () => {
    expect(tryParseNumeric(null)).toBeNull();
    expect(tryParseNumeric(undefined)).toBeNull();
    expect(tryParseNumeric(NaN)).toBeNull();
    expect(tryParseNumeric(Infinity)).toBeNull();
    expect(tryParseNumeric(-Infinity)).toBeNull();
    expect(tryParseNumeric('($1,234.50)')).toEqual({
      value: -1234.5,
      isCurrency: true,
      isPercent: false,
      currencySymbol: '$',
    });
    expect(tryParseNumeric('-₹2,500.75')).toEqual({
      value: -2500.75,
      isCurrency: true,
      isPercent: false,
      currencySymbol: '₹',
    });
    expect(tryParseNumeric('14.25%')).toEqual({
      value: 14.25,
      isCurrency: false,
      isPercent: true,
      currencySymbol: undefined,
    });
    expect(tryParseDate('1850-01-01')).toBeNull(); // Out of [1900, 2100]
    expect(tryParseDate('2025-06-15')?.getFullYear()).toBe(2025);

    const edgeCsv = [
      'Date,Constant,AllEmpty,ZeroMetric,Mixed',
      '2025-01-01,42,,0,100',
      '2025-02-01,42,NA,0,-50.5',
      '2025-03-01,42,null,0,0.0',
      '2025-04-01,42,,0,1e5',
      '2025-05-01,42,,0,abc',
    ].join('\n');
    const ds = parseRawText(edgeCsv, 'edge.csv');
    const prof = profileDataset(ds.sheets[0]);

    const constCol = prof.columns.find((c) => c.name === 'Constant')!;
    expect(constCol.numeric!.stdDev).toBe(0);
    expect(constCol.numeric!.iqr).toBe(0);
    expect(constCol.numeric!.outliers.length).toBe(0);

    const emptyCol = prof.columns.find((c) => c.name === 'AllEmpty')!;
    expect(emptyCol.nonNullCount).toBe(0);
    expect(emptyCol.nullShare).toBe(1);

    // ZeroMetric has variance 0, must NOT produce NaN correlation or crash forecasting
    expect(prof.correlations.every((c) => Number.isFinite(c.r))).toBe(true);
    const fcZero = runPredictiveForecast(prof.timeSeries, 3);
    expect(fcZero.suitable).toBe(false);
    expect(fcZero.reason).toMatch(/identical values|variance is zero|constant/i);

    const salesKpis = buildTemplateKpis('sales', prof);
    expect(salesKpis.length).toBe(4);
  });

  it('verifies chronological OLS regression & predictive ML evaluation metrics against exact closed-form math', () => {
    // Unsorted dates in CSV must still be bucketed chronologically!
    // Exact line y = 100 * t + 1000 for t = 0..5 across 2025-01..2025-06
    const csv = [
      'Month,AdSpend,Revenue',
      '2025-06-01,50,1500',
      '2025-02-01,10,1100',
      '2025-04-01,30,1300',
      '2025-01-01,0,1000',
      '2025-05-01,40,1400',
      '2025-03-01,20,1200',
    ].join('\n');
    const ds = parseRawText(csv, 'chrono.csv');
    const prof = profileDataset(ds.sheets[0]);

    expect(prof.timeSeries).not.toBeNull();
    expect(prof.timeSeries!.points.map((p) => p.value)).toEqual([1000, 1100, 1200, 1300, 1400, 1500]);
    expect(prof.timeSeries!.changePct).toBeCloseTo(50, 6);
    expect(prof.timeSeries!.slopeDirection).toBe('upward');

    // Exact linear regression Revenue = 10 * AdSpend + 1000
    const reg = runRegressionAnalysis(ds.sheets[0], 'AdSpend', 'Revenue');
    expect(reg.suitable).toBe(true);
    expect(reg.slope).toBeCloseTo(10, 4);
    expect(reg.intercept).toBeCloseTo(1000, 4);
    expect(reg.rSquared).toBeCloseTo(1, 4);
    expect(reg.rmse).toBeCloseTo(0, 4);

    // Predictive forecast on noiseless linear series -> R²=1, RMSE=0, MAE=0, next period near 1600
    const fc = runPredictiveForecast(prof.timeSeries, 3);
    expect(fc.suitable).toBe(true);
    expect(fc.slopePerPeriod).toBeCloseTo(100, 6);
    expect(fc.metrics!.rSquared).toBeCloseTo(1, 3);
    expect(fc.metrics!.rmse).toBeCloseTo(0, 3);
    expect(fc.metrics!.mae).toBeCloseTo(0, 3);
    expect(fc.points[0].projectedValue).toBeCloseTo(1600, 4);

    // Legacy overview linear forecast matches slope=100, projected [1600, 1700, 1800]
    const lin = computeLinearForecast(prof.timeSeries, 3)!;
    expect(lin.points.map((p) => Math.round(p.projectedValue))).toEqual([1600, 1700, 1800]);
  });

  it('verifies natural query aggregations, filtering, cleaning recomputation, and anomaly summaries', () => {
    const csv = [
      'Item,Category,Units,Price',
      'A,Alpha,2,100',
      'B,Alpha,4,200',
      'B,Alpha,4,200', // duplicate
      'C,Beta,1,50',
      'D,Beta,3,150',
      'E,Gamma,10,1000',
    ].join('\n');
    const ds = parseRawText(csv, 'ops.csv');
    const prof = profileDataset(ds.sheets[0]);

    const medianQ = runNaturalQuery('median Price by Category', ds.sheets[0], prof);
    expect(medianQ.understood).toBe(true);
    const alphaRow = medianQ.rows?.find((r) => r.Category === 'Alpha');
    expect(alphaRow?.['MEDIAN(Price)']).toBe(200);

    const { cleanedSheet, summary } = applyAutoCleaning(ds.sheets[0], prof);
    expect(summary.duplicatesRemoved).toBe(1);
    const profAfter = profileDataset(cleanedSheet);
    expect(profAfter.quality.duplicateRowCount).toBe(0);

    const anomaliesAfter = detectStatisticalAnomalies(profAfter);
    expect(Array.isArray(anomaliesAfter)).toBe(true);
  });
});
