import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { parseRawText } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';

function generateSyntheticCsv(rowCount: number): string {
  const rows: string[] = ['OrderDate,Region,Category,Units,Revenue,Profit'];
  const regions = ['North', 'South', 'East', 'West'];
  const cats = ['Software', 'Hardware', 'Services', 'Support'];
  for (let i = 0; i < rowCount; i++) {
    const m = String((i % 12) + 1).padStart(2, '0');
    const d = String((i % 28) + 1).padStart(2, '0');
    const u = (i % 20) + 1;
    const rev = u * 150 + (i % 97);
    const prof = Math.round(rev * 0.28);
    rows.push(`2025-${m}-${d},${regions[i % 4]},${cats[i % 4]},${u},${rev},${prof}`);
  }
  return rows.join('\n');
}

describe('Phase 20: Dataset Parsing & Profiling Scaling Performance (100 to 250,000 rows)', () => {
  it('benchmarks parsing and profiling across 100, 1k, 10k, 25k, 50k, 100k, and 250k rows', () => {
    const sizes = [100, 1_000, 10_000, 25_000, 50_000, 100_000, 250_000];
    const timings: {
      rows: number;
      parseMs: number;
      profileMs: number;
      totalMs: number;
      heapUsedMb: number;
    }[] = [];

    for (const size of sizes) {
      const csv = generateSyntheticCsv(size);
      const t0 = performance.now();
      const ds = parseRawText(csv, `scale_${size}.csv`, csv.length, {
        maxFileBytes: 50 * 1024 * 1024,
        maxRows: 300_000,
      });
      const t1 = performance.now();
      const prof = profileDataset(ds.sheets[0]);
      const t2 = performance.now();

      expect(prof.rowCount).toBe(size);
      timings.push({
        rows: size,
        parseMs: Number((t1 - t0).toFixed(2)),
        profileMs: Number((t2 - t1).toFixed(2)),
        totalMs: Number((t2 - t0).toFixed(2)),
        heapUsedMb: Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1)),
      });
    }

    fs.mkdirSync(path.resolve(process.cwd(), 'QA'), { recursive: true });
    fs.writeFileSync(path.resolve(process.cwd(), 'QA', 'scaling-results.json'), JSON.stringify(timings, null, 2));
  }, 150_000);
});
