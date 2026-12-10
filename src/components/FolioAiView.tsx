import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { runFolioAiTurn } from '../engine/aiAgent';
import {
  executeAiTool,
  type AiChartSpec,
  type AiDashboardSpec,
  type AiTableSpec,
} from '../engine/aiTools';
import type { CleaningSummary } from '../engine/cleaning';
import { triggerDownload } from '../engine/exportReport';
import { SAMPLE_DATASETS } from '../engine/sampleData';
import type { DatasetProfile, ParsedDataset, ParsedSheet } from '../engine/types';
import {
  deleteAiConversation,
  deleteAiDashboard,
  fetchAiConversations,
  fetchAiStatus,
  fetchSavedDashboards,
  saveAiDashboard,
  saveAiReportRecord,
  type AiConversationDto,
  type AiStatusPayload,
  type SavedDashboardDto,
  type UserProfile,
} from '../lib/supabase';
import { AiChartRenderer, AiDashboardBuilder } from './AiDashboardBuilder';

export const SUGGESTED_AI_PROMPTS = [
  'Analyze my complete dataset.',
  'Clean this dataset.',
  'Find missing values and duplicates.',
  'Show the top five products by revenue.',
  'Identify unusual transactions.',
  'Generate a sales dashboard.',
  "Predict next month's sales.",
  'Generate a professional PDF report.',
  'Suggest business improvements.',
];

interface ChatUiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  planSteps?: string[];
  toolCalls?: { tool: string; summary: string; ok: boolean }[];
  charts?: AiChartSpec[];
  tables?: AiTableSpec[];
  dashboard?: AiDashboardSpec;
  pendingCleanConfirmation?: CleaningSummary;
  followUps?: string[];
  provider?: string;
  model?: string;
  tokens?: number;
  costInr?: number;
}

interface FolioAiViewProps {
  variant: 'workspace' | 'sidebar';
  currentUser: UserProfile | null;
  dataset: ParsedDataset | null;
  activeSheet: ParsedSheet | null;
  profile: DatasetProfile | null;
  onSelectSampleDataset: (sampleId: string) => void;
  onApplyClean: (cleanedSheet: ParsedSheet, summary: CleaningSummary) => void;
  onExportPdf: () => void;
  onExportExcel: () => void;
  onRequireAuth: () => void;
  onRequireUpgrade: (title: string, reason: string) => void;
  onCloseSidebar?: () => void;
}

export const FolioAiView: React.FC<FolioAiViewProps> = ({
  variant,
  currentUser,
  dataset,
  activeSheet,
  profile,
  onSelectSampleDataset,
  onApplyClean,
  onExportPdf,
  onExportExcel,
  onRequireAuth,
  onRequireUpgrade,
  onCloseSidebar,
}) => {
  const [status, setStatus] = useState<AiStatusPayload | null>(null);
  const [conversations, setConversations] = useState<AiConversationDto[]>([]);
  const [savedDashboards, setSavedDashboards] = useState<SavedDashboardDto[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);

  const [input, setInput] = useState('');
  const [runningStage, setRunningStage] = useState<string | null>(null);
  const [allowExternalAi, setAllowExternalAi] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);
  const [showSavedDashboards, setShowSavedDashboards] = useState(false);

  const loadMeta = async () => {
    try {
      const st = await fetchAiStatus();
      setStatus(st);
      if (currentUser) {
        const [convs, dashes] = await Promise.all([
          fetchAiConversations(),
          fetchSavedDashboards(),
        ]);
        setConversations(convs.conversations);
        setSavedDashboards(dashes.dashboards);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadMeta();
  }, [currentUser]);

  const handleNewConversation = () => {
    setActiveConvId(undefined);
    setMessages([]);
    setError(null);
    setShowSavedDashboards(false);
  };

  const handleSelectConversation = (conv: AiConversationDto) => {
    setActiveConvId(conv.id);
    setShowSavedDashboards(false);
    setMessages(
      conv.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        planSteps: m.planSteps,
        toolCalls: m.toolCalls,
        charts: (m.artifacts?.charts as AiChartSpec[] | undefined) ?? [],
        tables: (m.artifacts?.tables as AiTableSpec[] | undefined) ?? [],
        dashboard: m.artifacts?.dashboard as AiDashboardSpec | undefined,
        followUps: m.followUps,
        provider: m.provider,
        model: m.model,
        tokens: m.promptTokens + m.completionTokens,
        costInr: m.costInr,
      }))
    );
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await deleteAiConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) handleNewConversation();
    } catch {
      // ignore
    }
  };

  const sendPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || runningStage) return;
    setError(null);
    setFailedPrompt(null);

    if (!currentUser) {
      onRequireAuth();
      return;
    }

    if (!dataset || !activeSheet || !profile) {
      setError('Load or select a dataset first so Folio AI can inspect its schema.');
      return;
    }

    const userMsg: ChatUiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setRunningStage('Initializing Folio AI…');

    try {
      const turn = await runFolioAiTurn({
        prompt: clean,
        conversationId: activeConvId,
        allowExternalAi,
        ctx: {
          dataset,
          sheet: activeSheet,
          profile,
          onApplyClean,
          onExportPdf,
          onExportExcel,
        },
        onProgress: setRunningStage,
      });

      setActiveConvId(turn.conversationId);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              remaining: turn.remaining,
              limit: turn.limit,
              used: turn.limit - turn.remaining,
            }
          : prev
      );

      const assistantMsg: ChatUiMessage = {
        id: turn.messageId,
        role: 'assistant',
        content: turn.answer,
        planSteps: turn.planSteps,
        toolCalls: turn.toolCalls,
        charts: turn.charts,
        tables: turn.tables,
        dashboard: turn.dashboard,
        pendingCleanConfirmation: turn.pendingCleanConfirmation,
        followUps: turn.followUps,
        provider: turn.provider,
        model: turn.model,
        tokens: turn.promptTokens + turn.completionTokens,
        costInr: turn.costInr,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      void loadMeta();
    } catch (err) {
      // Remove the failed optimistic user message so the empty state/history stays consistent and offer 1-click Retry
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
      const msg = err instanceof Error ? err.message : 'Unable to complete AI analysis.';
      if (/limit|quota|upgrade/i.test(msg)) {
        onRequireUpgrade('Folio AI Query Quota Reached', msg);
      } else {
        setFailedPrompt(clean);
        setError(msg);
      }
    } finally {
      setRunningStage(null);
    }
  };

  const handleConfirmClean = (msgId: string) => {
    if (!dataset || !activeSheet || !profile) return;
    const res = executeAiTool('clean_dataset', { confirmed: true }, {
      dataset,
      sheet: activeSheet,
      profile,
      onApplyClean,
    });
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              pendingCleanConfirmation: undefined,
              content: `${m.content}\n\n✓ Confirmed: ${res.summary}`,
            }
          : m
      )
    );
  };

  const handleCopy = (id: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleRegenerate = (assistantIdx: number) => {
    for (let i = assistantIdx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        void sendPrompt(messages[i].content);
        return;
      }
    }
  };

  const handleExportAnalysis = (msg: ChatUiMessage) => {
    const md = [
      `# Folio AI Analysis`,
      `Dataset: ${dataset?.fileName ?? 'N/A'}`,
      `Provider: ${msg.provider} (${msg.model})`,
      '',
      msg.content,
    ].join('\n');
    triggerDownload(md, 'folio_ai_analysis.md', 'text/markdown;charset=utf-8');
    if (currentUser && dataset) {
      void saveAiReportRecord({
        title: `AI Summary: ${dataset.fileName}`,
        reportType: 'ai-summary',
        datasetName: dataset.fileName,
        summary: msg.content.slice(0, 300),
      }).catch(() => {});
    }
  };

  const isSidebar = variant === 'sidebar';

  return (
    <div className={isSidebar ? 'ai-sidebar-shell' : 'container ai-workspace-shell'}>
      {!isSidebar && (
        <aside className="panel ai-history-rail">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span className="section-label" style={{ margin: 0 }}>Folio AI Chats</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleNewConversation}>
              <MessageSquarePlus size={12} /> New
            </button>
          </div>

          <button
            type="button"
            className={`btn btn-sm ${showSavedDashboards ? 'btn-primary' : ''}`}
            style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 10 }}
            onClick={() => setShowSavedDashboards((v) => !v)}
          >
            <History size={13} /> Saved Dashboards ({savedDashboards.length})
          </button>

          <div className="ai-conv-list">
            {conversations.length === 0 ? (
              <div className="panel-sub" style={{ fontSize: 12 }}>
                {currentUser ? 'No conversations yet.' : 'Sign in to save AI chat history.'}
              </div>
            ) : (
              conversations.map((c) => (
                <div
                  key={c.id}
                  className={`ai-conv-item ${activeConvId === c.id ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="ai-conv-btn"
                    onClick={() => handleSelectConversation(c)}
                  >
                    <span className="ai-conv-title">{c.title}</span>
                    <span className="panel-sub" style={{ fontSize: 11 }}>{c.datasetName || 'Dataset'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleDeleteConversation(c.id)}
                    aria-label="Delete conversation"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      <div className="panel ai-chat-main">
        {/* Header */}
        <div className="panel-header" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bot size={17} color="#1d4e6b" />
            <div>
              <h2 className="panel-title">Folio AI · Agentic Data Analyst</h2>
              <span className="panel-sub">
                {status
                  ? `${status.remaining}/${status.limit} AI queries left · ${
                      allowExternalAi && status.externalProviderReady
                        ? `External (${status.provider})`
                        : 'Local Engine (no external data transfer)'
                    }`
                  : 'Tool-calling analytical assistant'}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <select
              className="select-control"
              style={{ height: 28, fontSize: 12 }}
              value={dataset ? 'active' : ''}
              onChange={(e) => {
                if (e.target.value) onSelectSampleDataset(e.target.value);
              }}
              aria-label="Select dataset"
            >
              {dataset ? (
                <option value="active">{dataset.fileName} ({profile?.rowCount ?? 0} rows)</option>
              ) : (
                <option value="">Choose sample dataset…</option>
              )}
              {SAMPLE_DATASETS.map((s) => (
                <option key={s.id} value={s.id}>
                  Load sample: {s.label}
                </option>
              ))}
            </select>

            {isSidebar && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleNewConversation} title="New chat">
                <MessageSquarePlus size={14} />
              </button>
            )}
            {isSidebar && onCloseSidebar && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onCloseSidebar} aria-label="Close AI sidebar">
                <X size={15} />
              </button>
            )}
          </div>
        </div>

        {/* External AI Privacy & Consent Strip */}
        <div className="ai-privacy-strip">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} color="#1f6b4e" />
            <span>
              Calculations run locally. {allowExternalAi && status?.externalProviderReady
                ? 'Only schema & aggregate stats (never raw rows) are sent to the configured LLM.'
                : 'Running strictly locally — zero external AI network calls.'}
            </span>
          </div>
          {status?.externalProviderReady && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={allowExternalAi}
                onChange={(e) => setAllowExternalAi(e.target.checked)}
              />
              Allow external LLM ({status.provider})
            </label>
          )}
        </div>

        {showSavedDashboards ? (
          <div style={{ padding: 18, overflowY: 'auto', flex: 1 }}>
            <h3 className="panel-title" style={{ marginBottom: 12 }}>Saved AI Dashboards</h3>
            {savedDashboards.length === 0 ? (
              <p className="panel-sub">Ask Folio AI to &ldquo;Generate a sales dashboard&rdquo; and click Save dashboard.</p>
            ) : (
              savedDashboards.map((sd) => (
                <div key={sd.id} style={{ position: 'relative' }}>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: -8 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void deleteAiDashboard(sd.id).then(() => loadMeta())}
                      aria-label={`Delete dashboard ${sd.title}`}
                    >
                      <Trash2 size={12} /> Delete saved
                    </button>
                  </div>
                  <AiDashboardBuilder
                    dashboard={sd.layout as unknown as AiDashboardSpec}
                    onSave={async (updated) => {
                      await saveAiDashboard({
                        id: sd.id,
                        title: updated.title,
                        prompt: updated.prompt,
                        datasetName: updated.datasetName,
                        layout: updated as unknown as Record<string, unknown>,
                      });
                      await loadMeta();
                    }}
                  />
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="ai-messages-scroll">
            {messages.length === 0 && (
              <div className="ai-empty-state">
                <div className="landing-eyebrow">17 Verified Analytical Tools · Zero Code Execution</div>
                <h3 className="auth-title" style={{ fontSize: 22 }}>
                  Ask Folio AI to analyze, clean, forecast, or build a dashboard
                </h3>
                <div className="query-chips" style={{ marginTop: 12 }}>
                  {SUGGESTED_AI_PROMPTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className="query-chip"
                      onClick={() => void sendPrompt(p)}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, idx) => (
              <div key={m.id} className={`ai-msg ai-msg-${m.role}`}>
                <div className="ai-msg-meta">
                  <strong>{m.role === 'user' ? 'You' : 'Folio AI'}</strong>
                  {m.provider && m.role === 'assistant' && (
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      {m.provider} · {m.tokens ?? 0} tok
                    </span>
                  )}
                </div>

                {m.planSteps && m.planSteps.length > 0 && (
                  <div className="ai-plan-box">
                    <span className="section-label" style={{ marginBottom: 4, display: 'block' }}>Execution Plan</span>
                    {m.planSteps.map((s, i) => (
                      <div key={`${s}-${i}`} style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                        {i + 1}. {s}
                      </div>
                    ))}
                  </div>
                )}

                <div className="ai-msg-body">{m.content}</div>

                {m.pendingCleanConfirmation && (
                  <div className="panel" style={{ marginTop: 10, padding: 12, background: 'var(--warning-soft)', borderColor: '#ead3b7' }}>
                    <div style={{ fontSize: 12.5, fontWeight: 500, marginBottom: 8 }}>
                      Confirm Dataset Modification: Remove {m.pendingCleanConfirmation.duplicatesRemoved} duplicate(s), trim{' '}
                      {m.pendingCleanConfirmation.whitespaceTrimmed} cell(s), drop{' '}
                      {m.pendingCleanConfirmation.constantColumnsDropped.length} constant column(s)?
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleConfirmClean(m.id)}
                    >
                      <Check size={12} /> Confirm &amp; Clean Dataset
                    </button>
                  </div>
                )}

                {m.charts && m.charts.map((c) => (
                  <div key={c.id} className="panel" style={{ marginTop: 10, padding: 12 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{c.title}</div>
                    {c.subtitle && <div className="panel-sub" style={{ fontSize: 11, marginBottom: 6 }}>{c.subtitle}</div>}
                    <AiChartRenderer chart={c} height={isSidebar ? 175 : 210} />
                  </div>
                ))}

                {m.tables && m.tables.map((t, ti) => (
                  <div key={`${t.title}-${ti}`} className="panel" style={{ marginTop: 10 }}>
                    <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: 12.5 }}>
                      {t.title}
                    </div>
                    <div className="table-scroll">
                      <table className="data-table" style={{ fontSize: 12 }}>
                        <thead>
                          <tr>{t.columns.map((c) => <th key={c}>{c}</th>)}</tr>
                        </thead>
                        <tbody>
                          {t.rows.map((r, ri) => (
                            <tr key={ri}>
                              {t.columns.map((c) => (
                                <td key={c}>{r[c] === null || r[c] === undefined ? '—' : String(r[c])}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}

                {m.dashboard && (
                  <AiDashboardBuilder
                    dashboard={m.dashboard}
                    compact={isSidebar}
                    onSave={async (updated) => {
                      await saveAiDashboard({
                        title: updated.title,
                        prompt: updated.prompt,
                        datasetName: updated.datasetName,
                        layout: updated as unknown as Record<string, unknown>,
                      });
                      await loadMeta();
                    }}
                  />
                )}

                {m.role === 'assistant' && (
                  <div className="ai-msg-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleCopy(m.id, m.content)}>
                      {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />} {copiedId === m.id ? 'Copied' : 'Copy'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleRegenerate(idx)}>
                      <RefreshCw size={12} /> Regenerate
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleExportAnalysis(m)}>
                      <Download size={12} /> Export MD
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onExportPdf}>
                      <FileText size={12} /> PDF
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onExportExcel}>
                      <FileSpreadsheet size={12} /> Excel
                    </button>
                  </div>
                )}

                {m.followUps && m.followUps.length > 0 && (
                  <div className="query-chips" style={{ marginTop: 8 }}>
                    {m.followUps.map((f) => (
                      <button key={f} type="button" className="query-chip" onClick={() => void sendPrompt(f)}>
                        {f}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {runningStage && (
              <div className="ai-progress-pill">
                <Sparkles size={13} /> {runningStage}
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="error-banner" role="alert" style={{ margin: '0 14px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span>{error}</span>
            {failedPrompt && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void sendPrompt(failedPrompt)}
              >
                <RefreshCw size={12} /> Retry
              </button>
            )}
          </div>
        )}

        <form
          className="ai-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(input);
          }}
        >
          <input
            type="text"
            className="query-input"
            style={{ height: 36 }}
            placeholder={
              currentUser
                ? 'Ask Folio AI about trends, outliers, forecasts, or dashboards…'
                : 'Sign in to chat with Folio AI…'
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" style={{ height: 36 }} disabled={Boolean(runningStage)}>
            <Send size={13} /> Ask AI
          </button>
        </form>
      </div>
    </div>
  );
};
