import * as XLSX from 'xlsx';
import Papa from 'papaparse';
import type { DataRow, DataValue, ParsedDataset, ParsedSheet } from './types';

function deduplicateHeaders(rawHeaders: unknown[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((h, idx) => {
    const base = String(h ?? '').trim() || `Column ${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function normalizeCell(val: unknown): DataValue {
  if (val === undefined || val === null) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val;
  }
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const str = String(val).trim();
  if (str === '' || str === '—' || str === 'N/A' || str === 'NA' || str === 'null' || str === 'NULL' || str === 'NaN') {
    return null;
  }
  return str;
}

/**
 * Finds the most likely header row in a 2D sheet array by scoring rows
 * based on non-empty string cells before numeric data begins.
 */
function detectHeaderRowIndex(matrix: unknown[][]): number {
  const scanLimit = Math.min(matrix.length, 15);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < scanLimit; i++) {
    const row = matrix[i] ?? [];
    const nonEmpty = row.filter((c) => c !== null && c !== undefined && String(c).trim() !== '');
    if (nonEmpty.length === 0) continue;

    const stringCells = nonEmpty.filter((c) => typeof c === 'string' && Number.isNaN(Number(c)));
    const nextRow = matrix[i + 1] ?? [];
    const nextNonEmpty = nextRow.filter((c) => c !== null && c !== undefined && String(c).trim() !== '').length;

    // Prefer rows with multiple distinct text headers followed by populated rows
    const uniqueStrings = new Set(stringCells.map((c) => String(c).trim().toLowerCase())).size;
    const score = uniqueStrings * 2 + nonEmpty.length + (nextNonEmpty >= Math.max(1, nonEmpty.length * 0.5) ? 3 : 0);

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function matrixToSheet(name: string, matrix: unknown[][]): ParsedSheet {
  const nonEmptyMatrix = matrix.filter((row) =>
    Array.isArray(row) && row.some((c) => c !== null && c !== undefined && String(c).trim() !== '')
  );

  if (nonEmptyMatrix.length === 0) {
    return { name, columns: [], rows: [], rawRowCount: 0, headerRowIndex: 0 };
  }

  const headerIdx = detectHeaderRowIndex(nonEmptyMatrix);
  const rawHeaderRow = nonEmptyMatrix[headerIdx] ?? [];

  // Trim trailing completely empty columns across the dataset
  let maxCol = rawHeaderRow.length;
  for (let r = headerIdx; r < nonEmptyMatrix.length; r++) {
    const row = nonEmptyMatrix[r];
    for (let c = row.length - 1; c >= 0; c--) {
      if (row[c] !== null && row[c] !== undefined && String(row[c]).trim() !== '') {
        maxCol = Math.max(maxCol, c + 1);
        break;
      }
    }
  }

  const paddedHeaders = Array.from({ length: maxCol }, (_, i) => rawHeaderRow[i]);
  const columns = deduplicateHeaders(paddedHeaders);
  const rows: DataRow[] = [];

  for (let r = headerIdx + 1; r < nonEmptyMatrix.length; r++) {
    const sourceRow = nonEmptyMatrix[r] ?? [];
    const record: DataRow = {};
    let hasValue = false;

    for (let c = 0; c < columns.length; c++) {
      const normalized = normalizeCell(sourceRow[c]);
      record[columns[c]] = normalized;
      if (normalized !== null) hasValue = true;
    }
    if (hasValue) {
      rows.push(record);
    }
  }

  return {
    name,
    columns,
    rows,
    rawRowCount: rows.length,
    headerRowIndex: headerIdx,
  };
}

function flattenObject(obj: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (val !== null && typeof val === 'object' && !(val instanceof Date) && !Array.isArray(val)) {
      Object.assign(out, flattenObject(val as Record<string, unknown>, path));
    } else if (Array.isArray(val)) {
      out[path] = val.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ');
    } else {
      out[path] = val;
    }
  }
  return out;
}

function extractRecordArray(parsed: unknown): Record<string, unknown>[] {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return [];
    if (Array.isArray(parsed[0])) {
      // Array of arrays -> convert using first row as header
      const sheet = matrixToSheet('Data', parsed as unknown[][]);
      return sheet.rows as Record<string, unknown>[];
    }
    return parsed.map((item) =>
      item && typeof item === 'object' ? flattenObject(item as Record<string, unknown>) : { Value: item }
    );
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    // Search for the largest array of objects inside top-level or one-level nested wrappers
    let bestArray: unknown[] | null = null;
    for (const val of Object.values(obj)) {
      if (Array.isArray(val) && (!bestArray || val.length > bestArray.length)) {
        bestArray = val;
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        for (const innerVal of Object.values(val as Record<string, unknown>)) {
          if (Array.isArray(innerVal) && (!bestArray || innerVal.length > bestArray.length)) {
            bestArray = innerVal;
          }
        }
      }
    }
    if (bestArray) {
      return extractRecordArray(bestArray);
    }
    return [flattenObject(obj)];
  }

  return [{ Value: parsed }];
}

function objectsToSheet(name: string, records: Record<string, unknown>[]): ParsedSheet {
  if (records.length === 0) {
    return { name, columns: [], rows: [], rawRowCount: 0, headerRowIndex: 0 };
  }
  const keySet = new Set<string>();
  for (const rec of records) {
    for (const k of Object.keys(rec)) {
      keySet.add(k);
    }
  }
  const columns = Array.from(keySet);
  const rows: DataRow[] = records.map((rec) => {
    const row: DataRow = {};
    for (const col of columns) {
      row[col] = normalizeCell(rec[col]);
    }
    return row;
  });
  return { name, columns, rows, rawRowCount: rows.length, headerRowIndex: 0 };
}

export function parseRawText(text: string, fileName = 'pasted-data.csv', fileSize?: number): ParsedDataset {
  const trimmed = text.trim();
  const size = fileSize ?? new Blob([text]).size;

  // Try JSON or JSONL first if text starts with { or [
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const jsonParsed = JSON.parse(trimmed);
      const records = extractRecordArray(jsonParsed);
      const sheet = objectsToSheet('Records', records);
      return {
        fileName,
        fileSize: size,
        fileKind: 'json',
        sheets: [sheet],
        activeSheetIndex: 0,
        loadedAt: new Date().toISOString(),
      };
    } catch {
      // Try NDJSON / JSONL
      const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1 && lines.every((l) => l.startsWith('{'))) {
        try {
          const records = lines.map((l) => flattenObject(JSON.parse(l) as Record<string, unknown>));
          const sheet = objectsToSheet('Records', records);
          return {
            fileName,
            fileSize: size,
            fileKind: 'json',
            sheets: [sheet],
            activeSheetIndex: 0,
            loadedAt: new Date().toISOString(),
          };
        } catch {
          // Fall through to CSV parser
        }
      }
    }
  }

  // Fallback to PapaParse with delimiter auto-detection
  const result = Papa.parse<unknown[]>(trimmed, {
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
  });

  const isTab = fileName.toLowerCase().endsWith('.tsv') || result.meta.delimiter === '\t';
  const sheet = matrixToSheet('Sheet 1', result.data ?? []);

  return {
    fileName,
    fileSize: size,
    fileKind: isTab ? 'tsv' : 'csv',
    sheets: [sheet],
    activeSheetIndex: 0,
    loadedAt: new Date().toISOString(),
  };
}

export async function parseUploadedFile(file: File): Promise<ParsedDataset> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.xlsm') || lower.endsWith('.xlsb') || lower.endsWith('.ods')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, {
      type: 'array',
      cellDates: true,
      cellNF: false,
      cellText: false,
    });

    const sheets: ParsedSheet[] = workbook.SheetNames.map((sheetName) => {
      const ws = workbook.Sheets[sheetName];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
        header: 1,
        defval: null,
        blankrows: false,
      });
      return matrixToSheet(sheetName, matrix);
    }).filter((s) => s.columns.length > 0);

    if (sheets.length === 0) {
      throw new Error('The workbook appears to contain no readable tabular data.');
    }

    return {
      fileName: file.name,
      fileSize: file.size,
      fileKind: 'excel',
      sheets,
      activeSheetIndex: 0,
      loadedAt: new Date().toISOString(),
    };
  }

  const text = await file.text();
  return parseRawText(text, file.name, file.size);
}
