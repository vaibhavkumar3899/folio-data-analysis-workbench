import { formatCellDisplay, formatBytes } from './formatters';
import type { DatasetProfile, ParsedDataset, ParsedSheet } from './types';

export function buildMarkdownMemo(dataset: ParsedDataset, sheet: ParsedSheet, profile: DatasetProfile): string {
  const lines: string[] = [];
  lines.push(`# Data Brief: ${dataset.fileName}`);
  lines.push('');
  lines.push(
    `- **Sheet:** ${sheet.name}  \n- **Dimensions:** ${profile.rowCount.toLocaleString()} rows × ${profile.columnCount} columns  \n- **File size:** ${formatBytes(dataset.fileSize)}  \n- **Cell completeness:** ${profile.quality.completenessScore}%`
  );
  lines.push('');
  lines.push('## Key Findings');
  lines.push('');
  if (profile.insights.length === 0) {
    lines.push('No notable statistical anomalies or trends were flagged.');
  } else {
    profile.insights.forEach((ins, idx) => {
      lines.push(`### ${idx + 1}. ${ins.headline}`);
      lines.push(ins.detail);
      if (ins.metricLabel && ins.metricValue) {
        lines.push(`- **${ins.metricLabel}:** ${ins.metricValue}`);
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
      `| ${col.name.replace(/\|/g, '\\|')} | ${col.type} | ${col.nonNullCount} | ${col.uniqueCount} | ${col.sampleValues.slice(0, 2).join(', ').replace(/\|/g, '\\|')} |`
    );
  }
  return lines.join('\n');
}

export function sheetToCsv(sheet: ParsedSheet): string {
  const escape = (val: string) => {
    if (/[",\n\r]/.test(val)) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  const header = sheet.columns.map(escape).join(',');
  const body = sheet.rows.map((row) =>
    sheet.columns.map((c) => escape(formatCellDisplay(row[c]))).join(',')
  );
  return [header, ...body].join('\n');
}

export function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
