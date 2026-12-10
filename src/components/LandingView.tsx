import React, { useRef, useState } from 'react';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { SAMPLE_DATASETS } from '../engine/sampleData';

interface LandingViewProps {
  onFileSelected: (file: File) => Promise<void>;
  onTextPasted: (text: string, label: string) => void;
  onSampleSelected: (sampleId: string) => void;
  error: string | null;
  isLoading: boolean;
}

export const LandingView: React.FC<LandingViewProps> = React.memo(({
  onFileSelected,
  onTextPasted,
  onSampleSelected,
  error,
  isLoading,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteValue, setPasteValue] = useState('');

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await onFileSelected(files[0]);
  };

  return (
    <div className="landing-shell">
      <div className="landing-header">
        <div className="landing-eyebrow">Folio · Local Data Workbench</div>
        <h1 className="landing-title">Inspect spreadsheets, CSVs, and raw tables without setup.</h1>
        <p className="landing-sub">
          Drop any workbook or structured export below. Folio profiles columns, flags outliers, maps
          relationships, and lets you slice the underlying numbers directly in your browser.
        </p>
      </div>

      <div
        className={`dropzone ${dragging ? 'dragging' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv,.txt,.json,.jsonl,.ndjson"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="dropzone-icon">
          <Upload size={18} strokeWidth={1.75} />
        </div>
        <p className="dropzone-title">
          {isLoading ? 'Reading file…' : 'Drop a file here, or click to browse'}
        </p>
        <p className="dropzone-hint">
          Multi-sheet Excel workbooks are supported. Data stays in your browser tab.
        </p>
        <div className="format-chips">
          <span className="format-chip">.xlsx / .xls</span>
          <span className="format-chip">.csv</span>
          <span className="format-chip">.tsv</span>
          <span className="format-chip">.json / .jsonl</span>
        </div>
      </div>

      <div className="paste-toggle-row">
        <span>Have rows copied from Excel, Sheets, or an API response?</span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setShowPaste((v) => !v)}
        >
          {showPaste ? 'Hide paste box' : 'Paste raw text'}
        </button>
      </div>

      {showPaste && (
        <div className="paste-panel">
          <textarea
            className="paste-textarea"
            placeholder="Paste tab-separated cells, CSV lines, or a JSON array…"
            value={pasteValue}
            onChange={(e) => setPasteValue(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!pasteValue.trim()}
              onClick={() => onTextPasted(pasteValue, 'pasted_table.csv')}
            >
              Analyze pasted data
            </button>
          </div>
        </div>
      )}

      {error && <div className="error-banner">{error}</div>}

      <div className="samples-section">
        <div className="section-label">Sample workbooks</div>
        <div className="sample-grid">
          {SAMPLE_DATASETS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              className="sample-card"
              onClick={() => onSampleSelected(sample.id)}
            >
              <div className="sample-card-top">
                <span className="sample-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <FileSpreadsheet size={15} strokeWidth={1.75} color="#535049" />
                  {sample.label}
                </span>
                <span className="sample-badge">{sample.badge}</span>
              </div>
              <p className="sample-card-desc">{sample.description}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});
