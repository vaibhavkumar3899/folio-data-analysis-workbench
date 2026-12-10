export interface AnalysisHistoryEntry {
  id: string;
  fileName: string;
  sheetName: string;
  rowCount: number;
  columnCount: number;
  completenessScore: number;
  topInsight: string;
  savedAt: string;
}

const STORAGE_PREFIX = 'folio_analysis_history_v1';
const MAX_HISTORY_ENTRIES = 25;

function storageKey(userId?: string | null): string {
  return `${STORAGE_PREFIX}:${userId || 'local'}`;
}

export function loadAnalysisHistory(userId?: string | null): AnalysisHistoryEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AnalysisHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveAnalysisSnapshot(
  entry: Omit<AnalysisHistoryEntry, 'id' | 'savedAt'>,
  userId?: string | null
): AnalysisHistoryEntry[] {
  const existing = loadAnalysisHistory(userId);
  const next: AnalysisHistoryEntry = {
    ...entry,
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    savedAt: new Date().toISOString(),
  };
  const updated = [next, ...existing].slice(0, MAX_HISTORY_ENTRIES);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }
  }
  return updated;
}

export function deleteAnalysisEntry(id: string, userId?: string | null): AnalysisHistoryEntry[] {
  const updated = loadAnalysisHistory(userId).filter((e) => e.id !== id);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(updated));
    } catch {
      // Ignore
    }
  }
  return updated;
}
