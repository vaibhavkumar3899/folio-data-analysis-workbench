import { formatCellDisplay, formatMetricValue } from './formatters';
import { tryParseNumeric } from './profiler';
import type { AggregationType, ColumnProfile, DatasetProfile, ParsedSheet, QueryResult } from './types';

function findColumnMatch(queryLower: string, columns: ColumnProfile[]): ColumnProfile | null {
  // Exact or longest substring match first
  const sorted = [...columns].sort((a, b) => b.name.length - a.name.length);
  for (const col of sorted) {
    if (queryLower.includes(col.name.toLowerCase())) {
      return col;
    }
    const normalized = col.name.toLowerCase().replace(/[_-]+/g, ' ');
    if (queryLower.includes(normalized)) {
      return col;
    }
  }
  return null;
}

function findAllColumnMatches(queryLower: string, columns: ColumnProfile[]): ColumnProfile[] {
  const sorted = [...columns].sort((a, b) => b.name.length - a.name.length);
  const matches: ColumnProfile[] = [];
  let remaining = queryLower;

  for (const col of sorted) {
    const low = col.name.toLowerCase();
    const norm = low.replace(/[_-]+/g, ' ');
    if (remaining.includes(low)) {
      matches.push(col);
      remaining = remaining.replace(low, ' ');
    } else if (remaining.includes(norm)) {
      matches.push(col);
      remaining = remaining.replace(norm, ' ');
    }
  }
  return matches;
}

function detectAggregation(q: string): AggregationType {
  if (/\b(avg|average|mean)\b/i.test(q)) return 'mean';
  if (/\b(median)\b/i.test(q)) return 'median';
  if (/\b(min|minimum|lowest|smallest)\b/i.test(q)) return 'min';
  if (/\b(max|maximum|highest|largest|top|best|biggest)\b/i.test(q)) return 'max';
  if (/\b(count|how many|number of)\b/i.test(q)) return 'count';
  return 'sum';
}

function computeAgg(values: number[], agg: AggregationType): number {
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

const MAX_QUERY_LENGTH = 500;

export function runNaturalQuery(
  rawQuery: string,
  sheet: ParsedSheet,
  profile: DatasetProfile
): QueryResult {
  const q = rawQuery.trim().slice(0, MAX_QUERY_LENGTH);
  if (!q) {
    return {
      understood: false,
      interpretation: 'Enter a question about your columns, groupings, filters, or correlations.',
      formulaDescription: '',
      kind: 'help',
    };
  }

  const lower = q.toLowerCase();
  const matches = findAllColumnMatches(lower, profile.columns);
  const agg = detectAggregation(lower);

  // 1. Correlation intent
  if (/\b(correlat|relationship|relate|link|between)\b/i.test(lower)) {
    const numMatches = matches.filter((m) => m.numeric);
    if (numMatches.length >= 2) {
      const a = numMatches[0].name;
      const b = numMatches[1].name;
      const pair = profile.correlations.find(
        (c) => (c.colA === a && c.colB === b) || (c.colA === b && c.colB === a)
      );
      if (pair) {
        return {
          understood: true,
          interpretation: `Pearson correlation between ${a} and ${b}`,
          formulaDescription: `CORR("${a}", "${b}") across ${pair.sampleSize} paired rows`,
          kind: 'correlation',
          scalarValue: `r = ${pair.r.toFixed(3)}`,
          scalarSubtext: `${pair.strength[0].toUpperCase()}${pair.strength.slice(1)} ${pair.direction} linear relationship`,
          chartHint: { type: 'scatter', xKey: a, yKey: b },
        };
      }
    }
    if (profile.correlations.length > 0) {
      return {
        understood: true,
        interpretation: 'Strongest numeric correlations in the active sheet',
        formulaDescription: 'PEARSON_MATRIX(numeric_columns) ORDER BY |r| DESC',
        kind: 'table',
        columns: ['Column A', 'Column B', 'Pearson r', 'Strength', 'Direction'],
        rows: profile.correlations.slice(0, 10).map((c) => ({
          'Column A': c.colA,
          'Column B': c.colB,
          'Pearson r': Number(c.r.toFixed(3)),
          Strength: c.strength,
          Direction: c.direction,
        })),
      };
    }
  }

  // 2. Numeric filter intent e.g. "rows where Revenue > 500" or "Orders < 10"
  const cmpMatch = q.match(/([a-zA-Z0-9_\s]+?)\s*(>=|<=|>|<|=)\s*(-?[\d,.]+)/);
  if (cmpMatch) {
    const colCandidate = findColumnMatch(cmpMatch[1].toLowerCase(), profile.columns);
    const op = cmpMatch[2];
    const threshold = Number(cmpMatch[3].replace(/,/g, ''));
    if (colCandidate && Number.isFinite(threshold)) {
      const filtered = sheet.rows.filter((row) => {
        const parsed = tryParseNumeric(row[colCandidate.name]);
        if (!parsed) return false;
        if (op === '>') return parsed.value > threshold;
        if (op === '<') return parsed.value < threshold;
        if (op === '>=') return parsed.value >= threshold;
        if (op === '<=') return parsed.value <= threshold;
        return parsed.value === threshold;
      });
      const displayCols = sheet.columns.slice(0, 7);
      return {
        understood: true,
        interpretation: `Rows where ${colCandidate.name} ${op} ${threshold.toLocaleString()}`,
        formulaDescription: `FILTER(rows, "${colCandidate.name}" ${op} ${threshold})`,
        kind: 'filter',
        totalMatched: filtered.length,
        columns: displayCols,
        rows: filtered.slice(0, 50).map((r) => {
          const out: Record<string, string | number | null> = {};
          for (const c of displayCols) {
            const val = r[c];
            out[c] = typeof val === 'number' ? val : formatCellDisplay(val);
          }
          return out;
        }),
      };
    }
  }

  // 3. Group-by intent e.g. "average revenue by region" or "top 5 products by sales"
  const bySplit = lower.split(/\bby\b|\bper\b|\bfor each\b/);
  if (bySplit.length >= 2) {
    const leftMatch = findColumnMatch(bySplit[0], profile.columns);
    const rightMatch = findColumnMatch(bySplit.slice(1).join(' '), profile.columns);

    let groupCol: ColumnProfile | null = null;
    let metricCol: ColumnProfile | null = null;

    if (leftMatch && rightMatch) {
      if (rightMatch.numeric && !leftMatch.numeric) {
        // e.g. "top 5 products by revenue"
        groupCol = leftMatch;
        metricCol = rightMatch;
      } else {
        // e.g. "revenue by region"
        metricCol = leftMatch;
        groupCol = rightMatch;
      }
    } else if (rightMatch && !rightMatch.numeric) {
      groupCol = rightMatch;
      metricCol = profile.columns.find((c) => c.numeric) ?? null;
    }

    if (groupCol) {
      const limitMatch = lower.match(/\b(?:top|bottom)\s+(\d+)\b/);
      const isBottom = /\bbottom\b/i.test(lower);
      const limit = limitMatch ? Math.min(50, Math.max(1, Number(limitMatch[1]))) : 15;

      const buckets = new Map<string, number[]>();
      const counts = new Map<string, number>();

      for (const row of sheet.rows) {
        const keyRaw = row[groupCol.name];
        const key = keyRaw === null || keyRaw === undefined ? '(Missing)' : formatCellDisplay(keyRaw);
        counts.set(key, (counts.get(key) ?? 0) + 1);
        if (metricCol) {
          const num = tryParseNumeric(row[metricCol.name]);
          if (num) {
            const arr = buckets.get(key) ?? [];
            arr.push(num.value);
            buckets.set(key, arr);
          }
        }
      }

      const useCount = agg === 'count' || !metricCol;
      const metricLabel = useCount ? 'Row Count' : `${agg.toUpperCase()}(${metricCol!.name})`;

      const groupedRows = Array.from(counts.entries()).map(([groupVal, count]) => {
        const vals = buckets.get(groupVal) ?? [];
        const score = useCount ? count : computeAgg(vals, agg);
        return {
          [groupCol!.name]: groupVal,
          [metricLabel]: Number(score.toFixed(2)),
          Rows: count,
        };
      });

      groupedRows.sort((a, b) =>
        isBottom
          ? Number(a[metricLabel]) - Number(b[metricLabel])
          : Number(b[metricLabel]) - Number(a[metricLabel])
      );

      return {
        understood: true,
        interpretation: `${useCount ? 'Count of rows' : `${agg} of ${metricCol!.name}`} grouped by ${groupCol.name}`,
        formulaDescription: `GROUP BY "${groupCol.name}" -> ${metricLabel} ORDER BY ${isBottom ? 'ASC' : 'DESC'} LIMIT ${limit}`,
        kind: 'table',
        columns: [groupCol.name, metricLabel, 'Rows'],
        rows: groupedRows.slice(0, limit),
        totalMatched: groupedRows.length,
        chartHint: {
          type: 'bar',
          xKey: groupCol.name,
          yKey: metricLabel,
        },
      };
    }
  }

  // 4. Single-column summary metric
  if (matches.length >= 1) {
    const col = matches[0];
    if (col.numeric) {
      const stats = col.numeric;
      const valMap: Record<AggregationType, number> = {
        sum: stats.sum,
        mean: stats.mean,
        median: stats.median,
        min: stats.min,
        max: stats.max,
        count: stats.count,
      };
      const val = valMap[agg];
      return {
        understood: true,
        interpretation: `${agg.toUpperCase()} of ${col.name}`,
        formulaDescription: `${agg.toUpperCase()}("${col.name}") across ${stats.count.toLocaleString()} non-empty values`,
        kind: 'scalar',
        scalarValue: agg === 'count' ? stats.count.toLocaleString() : formatMetricValue(val, col),
        scalarSubtext: `Mean ${formatMetricValue(stats.mean, col)} · Median ${formatMetricValue(stats.median, col)} · Range ${formatMetricValue(stats.min, col)} to ${formatMetricValue(stats.max, col)}`,
      };
    }

    return {
      understood: true,
      interpretation: `Breakdown of ${col.name} (${col.uniqueCount} unique values)`,
      formulaDescription: `VALUE_COUNTS("${col.name}")`,
      kind: 'table',
      columns: [col.name, 'Count', 'Share'],
      rows: col.topValues.map((tv) => ({
        [col.name]: tv.value,
        Count: tv.count,
        Share: `${(tv.share * 100).toFixed(1)}%`,
      })),
    };
  }

  // 5. Dataset-wide fallback queries ("outliers", "missing", "duplicates")
  if (/\b(outliers?|anomal\w*|unusual|spikes?)\b/i.test(lower)) {
    const outlierRows: Record<string, string | number | null>[] = [];
    for (const col of profile.columns) {
      if (!col.numeric) continue;
      for (const o of col.numeric.outliers.slice(0, 5)) {
        outlierRows.push({
          Column: col.name,
          'Row #': o.rowIndex + 1,
          Value: formatMetricValue(o.value, col),
          'Z-Score': Number(o.zScore.toFixed(2)),
          Direction: o.direction,
        });
      }
    }
    return {
      understood: true,
      interpretation: 'Statistical outliers across numeric columns',
      formulaDescription: 'TUKEY_IQR_AND_ZSCORE(numeric_columns)',
      kind: 'table',
      columns: ['Column', 'Row #', 'Value', 'Z-Score', 'Direction'],
      rows: outlierRows.slice(0, 20),
    };
  }

  return {
    understood: false,
    interpretation: `Could not match column names in "${q}".`,
    formulaDescription: `Available columns: ${sheet.columns.slice(0, 8).join(', ')}${sheet.columns.length > 8 ? '…' : ''}`,
    kind: 'help',
  };
}
