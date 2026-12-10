import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertDbRow, assertDbSuccess, DatabasePersistenceError } from '../db.js';
import type { PlanId } from '../plans.js';
import type { AiProviderConfig, AiProviderId } from './providers.js';

export interface AiConversationRecord {
  id: string;
  userId: string;
  title: string;
  datasetName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  planSteps: string[];
  toolCalls: { tool: string; summary: string; ok: boolean }[];
  artifacts: Record<string, unknown>;
  followUps: string[];
  provider: AiProviderId;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costInr: number;
  latencyMs: number;
  createdAt: string;
}

export interface AiUsageRecord {
  userId: string;
  periodYm: string;
  queriesCount: number;
  dailyQueries: Record<string, number>;
  promptTokens: number;
  completionTokens: number;
  costInr: number;
  failedCount: number;
  updatedAt: string;
}

export interface AiToolExecutionRecord {
  id: string;
  userId: string;
  conversationId: string | null;
  toolName: string;
  outcome: 'success' | 'blocked' | 'error';
  durationMs: number;
  createdAt: string;
}

export interface SavedDashboardRecord {
  id: string;
  userId: string;
  title: string;
  prompt: string;
  datasetName: string;
  layout: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SavedReportRecord {
  id: string;
  userId: string;
  title: string;
  reportType: 'pdf' | 'excel' | 'markdown' | 'ai-summary';
  datasetName: string;
  summary: string;
  createdAt: string;
}

interface AiConfigRow {
  id: string;
  active_provider: AiProviderId;
  active_model: string;
  ai_enabled: boolean;
  max_tokens_per_query: number;
  monthly_spending_limit_inr: number | string;
  timeout_ms: number;
  updated_at: string;
}

interface AiLimitRow {
  plan_id: PlanId;
  ai_queries_per_month: number;
  max_tokens_per_month: number;
}

interface AiUsageRow {
  id: string;
  user_id: string;
  period_ym: string;
  queries_count: number;
  daily_queries?: Record<string, number> | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_inr: number | string;
  failed_count: number;
  updated_at: string;
}

interface AiConversationRow {
  id: string;
  user_id: string;
  title: string;
  dataset_name: string | null;
  created_at: string;
  updated_at: string;
}

interface AiMessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  plan_steps: string[] | null;
  tool_calls: { tool: string; summary: string; ok: boolean }[] | null;
  artifacts: Record<string, unknown> | null;
  follow_ups: string[] | null;
  provider: AiProviderId | null;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_inr: number | string;
  latency_ms: number;
  created_at: string;
}

interface AiToolExecutionRow {
  id: string;
  user_id: string | null;
  conversation_id: string | null;
  tool_name: string;
  outcome: 'success' | 'blocked' | 'error';
  duration_ms: number;
  created_at: string;
}

interface SavedDashboardRow {
  id: string;
  user_id: string;
  title: string;
  prompt: string;
  dataset_name: string;
  layout: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

interface SavedReportRow {
  id: string;
  user_id: string;
  title: string;
  report_type: 'pdf' | 'excel' | 'markdown' | 'ai-summary';
  dataset_name: string;
  summary: string;
  created_at: string;
}

function currentPeriodYm(): string {
  return new Date().toISOString().slice(0, 7);
}

function currentDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultAiConfig(): AiProviderConfig {
  const rawLimit = process.env.AI_MONTHLY_SPENDING_LIMIT_INR?.trim();
  const parsedLimit = rawLimit !== undefined && rawLimit !== '' ? Number(rawLimit) : 5000;
  return {
    activeProvider: (process.env.AI_PROVIDER?.trim() as AiProviderId) || 'gemini',
    activeModel: process.env.AI_MODEL?.trim() || 'gemini-2.5-flash',
    aiEnabled: true,
    maxTokensPerQuery: 2048,
    monthlySpendingLimitInr: Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : 5000,
    timeoutMs: 25_000,
  };
}

function defaultQueryLimits(): Record<PlanId, number> {
  return {
    free: 5,
    student: 50,
    pro: 200,
    business: 750,
    enterprise: 2500,
  };
}

class AiStore {
  private config: AiProviderConfig = defaultAiConfig();
  private queryLimits: Record<PlanId, number> = defaultQueryLimits();

  private usageByKey = new Map<string, AiUsageRecord>();
  private conversationsById = new Map<string, AiConversationRecord>();
  private messagesByConv = new Map<string, AiMessageRecord[]>();
  private toolExecutions: AiToolExecutionRecord[] = [];
  private dashboardsById = new Map<string, SavedDashboardRecord>();
  private reportsById = new Map<string, SavedReportRecord>();
  private supabaseAdmin: SupabaseClient | null = null;
  private seededDb = false;

  setSupabaseAdmin(client: SupabaseClient | null): void {
    this.supabaseAdmin = client;
    this.seededDb = false;
  }

  async ensureInitialized(): Promise<void> {
    if (!this.supabaseAdmin || this.seededDb) return;

    // Seed default AI config if not yet present (never overwrites admin edits)
    const cfg = defaultAiConfig();
    assertDbSuccess(
      await this.supabaseAdmin
        .from('folio_ai_config')
        .upsert(
          {
            id: 'default',
            active_provider: cfg.activeProvider,
            active_model: cfg.activeModel,
            ai_enabled: cfg.aiEnabled,
            max_tokens_per_query: cfg.maxTokensPerQuery,
            monthly_spending_limit_inr: cfg.monthlySpendingLimitInr,
            timeout_ms: cfg.timeoutMs,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        ),
      'seed folio_ai_config'
    );

    const defaults = defaultQueryLimits();
    const limitRows = (Object.entries(defaults) as [PlanId, number][]).map(([planId, limit]) => ({
      plan_id: planId,
      ai_queries_per_month: limit,
    }));
    assertDbSuccess(
      await this.supabaseAdmin
        .from('folio_ai_query_limits')
        .upsert(limitRows, { onConflict: 'plan_id', ignoreDuplicates: true }),
      'seed folio_ai_query_limits'
    );

    await Promise.all([this.getConfigAsync(), this.getQueryLimitsAsync()]);
    this.seededDb = true;
  }

  private rowToConfig(row: AiConfigRow): AiProviderConfig {
    return {
      activeProvider: row.active_provider,
      activeModel: row.active_model,
      aiEnabled: row.ai_enabled,
      maxTokensPerQuery: row.max_tokens_per_query,
      monthlySpendingLimitInr: Number(row.monthly_spending_limit_inr),
      timeoutMs: row.timeout_ms,
    };
  }

  private rowToUsage(row: AiUsageRow): AiUsageRecord {
    return {
      userId: row.user_id,
      periodYm: row.period_ym,
      queriesCount: row.queries_count,
      dailyQueries: row.daily_queries && typeof row.daily_queries === 'object' ? row.daily_queries : {},
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      costInr: Number(row.cost_inr),
      failedCount: row.failed_count,
      updatedAt: row.updated_at,
    };
  }

  private rowToConv(row: AiConversationRow): AiConversationRecord {
    return {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      datasetName: row.dataset_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private rowToMsg(row: AiMessageRow): AiMessageRecord {
    return {
      id: row.id,
      conversationId: row.conversation_id,
      userId: row.user_id,
      role: row.role === 'user' ? 'user' : 'assistant',
      content: row.content,
      planSteps: Array.isArray(row.plan_steps) ? row.plan_steps : [],
      toolCalls: Array.isArray(row.tool_calls) ? row.tool_calls : [],
      artifacts: row.artifacts && typeof row.artifacts === 'object' ? row.artifacts : {},
      followUps: Array.isArray(row.follow_ups) ? row.follow_ups : [],
      provider: row.provider || 'deterministic-local',
      model: row.model || 'folio-agent-v1',
      promptTokens: row.prompt_tokens || 0,
      completionTokens: row.completion_tokens || 0,
      costInr: Number(row.cost_inr || 0),
      latencyMs: row.latency_ms || 0,
      createdAt: row.created_at,
    };
  }

  private rowToDashboard(row: SavedDashboardRow): SavedDashboardRecord {
    return {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      prompt: row.prompt,
      datasetName: row.dataset_name,
      layout: row.layout && typeof row.layout === 'object' ? row.layout : {},
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private rowToReport(row: SavedReportRow): SavedReportRecord {
    return {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      reportType: row.report_type,
      datasetName: row.dataset_name,
      summary: row.summary,
      createdAt: row.created_at,
    };
  }

  getConfig(): AiProviderConfig {
    return { ...this.config };
  }

  async getConfigAsync(): Promise<AiProviderConfig> {
    if (this.supabaseAdmin) {
      const data = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_config')
          .select('*')
          .eq('id', 'default')
          .maybeSingle<AiConfigRow>(),
        'read folio_ai_config'
      );
      if (data) {
        this.config = this.rowToConfig(data);
      }
    }
    return { ...this.config };
  }

  async updateConfig(patch: Partial<AiProviderConfig>): Promise<AiProviderConfig> {
    const base = this.supabaseAdmin ? await this.getConfigAsync() : { ...this.config };
    if (
      patch.activeProvider === 'openai' ||
      patch.activeProvider === 'gemini' ||
      patch.activeProvider === 'claude' ||
      patch.activeProvider === 'ollama' ||
      patch.activeProvider === 'deterministic-local'
    ) {
      base.activeProvider = patch.activeProvider;
    }
    if (typeof patch.activeModel === 'string' && patch.activeModel.trim()) {
      base.activeModel = patch.activeModel.trim().slice(0, 80);
    }
    if (typeof patch.aiEnabled === 'boolean') base.aiEnabled = patch.aiEnabled;
    if (typeof patch.maxTokensPerQuery === 'number' && patch.maxTokensPerQuery >= 128) {
      base.maxTokensPerQuery = Math.min(16384, Math.round(patch.maxTokensPerQuery));
    }
    if (typeof patch.monthlySpendingLimitInr === 'number' && patch.monthlySpendingLimitInr >= 0) {
      base.monthlySpendingLimitInr = Number(patch.monthlySpendingLimitInr.toFixed(2));
    }
    if (typeof patch.timeoutMs === 'number' && patch.timeoutMs >= 1000) {
      base.timeoutMs = Math.min(60000, Math.round(patch.timeoutMs));
    }

    if (this.supabaseAdmin) {
      const row = assertDbRow(
        await this.supabaseAdmin
          .from('folio_ai_config')
          .upsert({
            id: 'default',
            active_provider: base.activeProvider,
            active_model: base.activeModel,
            ai_enabled: base.aiEnabled,
            max_tokens_per_query: base.maxTokensPerQuery,
            monthly_spending_limit_inr: base.monthlySpendingLimitInr,
            timeout_ms: base.timeoutMs,
            updated_at: new Date().toISOString(),
          })
          .select('*')
          .single<AiConfigRow>(),
        'update folio_ai_config'
      );
      this.config = this.rowToConfig(row);
      return { ...this.config };
    }

    this.config = base;
    return this.getConfig();
  }

  getQueryLimits(): Record<PlanId, number> {
    return { ...this.queryLimits };
  }

  async getQueryLimitsAsync(): Promise<Record<PlanId, number>> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin.from('folio_ai_query_limits').select('*'),
        'read folio_ai_query_limits'
      );
      if (Array.isArray(rows) && rows.length > 0) {
        const next = { ...this.queryLimits };
        for (const r of rows as AiLimitRow[]) {
          if (r.plan_id in next) {
            next[r.plan_id] = r.ai_queries_per_month;
          }
        }
        this.queryLimits = next;
      }
    }
    return { ...this.queryLimits };
  }

  getLimitForPlan(planId: PlanId): number {
    return this.queryLimits[planId] ?? this.queryLimits.free;
  }

  async getLimitForPlanAsync(planId: PlanId): Promise<number> {
    const limits = await this.getQueryLimitsAsync();
    return limits[planId] ?? limits.free;
  }

  async setLimitForPlan(planId: PlanId, limit: number): Promise<Record<PlanId, number>> {
    if (!(planId in this.queryLimits) || !Number.isFinite(limit) || limit < 0) {
      return this.getQueryLimits();
    }
    const clean = Math.round(limit);

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_query_limits')
          .upsert({
            plan_id: planId,
            ai_queries_per_month: clean,
            updated_at: new Date().toISOString(),
          }),
        'update folio_ai_query_limits'
      );
      this.queryLimits[planId] = clean;
      return this.getQueryLimitsAsync();
    }

    this.queryLimits[planId] = clean;
    return this.getQueryLimits();
  }

  async getUsage(userId: string, periodYm = currentPeriodYm()): Promise<AiUsageRecord> {
    if (this.supabaseAdmin) {
      const row = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_usage_records')
          .select('*')
          .eq('user_id', userId)
          .eq('period_ym', periodYm)
          .maybeSingle<AiUsageRow>(),
        'read folio_ai_usage_records'
      );
      if (row) {
        const mapped = this.rowToUsage(row);
        this.usageByKey.set(`${userId}:${periodYm}`, mapped);
        return mapped;
      }
      return {
        userId,
        periodYm,
        queriesCount: 0,
        dailyQueries: {},
        promptTokens: 0,
        completionTokens: 0,
        costInr: 0,
        failedCount: 0,
        updatedAt: new Date().toISOString(),
      };
    }

    const key = `${userId}:${periodYm}`;
    const existing = this.usageByKey.get(key);
    if (existing) return existing;
    const fresh: AiUsageRecord = {
      userId,
      periodYm,
      queriesCount: 0,
      dailyQueries: {},
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      failedCount: 0,
      updatedAt: new Date().toISOString(),
    };
    this.usageByKey.set(key, fresh);
    return fresh;
  }

  async getTotalMonthlySpendInr(periodYm = currentPeriodYm()): Promise<number> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_usage_records')
          .select('cost_inr')
          .eq('period_ym', periodYm),
        'sum monthly ai spend'
      );
      const total = (rows as { cost_inr: number | string }[]).reduce(
        (s, r) => s + Number(r.cost_inr || 0),
        0
      );
      return Number(total.toFixed(4));
    }

    let total = 0;
    for (const u of this.usageByKey.values()) {
      if (u.periodYm === periodYm) total += u.costInr;
    }
    return Number(total.toFixed(4));
  }

  async checkCanRunQuery(userId: string, planId: PlanId): Promise<{
    allowed: boolean;
    reason?: string;
    code?: 'AI_DISABLED' | 'SPENDING_LIMIT' | 'AI_QUOTA_EXCEEDED';
    remaining: number;
    limit: number;
  }> {
    const [cfg, limit, usage, totalSpend] = await Promise.all([
      this.getConfigAsync(),
      this.getLimitForPlanAsync(planId),
      this.getUsage(userId),
      this.getTotalMonthlySpendInr(),
    ]);
    const remaining = Math.max(0, limit - usage.queriesCount);

    if (!cfg.aiEnabled) {
      return {
        allowed: false,
        reason: 'Folio AI is currently paused by the administrator.',
        code: 'AI_DISABLED',
        remaining,
        limit,
      };
    }
    if (usage.queriesCount >= limit) {
      return {
        allowed: false,
        reason: `Monthly AI query limit (${limit}) reached on your ${planId} plan. Upgrade for higher monthly quotas.`,
        code: 'AI_QUOTA_EXCEEDED',
        remaining: 0,
        limit,
      };
    }
    if (cfg.monthlySpendingLimitInr > 0 && totalSpend >= cfg.monthlySpendingLimitInr) {
      return {
        allowed: false,
        reason: 'Monthly external AI spending cap reached; contact administrator.',
        code: 'SPENDING_LIMIT',
        remaining,
        limit,
      };
    }
    return { allowed: true, remaining, limit };
  }

  async recordQueryUsage(input: {
    userId: string;
    planId?: PlanId;
    promptTokens: number;
    completionTokens: number;
    costInr: number;
    failed?: boolean;
  }): Promise<{
    allowed: boolean;
    code?: 'AI_QUOTA_EXCEEDED' | 'SPENDING_LIMIT';
    reason?: string;
    usage: AiUsageRecord;
  }> {
    const ym = currentPeriodYm();
    const day = currentDay();
    const promptTokens = Math.max(0, Math.round(input.promptTokens));
    const completionTokens = Math.max(0, Math.round(input.completionTokens));
    const costInr = Number(Math.max(0, input.costInr).toFixed(4));

    if (this.supabaseAdmin) {
      const [cfg, limit] = await Promise.all([
        this.getConfigAsync(),
        this.getLimitForPlanAsync(input.planId ?? 'free'),
      ]);

      const rows = assertDbSuccess(
        await this.supabaseAdmin.rpc('folio_record_ai_usage', {
          p_user_id: input.userId,
          p_period_ym: ym,
          p_day: day,
          p_prompt_tokens: promptTokens,
          p_completion_tokens: completionTokens,
          p_cost_inr: costInr,
          p_failed: Boolean(input.failed),
          p_limit: limit,
          p_monthly_spend_cap: cfg.monthlySpendingLimitInr,
        }),
        'rpc folio_record_ai_usage'
      );

      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row) {
        throw new DatabasePersistenceError('rpc folio_record_ai_usage', 'Empty RPC result');
      }

      const usage: AiUsageRecord = {
        userId: input.userId,
        periodYm: ym,
        queriesCount: Number(row.queries_count ?? 0),
        dailyQueries:
          row.daily_queries && typeof row.daily_queries === 'object' ? row.daily_queries : {},
        promptTokens: Number(row.prompt_tokens ?? 0),
        completionTokens: Number(row.completion_tokens ?? 0),
        costInr: Number(row.cost_inr ?? 0),
        failedCount: Number(row.failed_count ?? 0),
        updatedAt: String(row.updated_at || new Date().toISOString()),
      };
      this.usageByKey.set(`${input.userId}:${ym}`, usage);

      return {
        allowed: Boolean(row.allowed),
        code: row.code || undefined,
        reason: row.reason || undefined,
        usage,
      };
    }

    const usage = await this.getUsage(input.userId, ym);
    if (!input.failed) {
      if (input.planId) {
        const limit = this.getLimitForPlan(input.planId);
        if (usage.queriesCount >= limit) {
          return {
            allowed: false,
            code: 'AI_QUOTA_EXCEEDED',
            reason: `Monthly AI query limit (${limit}) reached.`,
            usage,
          };
        }
      }
      const cap = Math.max(0, this.config.monthlySpendingLimitInr);
      if (cap === 0) {
        if (costInr > 0) {
          return {
            allowed: false,
            code: 'SPENDING_LIMIT',
            reason: 'External AI spending is disabled (monthly spending cap is ₹0).',
            usage,
          };
        }
      } else {
        const totalSpend = await this.getTotalMonthlySpendInr(ym);
        if (totalSpend >= cap || totalSpend + costInr > cap) {
          return {
            allowed: false,
            code: 'SPENDING_LIMIT',
            reason: 'Monthly external AI spending cap reached; contact administrator.',
            usage,
          };
        }
      }
    }
    if (input.failed) {
      usage.failedCount += 1;
    } else {
      usage.queriesCount += 1;
      usage.dailyQueries[day] = (usage.dailyQueries[day] ?? 0) + 1;
    }
    usage.promptTokens += promptTokens;
    usage.completionTokens += completionTokens;
    usage.costInr = Number((usage.costInr + costInr).toFixed(4));
    usage.updatedAt = new Date().toISOString();
    return { allowed: true, usage };
  }

  async recordToolExecution(input: Omit<AiToolExecutionRecord, 'id' | 'createdAt'>): Promise<void> {
    const rec: AiToolExecutionRecord = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...input,
    };

    if (this.supabaseAdmin) {
      assertDbSuccess(
        await this.supabaseAdmin.from('folio_ai_tool_executions').insert({
          id: rec.id,
          user_id: rec.userId,
          conversation_id: rec.conversationId,
          tool_name: rec.toolName,
          outcome: rec.outcome,
          duration_ms: Math.max(0, Math.round(rec.durationMs)),
          created_at: rec.createdAt,
        }),
        'insert folio_ai_tool_executions'
      );
      return;
    }

    this.toolExecutions.unshift(rec);
    if (this.toolExecutions.length > 2000) this.toolExecutions.length = 2000;
  }

  async ensureConversation(
    userId: string,
    conversationId: string | undefined,
    titleHint: string,
    datasetName?: string | null
  ): Promise<AiConversationRecord> {
    const now = new Date().toISOString();

    if (this.supabaseAdmin) {
      if (conversationId) {
        const existing = assertDbSuccess(
          await this.supabaseAdmin
            .from('folio_ai_conversations')
            .select('*')
            .eq('id', conversationId)
            .maybeSingle<AiConversationRow>(),
          'read folio_ai_conversations'
        );
        if (existing) {
          if (existing.user_id !== userId) {
            throw new Error('FORBIDDEN_CONVERSATION');
          }
          const updated = assertDbRow(
            await this.supabaseAdmin
              .from('folio_ai_conversations')
              .update({
                updated_at: now,
                ...(datasetName ? { dataset_name: datasetName } : {}),
              })
              .eq('id', conversationId)
              .eq('user_id', userId)
              .select('*')
              .single<AiConversationRow>(),
            'update folio_ai_conversations'
          );
          return this.rowToConv(updated);
        }
      }

      const convId = crypto.randomUUID();
      const inserted = assertDbRow(
        await this.supabaseAdmin
          .from('folio_ai_conversations')
          .insert({
            id: convId,
            user_id: userId,
            title: titleHint.trim().slice(0, 72) || 'New Analysis',
            dataset_name: datasetName ?? null,
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single<AiConversationRow>(),
        'insert folio_ai_conversations'
      );
      return this.rowToConv(inserted);
    }

    if (conversationId) {
      const existing = this.conversationsById.get(conversationId);
      if (existing && existing.userId === userId) {
        existing.updatedAt = now;
        if (datasetName) existing.datasetName = datasetName;
        return existing;
      }
      if (existing && existing.userId !== userId) {
        throw new Error('FORBIDDEN_CONVERSATION');
      }
    }

    const conv: AiConversationRecord = {
      id: crypto.randomUUID(),
      userId,
      title: titleHint.trim().slice(0, 72) || 'New Analysis',
      datasetName: datasetName ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.conversationsById.set(conv.id, conv);
    this.messagesByConv.set(conv.id, []);
    return conv;
  }

  async appendMessage(msg: Omit<AiMessageRecord, 'id' | 'createdAt'>): Promise<AiMessageRecord> {
    const full: AiMessageRecord = {
      ...msg,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };

    if (this.supabaseAdmin) {
      const inserted = assertDbRow(
        await this.supabaseAdmin
          .from('folio_ai_messages')
          .insert({
            id: full.id,
            conversation_id: full.conversationId,
            user_id: full.userId,
            role: full.role,
            content: full.content,
            plan_steps: full.planSteps,
            tool_calls: full.toolCalls,
            artifacts: full.artifacts,
            follow_ups: full.followUps,
            provider: full.provider,
            model: full.model,
            prompt_tokens: Math.max(0, Math.round(full.promptTokens)),
            completion_tokens: Math.max(0, Math.round(full.completionTokens)),
            cost_inr: Number(Math.max(0, full.costInr).toFixed(4)),
            latency_ms: Math.max(0, Math.round(full.latencyMs)),
            created_at: full.createdAt,
          })
          .select('*')
          .single<AiMessageRow>(),
        'insert folio_ai_messages'
      );
      return this.rowToMsg(inserted);
    }

    const list = this.messagesByConv.get(msg.conversationId) ?? [];
    list.push(full);
    this.messagesByConv.set(msg.conversationId, list);
    return full;
  }

  async listConversations(userId: string): Promise<(AiConversationRecord & { messages: AiMessageRecord[] })[]> {
    if (this.supabaseAdmin) {
      const convRows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_conversations')
          .select('*')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(50),
        'list folio_ai_conversations'
      ) as AiConversationRow[];

      if (convRows.length === 0) return [];
      const convIds = convRows.map((c) => c.id);

      const msgRows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_messages')
          .select('*')
          .in('conversation_id', convIds)
          .eq('user_id', userId)
          .order('created_at', { ascending: true }),
        'list folio_ai_messages'
      ) as AiMessageRow[];

      const byConv = new Map<string, AiMessageRecord[]>();
      for (const m of msgRows) {
        const mapped = this.rowToMsg(m);
        const arr = byConv.get(mapped.conversationId) ?? [];
        arr.push(mapped);
        byConv.set(mapped.conversationId, arr);
      }

      return convRows.map((c) => ({
        ...this.rowToConv(c),
        messages: byConv.get(c.id) ?? [],
      }));
    }

    return Array.from(this.conversationsById.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        ...c,
        messages: this.messagesByConv.get(c.id) ?? [],
      }));
  }

  async getConversationHistory(userId: string, conversationId: string): Promise<{ role: string; content: string }[]> {
    if (this.supabaseAdmin) {
      const conv = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_conversations')
          .select('id, user_id')
          .eq('id', conversationId)
          .maybeSingle<{ id: string; user_id: string }>(),
        'check folio_ai_conversations ownership'
      );
      if (!conv || conv.user_id !== userId) return [];

      const msgs = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_messages')
          .select('role, content')
          .eq('conversation_id', conversationId)
          .eq('user_id', userId)
          .order('created_at', { ascending: true })
          .limit(20),
        'read conversation history'
      ) as { role: string; content: string }[];

      return msgs.map((m) => ({
        role: m.role,
        content: m.content.slice(0, 500),
      }));
    }

    const conv = this.conversationsById.get(conversationId);
    if (!conv || conv.userId !== userId) return [];
    return (this.messagesByConv.get(conversationId) ?? []).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 500),
    }));
  }

  async deleteConversation(userId: string, conversationId: string): Promise<boolean> {
    if (this.supabaseAdmin) {
      const deleted = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_ai_conversations')
          .delete()
          .eq('id', conversationId)
          .eq('user_id', userId)
          .select('id'),
        'delete folio_ai_conversations'
      ) as { id: string }[];
      return deleted.length > 0;
    }

    const conv = this.conversationsById.get(conversationId);
    if (!conv || conv.userId !== userId) return false;
    this.conversationsById.delete(conversationId);
    this.messagesByConv.delete(conversationId);
    return true;
  }

  async saveDashboard(
    userId: string,
    input: { id?: string; title: string; prompt: string; datasetName: string; layout: Record<string, unknown> }
  ): Promise<SavedDashboardRecord> {
    const now = new Date().toISOString();

    if (this.supabaseAdmin) {
      if (input.id) {
        const existing = assertDbSuccess(
          await this.supabaseAdmin
            .from('folio_saved_dashboards')
            .select('id, user_id')
            .eq('id', input.id)
            .maybeSingle<{ id: string; user_id: string }>(),
          'check folio_saved_dashboards'
        );
        if (existing && existing.user_id === userId) {
          const updated = assertDbRow(
            await this.supabaseAdmin
              .from('folio_saved_dashboards')
              .update({
                title: input.title.slice(0, 120),
                layout: input.layout,
                updated_at: now,
              })
              .eq('id', input.id)
              .eq('user_id', userId)
              .select('*')
              .single<SavedDashboardRow>(),
            'update folio_saved_dashboards'
          );
          return this.rowToDashboard(updated);
        }
      }

      const recId = crypto.randomUUID();
      const inserted = assertDbRow(
        await this.supabaseAdmin
          .from('folio_saved_dashboards')
          .insert({
            id: recId,
            user_id: userId,
            title: input.title.slice(0, 120),
            prompt: input.prompt.slice(0, 500),
            dataset_name: input.datasetName.slice(0, 140),
            layout: input.layout,
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single<SavedDashboardRow>(),
        'insert folio_saved_dashboards'
      );
      return this.rowToDashboard(inserted);
    }

    if (input.id) {
      const existing = this.dashboardsById.get(input.id);
      if (existing && existing.userId === userId) {
        existing.title = input.title.slice(0, 120);
        existing.layout = input.layout;
        existing.updatedAt = now;
        return existing;
      }
    }
    const rec: SavedDashboardRecord = {
      id: crypto.randomUUID(),
      userId,
      title: input.title.slice(0, 120),
      prompt: input.prompt.slice(0, 500),
      datasetName: input.datasetName.slice(0, 140),
      layout: input.layout,
      createdAt: now,
      updatedAt: now,
    };
    this.dashboardsById.set(rec.id, rec);
    return rec;
  }

  async listDashboards(userId: string): Promise<SavedDashboardRecord[]> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_saved_dashboards')
          .select('*')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(100),
        'list folio_saved_dashboards'
      ) as SavedDashboardRow[];
      return rows.map((r) => this.rowToDashboard(r));
    }

    return Array.from(this.dashboardsById.values())
      .filter((d) => d.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteDashboard(userId: string, id: string): Promise<boolean> {
    if (this.supabaseAdmin) {
      const deleted = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_saved_dashboards')
          .delete()
          .eq('id', id)
          .eq('user_id', userId)
          .select('id'),
        'delete folio_saved_dashboards'
      ) as { id: string }[];
      return deleted.length > 0;
    }

    const d = this.dashboardsById.get(id);
    if (!d || d.userId !== userId) return false;
    return this.dashboardsById.delete(id);
  }

  async saveReport(
    userId: string,
    input: Omit<SavedReportRecord, 'id' | 'userId' | 'createdAt'>
  ): Promise<SavedReportRecord> {
    const now = new Date().toISOString();

    if (this.supabaseAdmin) {
      const recId = crypto.randomUUID();
      const inserted = assertDbRow(
        await this.supabaseAdmin
          .from('folio_saved_reports')
          .insert({
            id: recId,
            user_id: userId,
            title: input.title.slice(0, 140),
            report_type: input.reportType,
            dataset_name: input.datasetName.slice(0, 140),
            summary: input.summary.slice(0, 1000),
            created_at: now,
          })
          .select('*')
          .single<SavedReportRow>(),
        'insert folio_saved_reports'
      );
      return this.rowToReport(inserted);
    }

    const rec: SavedReportRecord = {
      id: crypto.randomUUID(),
      userId,
      ...input,
      createdAt: now,
    };
    this.reportsById.set(rec.id, rec);
    return rec;
  }

  async listReports(userId: string): Promise<SavedReportRecord[]> {
    if (this.supabaseAdmin) {
      const rows = assertDbSuccess(
        await this.supabaseAdmin
          .from('folio_saved_reports')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(100),
        'list folio_saved_reports'
      ) as SavedReportRow[];
      return rows.map((r) => this.rowToReport(r));
    }

    return Array.from(this.reportsById.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAiAdminAnalytics(users: { id: string; plan: PlanId }[], subscriptionRevenueInr: number) {
    const ym = currentPeriodYm();
    const day = currentDay();

    let usageList: AiUsageRecord[];
    let toolList: { toolName: string }[];
    let latencies: number[];
    let cfg: AiProviderConfig;
    let queryLimits: Record<PlanId, number>;

    if (this.supabaseAdmin) {
      const [usageRows, toolRows, msgRows, freshCfg, freshLimits] = await Promise.all([
        this.supabaseAdmin
          .from('folio_ai_usage_records')
          .select('*')
          .limit(2000)
          .then((r) => assertDbSuccess(r, 'admin read folio_ai_usage_records') as AiUsageRow[]),
        this.supabaseAdmin
          .from('folio_ai_tool_executions')
          .select('tool_name')
          .order('created_at', { ascending: false })
          .limit(2000)
          .then((r) => assertDbSuccess(r, 'admin read folio_ai_tool_executions') as Pick<AiToolExecutionRow, 'tool_name'>[]),
        this.supabaseAdmin
          .from('folio_ai_messages')
          .select('latency_ms')
          .eq('role', 'assistant')
          .gt('latency_ms', 0)
          .order('created_at', { ascending: false })
          .limit(1000)
          .then((r) => assertDbSuccess(r, 'admin read folio_ai_messages latencies') as { latency_ms: number }[]),
        this.getConfigAsync(),
        this.getQueryLimitsAsync(),
      ]);

      usageList = usageRows.map((r) => this.rowToUsage(r));
      toolList = toolRows.map((t) => ({ toolName: t.tool_name }));
      latencies = msgRows.map((m) => m.latency_ms);
      cfg = freshCfg;
      queryLimits = freshLimits;
    } else {
      usageList = Array.from(this.usageByKey.values());
      toolList = this.toolExecutions.map((t) => ({ toolName: t.toolName }));
      latencies = [];
      for (const msgs of this.messagesByConv.values()) {
        for (const m of msgs) {
          if (m.role === 'assistant' && m.latencyMs > 0) latencies.push(m.latencyMs);
        }
      }
      cfg = this.getConfig();
      queryLimits = this.getQueryLimits();
    }

    const userPlanMap = new Map(users.map((u) => [u.id, u.plan]));

    const activeAiUsers = new Set(usageList.filter((u) => u.queriesCount > 0).map((u) => u.userId)).size;
    const totalAiQueries = usageList.reduce((s, u) => s + u.queriesCount, 0);
    const monthlyAiUsage = usageList.filter((u) => u.periodYm === ym).reduce((s, u) => s + u.queriesCount, 0);
    const dailyAiUsage = usageList.reduce((s, u) => s + (u.dailyQueries[day] ?? 0), 0);
    const totalPromptTokens = usageList.reduce((s, u) => s + u.promptTokens, 0);
    const totalCompletionTokens = usageList.reduce((s, u) => s + u.completionTokens, 0);
    const totalTokens = totalPromptTokens + totalCompletionTokens;
    const totalAiExpensesInr = Number(usageList.reduce((s, u) => s + u.costInr, 0).toFixed(4));
    const failedAiRequests = usageList.reduce((s, u) => s + u.failedCount, 0);
    const avgCostPerQueryInr = totalAiQueries > 0 ? Number((totalAiExpensesInr / totalAiQueries).toFixed(4)) : 0;

    const usageByPlan: Record<PlanId, number> = { free: 0, student: 0, pro: 0, business: 0, enterprise: 0 };
    for (const u of usageList) {
      const p = userPlanMap.get(u.userId) ?? 'free';
      usageByPlan[p] += u.queriesCount;
    }

    const toolCounts = new Map<string, number>();
    for (const t of toolList) {
      toolCounts.set(t.toolName, (toolCounts.get(t.toolName) ?? 0) + 1);
    }
    const topTools = Array.from(toolCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tool, count]) => ({ tool, count }));

    const avgResponseTimeMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((s, l) => s + l, 0) / latencies.length)
        : 0;
    const estimatedOperatingMarginInr = Number((subscriptionRevenueInr - totalAiExpensesInr).toFixed(2));

    return {
      totalAiUsers: activeAiUsers,
      totalAiQueries,
      dailyAiUsage,
      monthlyAiUsage,
      totalTokens,
      totalPromptTokens,
      totalCompletionTokens,
      totalAiExpensesInr,
      avgCostPerQueryInr,
      usageByPlan,
      topTools,
      failedAiRequests,
      avgResponseTimeMs,
      subscriptionRevenueInr,
      estimatedOperatingMarginInr,
      config: cfg,
      queryLimits,
    };
  }

  /**
   * Simulates a Vercel serverless cold start by wiping only in-memory caches while
   * keeping the configured Supabase client intact.
   */
  resetCacheForColdStart(): void {
    this.usageByKey.clear();
    this.conversationsById.clear();
    this.messagesByConv.clear();
    this.toolExecutions = [];
    this.dashboardsById.clear();
    this.reportsById.clear();
    this.queryLimits = defaultQueryLimits();
    this.config = defaultAiConfig();
    this.seededDb = false;
  }

  resetForTests(): void {
    this.supabaseAdmin = null;
    this.seededDb = false;
    this.usageByKey.clear();
    this.conversationsById.clear();
    this.messagesByConv.clear();
    this.toolExecutions = [];
    this.dashboardsById.clear();
    this.reportsById.clear();
    this.queryLimits = defaultQueryLimits();
    this.config = defaultAiConfig();
  }
}

export const aiStore = new AiStore();
