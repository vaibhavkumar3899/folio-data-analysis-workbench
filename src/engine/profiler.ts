import type {
  CategoryFrequency,
  ColumnProfile,
  ColumnType,
  CorrelationPair,
  DataRow,
  DatasetProfile,
  DatasetQuality,
  DataValue,
  DateStats,
  HistogramBin,
  NumericStats,
  OutlierRecord,
  ParsedSheet,
  TimeSeriesSummary,
} from './types';
import { generateInsights } from './insights';

export interface ParsedNumberMeta {
  value: number;
  isCurrency: boolean;
  isPercent: boolean;
  currencySymbol?: string;
}

const CURRENCY_RE = /^([$\u20AC\u00A3\u00A5\u20B9])\s*/;
const PERCENT_RE = /%$/;

export function tryParseNumeric(raw: DataValue): ParsedNumberMeta | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean' || raw instanceof Date) {
    return null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { value: raw, isCurrency: false, isPercent: false } : null;
  }

  let s = raw.trim();
  if (!s) return null;

  let negative = false;
  // Accounting negative format e.g. ($1,234.50)
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  let isCurrency = false;
  let currencySymbol: string | undefined;
  const curMatch = s.match(CURRENCY_RE);
  if (curMatch) {
    isCurrency = true;
    currencySymbol = curMatch[1];
    s = s.slice(curMatch[0].length).trim();
  } else if (/^[-+]?\s*[$\u20AC\u00A3\u00A5\u20B9]/.test(s)) {
    const sign = s.startsWith('-') ? -1 : 1;
    const stripped = s.replace(/^[-+]\s*/, '');
    const m2 = stripped.match(CURRENCY_RE);
    if (m2) {
      isCurrency = true;
      currencySymbol = m2[1];
      s = (sign < 0 ? '-' : '') + stripped.slice(m2[0].length).trim();
    }
  }

  let isPercent = false;
  if (PERCENT_RE.test(s)) {
    isPercent = true;
    s = s.slice(0, -1).trim();
  }

  // Strip thousands separators like 1,234,567.89
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  }

  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) {
    return null;
  }

  let num = Number(s);
  if (!Number.isFinite(num)) return null;
  if (negative) num = -Math.abs(num);

  return { value: num, isCurrency, isPercent, currencySymbol };
}

const DATE_HINT_RE =
  /^(\d{4}[-/]\d{1,2}[-/]\d{1,2}([T\s]\d{1,2}:\d{2}(:\d{2})?.*)?|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})$/;

export function tryParseDate(raw: DataValue): Date | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean' || typeof raw === 'number') {
    return null;
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  const s = raw.trim();
  if (!DATE_HINT_RE.test(s)) return null;
  const ts = Date.parse(s);
  if (Number.isNaN(ts)) return null;
  const d = new Date(ts);
  const year = d.getFullYear();
  if (year < 1900 || year > 2100) return null;
  return d;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

function formatCompactRange(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(1);
}

function buildHistogram(sorted: number[], binCountTarget = 10): HistogramBin[] {
  if (sorted.length === 0) return [];
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (min === max) {
    return [{ start: min, end: max, label: formatCompactRange(min), count: sorted.length }];
  }

  const sturges = Math.ceil(Math.log2(sorted.length) + 1);
  const bins = Math.max(5, Math.min(14, Math.min(binCountTarget, sturges)));
  const width = (max - min) / bins;

  const result: HistogramBin[] = Array.from({ length: bins }, (_, i) => {
    const start = min + i * width;
    const end = i === bins - 1 ? max : min + (i + 1) * width;
    return {
      start,
      end,
      label: `${formatCompactRange(start)}–${formatCompactRange(end)}`,
      count: 0,
    };
  });

  for (const v of sorted) {
    const idx = v === max ? bins - 1 : Math.min(bins - 1, Math.floor((v - min) / width));
    result[idx].count += 1;
  }

  return result;
}

function computeNumericStats(
  indexedValues: { rowIndex: number; value: number }[],
  currencySymbol?: string
): NumericStats {
  const values = indexedValues.map((x) => x.value);
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;
  const median = quantile(sorted, 0.5);
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;

  let m2 = 0;
  let m3 = 0;
  let zeroCount = 0;
  let negativeCount = 0;
  let isInteger = true;

  for (const v of values) {
    const diff = v - mean;
    m2 += diff * diff;
    m3 += diff * diff * diff;
    if (v === 0) zeroCount++;
    if (v < 0) negativeCount++;
    if (!Number.isInteger(v)) isInteger = false;
  }

  const variance = n > 1 ? m2 / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const skewness = stdDev > 0 && n > 2 ? (m3 / n) / Math.pow(stdDev, 3) : 0;

  // Outlier detection via Tukey IQR fences (fallback to |z| > 3 when IQR == 0)
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const outliers: OutlierRecord[] = [];

  for (const item of indexedValues) {
    const z = stdDev > 0 ? (item.value - mean) / stdDev : 0;
    const isIqrOutlier = iqr > 0 && (item.value < lowerFence || item.value > upperFence);
    const isZOutlier = Math.abs(z) >= 2.8;
    if ((isIqrOutlier && Math.abs(z) >= 1.8) || isZOutlier) {
      outliers.push({
        rowIndex: item.rowIndex,
        value: item.value,
        zScore: z,
        direction: item.value >= mean ? 'high' : 'low',
      });
    }
  }
  outliers.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));

  return {
    count: n,
    sum,
    mean,
    median,
    min: sorted[0],
    max: sorted[n - 1],
    q1,
    q3,
    iqr,
    stdDev,
    skewness,
    zeroCount,
    negativeCount,
    isInteger,
    currencySymbol,
    histogram: buildHistogram(sorted),
    outliers: outliers.slice(0, 25),
  };
}

function computeDateStats(dates: Date[]): DateStats {
  const sorted = [...dates].sort((a, b) => a.getTime() - b.getTime());
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const spanDays = Math.max(0, (max.getTime() - min.getTime()) / (1000 * 60 * 60 * 24));

  let granularity: DateStats['granularity'] = 'day';
  if (spanDays <= 3) granularity = 'hour';
  else if (spanDays <= 120) granularity = 'day';
  else if (spanDays <= 1100) granularity = 'month';
  else granularity = 'year';

  return {
    count: dates.length,
    min,
    max,
    spanDays,
    granularity,
  };
}

function isLikelyIdentifierName(name: string): boolean {
  const lower = name.toLowerCase().trim();
  return (
    lower === 'id' ||
    lower.endsWith('_id') ||
    lower.endsWith(' id') ||
    lower.startsWith('id_') ||
    /^(uuid|guid|sku|code|order_no|invoice|ref)$/i.test(lower)
  );
}

function profileColumn(colName: string, index: number, rows: DataRow[]): ColumnProfile {
  const totalCount = rows.length;
  let nonNullCount = 0;
  const freqMap = new Map<string, number>();
  const sampleValues: string[] = [];

  const parsedNumbers: { rowIndex: number; value: number }[] = [];
  let currencyHits = 0;
  let percentHits = 0;
  let detectedCurrencySymbol: string | undefined;

  const parsedDates: Date[] = [];
  let boolHits = 0;
  let avgTextLength = 0;

  for (let i = 0; i < rows.length; i++) {
    const val = rows[i][colName];
    if (val === null || val === undefined) continue;
    nonNullCount++;

    const display = val instanceof Date ? val.toISOString().slice(0, 10) : String(val);
    if (sampleValues.length < 4 && !sampleValues.includes(display)) {
      sampleValues.push(display);
    }
    freqMap.set(display, (freqMap.get(display) ?? 0) + 1);

    if (typeof val === 'boolean' || /^(true|false|yes|no)$/i.test(display.trim())) {
      boolHits++;
    }

    const numMeta = tryParseNumeric(val);
    if (numMeta) {
      parsedNumbers.push({ rowIndex: i, value: numMeta.value });
      if (numMeta.isCurrency) {
        currencyHits++;
        detectedCurrencySymbol = detectedCurrencySymbol ?? numMeta.currencySymbol;
      }
      if (numMeta.isPercent) percentHits++;
    } else {
      const d = tryParseDate(val);
      if (d) parsedDates.push(d);
    }

    avgTextLength += display.length;
  }

  const nullCount = totalCount - nonNullCount;
  const nullShare = totalCount > 0 ? nullCount / totalCount : 0;
  const uniqueCount = freqMap.size;
  const uniqueShare = nonNullCount > 0 ? uniqueCount / nonNullCount : 0;
  if (nonNullCount > 0) avgTextLength /= nonNullCount;

  const topValues: CategoryFrequency[] = Array.from(freqMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([value, count]) => ({
      value,
      count,
      share: nonNullCount > 0 ? count / nonNullCount : 0,
    }));

  // Determine semantic type
  let type: ColumnType = 'categorical';
  let numeric: NumericStats | undefined;
  let date: DateStats | undefined;

  if (nonNullCount > 0) {
    const numRatio = parsedNumbers.length / nonNullCount;
    const dateRatio = parsedDates.length / nonNullCount;
    const boolRatio = boolHits / nonNullCount;

    if (boolRatio >= 0.9 && uniqueCount <= 2) {
      type = 'boolean';
    } else if (dateRatio >= 0.8) {
      type = 'date';
      date = computeDateStats(parsedDates);
    } else if (numRatio >= 0.85) {
      if (isLikelyIdentifierName(colName) && uniqueShare > 0.85 && currencyHits === 0 && percentHits === 0) {
        type = 'identifier';
      } else if (currencyHits / parsedNumbers.length >= 0.4 || /^(price|revenue|sales|cost|profit|amount|total|spend|budget|salary|income|margin)/i.test(colName.trim()) && currencyHits > 0) {
        type = 'currency';
      } else if (percentHits / parsedNumbers.length >= 0.4) {
        type = 'percentage';
      } else {
        type = 'numeric';
      }
      numeric = computeNumericStats(parsedNumbers, detectedCurrencySymbol);
    } else if (
      (isLikelyIdentifierName(colName) && uniqueShare > 0.7) ||
      (uniqueShare > 0.94 && nonNullCount >= 12 && avgTextLength < 40)
    ) {
      type = 'identifier';
    } else if (avgTextLength > 45 || uniqueShare > 0.8) {
      type = 'text';
    } else {
      type = 'categorical';
    }
  }

  return {
    name: colName,
    index,
    type,
    totalCount,
    nonNullCount,
    nullCount,
    nullShare,
    uniqueCount,
    uniqueShare,
    sampleValues,
    topValues,
    numeric,
    date,
  };
}

function computeCorrelations(rows: DataRow[], numericProfiles: ColumnProfile[]): CorrelationPair[] {
  const cols = numericProfiles.map((c) => c.name);
  if (cols.length < 2) return [];

  // Pre-extract numeric arrays once
  const series = new Map<string, (number | null)[]>();
  for (const col of cols) {
    series.set(
      col,
      rows.map((r) => tryParseNumeric(r[col])?.value ?? null)
    );
  }

  const pairs: CorrelationPair[] = [];
  for (let i = 0; i < cols.length; i++) {
    for (let j = i + 1; j < cols.length; j++) {
      const colA = cols[i];
      const colB = cols[j];
      const arrA = series.get(colA)!;
      const arrB = series.get(colB)!;

      let n = 0;
      let sumA = 0;
      let sumB = 0;
      for (let k = 0; k < rows.length; k++) {
        const a = arrA[k];
        const b = arrB[k];
        if (a !== null && b !== null) {
          n++;
          sumA += a;
          sumB += b;
        }
      }
      if (n < 5) continue;

      const meanA = sumA / n;
      const meanB = sumB / n;
      let num = 0;
      let denA = 0;
      let denB = 0;

      for (let k = 0; k < rows.length; k++) {
        const a = arrA[k];
        const b = arrB[k];
        if (a !== null && b !== null) {
          const da = a - meanA;
          const db = b - meanB;
          num += da * db;
          denA += da * da;
          denB += db * db;
        }
      }

      const denom = Math.sqrt(denA * denB);
      if (denom === 0) continue;
      const r = Math.max(-1, Math.min(1, num / denom));
      const absR = Math.abs(r);

      pairs.push({
        colA,
        colB,
        r,
        absR,
        sampleSize: n,
        strength: absR >= 0.7 ? 'strong' : absR >= 0.4 ? 'moderate' : 'weak',
        direction: r >= 0 ? 'positive' : 'negative',
      });
    }
  }

  return pairs.sort((a, b) => b.absR - a.absR);
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function bucketDate(d: Date, granularity: DateStats['granularity']): { key: string; sortTs: number } {
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();

  if (granularity === 'year') {
    return { key: String(y), sortTs: new Date(y, 0, 1).getTime() };
  }
  if (granularity === 'month') {
    return { key: `${MONTH_SHORT[m]} ${y}`, sortTs: new Date(y, m, 1).getTime() };
  }
  if (granularity === 'hour') {
    const h = String(d.getHours()).padStart(2, '0');
    return {
      key: `${MONTH_SHORT[m]} ${day} ${h}:00`,
      sortTs: new Date(y, m, day, d.getHours()).getTime(),
    };
  }
  return {
    key: `${MONTH_SHORT[m]} ${day}, ${String(y).slice(-2)}`,
    sortTs: new Date(y, m, day).getTime(),
  };
}

function buildTimeSeriesSummary(
  rows: DataRow[],
  dateCol: ColumnProfile,
  metricCol: ColumnProfile
): TimeSeriesSummary | null {
  if (!dateCol.date) return null;
  const gran = dateCol.date.granularity;
  const buckets = new Map<number, { label: string; sortTs: number; sum: number; count: number }>();

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const d = tryParseDate(row[dateCol.name]);
    const num = tryParseNumeric(row[metricCol.name]);
    if (!d || !num) continue;
    const y = d.getFullYear();
    const m = d.getMonth();
    const day = d.getDate();
    const id =
      gran === 'year'
        ? y
        : gran === 'month'
          ? y * 16 + m
          : gran === 'hour'
            ? ((y * 16 + m) * 32 + day) * 24 + d.getHours()
            : (y * 16 + m) * 32 + day;

    const prev = buckets.get(id);
    if (prev) {
      prev.sum += num.value;
      prev.count += 1;
    } else {
      const { key, sortTs } = bucketDate(d, gran);
      buckets.set(id, { label: key, sortTs, sum: num.value, count: 1 });
    }
  }

  const points = Array.from(buckets.values())
    .map((b) => ({ label: b.label, date: b.sortTs, value: b.sum, count: b.count }))
    .sort((a, b) => a.date - b.date);

  if (points.length < 3) return null;

  const first = points[0].value;
  const last = points[points.length - 1].value;
  const changePct = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : null;

  // Simple linear slope on point index
  const n = points.length;
  const meanX = (n - 1) / 2;
  const meanY = points.reduce((s, p) => s + p.value, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (points[i].value - meanY);
    den += (i - meanX) * (i - meanX);
  }
  const slope = den > 0 ? num / den : 0;
  const relativeSlope = meanY !== 0 ? slope / Math.abs(meanY) : 0;
  const slopeDirection = relativeSlope > 0.015 ? 'upward' : relativeSlope < -0.015 ? 'downward' : 'flat';

  let peak = points[0];
  let trough = points[0];
  for (const p of points) {
    if (p.value > peak.value) peak = p;
    if (p.value < trough.value) trough = p;
  }

  return {
    dateColumn: dateCol.name,
    metricColumn: metricCol.name,
    bucketLabel: gran,
    points,
    changePct,
    slopeDirection,
    peak: { label: peak.label, value: peak.value },
    trough: { label: trough.label, value: trough.value },
  };
}

function assessQuality(rows: DataRow[], columns: ColumnProfile[]): DatasetQuality {
  const totalCells = rows.length * columns.length;
  const nullCells = columns.reduce((acc, c) => acc + c.nullCount, 0);
  const completenessScore = totalCells > 0 ? Math.round(((totalCells - nullCells) / totalCells) * 100) : 100;

  const seenRows = new Set<string>();
  let duplicateRowCount = 0;
  let whitespaceIssueCount = 0;
  const colNames = columns.map((c) => c.name);

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    let key = '';
    for (let c = 0; c < colNames.length; c++) {
      const v = row[colNames[c]];
      if (typeof v === 'string') {
        if (whitespaceIssueCount < 50_000 && /\s{2,}/.test(v)) whitespaceIssueCount++;
        key += v + '\u0001';
      } else if (v !== null && v !== undefined) {
        key += String(v) + '\u0001';
      } else {
        key += '\u0001';
      }
    }
    if (seenRows.has(key)) duplicateRowCount++;
    else seenRows.add(key);
  }

  const constantColumns = columns
    .filter((c) => c.nonNullCount > 1 && c.uniqueCount === 1)
    .map((c) => c.name);

  const highMissingColumns = columns
    .filter((c) => c.nullShare >= 0.15)
    .map((c) => ({ column: c.name, missingPct: Math.round(c.nullShare * 100) }))
    .sort((a, b) => b.missingPct - a.missingPct);

  return {
    completenessScore,
    duplicateRowCount,
    constantColumns,
    highMissingColumns,
    whitespaceIssueCount,
  };
}

export function profileDataset(sheet: ParsedSheet): DatasetProfile {
  const columns = sheet.columns.map((name, idx) => profileColumn(name, idx, sheet.rows));

  const numericProfiles = columns.filter(
    (c) => (c.type === 'numeric' || c.type === 'currency' || c.type === 'percentage') && c.numeric
  );
  const categoricalProfiles = columns.filter((c) => c.type === 'categorical' || c.type === 'boolean');
  const dateProfiles = columns.filter((c) => c.type === 'date' && c.date);

  const correlations = computeCorrelations(sheet.rows, numericProfiles);

  let timeSeries: TimeSeriesSummary | null = null;
  if (dateProfiles.length > 0 && numericProfiles.length > 0) {
    // Pick highest-sum or currency numeric column first
    const primaryMetric =
      numericProfiles.find((c) => c.type === 'currency') ??
      numericProfiles.find((c) => /revenue|sales|amount|total|profit|value|count|units/i.test(c.name)) ??
      numericProfiles[0];
    timeSeries = buildTimeSeriesSummary(sheet.rows, dateProfiles[0], primaryMetric);
  }

  const quality = assessQuality(sheet.rows, columns);

  const partialProfile: Omit<DatasetProfile, 'insights'> = {
    rowCount: sheet.rows.length,
    columnCount: sheet.columns.length,
    columns,
    correlations,
    timeSeries,
    quality,
    numericColumns: numericProfiles.map((c) => c.name),
    categoricalColumns: categoricalProfiles.map((c) => c.name),
    dateColumns: dateProfiles.map((c) => c.name),
  };

  const insights = generateInsights(sheet, partialProfile);

  return {
    ...partialProfile,
    insights,
  };
}
