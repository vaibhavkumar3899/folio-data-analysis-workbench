import crypto from 'node:crypto';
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

function currentPeriodYm(): string {
  return new Date().toISOString().slice(0, 7);
}

function currentDay(): string {
  return new Date().toISOString().slice(0, 10);
}

class AiStore {
  private config: AiProviderConfig = {
    activeProvider: (process.env.AI_PROVIDER?.trim() as AiProviderId) || 'gemini',
    activeModel: process.env.AI_MODEL?.trim() || 'gemini-2.5-flash',
    aiEnabled: true,
    maxTokensPerQuery: 2048,
    monthlySpendingLimitInr: Number(process.env.AI_MONTHLY_SPENDING_LIMIT_INR || 5000),
    timeoutMs: 25_000,
  };

  private queryLimits: Record<PlanId, number> = {
    free: 5,
    student: 50,
    pro: 200,
    business: 750,
    enterprise: 2500,
  };

  private usageByKey = new Map<string, AiUsageRecord>();
  private conversationsById = new Map<string, AiConversationRecord>();
  private messagesByConv = new Map<string, AiMessageRecord[]>();
  private toolExecutions: AiToolExecutionRecord[] = [];
  private dashboardsById = new Map<string, SavedDashboardRecord>();
  private reportsById = new Map<string, SavedReportRecord>();

  getConfig(): AiProviderConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<AiProviderConfig>): AiProviderConfig {
    if (
      patch.activeProvider === 'openai' ||
      patch.activeProvider === 'gemini' ||
      patch.activeProvider === 'claude' ||
      patch.activeProvider === 'ollama' ||
      patch.activeProvider === 'deterministic-local'
    ) {
      this.config.activeProvider = patch.activeProvider;
    }
    if (typeof patch.activeModel === 'string' && patch.activeModel.trim()) {
      this.config.activeModel = patch.activeModel.trim().slice(0, 80);
    }
    if (typeof patch.aiEnabled === 'boolean') this.config.aiEnabled = patch.aiEnabled;
    if (typeof patch.maxTokensPerQuery === 'number' && patch.maxTokensPerQuery >= 128) {
      this.config.maxTokensPerQuery = Math.min(16384, Math.round(patch.maxTokensPerQuery));
    }
    if (typeof patch.monthlySpendingLimitInr === 'number' && patch.monthlySpendingLimitInr >= 0) {
      this.config.monthlySpendingLimitInr = Number(patch.monthlySpendingLimitInr.toFixed(2));
    }
    if (typeof patch.timeoutMs === 'number' && patch.timeoutMs >= 1000) {
      this.config.timeoutMs = Math.min(60000, Math.round(patch.timeoutMs));
    }
    return this.getConfig();
  }

  getQueryLimits(): Record<PlanId, number> {
    return { ...this.queryLimits };
  }

  getLimitForPlan(planId: PlanId): number {
    return this.queryLimits[planId] ?? this.queryLimits.free;
  }

  setLimitForPlan(planId: PlanId, limit: number): Record<PlanId, number> {
    if (planId in this.queryLimits && Number.isFinite(limit) && limit >= 0) {
      this.queryLimits[planId] = Math.round(limit);
    }
    return this.getQueryLimits();
  }

  getUsage(userId: string, periodYm = currentPeriodYm()): AiUsageRecord {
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

  getTotalMonthlySpendInr(periodYm = currentPeriodYm()): number {
    let total = 0;
    for (const u of this.usageByKey.values()) {
      if (u.periodYm === periodYm) total += u.costInr;
    }
    return Number(total.toFixed(4));
  }

  checkCanRunQuery(userId: string, planId: PlanId): {
    allowed: boolean;
    reason?: string;
    code?: 'AI_DISABLED' | 'SPENDING_LIMIT' | 'AI_QUOTA_EXCEEDED';
    remaining: number;
    limit: number;
  } {
    const limit = this.getLimitForPlan(planId);
    const usage = this.getUsage(userId);
    const remaining = Math.max(0, limit - usage.queriesCount);

    if (!this.config.aiEnabled) {
      return { allowed: false, reason: 'Folio AI is currently paused by the administrator.', code: 'AI_DISABLED', remaining, limit };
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
    if (this.config.monthlySpendingLimitInr > 0 && this.getTotalMonthlySpendInr() >= this.config.monthlySpendingLimitInr) {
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

  recordQueryUsage(input: {
    userId: string;
    promptTokens: number;
    completionTokens: number;
    costInr: number;
    failed?: boolean;
  }): AiUsageRecord {
    const usage = this.getUsage(input.userId);
    const day = currentDay();
    if (input.failed) {
      usage.failedCount += 1;
    } else {
      usage.queriesCount += 1;
      usage.dailyQueries[day] = (usage.dailyQueries[day] ?? 0) + 1;
    }
    usage.promptTokens += Math.max(0, Math.round(input.promptTokens));
    usage.completionTokens += Math.max(0, Math.round(input.completionTokens));
    usage.costInr = Number((usage.costInr + Math.max(0, input.costInr)).toFixed(4));
    usage.updatedAt = new Date().toISOString();
    return usage;
  }

  recordToolExecution(input: Omit<AiToolExecutionRecord, 'id' | 'createdAt'>): void {
    this.toolExecutions.unshift({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...input,
    });
    if (this.toolExecutions.length > 2000) this.toolExecutions.length = 2000;
  }

  ensureConversation(userId: string, conversationId: string | undefined, titleHint: string, datasetName?: string | null): AiConversationRecord {
    if (conversationId) {
      const existing = this.conversationsById.get(conversationId);
      if (existing && existing.userId === userId) {
        existing.updatedAt = new Date().toISOString();
        if (datasetName) existing.datasetName = datasetName;
        return existing;
      }
      if (existing && existing.userId !== userId) {
        throw new Error('FORBIDDEN_CONVERSATION');
      }
    }
    const now = new Date().toISOString();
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

  appendMessage(msg: Omit<AiMessageRecord, 'id' | 'createdAt'>): AiMessageRecord {
    const full: AiMessageRecord = {
      ...msg,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    const list = this.messagesByConv.get(msg.conversationId) ?? [];
    list.push(full);
    this.messagesByConv.set(msg.conversationId, list);
    return full;
  }

  listConversations(userId: string): (AiConversationRecord & { messages: AiMessageRecord[] })[] {
    return Array.from(this.conversationsById.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        ...c,
        messages: this.messagesByConv.get(c.id) ?? [],
      }));
  }

  getConversationHistory(userId: string, conversationId: string): { role: string; content: string }[] {
    const conv = this.conversationsById.get(conversationId);
    if (!conv || conv.userId !== userId) return [];
    return (this.messagesByConv.get(conversationId) ?? []).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 500),
    }));
  }

  deleteConversation(userId: string, conversationId: string): boolean {
    const conv = this.conversationsById.get(conversationId);
    if (!conv || conv.userId !== userId) return false;
    this.conversationsById.delete(conversationId);
    this.messagesByConv.delete(conversationId);
    return true;
  }

  saveDashboard(userId: string, input: { id?: string; title: string; prompt: string; datasetName: string; layout: Record<string, unknown> }): SavedDashboardRecord {
    const now = new Date().toISOString();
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

  listDashboards(userId: string): SavedDashboardRecord[] {
    return Array.from(this.dashboardsById.values())
      .filter((d) => d.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  deleteDashboard(userId: string, id: string): boolean {
    const d = this.dashboardsById.get(id);
    if (!d || d.userId !== userId) return false;
    return this.dashboardsById.delete(id);
  }

  saveReport(userId: string, input: Omit<SavedReportRecord, 'id' | 'userId' | 'createdAt'>): SavedReportRecord {
    const rec: SavedReportRecord = {
      id: crypto.randomUUID(),
      userId,
      ...input,
      createdAt: new Date().toISOString(),
    };
    this.reportsById.set(rec.id, rec);
    return rec;
  }

  listReports(userId: string): SavedReportRecord[] {
    return Array.from(this.reportsById.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getAiAdminAnalytics(users: { id: string; plan: PlanId }[], subscriptionRevenueInr: number) {
    const ym = currentPeriodYm();
    const day = currentDay();

    const usageList = Array.from(this.usageByKey.values());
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
    for (const t of this.toolExecutions) {
      toolCounts.set(t.toolName, (toolCounts.get(t.toolName) ?? 0) + 1);
    }
    const topTools = Array.from(toolCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tool, count]) => ({ tool, count }));

    let totalLatency = 0;
    let assistantCount = 0;
    for (const msgs of this.messagesByConv.values()) {
      for (const m of msgs) {
        if (m.role === 'assistant' && m.latencyMs > 0) {
          totalLatency += m.latencyMs;
          assistantCount++;
        }
      }
    }
    const avgResponseTimeMs = assistantCount > 0 ? Math.round(totalLatency / assistantCount) : 0;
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
      config: this.getConfig(),
      queryLimits: this.getQueryLimits(),
    };
  }

  resetForTests(): void {
    this.usageByKey.clear();
    this.conversationsById.clear();
    this.messagesByConv.clear();
    this.toolExecutions = [];
    this.dashboardsById.clear();
    this.reportsById.clear();
    this.queryLimits = { free: 5, student: 50, pro: 200, business: 750, enterprise: 2500 };
    this.config = {
      activeProvider: (process.env.AI_PROVIDER?.trim() as AiProviderId) || 'gemini',
      activeModel: process.env.AI_MODEL?.trim() || 'gemini-2.5-flash',
      aiEnabled: true,
      maxTokensPerQuery: 2048,
      monthlySpendingLimitInr: Number(process.env.AI_MONTHLY_SPENDING_LIMIT_INR || 5000),
      timeoutMs: 25_000,
    };
  }
}

export const aiStore = new AiStore();
