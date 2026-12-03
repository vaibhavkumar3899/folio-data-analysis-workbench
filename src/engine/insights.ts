import { formatMetricValue } from './formatters';
import { tryParseNumeric } from './profiler';
import type { DatasetProfile, InsightItem, ParsedSheet } from './types';

export function generateInsights(
  sheet: ParsedSheet,
  profile: Omit<DatasetProfile, 'insights'>
): InsightItem[] {
  const insights: InsightItem[] = [];
  const colMap = new Map(profile.columns.map((c) => [c.name, c]));

  // 1. Time-series trend insight
  if (profile.timeSeries) {
    const ts = profile.timeSeries;
    const metricCol = colMap.get(ts.metricColumn);
    const dirWord =
      ts.slopeDirection === 'upward'
        ? 'trending upward'
        : ts.slopeDirection === 'downward'
          ? 'trending downward'
          : 'holding relatively steady';

    const changeStr =
      ts.changePct !== null
        ? `${ts.changePct >= 0 ? '+' : ''}${ts.changePct.toFixed(1)}%`
        : '—';

    insights.push({
      id: `trend-${ts.metricColumn}`,
      category: 'trend',
      severity: ts.slopeDirection === 'downward' ? 'warning' : 'highlight',
      headline: `${ts.metricColumn} is ${dirWord} across ${ts.points.length} ${ts.bucketLabel} periods`,
      detail: `From the first to latest ${ts.bucketLabel}, ${ts.metricColumn} moved ${changeStr}. Peak occurred in ${ts.peak.label} (${formatMetricValue(ts.peak.value, metricCol)}) and trough in ${ts.trough.label} (${formatMetricValue(ts.trough.value, metricCol)}).`,
      metricLabel: 'Net change',
      metricValue: changeStr,
      columnsInvolved: [ts.dateColumn, ts.metricColumn],
      suggestedView: {
        tab: 'explore',
        chartType: 'line',
        xCol: ts.dateColumn,
        yCol: ts.metricColumn,
      },
    });
  }

  // 2. Strongest correlation insight
  const notableCorr = profile.correlations.find((c) => c.absR >= 0.45);
  if (notableCorr) {
    const relWord =
      notableCorr.direction === 'positive' ? 'move together' : 'move in opposite directions';
    insights.push({
      id: `corr-${notableCorr.colA}-${notableCorr.colB}`,
      category: 'correlation',
      severity: notableCorr.absR >= 0.72 ? 'highlight' : 'notice',
      headline: `${notableCorr.colA} and ${notableCorr.colB} ${relWord} (${notableCorr.strength} link)`,
      detail: `Across ${notableCorr.sampleSize.toLocaleString()} paired rows, Pearson correlation is r = ${notableCorr.r.toFixed(2)}. ${
        notableCorr.direction === 'positive'
          ? `Higher values of ${notableCorr.colA} consistently align with higher ${notableCorr.colB}.`
          : `Increases in ${notableCorr.colA} tend to accompany lower ${notableCorr.colB}.`
      }`,
      metricLabel: 'Pearson r',
      metricValue: notableCorr.r.toFixed(2),
      columnsInvolved: [notableCorr.colA, notableCorr.colB],
      suggestedView: {
        tab: 'explore',
        chartType: 'scatter',
        xCol: notableCorr.colA,
        yCol: notableCorr.colB,
      },
    });
  }

  // 3. Categorical concentration / Pareto driver insight
  const primaryCat = profile.columns.find(
    (c) => c.type === 'categorical' && c.uniqueCount >= 2 && c.uniqueCount <= 35
  );
  const primaryNum = profile.columns.find(
    (c) => (c.type === 'currency' || c.type === 'numeric') && c.numeric && c.numeric.sum > 0
  );

  if (primaryCat && primaryNum && primaryNum.numeric) {
    const grouped = new Map<string, number>();
    let total = 0;
    for (const row of sheet.rows) {
      const k = row[primaryCat.name];
      const num = tryParseNumeric(row[primaryNum.name]);
      if (k !== null && k !== undefined && num && num.value > 0) {
        const key = String(k);
        grouped.set(key, (grouped.get(key) ?? 0) + num.value);
        total += num.value;
      }
    }

    const sortedGroups = Array.from(grouped.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedGroups.length >= 2 && total > 0) {
      const top1 = sortedGroups[0];
      const top1Share = (top1[1] / total) * 100;
      const top2Share =
        sortedGroups.length >= 3
          ? ((sortedGroups[0][1] + sortedGroups[1][1]) / total) * 100
          : top1Share;

      const driverHeadline =
        top1Share >= 40
          ? `"${top1[0]}" leads ${primaryCat.name}, generating ${top1Share.toFixed(1)}% of ${primaryNum.name}`
          : `Top two ${primaryCat.name} groups account for ${top2Share.toFixed(1)}% of ${primaryNum.name}`;

      const runnerUp = sortedGroups[1];
      insights.push({
        id: `conc-${primaryCat.name}-${primaryNum.name}`,
        category: 'concentration',
        severity: top1Share >= 50 ? 'highlight' : 'notice',
        headline: driverHeadline,
        detail: `"${top1[0]}" totals ${formatMetricValue(top1[1], primaryNum)} out of ${formatMetricValue(total, primaryNum)}, followed by "${runnerUp[0]}" at ${formatMetricValue(runnerUp[1], primaryNum)} (${((runnerUp[1] / total) * 100).toFixed(1)}%).`,
        metricLabel: 'Top share',
        metricValue: `${top1Share.toFixed(1)}%`,
        columnsInvolved: [primaryCat.name, primaryNum.name],
        suggestedView: {
          tab: 'explore',
          chartType: 'bar',
          xCol: primaryCat.name,
          yCol: primaryNum.name,
        },
      });
    }
  } else if (primaryCat && primaryCat.topValues.length >= 2) {
    const top = primaryCat.topValues[0];
    insights.push({
      id: `freq-${primaryCat.name}`,
      category: 'concentration',
      severity: 'notice',
      headline: `"${top.value}" is the most frequent value in ${primaryCat.name}`,
      detail: `Appears in ${top.count.toLocaleString()} of ${primaryCat.nonNullCount.toLocaleString()} records (${(top.share * 100).toFixed(1)}%), across ${primaryCat.uniqueCount} distinct values.`,
      metricLabel: 'Share',
      metricValue: `${(top.share * 100).toFixed(1)}%`,
      columnsInvolved: [primaryCat.name],
      suggestedView: {
        tab: 'columns',
      },
    });
  }

  // 4. Anomaly / Outlier detection across numeric columns
  const colsWithOutliers = profile.columns
    .filter((c) => c.numeric && c.numeric.outliers.length > 0)
    .sort((a, b) => (b.numeric?.outliers[0]?.zScore ?? 0) - (a.numeric?.outliers[0]?.zScore ?? 0));

  if (colsWithOutliers.length > 0) {
    const target = colsWithOutliers[0];
    const stats = target.numeric!;
    const topOutlier = stats.outliers[0];
    const outlierPct = (stats.outliers.length / stats.count) * 100;

    insights.push({
      id: `outlier-${target.name}`,
      category: 'anomaly',
      severity: Math.abs(topOutlier.zScore) >= 3.5 ? 'warning' : 'notice',
      headline: `${stats.outliers.length} statistical ${stats.outliers.length === 1 ? 'outlier' : 'outliers'} flagged in ${target.name}`,
      detail: `Row #${topOutlier.rowIndex + 1} reaches ${formatMetricValue(topOutlier.value, target)} (${Math.abs(topOutlier.zScore).toFixed(1)}σ from the mean of ${formatMetricValue(stats.mean, target)}; median is ${formatMetricValue(stats.median, target)}).`,
      metricLabel: 'Outlier rate',
      metricValue: `${outlierPct.toFixed(1)}%`,
      columnsInvolved: [target.name],
      suggestedView: {
        tab: 'explore',
        chartType: 'histogram',
        xCol: target.name,
      },
    });
  }

  // 5. Skewness / distribution shape insight
  const skewedCol = profile.columns.find(
    (c) => c.numeric && Math.abs(c.numeric.skewness) >= 1.2 && c.numeric.count >= 10
  );
  if (skewedCol && skewedCol.numeric) {
    const s = skewedCol.numeric;
    const ratio = s.median !== 0 ? s.mean / s.median : null;
    insights.push({
      id: `skew-${skewedCol.name}`,
      category: 'distribution',
      severity: 'notice',
      headline: `${skewedCol.name} is heavily ${s.skewness > 0 ? 'right-skewed' : 'left-skewed'}`,
      detail: `The mean (${formatMetricValue(s.mean, skewedCol)}) sits ${s.skewness > 0 ? 'above' : 'below'} the median (${formatMetricValue(s.median, skewedCol)})${ratio ? ` (${ratio.toFixed(2)}×)` : ''}, meaning a small tail of extreme values pulls the average.`,
      metricLabel: 'Median / IQR',
      metricValue: `${formatMetricValue(s.median, skewedCol)}`,
      columnsInvolved: [skewedCol.name],
      suggestedView: {
        tab: 'explore',
        chartType: 'histogram',
        xCol: skewedCol.name,
      },
    });
  }

  // 6. Data quality & hygiene audit
  const qualityNotes: string[] = [];
  if (profile.quality.highMissingColumns.length > 0) {
    const worst = profile.quality.highMissingColumns[0];
    qualityNotes.push(`${worst.column} is missing ${worst.missingPct}% of values`);
  }
  if (profile.quality.duplicateRowCount > 0) {
    qualityNotes.push(`${profile.quality.duplicateRowCount.toLocaleString()} exact duplicate rows detected`);
  }
  if (profile.quality.constantColumns.length > 0) {
    qualityNotes.push(
      `${profile.quality.constantColumns.length} constant ${profile.quality.constantColumns.length === 1 ? 'column carries' : 'columns carry'} only a single value (${profile.quality.constantColumns.slice(0, 2).join(', ')})`
    );
  }

  if (qualityNotes.length > 0) {
    insights.push({
      id: 'quality-audit',
      category: 'quality',
      severity: profile.quality.completenessScore < 85 || profile.quality.duplicateRowCount > 0 ? 'warning' : 'notice',
      headline: `Data hygiene check: ${profile.quality.completenessScore}% cell completeness`,
      detail: `${qualityNotes.join('; ')}. Review these before drawing final conclusions or exporting.`,
      metricLabel: 'Completeness',
      metricValue: `${profile.quality.completenessScore}%`,
      columnsInvolved: profile.quality.highMissingColumns.map((h) => h.column),
      suggestedView: {
        tab: 'columns',
      },
    });
  }

  return insights;
}
