import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import { sheetToCsv, triggerDownload } from '../engine/exportReport';
import { formatCellDisplay } from '../engine/formatters';
import { tryParseDate, tryParseNumeric } from '../engine/profiler';
import type { DatasetProfile, ParsedSheet } from '../engine/types';

interface DataGridViewProps {
  sheet: ParsedSheet;
  profile: DatasetProfile;
  fileName: string;
}

const PAGE_SIZE = 50;

export const DataGridView: React.FC<DataGridViewProps> = ({ sheet, profile, fileName }) => {
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(0);

  const numericSet = useMemo(
    () => new Set(profile.numericColumns),
    [profile.numericColumns]
  );
  const dateSet = useMemo(
    () => new Set(profile.dateColumns),
    [profile.dateColumns]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = sheet.rows.map((row, idx) => ({ row, originalIdx: idx + 1 }));

    if (onlyMissing) {
      list = list.filter(({ row }) =>
        sheet.columns.some((c) => row[c] === null || row[c] === undefined)
      );
    }

    if (q) {
      list = list.filter(({ row }) =>
        sheet.columns.some((c) => formatCellDisplay(row[c]).toLowerCase().includes(q))
      );
    }

    if (sortCol) {
      const isNum = numericSet.has(sortCol);
      const isDate = dateSet.has(sortCol);
      list.sort((a, b) => {
        const av = a.row[sortCol];
        const bv = b.row[sortCol];
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;

        let cmp = 0;
        if (isNum) {
          const na = tryParseNumeric(av)?.value ?? 0;
          const nb = tryParseNumeric(bv)?.value ?? 0;
          cmp = na - nb;
        } else if (isDate) {
          const da = tryParseDate(av)?.getTime() ?? 0;
          const db = tryParseDate(bv)?.getTime() ?? 0;
          cmp = da - db;
        } else {
          cmp = formatCellDisplay(av).localeCompare(formatCellDisplay(bv));
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }

    return list;
  }, [sheet, search, onlyMissing, sortCol, sortDir, numericSet, dateSet]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleRows = filteredRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleSort = (col: string) => {
    setPage(0);
    if (sortCol === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  return (
    <div className="panel">
      <div className="panel-header" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 300px' }}>
          <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
            <Search
              size={14}
              style={{ position: 'absolute', left: 10, top: 9, color: 'var(--ink-muted)' }}
            />
            <input
              type="text"
              className="text-control"
              placeholder="Filter rows…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              style={{ width: '100%', paddingLeft: 30 }}
            />
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => {
                setOnlyMissing(e.target.checked);
                setPage(0);
              }}
            />
            Rows with missing values
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="panel-sub mono">
            {filteredRows.length.toLocaleString()} of {sheet.rows.length.toLocaleString()} rows
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const csv = sheetToCsv(sheet);
              const base = fileName.replace(/\.[^.]+$/, '');
              triggerDownload(csv, `${base}_${sheet.name}.csv`, 'text/csv;charset=utf-8');
            }}
          >
            <Download size={13} /> Export CSV
          </button>
        </div>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th className="row-num-cell">#</th>
              {sheet.columns.map((col) => {
                const active = sortCol === col;
                return (
                  <th
                    key={col}
                    className="sortable"
                    style={{ textAlign: numericSet.has(col) ? 'right' : 'left' }}
                    onClick={() => handleSort(col)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {col}
                      {active && (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={sheet.columns.length + 1} style={{ padding: 28, textAlign: 'center', color: 'var(--ink-muted)' }}>
                  No rows match your filter.
                </td>
              </tr>
            ) : (
              visibleRows.map(({ row, originalIdx }) => (
                <tr key={originalIdx}>
                  <td className="row-num-cell">{originalIdx}</td>
                  {sheet.columns.map((col) => {
                    const val = row[col];
                    const disp = formatCellDisplay(val);
                    const isNum = numericSet.has(col);
                    return (
                      <td
                        key={col}
                        className={isNum ? 'num-cell' : undefined}
                        title={disp}
                      >
                        {val === null || val === undefined ? (
                          <span style={{ color: 'var(--ink-muted)', fontStyle: 'italic' }}>null</span>
                        ) : (
                          disp
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 18px',
            borderTop: '1px solid var(--border)',
            fontSize: 12,
          }}
        >
          <span className="panel-sub mono">
            Page {safePage + 1} of {totalPages}
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
