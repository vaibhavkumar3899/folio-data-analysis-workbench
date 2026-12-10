import type { DataRow, DatasetProfile, ParsedSheet } from './types';

export interface CleaningSummary {
  duplicatesRemoved: number;
  whitespaceTrimmed: number;
  constantColumnsDropped: string[];
  rowsBefore: number;
  rowsAfter: number;
}

export function applyAutoCleaning(
  sheet: ParsedSheet,
  profile: DatasetProfile
): { cleanedSheet: ParsedSheet; summary: CleaningSummary } {
  const dropSet = new Set(profile.quality.constantColumns);
  const keptColumns = sheet.columns.filter((c) => !dropSet.has(c));
  const finalColumns = keptColumns.length > 0 ? keptColumns : [...sheet.columns];

  const seenRows = new Set<string>();
  const cleanedRows: DataRow[] = [];
  let duplicatesRemoved = 0;
  let whitespaceTrimmed = 0;

  for (const row of sheet.rows) {
    const nextRow: DataRow = {};
    const keyParts: string[] = [];

    for (const col of finalColumns) {
      let val = row[col];
      if (typeof val === 'string') {
        const collapsed = val.replace(/\s{2,}/g, ' ').trim();
        if (collapsed !== val) {
          whitespaceTrimmed++;
        }
        if (collapsed === '' || collapsed === 'N/A' || collapsed === 'NA' || collapsed === 'null') {
          val = null;
        } else {
          val = collapsed;
        }
      }
      Object.defineProperty(nextRow, col, {
        value: val,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      keyParts.push(val instanceof Date ? val.toISOString() : String(val ?? ''));
    }

    const rowKey = keyParts.join('\u0001');
    if (seenRows.has(rowKey)) {
      duplicatesRemoved++;
      continue;
    }
    seenRows.add(rowKey);
    cleanedRows.push(nextRow);
  }

  return {
    cleanedSheet: {
      ...sheet,
      columns: finalColumns,
      rows: cleanedRows,
      rawRowCount: cleanedRows.length,
    },
    summary: {
      duplicatesRemoved,
      whitespaceTrimmed,
      constantColumnsDropped: keptColumns.length > 0 ? profile.quality.constantColumns : [],
      rowsBefore: sheet.rows.length,
      rowsAfter: cleanedRows.length,
    },
  };
}
