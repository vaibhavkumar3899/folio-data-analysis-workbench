import * as XLSX from 'xlsx';
import { formatCellDisplay, formatMetricValue } from './formatters';
import { sanitizeDownloadFileName, triggerDownload } from './exportReport';
import type { DatasetProfile, ParsedDataset, ParsedSheet } from './types';

function neutralizeFormulaCell(val: unknown): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const s = val instanceof Date ? val.toISOString().slice(0, 10) : String(val);
  if (/^[\t\r ]*[=+\-@]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export function buildExcelReportBuffer(
  dataset: ParsedDataset,
  sheet: ParsedSheet,
  profile: DatasetProfile
): Uint8Array {
  const wb = XLSX.utils.book_new();

  // 1. Overview & Insights sheet
  const summaryRows: (string | number)[][] = [
    ['Folio Data Workbench - Analytical Excel Report'],
    ['Dataset', dataset.fileName],
    ['Active Sheet', sheet.name],
    ['Total Rows', profile.rowCount],
    ['Total Columns', profile.columnCount],
    ['Completeness (%)', profile.quality.completenessScore],
    ['Duplicate Rows', profile.quality.duplicateRowCount],
    [],
    ['Key Findings', 'Category', 'Severity', 'Metric', 'Value'],
  ];

  for (const ins of profile.insights) {
    summaryRows.push([
      String(neutralizeFormulaCell(ins.headline) ?? ''),
      ins.category,
      ins.severity,
      ins.metricLabel ?? '',
      String(neutralizeFormulaCell(ins.metricValue ?? '') ?? ''),
    ]);
  }
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // 2. Column Schema sheet
  const schemaRows: (string | number)[][] = [
    ['Column', 'Type', 'Non-Null', 'Missing', 'Unique', 'Mean', 'Median', 'Min', 'Max'],
    ...profile.columns.map((c) => [
      String(neutralizeFormulaCell(c.name) ?? ''),
      c.type,
      c.nonNullCount,
      c.nullCount,
      c.uniqueCount,
      c.numeric ? formatMetricValue(c.numeric.mean, c) : '',
      c.numeric ? formatMetricValue(c.numeric.median, c) : '',
      c.numeric ? formatMetricValue(c.numeric.min, c) : '',
      c.numeric ? formatMetricValue(c.numeric.max, c) : '',
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(schemaRows), 'Column Profile');

  // 3. Correlations sheet (if any)
  if (profile.correlations.length > 0) {
    const corrRows: (string | number)[][] = [
      ['Column A', 'Column B', 'Pearson r', 'Strength', 'Direction', 'Sample Size'],
      ...profile.correlations.map((p) => [
        String(neutralizeFormulaCell(p.colA) ?? ''),
        String(neutralizeFormulaCell(p.colB) ?? ''),
        Number(p.r.toFixed(4)),
        p.strength,
        p.direction,
        p.sampleSize,
      ]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(corrRows), 'Correlations');
  }

  // 4. Data sheet (formula-neutralized)
  const dataAoa: (string | number | boolean | null)[][] = [
    sheet.columns.map((c) => String(neutralizeFormulaCell(c) ?? '')),
    ...sheet.rows.slice(0, 50_000).map((r) =>
      sheet.columns.map((c) => {
        const val = r[c];
        if (typeof val === 'number' || typeof val === 'boolean') return val;
        return neutralizeFormulaCell(formatCellDisplay(val));
      })
    ),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dataAoa), 'Data');

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export function exportDatasetExcel(
  dataset: ParsedDataset,
  sheet: ParsedSheet,
  profile: DatasetProfile
): void {
  const bytes = buildExcelReportBuffer(dataset, sheet, profile);
  const base = sanitizeDownloadFileName(dataset.fileName.replace(/\.[^.]+$/, ''));
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, `${base}_report.xlsx`, blob.type);
}
