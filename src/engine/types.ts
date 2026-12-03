export type DataValue = string | number | boolean | Date | null;

export type DataRow = Record<string, DataValue>;

export type ColumnType =
  | 'numeric'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'categorical'
  | 'boolean'
  | 'identifier'
  | 'text';

export interface ParsedSheet {
  name: string;
  columns: string[];
  rows: DataRow[];
  rawRowCount: number;
  headerRowIndex: number;
}

export interface ParsedDataset {
  fileName: string;
  fileSize: number;
  fileKind: 'excel' | 'csv' | 'tsv' | 'json' | 'text' | 'sample';
  sheets: ParsedSheet[];
  activeSheetIndex: number;
  loadedAt: string;
}

export interface HistogramBin {
  start: number;
  end: number;
  label: string;
  count: number;
}

export interface CategoryFrequency {
  value: string;
  count: number;
  share: number;
}

export interface OutlierRecord {
  rowIndex: number;
  value: number;
  zScore: number;
  direction: 'high' | 'low';
}

export interface NumericStats {
  count: number;
  sum: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  q1: number;
  q3: number;
  iqr: number;
  stdDev: number;
  skewness: number;
  zeroCount: number;
  negativeCount: number;
  isInteger: boolean;
  currencySymbol?: string;
  histogram: HistogramBin[];
  outliers: OutlierRecord[];
}

export interface DateStats {
  count: number;
  min: Date;
  max: Date;
  spanDays: number;
  granularity: 'hour' | 'day' | 'month' | 'year';
}

export interface ColumnProfile {
  name: string;
  index: number;
  type: ColumnType;
  totalCount: number;
  nonNullCount: number;
  nullCount: number;
  nullShare: number;
  uniqueCount: number;
  uniqueShare: number;
  sampleValues: string[];
  topValues: CategoryFrequency[];
  numeric?: NumericStats;
  date?: DateStats;
}

export interface CorrelationPair {
  colA: string;
  colB: string;
  r: number;
  absR: number;
  sampleSize: number;
  strength: 'strong' | 'moderate' | 'weak';
  direction: 'positive' | 'negative';
}

export interface TimeSeriesSummary {
  dateColumn: string;
  metricColumn: string;
  bucketLabel: string;
  points: { label: string; date: number; value: number; count: number }[];
  changePct: number | null;
  slopeDirection: 'upward' | 'downward' | 'flat';
  peak: { label: string; value: number };
  trough: { label: string; value: number };
}

export interface DatasetQuality {
  completenessScore: number; // 0-100
  duplicateRowCount: number;
  constantColumns: string[];
  highMissingColumns: { column: string; missingPct: number }[];
  whitespaceIssueCount: number;
}

export type InsightCategory =
  | 'trend'
  | 'correlation'
  | 'concentration'
  | 'anomaly'
  | 'distribution'
  | 'quality';

export type InsightSeverity = 'highlight' | 'notice' | 'warning';

export interface InsightItem {
  id: string;
  category: InsightCategory;
  severity: InsightSeverity;
  headline: string;
  detail: string;
  metricLabel?: string;
  metricValue?: string;
  columnsInvolved: string[];
  suggestedView?: {
    tab: 'explore' | 'columns' | 'table';
    chartType?: 'line' | 'bar' | 'scatter' | 'histogram';
    xCol?: string;
    yCol?: string;
  };
}

export interface DatasetProfile {
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  correlations: CorrelationPair[];
  timeSeries: TimeSeriesSummary | null;
  quality: DatasetQuality;
  insights: InsightItem[];
  numericColumns: string[];
  categoricalColumns: string[];
  dateColumns: string[];
}

export type AggregationType = 'sum' | 'mean' | 'median' | 'count' | 'min' | 'max';

export interface QueryResult {
  understood: boolean;
  interpretation: string;
  formulaDescription: string;
  kind: 'scalar' | 'table' | 'correlation' | 'filter' | 'help';
  scalarValue?: string;
  scalarSubtext?: string;
  columns?: string[];
  rows?: Record<string, string | number | null>[];
  totalMatched?: number;
  chartHint?: {
    type: 'bar' | 'line' | 'scatter';
    xKey: string;
    yKey: string;
  };
}
