import { useMemo, useRef, useState } from 'react';
import { Download, FilePlus2 } from 'lucide-react';
import { ColumnsView } from './components/ColumnsView';
import { DataGridView } from './components/DataGridView';
import { ExploreView, type ExploreState } from './components/ExploreView';
import { LandingView } from './components/LandingView';
import { OverviewView } from './components/OverviewView';
import { buildMarkdownMemo, triggerDownload } from './engine/exportReport';
import { formatBytes } from './engine/formatters';
import { parseRawText, parseUploadedFile } from './engine/parser';
import { profileDataset } from './engine/profiler';
import { SAMPLE_DATASETS } from './engine/sampleData';
import type { DatasetProfile, ParsedDataset } from './engine/types';

type ActiveTab = 'overview' | 'explore' | 'columns' | 'table';

function defaultExploreState(profile: DatasetProfile): ExploreState {
  if (profile.timeSeries) {
    return {
      chartType: 'line',
      xCol: profile.timeSeries.dateColumn,
      yCol: profile.timeSeries.metricColumn,
      agg: 'sum',
    };
  }
  const cat = profile.categoricalColumns[0] ?? profile.columns[0]?.name ?? '';
  const num = profile.numericColumns[0] ?? '';
  if (cat && num) {
    return { chartType: 'bar', xCol: cat, yCol: num, agg: 'sum' };
  }
  if (num) {
    return { chartType: 'histogram', xCol: num, yCol: num, agg: 'sum' };
  }
  return { chartType: 'bar', xCol: cat, yCol: '', agg: 'count' };
}

export function App() {
  const [dataset, setDataset] = useState<ParsedDataset | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [exploreState, setExploreState] = useState<ExploreState>({
    chartType: 'bar',
    xCol: '',
    yCol: '',
    agg: 'sum',
  });
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const replaceFileRef = useRef<HTMLInputElement | null>(null);

  const activeSheet = useMemo(() => {
    if (!dataset) return null;
    return dataset.sheets[dataset.activeSheetIndex] ?? dataset.sheets[0] ?? null;
  }, [dataset]);

  const profile = useMemo(() => {
    if (!activeSheet || activeSheet.columns.length === 0) return null;
    return profileDataset(activeSheet);
  }, [activeSheet]);

  const loadParsedDataset = (next: ParsedDataset) => {
    const sheet = next.sheets[next.activeSheetIndex];
    if (!sheet || sheet.columns.length === 0 || sheet.rows.length === 0) {
      setError('No tabular rows could be read from this file.');
      return;
    }
    const nextProfile = profileDataset(sheet);
    setDataset(next);
    setExploreState(defaultExploreState(nextProfile));
    setActiveTab('overview');
    setError(null);
  };

  const handleFileSelected = async (file: File) => {
    setIsLoading(true);
    setError(null);
    try {
      const parsed = await parseUploadedFile(file);
      loadParsedDataset(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse the selected file.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleTextPasted = (text: string, label: string) => {
    setError(null);
    try {
      const parsed = parseRawText(text, label);
      loadParsedDataset(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse pasted text.');
    }
  };

  const handleSampleSelected = (sampleId: string) => {
    const entry = SAMPLE_DATASETS.find((s) => s.id === sampleId);
    if (!entry) return;
    loadParsedDataset(entry.load());
  };

  const handleSheetSwitch = (index: number) => {
    if (!dataset) return;
    const nextDataset = { ...dataset, activeSheetIndex: index };
    const sheet = nextDataset.sheets[index];
    if (sheet) {
      const nextProf = profileDataset(sheet);
      setExploreState(defaultExploreState(nextProf));
    }
    setDataset(nextDataset);
  };

  return (
    <div>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            className="brand"
            style={{ cursor: dataset ? 'pointer' : 'default' }}
            onClick={() => {
              if (dataset) setDataset(null);
            }}
          >
            <span className="brand-mark">Folio</span>
            {!dataset && <span className="brand-tag">Data Workbench</span>}
          </div>

          {dataset && (
            <div className="file-meta-pill" title={dataset.fileName}>
              <span className="file-meta-name">{dataset.fileName}</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                {formatBytes(dataset.fileSize)}
              </span>
            </div>
          )}
        </div>

        {dataset && profile && (
          <nav className="nav-tabs" aria-label="Analysis views">
            {(
              [
                ['overview', 'Overview'],
                ['explore', 'Charts'],
                ['columns', 'Columns'],
                ['table', 'Data'],
              ] as [ActiveTab, string][]
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                className={`nav-tab ${activeTab === tab ? 'active' : ''}`}
                onClick={() => setActiveTab(tab)}
              >
                {label}
              </button>
            ))}
          </nav>
        )}

        <div className="topbar-actions">
          {dataset && activeSheet && profile ? (
            <>
              <input
                ref={replaceFileRef}
                type="file"
                accept=".xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv,.txt,.json,.jsonl,.ndjson"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileSelected(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const md = buildMarkdownMemo(dataset, activeSheet, profile);
                  const base = dataset.fileName.replace(/\.[^.]+$/, '');
                  triggerDownload(md, `${base}_brief.md`, 'text/markdown;charset=utf-8');
                }}
              >
                <Download size={13} /> Export brief
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => replaceFileRef.current?.click()}
              >
                <FilePlus2 size={13} /> Open file
              </button>
            </>
          ) : (
            <span className="panel-sub mono" style={{ fontSize: 11 }}>
              Client-side · Zero upload
            </span>
          )}
        </div>
      </header>

      {!dataset || !activeSheet || !profile ? (
        <LandingView
          onFileSelected={handleFileSelected}
          onTextPasted={handleTextPasted}
          onSampleSelected={handleSampleSelected}
          error={error}
          isLoading={isLoading}
        />
      ) : (
        <main className="container">
          <div className="dataset-header">
            <div>
              <h1 className="dataset-title">
                {dataset.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')}
              </h1>
              <div className="dataset-subtitle">
                Sheet <span className="mono">{activeSheet.name}</span> ·{' '}
                {activeSheet.headerRowIndex > 0
                  ? `Header detected on row ${activeSheet.headerRowIndex + 1} · `
                  : ''}
                {profile.rowCount.toLocaleString()} records across {profile.columnCount} columns
              </div>
            </div>

            {dataset.sheets.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="panel-sub">Workbook sheet:</span>
                <select
                  className="select-control"
                  value={dataset.activeSheetIndex}
                  onChange={(e) => handleSheetSwitch(Number(e.target.value))}
                >
                  {dataset.sheets.map((s, idx) => (
                    <option key={`${s.name}-${idx}`} value={idx}>
                      {s.name} ({s.rows.length} rows)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

          {activeTab === 'overview' && (
            <OverviewView
              sheet={activeSheet}
              profile={profile}
              onNavigateTab={setActiveTab}
              onNavigateChart={({ chartType, xCol, yCol }) => {
                setExploreState((prev) => ({
                  ...prev,
                  chartType: chartType ?? prev.chartType,
                  xCol: xCol ?? prev.xCol,
                  yCol: yCol ?? prev.yCol,
                }));
                setActiveTab('explore');
              }}
            />
          )}

          {activeTab === 'explore' && (
            <ExploreView
              sheet={activeSheet}
              profile={profile}
              state={exploreState}
              onChange={setExploreState}
            />
          )}

          {activeTab === 'columns' && <ColumnsView profile={profile} />}

          {activeTab === 'table' && (
            <DataGridView
              sheet={activeSheet}
              profile={profile}
              fileName={dataset.fileName}
            />
          )}
        </main>
      )}
    </div>
  );
}

export default App;
