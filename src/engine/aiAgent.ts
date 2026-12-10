import {
  completeAiTurn,
  requestAiPlan,
} from '../lib/supabase';
import {
  buildSafeSchemaSummary,
  executeAiTool,
  type AiChartSpec,
  type AiDashboardSpec,
  type AiTableSpec,
  type AiToolContext,
  type AiToolName,
} from './aiTools';
import type { CleaningSummary } from './cleaning';

export interface FolioAiTurnResult {
  conversationId: string;
  messageId: string;
  answer: string;
  planSteps: string[];
  toolCalls: { tool: string; summary: string; ok: boolean }[];
  charts: AiChartSpec[];
  tables: AiTableSpec[];
  dashboard?: AiDashboardSpec;
  pendingCleanConfirmation?: CleaningSummary;
  followUps: string[];
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costInr: number;
  latencyMs: number;
  remaining: number;
  limit: number;
}

export async function runFolioAiTurn(input: {
  prompt: string;
  conversationId?: string;
  allowExternalAi: boolean;
  ctx: AiToolContext;
  onProgress?: (stage: string) => void;
}): Promise<FolioAiTurnResult> {
  const startMs = Date.now();
  const { prompt, conversationId, allowExternalAi, ctx, onProgress } = input;

  onProgress?.('Inspecting dataset schema (no raw rows leave your browser)…');
  const schema = buildSafeSchemaSummary(ctx.dataset, ctx.sheet, ctx.profile);

  onProgress?.('Planning analytical operations…');
  const plan = await requestAiPlan({
    prompt,
    schema,
    conversationId,
    allowExternalAi,
  });

  const charts: AiChartSpec[] = [];
  const tables: AiTableSpec[] = [];
  let dashboard: AiDashboardSpec | undefined;
  let pendingCleanConfirmation: CleaningSummary | undefined;

  const toolResults: {
    tool: string;
    ok: boolean;
    summary: string;
    verifiedData?: Record<string, unknown>;
    durationMs: number;
  }[] = [];

  for (const call of plan.toolCalls) {
    onProgress?.(`Executing ${call.tool}()…`);
    const t0 = Date.now();
    const res = executeAiTool(call.tool as AiToolName, call.args, ctx);
    const dur = Math.max(1, Date.now() - t0);

    toolResults.push({
      tool: call.tool,
      ok: res.ok,
      summary: res.summary,
      verifiedData: res.verifiedData,
      durationMs: dur,
    });

    if (res.charts) charts.push(...res.charts);
    if (res.tables) tables.push(...res.tables);
    if (res.dashboard) dashboard = res.dashboard;
    if (res.requiresConfirmation && res.pendingAction?.type === 'clean_dataset') {
      pendingCleanConfirmation = res.pendingAction.summary;
    }
  }

  onProgress?.('Verifying metrics and generating explanation…');
  const latencyMs = Math.max(5, Date.now() - startMs);
  const completed = await completeAiTurn({
    conversationId: plan.conversationId,
    prompt,
    steps: plan.steps,
    toolResults,
    artifacts: {
      chartsCount: charts.length,
      tablesCount: tables.length,
      hasDashboard: Boolean(dashboard),
      charts,
      tables,
      dashboard,
    },
    allowExternalAi,
    latencyMs,
    planPromptTokens: plan.promptTokens,
    planCompletionTokens: plan.completionTokens,
    planCostInr: plan.costInr,
  });

  return {
    conversationId: plan.conversationId,
    messageId: completed.message.id,
    answer: completed.message.content,
    planSteps: plan.steps,
    toolCalls: completed.message.toolCalls,
    charts,
    tables,
    dashboard,
    pendingCleanConfirmation,
    followUps: completed.message.followUps,
    provider: completed.message.provider,
    model: completed.message.model,
    promptTokens: completed.message.promptTokens,
    completionTokens: completed.message.completionTokens,
    costInr: completed.message.costInr,
    latencyMs,
    remaining: completed.remaining,
    limit: completed.limit,
  };
}
