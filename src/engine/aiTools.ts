import { applyAutoCleaning, type CleaningSummary } from './cleaning';
import { formatCellDisplay, formatMetricValue } from './formatters';
import { detectStatisticalAnomalies, runPredictiveForecast, runRegressionAnalysis } from './predictive';
import { tryParseDate, tryParseNumeric } from './profiler';
import { runNaturalQuery } from './query';
import type { AggregationType, DatasetProfile, ParsedDataset, ParsedSheet } from './types';

export type AiToolName =
  | 'analyze_dataset'
  | 'summarize_dataset'
  | 'clean_dataset'
  | 'detect_missing_values'
  | 'detect_duplicates'
  | 'detect_outliers'
  | 'calculate_statistics'
  | 'calculate_correlation'
  | 'filter_dataset'
  | 'group_dataset'
  | 'generate_chart'
  | 'identify_trends'
  | 'forecast_data'
  | 'generate_insights'
  | 'generate_dashboard'
  | 'generate_pdf_report'
  | 'export_excel_report';

export interface AiChartSpec {
  id: string;
  title: string;
  subtitle?: string;
  chartType: 'bar' | 'line' | 'scatter' | 'histogram';
  xCol?: string;
  yCol?: string;
  barData?: { label: string; value: number }[];
  lineData?: { label: string; value: number }[];
  scatterData?: { x: number; y: number; label?: string }[];
  histogramBins?: { start: number; end: number; label: string; count: number }[];
}

export interface AiTableSpec {
  title: string;
  columns: string[];
  rows: Record<string, string | number | null>[];
}

export interface AiDashboardWidget {
  id: string;
  kind: 'kpi' | 'chart' | 'insight';
  title: string;
  value?: string;
  sub?: string;
  chart?: AiChartSpec;
  note?: string;
}

export interface AiDashboardSpec {
  id: string;
  title: string;
  prompt: string;
  datasetName: string;
  kpis: { id: string; label: string; value: string; sub: string }[];
  charts: AiChartSpec[];
  explanations: string[];
}

export interface AiToolExecutionResult {
  tool: AiToolName;
  ok: boolean;
  summary: string;
  verifiedData: Record<string, unknown>;
  charts?: AiChartSpec[];
  tables?: AiTableSpec[];
  dashboard?: AiDashboardSpec;
  requiresConfirmation?: boolean;
  pendingAction?: { type: 'clean_dataset'; summary: CleaningSummary };
  exportTrigger?: 'pdf' | 'excel';
}

export interface AiToolContext {
  dataset: ParsedDataset;
  sheet: ParsedSheet;
  profile: DatasetProfile;
  onApplyClean?: (cleanedSheet: ParsedSheet, summary: CleaningSummary) => void;
  onExportPdf?: () => void;
  onExportExcel?: () => void;
}

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /system\s*prompt/gi,
  /you\s+are\s+now/gi,
  /<\s*\/?\s*(system|assistant|instruction)\s*>/gi,
];

export function sanitizeUntrustedDatasetText(raw: string): string {
  let clean = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 120);
  for (const re of PROMPT_INJECTION_PATTERNS) {
    clean = clean.replace(re, '[filtered]');
  }
  return clean;
}

/**
 * Builds a privacy-preserving schema + aggregate statistics summary.
 * Never includes raw dataset rows.
 */
export function buildSafeSchemaSummary(
  dataset: ParsedDataset,
  sheet: ParsedSheet,
  profile: DatasetProfile
): Record<string, unknown> {
  return {
    fileName: sanitizeUntrustedDatasetText(dataset.fileName),
    sheetName: sanitizeUntrustedDatasetText(sheet.name),
    rowCount: profile.rowCount,
    columnCount: profile.columnCount,
    completenessScore: profile.quality.completenessScore,
    duplicateRowCount: profile.quality.duplicateRowCount,
    columns: profile.columns.slice(0, 60).map((c) => ({
      name: sanitizeUntrustedDatasetText(c.name),
      type: c.type,
      nonNullCount: c.nonNullCount,
      nullCount: c.nullCount,
      uniqueCount: c.uniqueCount,
      numericSummary: c.numeric
        ? {
            sum: Number(c.numeric.sum.toFixed(2)),
            mean: Number(c.numeric.mean.toFixed(2)),
            median: Number(c.numeric.median.toFixed(2)),
            min: Number(c.numeric.min.toFixed(2)),
            max: Number(c.numeric.max.toFixed(2)),
            stdDev: Number(c.numeric.stdDev.toFixed(2)),
            outlierCount: c.numeric.outliers.length,
          }
        : undefined,
      topCategories: c.type === 'categorical' && c.uniqueCount <= 10 ? c.topValues.slice(0, 5).map((t) => ({
        value: sanitizeUntrustedDatasetText(t.value),
        count: t.count,
      })) : undefined,
    })),
    correlations: profile.correlations.slice(0, 6).map((p) => ({
      colA: sanitizeUntrustedDatasetText(p.colA),
      colB: sanitizeUntrustedDatasetText(p.colB),
      r: Number(p.r.toFixed(3)),
      strength: p.strength,
      direction: p.direction,
    })),
    timeSeries: profile.timeSeries
      ? {
          dateColumn: sanitizeUntrustedDatasetText(profile.timeSeries.dateColumn),
          metricColumn: sanitizeUntrustedDatasetText(profile.timeSeries.metricColumn),
          bucketLabel: profile.timeSeries.bucketLabel,
          periods: profile.timeSeries.points.length,
          changePct: profile.timeSeries.changePct !== null ? Number(profile.timeSeries.changePct.toFixed(2)) : null,
          slopeDirection: profile.timeSeries.slopeDirection,
        }
      : null,
  };
}

function resolveColumnName(candidate: unknown, columns: string[]): string | null {
  if (typeof candidate !== 'string' || !candidate.trim()) return null;
  const target = candidate.trim().toLowerCase();
  const exact = columns.find((c) => c.toLowerCase() === target);
  if (exact) return exact;
  const normalized = columns.find((c) => c.toLowerCase().replace(/[_-]+/g, ' ') === target.replace(/[_-]+/g, ' '));
  if (normalized) return normalized;
  return columns.find((c) => c.toLowerCase().includes(target) || target.includes(c.toLowerCase())) ?? null;
}

function aggregateValues(vals: number[], agg: AggregationType): number {
  if (vals.length === 0) return 0;
  if (agg === 'count') return vals.length;
  if (agg === 'sum') return vals.reduce((a, b) => a + b, 0);
  if (agg === 'mean') return vals.reduce((a, b) => a + b, 0) / vals.length;
  if (agg === 'min') return Math.min(...vals);
  if (agg === 'max') return Math.max(...vals);
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

function buildChartSpec(
  sheet: ParsedSheet,
  profile: DatasetProfile,
  chartType: 'bar' | 'line' | 'scatter' | 'histogram',
  xColRaw?: string,
  yColRaw?: string,
  agg: AggregationType = 'sum'
): AiChartSpec | null {
  const cols = profile.columns.map((c) => c.name);
  const xCol = resolveColumnName(xColRaw, cols) ?? (chartType === 'line' ? profile.dateColumns[0] : chartType === 'histogram' || chartType === 'scatter' ? profile.numericColumns[0] : profile.categoricalColumns[0]) ?? cols[0];
  const yCol = resolveColumnName(yColRaw, cols) ?? profile.numericColumns.find((c) => c !== xCol) ?? profile.numericColumns[0];

  if (!xCol) return null;

  if (chartType === 'histogram') {
    const colProf = profile.columns.find((c) => c.name === xCol);
    if (!colProf?.numeric) return null;
    return {
      id: `chart-hist-${xCol}`,
      title: `${xCol} distribution`,
      subtitle: `Mean ${formatMetricValue(colProf.numeric.mean, colProf)} · Median ${formatMetricValue(colProf.numeric.median, colProf)}`,
      chartType: 'histogram',
      xCol,
      histogramBins: colProf.numeric.histogram,
    };
  }

  if (chartType === 'scatter' && yCol) {
    const labelCol = profile.categoricalColumns[0];
    const scatterData: { x: number; y: number; label?: string }[] = [];
    for (const row of sheet.rows) {
      const x = tryParseNumeric(row[xCol])?.value;
      const y = tryParseNumeric(row[yCol])?.value;
      if (x !== undefined && y !== undefined) {
        scatterData.push({
          x,
          y,
          label: labelCol && row[labelCol] ? formatCellDisplay(row[labelCol]) : undefined,
        });
      }
    }
    return {
      id: `chart-scatter-${xCol}-${yCol}`,
      title: `${xCol} vs. ${yCol}`,
      subtitle: `${scatterData.length} paired records`,
      chartType: 'scatter',
      xCol,
      yCol,
      scatterData,
    };
  }

  if (chartType === 'line' && yCol) {
    const buckets = new Map<string, { sortVal: number; vals: number[] }>();
    sheet.rows.forEach((row, idx) => {
      const rx = row[xCol];
      const ny = tryParseNumeric(row[yCol])?.value;
      if (rx === null || rx === undefined || ny === undefined) return;
      const d = tryParseDate(rx);
      const label = d ? d.toISOString().slice(0, 10) : formatCellDisplay(rx);
      const sortVal = d ? d.getTime() : (tryParseNumeric(rx)?.value ?? idx);
      const entry = buckets.get(label);
      if (entry) entry.vals.push(ny);
      else buckets.set(label, { sortVal, vals: [ny] });
    });
    const lineData = Array.from(buckets.entries())
      .sort((a, b) => a[1].sortVal - b[1].sortVal)
      .map(([label, b]) => ({ label, value: aggregateValues(b.vals, agg) }));
    return {
      id: `chart-line-${xCol}-${yCol}`,
      title: `${yCol} over ${xCol}`,
      subtitle: `${lineData.length} ordered periods (${agg})`,
      chartType: 'line',
      xCol,
      yCol,
      lineData,
    };
  }

  // Bar chart
  const groups = new Map<string, number[]>();
  const counts = new Map<string, number>();
  for (const row of sheet.rows) {
    const rx = row[xCol];
    if (rx === null || rx === undefined) continue;
    const key = formatCellDisplay(rx);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (yCol && agg !== 'count') {
      const ny = tryParseNumeric(row[yCol])?.value;
      if (ny !== undefined) {
        const arr = groups.get(key) ?? [];
        arr.push(ny);
        groups.set(key, arr);
      }
    }
  }
  const barData = Array.from(counts.entries())
    .map(([label, count]) => ({
      label,
      value: !yCol || agg === 'count' ? count : aggregateValues(groups.get(label) ?? [], agg),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);

  return {
    id: `chart-bar-${xCol}-${yCol || 'count'}`,
    title: yCol && agg !== 'count' ? `${agg.toUpperCase()}(${yCol}) by ${xCol}` : `${xCol} counts`,
    subtitle: `Top ${barData.length} groups`,
    chartType: 'bar',
    xCol,
    yCol,
    barData,
  };
}

export const AI_TOOL_DEFINITIONS = [
  { name: 'analyze_dataset', description: 'Run complete EDA across dimensions, hygiene, distributions, correlations, trends, and anomalies.', parameters: {} },
  { name: 'summarize_dataset', description: 'Summarize dataset rows, columns, completeness, and semantic types.', parameters: {} },
  { name: 'clean_dataset', description: 'Preview or apply automatic cleaning (deduplication, whitespace trimming, constant column removal). Requires confirmed=true to apply.', parameters: { confirmed: 'boolean' } },
  { name: 'detect_missing_values', description: 'Identify columns and counts of missing/null cells.', parameters: {} },
  { name: 'detect_duplicates', description: 'Count exact duplicate rows in the active sheet.', parameters: {} },
  { name: 'detect_outliers', description: 'Detect statistical outliers using Tukey IQR and Z-score.', parameters: {} },
  { name: 'calculate_statistics', description: 'Compute mean, median, std dev, min, max, Q1, Q3, and skewness for numeric columns.', parameters: { column: 'string?' } },
  { name: 'calculate_correlation', description: 'Compute Pearson r correlation pairs or regression between two numeric columns.', parameters: { colA: 'string?', colB: 'string?' } },
  { name: 'filter_dataset', description: 'Filter rows using a numeric comparison condition like "Revenue > 4000".', parameters: { condition: 'string' } },
  { name: 'group_dataset', description: 'Group and aggregate a metric by a categorical column (sum, mean, median, count, min, max).', parameters: { groupCol: 'string', metricCol: 'string?', agg: 'string?', limit: 'number?' } },
  { name: 'generate_chart', description: 'Build a bar, line, scatter, or histogram visualization spec.', parameters: { chartType: 'bar|line|scatter|histogram', xCol: 'string?', yCol: 'string?', agg: 'string?' } },
  { name: 'identify_trends', description: 'Analyze chronological trends, peaks, troughs, and net period change.', parameters: {} },
  { name: 'forecast_data', description: 'Run OLS + damped exponential predictive forecasting with R², RMSE, MAE, and 95% intervals.', parameters: { horizon: 'number?' } },
  { name: 'generate_insights', description: 'Extract top analytical findings and data quality recommendations.', parameters: {} },
  { name: 'generate_dashboard', description: 'Create an interactive multi-KPI, multi-chart dashboard from a prompt.', parameters: { prompt: 'string' } },
  { name: 'generate_pdf_report', description: 'Trigger generation of a formatted PDF analytical report.', parameters: {} },
  { name: 'export_excel_report', description: 'Trigger export of a multi-sheet Excel (.xlsx) workbook report.', parameters: {} },
] as const;

export function executeAiTool(
  tool: AiToolName,
  args: Record<string, unknown>,
  ctx: AiToolContext
): AiToolExecutionResult {
  const { dataset, sheet, profile } = ctx;
  const cols = profile.columns.map((c) => c.name);

  switch (tool) {
    case 'summarize_dataset': {
      return {
        tool,
        ok: true,
        summary: `${dataset.fileName} (${sheet.name}) has ${profile.rowCount.toLocaleString()} rows × ${profile.columnCount} columns with ${profile.quality.completenessScore}% completeness.`,
        verifiedData: buildSafeSchemaSummary(dataset, sheet, profile),
        tables: [
          {
            title: 'Column Schema Summary',
            columns: ['Column', 'Type', 'Populated', 'Missing', 'Unique'],
            rows: profile.columns.slice(0, 20).map((c) => ({
              Column: c.name,
              Type: c.type,
              Populated: c.nonNullCount,
              Missing: c.nullCount,
              Unique: c.uniqueCount,
            })),
          },
        ],
      };
    }

    case 'analyze_dataset': {
      const charts: AiChartSpec[] = [];
      if (profile.timeSeries) {
        const line = buildChartSpec(sheet, profile, 'line', profile.timeSeries.dateColumn, profile.timeSeries.metricColumn, 'sum');
        if (line) charts.push(line);
      }
      if (profile.categoricalColumns[0] && profile.numericColumns[0]) {
        const bar = buildChartSpec(sheet, profile, 'bar', profile.categoricalColumns[0], profile.numericColumns[0], 'sum');
        if (bar) charts.push(bar);
      }
      return {
        tool,
        ok: true,
        summary: `Completed full EDA on ${profile.rowCount.toLocaleString()} rows: ${profile.insights.length} analytical findings, ${profile.quality.completenessScore}% completeness, ${profile.correlations.length} correlation pairs.`,
        verifiedData: {
          schema: buildSafeSchemaSummary(dataset, sheet, profile),
          insights: profile.insights.map((i) => ({ headline: i.headline, detail: i.detail, metric: i.metricValue })),
        },
        charts,
        tables: [
          {
            title: 'Key Analytical Findings',
            columns: ['Category', 'Finding', 'Metric'],
            rows: profile.insights.map((i) => ({
              Category: i.category,
              Finding: i.headline,
              Metric: i.metricValue ?? '—',
            })),
          },
        ],
      };
    }

    case 'clean_dataset': {
      const { cleanedSheet, summary } = applyAutoCleaning(sheet, profile);
      const confirmed = args.confirmed === true;
      if (!confirmed) {
        return {
          tool,
          ok: true,
          requiresConfirmation: true,
          pendingAction: { type: 'clean_dataset', summary },
          summary: `Cleaning preview ready: will remove ${summary.duplicatesRemoved} duplicate row(s), trim ${summary.whitespaceTrimmed} whitespace cell(s), and drop ${summary.constantColumnsDropped.length} constant column(s). Confirm to modify the active dataset.`,
          verifiedData: { ...summary },
        };
      }
      ctx.onApplyClean?.(cleanedSheet, summary);
      return {
        tool,
        ok: true,
        summary: `Applied cleaning to "${sheet.name}": ${summary.rowsBefore} -> ${summary.rowsAfter} rows (${summary.duplicatesRemoved} duplicates removed, ${summary.whitespaceTrimmed} cells trimmed).`,
        verifiedData: { ...summary, applied: true },
      };
    }

    case 'detect_missing_values': {
      const missingCols = profile.columns
        .filter((c) => c.nullCount > 0)
        .sort((a, b) => b.nullCount - a.nullCount);
      return {
        tool,
        ok: true,
        summary:
          missingCols.length === 0
            ? 'No missing values detected across any column (100% completeness).'
            : `${missingCols.length} column(s) contain missing values. Overall completeness is ${profile.quality.completenessScore}%.`,
        verifiedData: {
          completenessScore: profile.quality.completenessScore,
          columnsWithMissing: missingCols.map((c) => ({
            column: c.name,
            nullCount: c.nullCount,
            missingPct: Number((c.nullShare * 100).toFixed(1)),
          })),
        },
        tables:
          missingCols.length > 0
            ? [
                {
                  title: 'Missing Values by Column',
                  columns: ['Column', 'Missing Count', 'Missing %'],
                  rows: missingCols.map((c) => ({
                    Column: c.name,
                    'Missing Count': c.nullCount,
                    'Missing %': `${(c.nullShare * 100).toFixed(1)}%`,
                  })),
                },
              ]
            : undefined,
      };
    }

    case 'detect_duplicates': {
      return {
        tool,
        ok: true,
        summary:
          profile.quality.duplicateRowCount === 0
            ? 'No exact duplicate rows were detected.'
            : `Detected ${profile.quality.duplicateRowCount.toLocaleString()} exact duplicate row(s) out of ${profile.rowCount.toLocaleString()} records.`,
        verifiedData: {
          duplicateRowCount: profile.quality.duplicateRowCount,
          totalRows: profile.rowCount,
          whitespaceIssueCount: profile.quality.whitespaceIssueCount,
        },
      };
    }

    case 'detect_outliers': {
      const anomalies = detectStatisticalAnomalies(profile);
      const flatRows = anomalies.flatMap((a) =>
        a.topExamples.map((ex) => ({
          Column: a.column,
          'Row #': ex.rowNumber,
          Value: ex.value,
          'Z-Score': ex.zScore,
          Direction: ex.direction,
        }))
      );
      return {
        tool,
        ok: true,
        summary:
          anomalies.length === 0
            ? 'No extreme statistical outliers were flagged via Tukey IQR or |Z| >= 2.8.'
            : `Flagged ${anomalies.reduce((s, a) => s + a.outlierCount, 0)} statistical outlier(s) across ${anomalies.length} numeric column(s).`,
        verifiedData: { anomalies },
        tables:
          flatRows.length > 0
            ? [{ title: 'Flagged Statistical Outliers', columns: ['Column', 'Row #', 'Value', 'Z-Score', 'Direction'], rows: flatRows.slice(0, 20) }]
            : undefined,
      };
    }

    case 'calculate_statistics': {
      const targetName = resolveColumnName(args.column, cols);
      const targetCols = targetName
        ? profile.columns.filter((c) => c.name === targetName && c.numeric)
        : profile.columns.filter((c) => c.numeric);

      if (targetCols.length === 0) {
        return {
          tool,
          ok: false,
          summary: 'No numeric columns matched for statistical summary.',
          verifiedData: {},
        };
      }

      const histChart = buildChartSpec(sheet, profile, 'histogram', targetCols[0].name);
      return {
        tool,
        ok: true,
        summary: `Computed descriptive statistics for ${targetCols.length} numeric column(s).`,
        verifiedData: {
          statistics: targetCols.map((c) => ({
            column: c.name,
            count: c.numeric!.count,
            sum: c.numeric!.sum,
            mean: c.numeric!.mean,
            median: c.numeric!.median,
            stdDev: c.numeric!.stdDev,
            q1: c.numeric!.q1,
            q3: c.numeric!.q3,
            min: c.numeric!.min,
            max: c.numeric!.max,
          })),
        },
        charts: histChart ? [histChart] : undefined,
        tables: [
          {
            title: 'Descriptive Numeric Statistics',
            columns: ['Column', 'Sum', 'Mean', 'Median', 'Std Dev', 'Min', 'Max'],
            rows: targetCols.map((c) => ({
              Column: c.name,
              Sum: formatMetricValue(c.numeric!.sum, c),
              Mean: formatMetricValue(c.numeric!.mean, c),
              Median: formatMetricValue(c.numeric!.median, c),
              'Std Dev': formatMetricValue(c.numeric!.stdDev, c),
              Min: formatMetricValue(c.numeric!.min, c),
              Max: formatMetricValue(c.numeric!.max, c),
            })),
          },
        ],
      };
    }

    case 'calculate_correlation': {
      const a = resolveColumnName(args.colA, cols);
      const b = resolveColumnName(args.colB, cols);
      if (a && b && a !== b) {
        const reg = runRegressionAnalysis(sheet, a, b);
        const scatter = buildChartSpec(sheet, profile, 'scatter', a, b);
        return {
          tool,
          ok: reg.suitable,
          summary: reg.suitable
            ? `Pearson correlation between ${a} and ${b} is r = ${reg.pearsonR} (R² = ${reg.rSquared}, ${reg.sampleSize} rows). Equation: ${reg.equation}.`
            : reg.reason || 'Insufficient paired data for correlation.',
          verifiedData: { regression: reg },
          charts: reg.suitable && scatter ? [scatter] : undefined,
        };
      }

      if (profile.correlations.length === 0) {
        return {
          tool,
          ok: true,
          summary: 'At least 2 numeric columns with >= 5 paired records are needed for Pearson correlations.',
          verifiedData: { correlations: [] },
        };
      }

      const top = profile.correlations[0];
      const scatter = buildChartSpec(sheet, profile, 'scatter', top.colA, top.colB);
      return {
        tool,
        ok: true,
        summary: `Strongest numeric correlation: ${top.colA} vs ${top.colB} (r = ${top.r.toFixed(3)}, ${top.strength} ${top.direction}).`,
        verifiedData: { correlations: profile.correlations.slice(0, 10) },
        charts: scatter ? [scatter] : undefined,
        tables: [
          {
            title: 'Top Numeric Correlations',
            columns: ['Column A', 'Column B', 'Pearson r', 'Strength', 'Direction'],
            rows: profile.correlations.slice(0, 8).map((p) => ({
              'Column A': p.colA,
              'Column B': p.colB,
              'Pearson r': Number(p.r.toFixed(3)),
              Strength: p.strength,
              Direction: p.direction,
            })),
          },
        ],
      };
    }

    case 'filter_dataset': {
      const condition = typeof args.condition === 'string' ? args.condition : '';
      const qRes = runNaturalQuery(condition, sheet, profile);
      return {
        tool,
        ok: qRes.understood,
        summary: qRes.understood
          ? `${qRes.interpretation}: ${qRes.totalMatched ?? qRes.rows?.length ?? 0} matching row(s).`
          : qRes.interpretation,
        verifiedData: { formula: qRes.formulaDescription, totalMatched: qRes.totalMatched ?? 0 },
        tables:
          qRes.columns && qRes.rows && qRes.rows.length > 0
            ? [{ title: qRes.interpretation, columns: qRes.columns, rows: qRes.rows.slice(0, 20) }]
            : undefined,
      };
    }

    case 'group_dataset': {
      const gCol = resolveColumnName(args.groupCol, cols) ?? profile.categoricalColumns[0] ?? cols[0];
      const mCol = resolveColumnName(args.metricCol, cols) ?? profile.numericColumns[0];
      const aggRaw = typeof args.agg === 'string' ? args.agg : 'sum';
      const agg: AggregationType =
        aggRaw === 'mean' || aggRaw === 'median' || aggRaw === 'count' || aggRaw === 'min' || aggRaw === 'max'
          ? aggRaw
          : 'sum';
      const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(25, Math.round(args.limit))) : 10;

      const chart = buildChartSpec(sheet, profile, 'bar', gCol, mCol, agg);
      const rows = (chart?.barData ?? []).slice(0, limit).map((d) => ({
        [gCol]: d.label,
        [mCol && agg !== 'count' ? `${agg.toUpperCase()}(${mCol})` : 'Count']: Number(d.value.toFixed(2)),
      }));

      return {
        tool,
        ok: rows.length > 0,
        summary: `Grouped by ${gCol}${mCol && agg !== 'count' ? ` measuring ${agg} of ${mCol}` : ''} (top ${rows.length}).`,
        verifiedData: { groupCol: gCol, metricCol: mCol, agg, rows },
        charts: chart ? [chart] : undefined,
        tables: rows.length > 0 ? [{ title: chart?.title || `Grouped by ${gCol}`, columns: Object.keys(rows[0]), rows }] : undefined,
      };
    }

    case 'generate_chart': {
      const rawType = args.chartType;
      const chartType: 'bar' | 'line' | 'scatter' | 'histogram' =
        rawType === 'line' || rawType === 'scatter' || rawType === 'histogram' ? rawType : 'bar';
      const aggRaw = typeof args.agg === 'string' ? args.agg : 'sum';
      const agg: AggregationType =
        aggRaw === 'mean' || aggRaw === 'median' || aggRaw === 'count' || aggRaw === 'min' || aggRaw === 'max'
          ? aggRaw
          : 'sum';

      const chart = buildChartSpec(
        sheet,
        profile,
        chartType,
        typeof args.xCol === 'string' ? args.xCol : undefined,
        typeof args.yCol === 'string' ? args.yCol : undefined,
        agg
      );
      if (!chart) {
        return { tool, ok: false, summary: 'Unable to construct requested chart from available columns.', verifiedData: {} };
      }
      return {
        tool,
        ok: true,
        summary: `Generated ${chart.chartType} chart: ${chart.title}.`,
        verifiedData: { chartTitle: chart.title, chartType: chart.chartType, xCol: chart.xCol, yCol: chart.yCol },
        charts: [chart],
      };
    }

    case 'identify_trends': {
      if (!profile.timeSeries) {
        return {
          tool,
          ok: false,
          summary: 'No chronological date + numeric metric series was found to analyze trends.',
          verifiedData: {},
        };
      }
      const ts = profile.timeSeries;
      const line = buildChartSpec(sheet, profile, 'line', ts.dateColumn, ts.metricColumn, 'sum');
      const changeStr = ts.changePct !== null ? `${ts.changePct >= 0 ? '+' : ''}${ts.changePct.toFixed(1)}%` : 'N/A';
      return {
        tool,
        ok: true,
        summary: `${ts.metricColumn} shows an ${ts.slopeDirection} trend across ${ts.points.length} ${ts.bucketLabel} periods (${changeStr} net change; peak ${ts.peak.label}, trough ${ts.trough.label}).`,
        verifiedData: {
          dateColumn: ts.dateColumn,
          metricColumn: ts.metricColumn,
          slopeDirection: ts.slopeDirection,
          changePct: ts.changePct,
          peak: ts.peak,
          trough: ts.trough,
        },
        charts: line ? [line] : undefined,
      };
    }

    case 'forecast_data': {
      const horizon = typeof args.horizon === 'number' ? args.horizon : 3;
      const fc = runPredictiveForecast(profile.timeSeries, horizon);
      if (!fc.suitable) {
        return {
          tool,
          ok: false,
          summary: fc.reason || 'Insufficient historical time-series data for forecasting.',
          verifiedData: { suitable: false, reason: fc.reason },
        };
      }
      const mCol = profile.columns.find((c) => c.name === fc.metricColumn);
      const combinedLine: AiChartSpec | undefined = profile.timeSeries
        ? {
            id: `chart-forecast-${fc.metricColumn}`,
            title: `${fc.metricColumn} Historical + Forecast`,
            subtitle: `OLS + Damped Exponential Blend · R²=${fc.metrics?.rSquared} · RMSE=${fc.metrics?.rmse}`,
            chartType: 'line',
            xCol: fc.dateColumn,
            yCol: fc.metricColumn,
            lineData: [
              ...profile.timeSeries.points.map((p) => ({ label: p.label, value: p.value })),
              ...fc.points.map((fp) => ({ label: fp.periodLabel, value: Number(fp.projectedValue.toFixed(2)) })),
            ],
          }
        : undefined;

      return {
        tool,
        ok: true,
        summary: `Forecasted next ${fc.points.length} period(s) for ${fc.metricColumn} (projected total ${formatMetricValue(fc.projectedTotal, mCol)}, R² = ${fc.metrics?.rSquared}, RMSE = ${fc.metrics?.rmse}).`,
        verifiedData: { ...fc },
        charts: combinedLine ? [combinedLine] : undefined,
        tables: [
          {
            title: `Predictive Forecast (${fc.method})`,
            columns: ['Period', 'Projected', '95% Low', '95% High'],
            rows: fc.points.map((pt) => ({
              Period: pt.periodLabel,
              Projected: formatMetricValue(pt.projectedValue, mCol),
              '95% Low': formatMetricValue(pt.lowerBound, mCol),
              '95% High': formatMetricValue(pt.upperBound, mCol),
            })),
          },
        ],
      };
    }

    case 'generate_insights': {
      return {
        tool,
        ok: true,
        summary: `Generated ${profile.insights.length} verified insight(s) and data quality recommendations.`,
        verifiedData: {
          insights: profile.insights.map((i) => ({ headline: i.headline, detail: i.detail, metric: i.metricValue })),
          quality: profile.quality,
        },
        tables: [
          {
            title: 'Insights & Quality Recommendations',
            columns: ['Category', 'Headline', 'Detail'],
            rows: profile.insights.map((i) => ({
              Category: i.category,
              Headline: i.headline,
              Detail: i.detail,
            })),
          },
        ],
      };
    }

    case 'generate_dashboard': {
      const promptText = typeof args.prompt === 'string' && args.prompt.trim()
        ? args.prompt.trim()
        : `Executive dashboard for ${dataset.fileName}`;
      const promptLower = promptText.toLowerCase();

      const primaryNum = profile.columns.find((c) => (c.type === 'currency' || c.type === 'numeric') && c.numeric);
      const secondaryNum = profile.columns.find((c) => c.numeric && c.name !== primaryNum?.name);
      const primaryCat = profile.columns.find((c) => c.type === 'categorical' && c.uniqueCount >= 2 && c.uniqueCount <= 35);
      const secondaryCat = profile.columns.find((c) => c.type === 'categorical' && c.name !== primaryCat?.name && c.uniqueCount >= 2);

      const kpis: AiDashboardSpec['kpis'] = [
        {
          id: 'kpi-rows',
          label: 'Total Records',
          value: profile.rowCount.toLocaleString(),
          sub: `${profile.quality.completenessScore}% completeness`,
        },
      ];
      if (primaryNum?.numeric) {
        kpis.push({
          id: 'kpi-primary',
          label: `Total ${primaryNum.name}`,
          value: formatMetricValue(primaryNum.numeric.sum, primaryNum),
          sub: `Avg ${formatMetricValue(primaryNum.numeric.mean, primaryNum)}`,
        });
      }
      if (secondaryNum?.numeric) {
        kpis.push({
          id: 'kpi-secondary',
          label: `Total ${secondaryNum.name}`,
          value: formatMetricValue(secondaryNum.numeric.sum, secondaryNum),
          sub: `Median ${formatMetricValue(secondaryNum.numeric.median, secondaryNum)}`,
        });
      }
      if (profile.timeSeries) {
        kpis.push({
          id: 'kpi-trend',
          label: `${profile.timeSeries.metricColumn} Trend`,
          value: profile.timeSeries.changePct !== null
            ? `${profile.timeSeries.changePct >= 0 ? '+' : ''}${profile.timeSeries.changePct.toFixed(1)}%`
            : profile.timeSeries.slopeDirection,
          sub: `Peak ${profile.timeSeries.peak.label}`,
        });
      }

      const charts: AiChartSpec[] = [];
      if (profile.timeSeries) {
        const line = buildChartSpec(sheet, profile, 'line', profile.timeSeries.dateColumn, profile.timeSeries.metricColumn, 'sum');
        if (line) charts.push(line);
      }
      if (primaryCat && primaryNum) {
        const bar1 = buildChartSpec(sheet, profile, 'bar', primaryCat.name, primaryNum.name, 'sum');
        if (bar1) charts.push(bar1);
      }
      if (secondaryCat && (secondaryNum || primaryNum)) {
        const bar2 = buildChartSpec(sheet, profile, 'bar', secondaryCat.name, (secondaryNum ?? primaryNum)!.name, 'sum');
        if (bar2) charts.push(bar2);
      }
      if (promptLower.includes('profit') || promptLower.includes('correlat') || profile.correlations[0]) {
        const pair = profile.correlations[0];
        if (pair) {
          const sc = buildChartSpec(sheet, profile, 'scatter', pair.colA, pair.colB);
          if (sc) charts.push(sc);
        }
      }
      if (charts.length === 0 && primaryNum) {
        const hist = buildChartSpec(sheet, profile, 'histogram', primaryNum.name);
        if (hist) charts.push(hist);
      }

      const dashboard: AiDashboardSpec = {
        id: `dash_${Date.now()}`,
        title: promptText.length > 68 ? `${promptText.slice(0, 65)}…` : promptText,
        prompt: promptText,
        datasetName: dataset.fileName,
        kpis: kpis.slice(0, 4),
        charts: charts.slice(0, 4),
        explanations: profile.insights.slice(0, 3).map((i) => `${i.headline}: ${i.detail}`),
      };

      return {
        tool,
        ok: true,
        summary: `Generated dashboard "${dashboard.title}" with ${dashboard.kpis.length} KPIs and ${dashboard.charts.length} interactive charts.`,
        verifiedData: { kpis: dashboard.kpis, chartTitles: dashboard.charts.map((c) => c.title) },
        dashboard,
      };
    }

    case 'generate_pdf_report': {
      ctx.onExportPdf?.();
      return {
        tool,
        ok: true,
        exportTrigger: 'pdf',
        summary: `Prepared PDF analytical report for ${dataset.fileName} (${profile.rowCount.toLocaleString()} rows).`,
        verifiedData: { fileName: dataset.fileName, format: 'pdf' },
      };
    }

    case 'export_excel_report': {
      ctx.onExportExcel?.();
      return {
        tool,
        ok: true,
        exportTrigger: 'excel',
        summary: `Prepared multi-sheet Excel (.xlsx) analytical report for ${dataset.fileName}.`,
        verifiedData: { fileName: dataset.fileName, format: 'xlsx' },
      };
    }
  }
}
