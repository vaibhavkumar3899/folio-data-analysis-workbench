import type { ColumnProfile, DataValue } from './types';

export function formatMetricValue(
  value: number,
  col?: Pick<ColumnProfile, 'type' | 'numeric'>
): string {
  if (!Number.isFinite(value)) return '—';
  const sym = col?.numeric?.currencySymbol ?? '$';

  if (col?.type === 'currency') {
    const abs = Math.abs(value);
    const sign = value < 0 ? '-' : '';
    if (abs >= 1_000_000_000) return `${sign}${sym}${(abs / 1_000_000_000).toFixed(2)}B`;
    if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}${sym}${Math.round(abs).toLocaleString('en-US')}`;
    return `${sign}${sym}${abs.toLocaleString('en-US', {
      minimumFractionDigits: abs < 100 && !Number.isInteger(abs) ? 2 : 0,
      maximumFractionDigits: 2,
    })}`;
  }

  if (col?.type === 'percentage') {
    return `${value.toFixed(1)}%`;
  }

  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Number.isInteger(value)) return value.toLocaleString('en-US');
  if (abs >= 100) return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatCellDisplay(val: DataValue): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}
