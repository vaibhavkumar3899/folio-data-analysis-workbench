import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseRawText, parseUploadedFile } from './parser';
import { profileDataset } from './profiler';
import { runNaturalQuery } from './query';
import { SAMPLE_DATASETS } from './sampleData';

describe('Data ingestion & profiling engine', () => {
  it('profiles sample CSV orders accurately including currency, dates, and insights', () => {
    const sample = SAMPLE_DATASETS[0].load();
    const sheet = sample.sheets[0];
    const profile = profileDataset(sheet);

    expect(profile.rowCount).toBe(36);
    expect(profile.columnCount).toBe(10);
    expect(profile.dateColumns).toContain('Order Date');
    expect(profile.numericColumns).toContain('Revenue');
    expect(profile.numericColumns).toContain('Profit');
    expect(profile.timeSeries).not.toBeNull();
    expect(profile.correlations.length).toBeGreaterThan(0);
    expect(profile.insights.length).toBeGreaterThanOrEqual(3);
  });

  it('parses nested JSON wrapper objects and flattens nested keys', () => {
    const jsonPayload = JSON.stringify({
      meta: { source: 'erp' },
      data: {
        records: [
          { id: 'A-1', customer: { city: 'Austin' }, amount: '$1,200.50' },
          { id: 'A-2', customer: { city: 'Seattle' }, amount: '$850.00' },
          { id: 'A-3', customer: { city: 'Austin' }, amount: '$2,100.00' },
        ],
      },
    });
    const ds = parseRawText(jsonPayload, 'export.json');
    const sheet = ds.sheets[0];
    expect(sheet.columns).toContain('customer.city');
    expect(sheet.rows.length).toBe(3);

    const profile = profileDataset(sheet);
    const amountCol = profile.columns.find((c) => c.name === 'amount');
    expect(amountCol?.type).toBe('currency');
    expect(amountCol?.numeric?.sum).toBeCloseTo(4150.5, 2);
  });

  it('parses multi-sheet Excel workbooks and detects offset headers', async () => {
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['Quarterly Report - Internal'],
      [],
      ['Month', 'Department', 'Spend'],
      ['2025-01-01', 'Engineering', 42000],
      ['2025-02-01', 'Engineering', 44500],
      ['2025-03-01', 'Design', 19000],
    ]);
    const ws2 = XLSX.utils.aoa_to_sheet([
      ['SKU', 'Stock'],
      ['X1', 12],
      ['X2', 45],
    ]);
    XLSX.utils.book_append_sheet(wb, ws1, 'Expenses');
    XLSX.utils.book_append_sheet(wb, ws2, 'Inventory');

    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const file = new File([buf], 'company_report.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const parsed = await parseUploadedFile(file);
    expect(parsed.sheets.length).toBe(2);
    expect(parsed.sheets[0].name).toBe('Expenses');
    expect(parsed.sheets[0].headerRowIndex).toBe(1); // empty row filtered, banner row 0, header row 1
    expect(parsed.sheets[0].columns).toEqual(['Month', 'Department', 'Spend']);
    expect(parsed.sheets[0].rows.length).toBe(3);
  });

  it('answers natural queries for groupings, filters, and correlations', () => {
    const sample = SAMPLE_DATASETS[0].load();
    const sheet = sample.sheets[0];
    const profile = profileDataset(sheet);

    const groupRes = runNaturalQuery('average Revenue by Region', sheet, profile);
    expect(groupRes.understood).toBe(true);
    expect(groupRes.kind).toBe('table');
    expect(groupRes.rows?.length).toBe(4);

    const filterRes = runNaturalQuery('Revenue > 4000', sheet, profile);
    expect(filterRes.understood).toBe(true);
    expect(filterRes.kind).toBe('filter');
    expect(filterRes.totalMatched).toBeGreaterThan(0);

    const corrRes = runNaturalQuery('correlation between Revenue and Profit', sheet, profile);
    expect(corrRes.understood).toBe(true);
    expect(corrRes.kind).toBe('correlation');
  });
});
