import { formatCellDisplay, formatBytes } from './formatters';
import type { DatasetProfile, ParsedDataset, ParsedSheet } from './types';

const FORMULA_TRIGGER_RE = /^[\t\r ]*[=+\-@]/;

/**
 * Neutralizes CSV/Spreadsheet Formula Injection (CWE-1236) by prefixing
 * values that start with formula trigger characters (=, +, -, @, tab, CR)
 * with a single quote before RFC-4180 CSV quoting.
 */
export function sanitizeCsvCell(rawValue: string): string {
  const neutralized = FORMULA_TRIGGER_RE.test(rawValue) ? `'${rawValue}` : rawValue;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function sanitizeDownloadFileName(rawName: string): string {
  const cleaned = rawName
    .replace(/^.*[/\\]/, '')
    .replace(/[<>:"/\\|?*\u0000-\u001F\u007F]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();
  return (cleaned || 'export').slice(0, 140);
}

function escapeMarkdownText(val: string): string {
  return val.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/[|\\<>`]/g, '\\$&');
}

export function buildMarkdownMemo(dataset: ParsedDataset, sheet: ParsedSheet, profile: DatasetProfile): string {
  const lines: string[] = [];
  lines.push(`# Data Brief: ${escapeMarkdownText(dataset.fileName)}`);
  lines.push('');
  lines.push(
    `- **Sheet:** ${escapeMarkdownText(sheet.name)}  \n- **Dimensions:** ${profile.rowCount.toLocaleString()} rows × ${profile.columnCount} columns  \n- **File size:** ${formatBytes(dataset.fileSize)}  \n- **Cell completeness:** ${profile.quality.completenessScore}%`
  );
  lines.push('');
  lines.push('## Key Findings');
  lines.push('');
  if (profile.insights.length === 0) {
    lines.push('No notable statistical anomalies or trends were flagged.');
  } else {
    profile.insights.forEach((ins, idx) => {
      lines.push(`### ${idx + 1}. ${escapeMarkdownText(ins.headline)}`);
      lines.push(escapeMarkdownText(ins.detail));
      if (ins.metricLabel && ins.metricValue) {
        lines.push(`- **${escapeMarkdownText(ins.metricLabel)}:** ${escapeMarkdownText(ins.metricValue)}`);
      }
      lines.push('');
    });
  }

  lines.push('## Column Summary');
  lines.push('');
  lines.push('| Column | Type | Non-Null | Unique | Sample |');
  lines.push('| --- | --- | ---: | ---: | --- |');
  for (const col of profile.columns) {
    lines.push(
      `| ${escapeMarkdownText(col.name)} | ${col.type} | ${col.nonNullCount} | ${col.uniqueCount} | ${escapeMarkdownText(col.sampleValues.slice(0, 2).join(', '))} |`
    );
  }
  return lines.join('\n');
}

export function sheetToCsv(sheet: ParsedSheet): string {
  const header = sheet.columns.map(sanitizeCsvCell).join(',');
  const body = sheet.rows.map((row) =>
    sheet.columns.map((c) => sanitizeCsvCell(formatCellDisplay(row[c]))).join(',')
  );
  return [header, ...body].join('\n');
}

export function triggerDownload(
  content: BlobPart,
  filename: string,
  mimeType: string
) {
  const safeName = sanitizeDownloadFileName(filename);
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
