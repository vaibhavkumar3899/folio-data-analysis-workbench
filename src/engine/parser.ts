import type { WorkBook } from 'xlsx';
import Papa from 'papaparse';
import type { DataRow, DataValue, ParsedDataset, ParsedSheet } from './types';

export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.xlsx',
  '.xls',
  '.xlsm',
  '.xlsb',
  '.ods',
  '.csv',
  '.tsv',
  '.txt',
  '.json',
  '.jsonl',
  '.ndjson',
]);

export const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_MAX_TEXT_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_ROWS_PER_SHEET = 100_000;
export const MAX_COLUMNS_PER_SHEET = 300;
export const MAX_SHEETS_PER_WORKBOOK = 25;
const MAX_JSON_FLATTEN_DEPTH = 10;

const DANGEROUS_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface ParseOptions {
  maxFileBytes?: number;
  maxRows?: number;
}

export function sanitizeFileName(rawName: string): string {
  const base = rawName.replace(/^.*[/\\]/, '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return (base || 'dataset').slice(0, 180);
}

function sanitizeHeaderName(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return '';
  if (DANGEROUS_PROTOTYPE_KEYS.has(cleaned)) {
    return `col_${cleaned.replace(/^_+|_+$/g, '')}`;
  }
  return cleaned.slice(0, 120);
}

function setSafeCell(target: DataRow, key: string, value: DataValue): void {
  if (DANGEROUS_PROTOTYPE_KEYS.has(key)) return;
  target[key] = value;
}

function deduplicateHeaders(rawHeaders: unknown[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.slice(0, MAX_COLUMNS_PER_SHEET).map((h, idx) => {
    const base = sanitizeHeaderName(String(h ?? '')) || `Column ${idx + 1}`;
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

function matrixToSheet(name: string, matrix: unknown[][], maxRows = MAX_ROWS_PER_SHEET): ParsedSheet {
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

  const paddedHeaders = Array.from({ length: Math.min(maxCol, MAX_COLUMNS_PER_SHEET) }, (_, i) => rawHeaderRow[i]);
  const columns = deduplicateHeaders(paddedHeaders);
  const rows: DataRow[] = [];

  const rowLimit = Math.min(nonEmptyMatrix.length, headerIdx + 1 + maxRows);
  for (let r = headerIdx + 1; r < rowLimit; r++) {
    const sourceRow = nonEmptyMatrix[r] ?? [];
    const record: DataRow = {};
    let hasValue = false;

    for (let c = 0; c < columns.length; c++) {
      const normalized = normalizeCell(sourceRow[c]);
      setSafeCell(record, columns[c], normalized);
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

function flattenObject(
  obj: Record<string, unknown>,
  prefix = '',
  depth = 0
): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null);
  if (depth >= MAX_JSON_FLATTEN_DEPTH) {
    if (prefix) {
      out[prefix] = '[Nested depth limit reached]';
    }
    return out;
  }

  for (const [key, val] of Object.entries(obj)) {
    if (DANGEROUS_PROTOTYPE_KEYS.has(key)) continue;
    const safeKey = sanitizeHeaderName(key);
    if (!safeKey) continue;
    const path = prefix ? `${prefix}.${safeKey}` : safeKey;
    if (val !== null && typeof val === 'object' && !(val instanceof Date) && !Array.isArray(val)) {
      const nested = flattenObject(val as Record<string, unknown>, path, depth + 1);
      for (const [nk, nv] of Object.entries(nested)) {
        if (!DANGEROUS_PROTOTYPE_KEYS.has(nk)) {
          Object.defineProperty(out, nk, {
            value: nv,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      }
    } else if (Array.isArray(val)) {
      Object.defineProperty(out, path, {
        value: val
          .slice(0, 100)
          .map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v)))
          .join(', '),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      Object.defineProperty(out, path, {
        value: val,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

function extractRecordArray(parsed: unknown, maxRows = MAX_ROWS_PER_SHEET): Record<string, unknown>[] {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return [];
    if (Array.isArray(parsed[0])) {
      // Array of arrays -> convert using first row as header
      const sheet = matrixToSheet('Data', parsed as unknown[][], maxRows);
      return sheet.rows as Record<string, unknown>[];
    }
    return parsed.slice(0, maxRows).map((item) =>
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
      return extractRecordArray(bestArray, maxRows);
    }
    return [flattenObject(obj)];
  }

  return [{ Value: parsed }];
}

function objectsToSheet(name: string, records: Record<string, unknown>[], maxRows = MAX_ROWS_PER_SHEET): ParsedSheet {
  const cappedRecords = records.slice(0, maxRows);
  if (cappedRecords.length === 0) {
    return { name, columns: [], rows: [], rawRowCount: 0, headerRowIndex: 0 };
  }
  const keySet = new Set<string>();
  for (const rec of cappedRecords) {
    for (const k of Object.keys(rec)) {
      if (DANGEROUS_PROTOTYPE_KEYS.has(k)) continue;
      keySet.add(k);
      if (keySet.size >= MAX_COLUMNS_PER_SHEET) break;
    }
    if (keySet.size >= MAX_COLUMNS_PER_SHEET) break;
  }
  const columns = Array.from(keySet);
  const rows: DataRow[] = cappedRecords.map((rec) => {
    const row: DataRow = {};
    for (const col of columns) {
      setSafeCell(row, col, normalizeCell(rec[col]));
    }
    return row;
  });
  return { name, columns, rows, rawRowCount: rows.length, headerRowIndex: 0 };
}

export function parseRawText(
  text: string,
  fileName = 'pasted-data.csv',
  fileSize?: number,
  options?: ParseOptions
): ParsedDataset {
  const safeName = sanitizeFileName(fileName);
  const size = fileSize ?? new Blob([text]).size;
  const maxBytes = options?.maxFileBytes ?? DEFAULT_MAX_TEXT_BYTES;
  if (size > maxBytes) {
    throw new Error(
      `Input exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit for safe browser processing.`
    );
  }

  const maxRows = options?.maxRows && options.maxRows > 0 ? options.maxRows : MAX_ROWS_PER_SHEET;
  const trimmed = text.trim();

  // Try JSON or JSONL first if text starts with { or [
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const jsonParsed = JSON.parse(trimmed);
      const records = extractRecordArray(jsonParsed, maxRows);
      const sheet = objectsToSheet('Records', records, maxRows);
      return {
        fileName: safeName,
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
          const records = lines
            .slice(0, maxRows)
            .map((l) => flattenObject(JSON.parse(l) as Record<string, unknown>));
          const sheet = objectsToSheet('Records', records, maxRows);
          return {
            fileName: safeName,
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

  const isTab = safeName.toLowerCase().endsWith('.tsv') || result.meta.delimiter === '\t';
  const sheet = matrixToSheet('Sheet 1', result.data ?? [], maxRows);

  return {
    fileName: safeName,
    fileSize: size,
    fileKind: isTab ? 'tsv' : 'csv',
    sheets: [sheet],
    activeSheetIndex: 0,
    loadedAt: new Date().toISOString(),
  };
}

export async function parseUploadedFile(
  file: File,
  options?: ParseOptions
): Promise<ParsedDataset> {
  const safeName = sanitizeFileName(file.name);
  const lower = safeName.toLowerCase();
  const extMatch = lower.match(/(\.[a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';

  if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file extension "${ext || '(none)'}". Allowed formats: .xlsx, .xls, .csv, .tsv, .json, .jsonl.`
    );
  }

  const maxBytes = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (file.size > maxBytes) {
    throw new Error(
      `File size exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit for your current plan.`
    );
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.xlsm') || lower.endsWith('.xlsb') || lower.endsWith('.ods')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 4) {
      throw new Error('Unable to read spreadsheet archive. Ensure the workbook is valid and unencrypted.');
    }
    if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm') || lower.endsWith('.xlsb') || lower.endsWith('.ods')) {
      const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05) && (bytes[3] === 0x04 || bytes[3] === 0x06);
      if (!isZip) {
        throw new Error('Invalid or corrupted Office ZIP archive. Ensure the workbook is a valid unencrypted file.');
      }
    }
    const XLSX = await import('xlsx');
    const maxRows = options?.maxRows && options.maxRows > 0 ? options.maxRows : MAX_ROWS_PER_SHEET;
    let workbook: WorkBook;
    try {
      workbook = XLSX.read(buffer, {
        type: 'array',
        cellDates: true,
        cellNF: false,
        cellText: false,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
        bookVBA: false,
      });
    } catch {
      throw new Error('Unable to read spreadsheet archive. Ensure the workbook is valid and unencrypted.');
    }

    const sheets: ParsedSheet[] = workbook.SheetNames.slice(0, MAX_SHEETS_PER_WORKBOOK)
      .map((sheetName) => {
        const ws = workbook.Sheets[sheetName];
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
          header: 1,
          defval: null,
          blankrows: false,
          raw: true,
        });
        return matrixToSheet(sanitizeHeaderName(sheetName) || 'Sheet', matrix, maxRows);
      })
      .filter((s) => s.columns.length > 0 && s.rows.length > 0);

    if (sheets.length === 0) {
      throw new Error('The workbook appears to contain no readable tabular data.');
    }

    return {
      fileName: safeName,
      fileSize: file.size,
      fileKind: 'excel',
      sheets,
      activeSheetIndex: 0,
      loadedAt: new Date().toISOString(),
    };
  }

  const text = await file.text();
  return parseRawText(text, safeName, file.size, options);
}
