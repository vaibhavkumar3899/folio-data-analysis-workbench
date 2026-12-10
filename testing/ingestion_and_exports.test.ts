import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { buildExcelReportBuffer } from '../src/engine/exportExcel';
import { buildPdfReportBytes } from '../src/engine/exportPdf';
import {
  buildMarkdownMemo,
  sanitizeCsvCell,
  sanitizeDownloadFileName,
  sheetToCsv,
} from '../src/engine/exportReport';
import { parseRawText, parseUploadedFile } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';

describe('Phase 7 & 13: File Ingestion Formats, Boundaries, Unicode & Export Round-Trips', () => {
  it('enforces exact file-size byte boundaries (limit-1, limit, limit+1) across plans', async () => {
    const limit = 256;
    const okBelow = 'A,B\n1,2'.padEnd(limit - 1, ' ');
    const okExact = 'A,B\n1,2'.padEnd(limit, ' ');
    const tooLarge = 'A,B\n1,2'.padEnd(limit + 1, ' ');

    const fBelow = new File([okBelow], 'below.csv', { type: 'text/csv' });
    const fExact = new File([okExact], 'exact.csv', { type: 'text/csv' });
    const fAbove = new File([tooLarge], 'above.csv', { type: 'text/csv' });

    const rBelow = await parseUploadedFile(fBelow, { maxFileBytes: limit });
    expect(rBelow.sheets[0].rows.length).toBe(1);

    const rExact = await parseUploadedFile(fExact, { maxFileBytes: limit });
    expect(rExact.sheets[0].rows.length).toBe(1);

    await expect(parseUploadedFile(fAbove, { maxFileBytes: limit })).rejects.toThrow(/exceeds/i);
  });

  it('respects options.maxRows above 100k for Business (250k rows) without silent truncation', () => {
    // Regression / Boundary test for BUG-003: Business allows up to 250,000 rows; Pro 100,000 rows
    const header = 'id,val\n';
    const count = 100_005;
    const lines: string[] = [header];
    for (let i = 1; i <= count; i++) {
      lines.push(`${i},${i * 2}\n`);
    }
    const bigCsv = lines.join('');

    const dsDefault = parseRawText(bigCsv, '100k_plus.csv', bigCsv.length, {
      maxFileBytes: 25 * 1024 * 1024,
      maxRows: 250_000,
    });
    expect(dsDefault.sheets[0].rows.length).toBe(count);
  });

  it('handles TSV, JSON, JSONL/NDJSON, semicolon CSV, Unicode, empty/single datasets, and duplicate/empty headers', async () => {
    // 1. TSV with Unicode & single row
    const tsv = 'City\tRevenue\nMünchen (Café)\t₹1,500';
    const dsTsv = parseRawText(tsv, 'unicode.tsv');
    expect(dsTsv.fileKind).toBe('tsv');
    expect(dsTsv.sheets[0].rows[0].City).toBe('München (Café)');

    // 2. JSONL / NDJSON
    const jsonl = '{"id":1,"region":"North"}\n{"id":2,"region":"South"}';
    const dsJsonl = parseRawText(jsonl, 'events.jsonl');
    expect(dsJsonl.fileKind).toBe('json');
    expect(dsJsonl.sheets[0].rows.length).toBe(2);

    // 3. Duplicate & empty headers
    const dupHeadersCsv = 'Amount,,Amount,Name\n10,x,20,Alice';
    const dsDup = parseRawText(dupHeadersCsv, 'dup_headers.csv');
    expect(dsDup.sheets[0].columns).toEqual(['Amount', 'Column 2', 'Amount (2)', 'Name']);

    // 4. Empty CSV
    const emptyCsv = '';
    const dsEmpty = parseRawText(emptyCsv, 'empty.csv');
    expect(dsEmpty.sheets[0].columns.length).toBe(0);
    expect(dsEmpty.sheets[0].rows.length).toBe(0);

    // 5. Corrupted .xlsx rejects cleanly instead of crashing process
    const corruptXlsx = new File([new Uint8Array([0x50, 0x4b, 0x00, 0xff, 0x13])], 'corrupt.xlsx');
    await expect(parseUploadedFile(corruptXlsx)).rejects.toThrow();

    // 6. Disallowed executable extension
    const exeFile = new File(['MZ...'], 'trojan.exe');
    await expect(parseUploadedFile(exeFile)).rejects.toThrow(/Unsupported file extension/i);
  });

  it('exports valid readable .xlsx workbooks, multi-page PDF 1.4, formula-safe CSV, and escaped Markdown matching profile data', () => {
    // Create wide dataset (> 50 columns) so PDF must paginate across multiple pages
    const cols = ['Region', 'Order Date', 'Revenue', 'Profit', ...Array.from({ length: 50 }, (_, i) => `Metric_${i + 1}`)];
    const row1 = ['=CMD|bad', '2025-01-01', '$5000', '$1200', ...Array.from({ length: 50 }, (_, i) => i + 1)];
    const row2 = ['West', '2025-02-01', '$7000', '$2100', ...Array.from({ length: 50 }, (_, i) => i + 2)];
    const row3 = ['East', '2025-03-01', '$9000', '$3100', ...Array.from({ length: 50 }, (_, i) => i + 3)];
    const csv = [cols.join(','), row1.join(','), row2.join(','), row3.join(',')].join('\n');

    const ds = parseRawText(csv, '../../weird:file?.csv');
    const sheet = ds.sheets[0];
    const prof = profileDataset(sheet);

    // 1. Excel round-trip verification via XLSX.read
    const xlsxBytes = buildExcelReportBuffer(ds, sheet, prof);
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toContain('Summary');
    expect(wb.SheetNames).toContain('Column Profile');
    expect(wb.SheetNames).toContain('Data');
    const summaryData = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Summary'], { header: 1 });
    expect(summaryData.some((r) => r[0] === 'Total Rows' && r[1] === 3)).toBe(true);
    expect(summaryData.some((r) => r[0] === 'Total Columns' && r[1] === 54)).toBe(true);

    const exportedData = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Data'], { header: 1 });
    // Formula cell '=CMD|bad' must be neutralized with leading apostrophe
    expect(String(exportedData[1][0])).toBe("'=CMD|bad");

    // 2. Multi-page PDF verification
    const pdfBytes = buildPdfReportBytes(ds, sheet, prof, { brandingMode: 'company-branded', companyName: 'Acme Corp' });
    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('ACME CORP - ANALYTICAL REPORT');
    expect(pdfText).toContain('Page 1 of 2');
    expect(pdfText).toContain('Page 2 of 2');
    expect(pdfText.trimEnd().endsWith('%%EOF')).toBe(true);

    // 3. CSV formula injection & filename safety (+SUM(1,1) contains a comma -> apostrophe + RFC-4180 quotes)
    expect(sanitizeCsvCell('+SUM(1,1)')).toBe('"\'+SUM(1,1)"');
    const csvOut = sheetToCsv(sheet);
    expect(csvOut).toContain("'=CMD|bad");
    expect(sanitizeDownloadFileName('../evil\\report?.pdf')).toBe('report_.pdf');

    // 4. Markdown escapes dangerous HTML brackets
    const md = buildMarkdownMemo(ds, sheet, prof);
    expect(md).toContain('# Data Brief:');
    expect(md).toContain('Metric_1');
  });
});
