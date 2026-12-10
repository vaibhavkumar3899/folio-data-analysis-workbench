import { formatBytes, formatMetricValue } from './formatters';
import { sanitizeDownloadFileName, triggerDownload } from './exportReport';
import type { PdfBrandingMode } from './entitlements';
import type { DatasetProfile, ParsedDataset, ParsedSheet } from './types';

export interface PdfExportOptions {
  brandingMode?: PdfBrandingMode;
  companyName?: string;
}

function sanitizePdfText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u00B7/g, '|')
    .replace(/\u03C3/g, 'sigma')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E]/g, '?')
    .trim();
}

function escapePdfLiteral(text: string): string {
  return sanitizePdfText(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

interface PdfLine {
  text: string;
  font: 'F1' | 'F2' | 'F3'; // F1=Helvetica, F2=Helvetica-Bold, F3=Courier
  size: number;
  indent?: number;
  spaceAfter?: number;
  ruleBelow?: boolean;
}

function buildContentLines(
  dataset: ParsedDataset,
  sheet: ParsedSheet,
  profile: DatasetProfile,
  options?: PdfExportOptions
): PdfLine[] {
  const lines: PdfLine[] = [];
  const branding = options?.brandingMode ?? 'standard';
  const brandHeader =
    branding === 'company-branded' && options?.companyName?.trim()
      ? `${options.companyName.trim().toUpperCase()} - ANALYTICAL REPORT`
      : branding === 'watermark-free'
        ? 'EXECUTIVE ANALYTICAL REPORT'
        : 'FOLIO DATA WORKBENCH - STANDARD ANALYTICAL REPORT';

  lines.push({
    text: brandHeader,
    font: 'F3',
    size: 9,
    spaceAfter: 6,
  });
  lines.push({
    text: dataset.fileName,
    font: 'F2',
    size: 18,
    spaceAfter: 6,
  });
  lines.push({
    text: `Sheet: ${sheet.name} | Size: ${formatBytes(dataset.fileSize)} | Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    font: 'F1',
    size: 10,
    spaceAfter: 10,
    ruleBelow: true,
  });

  lines.push({
    text: '1. DATASET OVERVIEW & DATA HYGIENE',
    font: 'F2',
    size: 12,
    spaceAfter: 6,
  });

  const totalOutliers = profile.columns.reduce(
    (acc, col) => acc + (col.numeric?.outliers.length ?? 0),
    0
  );
  const kpiLines = [
    `Rows: ${profile.rowCount.toLocaleString()}   |   Columns: ${profile.columnCount} (${profile.numericColumns.length} numeric, ${profile.categoricalColumns.length} categorical, ${profile.dateColumns.length} date)`,
    `Completeness Score: ${profile.quality.completenessScore}%   |   Duplicate Rows: ${profile.quality.duplicateRowCount.toLocaleString()}   |   Flagged Outliers: ${totalOutliers}`,
  ];
  for (const kpi of kpiLines) {
    lines.push({ text: kpi, font: 'F3', size: 9.5, indent: 8, spaceAfter: 4 });
  }
  if (profile.quality.highMissingColumns.length > 0) {
    const sparse = profile.quality.highMissingColumns
      .slice(0, 4)
      .map((c) => `${c.column} (${c.missingPct}% missing)`)
      .join(', ');
    lines.push({
      text: `Sparse columns: ${sparse}`,
      font: 'F1',
      size: 9.5,
      indent: 8,
      spaceAfter: 6,
    });
  }

  lines.push({ text: '', font: 'F1', size: 8, spaceAfter: 6, ruleBelow: true });

  lines.push({
    text: '2. KEY ANALYTICAL FINDINGS',
    font: 'F2',
    size: 12,
    spaceAfter: 6,
  });

  if (profile.insights.length === 0) {
    lines.push({
      text: 'No notable statistical anomalies, correlations, or trends were detected.',
      font: 'F1',
      size: 10,
      indent: 8,
      spaceAfter: 8,
    });
  } else {
    profile.insights.slice(0, 8).forEach((ins, idx) => {
      const metricPart =
        ins.metricLabel && ins.metricValue ? ` [${ins.metricLabel}: ${ins.metricValue}]` : '';
      const headerWrapped = wrapText(
        `${idx + 1}. [${ins.category.toUpperCase()}] ${ins.headline}${metricPart}`,
        84
      );
      headerWrapped.forEach((part, pIdx) => {
        lines.push({
          text: part,
          font: 'F2',
          size: 10,
          indent: 8,
          spaceAfter: pIdx === headerWrapped.length - 1 ? 3 : 2,
        });
      });

      const detailWrapped = wrapText(ins.detail, 88);
      detailWrapped.forEach((part, pIdx) => {
        lines.push({
          text: part,
          font: 'F1',
          size: 9.5,
          indent: 18,
          spaceAfter: pIdx === detailWrapped.length - 1 ? 7 : 2,
        });
      });
    });
  }

  if (profile.correlations.length > 0) {
    lines.push({ text: '', font: 'F1', size: 6, spaceAfter: 4, ruleBelow: true });
    lines.push({
      text: '3. STRONGEST NUMERIC CORRELATIONS',
      font: 'F2',
      size: 12,
      spaceAfter: 6,
    });
    for (const pair of profile.correlations.slice(0, 6)) {
      lines.push({
        text: `${pair.colA} vs. ${pair.colB}: r = ${pair.r.toFixed(3)} (${pair.strength} ${pair.direction}, n=${pair.sampleSize})`,
        font: 'F3',
        size: 9.5,
        indent: 8,
        spaceAfter: 4,
      });
    }
  }

  lines.push({ text: '', font: 'F1', size: 6, spaceAfter: 4, ruleBelow: true });
  lines.push({
    text: `${profile.correlations.length > 0 ? '4' : '3'}. COLUMN SCHEMA & SUMMARY`,
    font: 'F2',
    size: 12,
    spaceAfter: 6,
  });

  lines.push({
    text: `${'Column'.padEnd(24)} ${'Type'.padEnd(13)} ${'Non-Null'.padStart(9)} ${'Unique'.padStart(8)}  Summary`,
    font: 'F3',
    size: 8.5,
    indent: 4,
    spaceAfter: 4,
    ruleBelow: true,
  });

  for (const col of profile.columns.slice(0, 45)) {
    const colLabel = sanitizePdfText(col.name).slice(0, 22).padEnd(24);
    const typeLabel = col.type.padEnd(13);
    const nonNull = String(col.nonNullCount).padStart(9);
    const unique = String(col.uniqueCount).padStart(8);

    let summary = '-';
    if (col.numeric) {
      summary = `med ${formatMetricValue(col.numeric.median, col)} (min ${formatMetricValue(col.numeric.min, col)}, max ${formatMetricValue(col.numeric.max, col)})`;
    } else if (col.date) {
      summary = `${col.date.min.toISOString().slice(0, 10)} to ${col.date.max.toISOString().slice(0, 10)}`;
    } else if (col.topValues[0]) {
      summary = `top "${sanitizePdfText(col.topValues[0].value).slice(0, 18)}"`;
    }

    lines.push({
      text: `${colLabel} ${typeLabel} ${nonNull} ${unique}  ${summary.slice(0, 34)}`,
      font: 'F3',
      size: 8.5,
      indent: 4,
      spaceAfter: 3,
    });
  }

  return lines;
}

/**
 * Generates a pure PDF 1.4 document binary without HTML/DOM rendering
 * or external unsafe template evaluation.
 */
export function buildPdfReportBytes(
  dataset: ParsedDataset,
  sheet: ParsedSheet,
  profile: DatasetProfile,
  options?: PdfExportOptions
): Uint8Array {
  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 46;
  const topY = pageHeight - 52;
  const bottomY = 56;
  const branding = options?.brandingMode ?? 'standard';

  const contentLines = buildContentLines(dataset, sheet, profile, options);
  const pagesOps: string[][] = [[]];
  let cursorY = topY;

  for (const item of contentLines) {
    const step = item.size + (item.spaceAfter ?? 4);
    if (cursorY - step < bottomY) {
      pagesOps.push([]);
      cursorY = topY;
    }

    const pageIdx = pagesOps.length - 1;
    const x = marginX + (item.indent ?? 0);

    if (item.text) {
      pagesOps[pageIdx].push(
        `BT /${item.font} ${item.size} Tf 0.1 0.1 0.09 rg ${x} ${cursorY.toFixed(1)} Td (${escapePdfLiteral(item.text)}) Tj ET`
      );
    }

    if (item.ruleBelow) {
      const ruleY = cursorY - Math.max(4, item.size * 0.45);
      pagesOps[pageIdx].push(
        `0.85 0.84 0.80 RG 0.6 w ${marginX} ${ruleY.toFixed(1)} m ${pageWidth - marginX} ${ruleY.toFixed(1)} l S`
      );
      cursorY -= 6;
    }

    cursorY -= step;
  }

  const totalPages = pagesOps.length;
  const footerBrand =
    branding === 'company-branded' && options?.companyName?.trim()
      ? `${options.companyName.trim()} | Confidential Report`
      : branding === 'watermark-free'
        ? 'Client-side analytical report'
        : 'Generated with Folio Workbench (Standard Edition)';

  pagesOps.forEach((ops, idx) => {
    ops.push(
      `BT /F3 8 Tf 0.48 0.47 0.44 rg ${marginX} 32 Td (${escapePdfLiteral(`${footerBrand} · Page ${idx + 1} of ${totalPages}`)}) Tj ET`
    );
  });

  // Build PDF objects:
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5: F3 Courier
  // Then per page: Page obj + Content stream obj
  const objects: string[] = [];
  const pageObjIds: number[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(''); // Placeholder for 2 0 obj (Pages)
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n');

  let nextId = 6;
  for (const ops of pagesOps) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjIds.push(pageId);

    const stream = ops.join('\n');
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`;

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const pushStr = (s: string) => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    byteLength += bytes.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  for (const obj of objects) {
    offsets.push(byteLength);
    pushStr(obj);
  }

  const xrefOffset = byteLength;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const output = new Uint8Array(byteLength);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

export function exportDatasetPdf(
  dataset: ParsedDataset,
  sheet: ParsedSheet,
  profile: DatasetProfile,
  options?: PdfExportOptions
): void {
  const bytes = buildPdfReportBytes(dataset, sheet, profile, options);
  const base = sanitizeDownloadFileName(dataset.fileName.replace(/\.[^.]+$/, ''));
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  triggerDownload(blob, `${base}_report.pdf`, 'application/pdf');
}
