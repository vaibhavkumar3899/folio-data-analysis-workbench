import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CreditCard,
  Download,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Lock,
  LogOut,
  Moon,
  PanelRightOpen,
  Shield,
  Sun,
} from 'lucide-react';
import { LandingView } from './components/LandingView';
import { OverviewView } from './components/OverviewView';
import type { ExploreState } from './components/ExploreView';
import type { SupportLegalTab } from './components/SupportAndLegalView';
import { applyAutoCleaning } from './engine/cleaning';
import { canUseFeature, getPlanEntitlements, type PlanId } from './engine/entitlements';
import { buildMarkdownMemo, triggerDownload } from './engine/exportReport';
import { formatBytes } from './engine/formatters';
import { saveAnalysisSnapshot } from './engine/history';
import { parseRawText, parseUploadedFile } from './engine/parser';
import { profileDataset } from './engine/profiler';
import { SAMPLE_DATASETS } from './engine/sampleData';
import type { DatasetProfile, ParsedDataset } from './engine/types';
import {
  consumeUsage,
  fetchCurrentSession,
  logoutSession,
  startFreeTrial,
  subscribeToAuthStateChanges,
  type AiStatusPayload,
  type OrganizationRecord,
  type PlanDefinition,
  type SubscriptionRecord,
  type UsageRecord,
  type UserProfile,
} from './lib/supabase';

const AccountDashboard = lazy(() =>
  import('./components/AccountDashboard').then((m) => ({ default: m.AccountDashboard }))
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const ColumnsView = lazy(() =>
  import('./components/ColumnsView').then((m) => ({ default: m.ColumnsView }))
);
const DataGridView = lazy(() =>
  import('./components/DataGridView').then((m) => ({ default: m.DataGridView }))
);
const ExploreView = lazy(() =>
  import('./components/ExploreView').then((m) => ({ default: m.ExploreView }))
);
const FolioAiView = lazy(() =>
  import('./components/FolioAiView').then((m) => ({ default: m.FolioAiView }))
);
const Login = lazy(() =>
  import('./components/Login').then((m) => ({ default: m.Login }))
);
const Pricing = lazy(() =>
  import('./components/Pricing').then((m) => ({ default: m.Pricing }))
);
const Signup = lazy(() =>
  import('./components/Signup').then((m) => ({ default: m.Signup }))
);
const SupportAndLegalView = lazy(() =>
  import('./components/SupportAndLegalView').then((m) => ({ default: m.SupportAndLegalView }))
);
const UpgradeModal = lazy(() =>
  import('./components/UpgradeModal').then((m) => ({ default: m.UpgradeModal }))
);

function ViewLoadingFallback({ label = 'Loading view…' }: { label?: string }) {
  return (
    <div className="container" style={{ maxWidth: 720, paddingTop: 28, paddingBottom: 28 }}>
      <div className="panel" style={{ padding: 24, textAlign: 'center' }} role="status" aria-live="polite">
        <div className="panel-sub">{label}</div>
      </div>
    </div>
  );
}

type ActiveTab = 'overview' | 'explore' | 'columns' | 'table';
type PageView = 'workbench' | 'ai' | 'login' | 'signup' | 'pricing' | 'account' | 'admin' | 'not-found';

const PAGE_TO_PATH: Record<Exclude<PageView, 'not-found'>, string> = {
  workbench: '/',
  ai: '/ai',
  login: '/login',
  signup: '/signup',
  pricing: '/pricing',
  account: '/account',
  admin: '/admin',
};

const LEGAL_PATHS: Record<string, SupportLegalTab> = {
  '/privacy': 'privacy',
  '/terms': 'terms',
  '/refunds': 'refunds',
  '/cancellation': 'cancellation',
  '/subscription': 'subscription',
  '/contact': 'contact',
  '/support': 'support',
};

function resolveInitialRoute(): { pageView: PageView; legalTab: SupportLegalTab | null } {
  if (typeof window === 'undefined') return { pageView: 'workbench', legalTab: null };
  const raw = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (raw === '/' || raw === '/workbench' || raw === '/dashboard') return { pageView: 'workbench', legalTab: null };
  if (raw === '/ai') return { pageView: 'ai', legalTab: null };
  if (raw === '/login' || raw === '/signin') return { pageView: 'login', legalTab: null };
  if (raw === '/signup' || raw === '/register') return { pageView: 'signup', legalTab: null };
  if (raw === '/pricing') return { pageView: 'pricing', legalTab: null };
  if (raw === '/account' || raw === '/profile' || raw === '/settings' || raw === '/billing') {
    return { pageView: 'account', legalTab: null };
  }
  if (raw === '/admin') return { pageView: 'admin', legalTab: null };
  if (LEGAL_PATHS[raw]) return { pageView: 'workbench', legalTab: LEGAL_PATHS[raw] };
  return { pageView: 'not-found', legalTab: null };
}

const DEFAULT_LIMITS: PlanDefinition = {
  id: 'free',
  name: 'Free',
  monthlyInr: 0,
  annualInr: 0,
  monthlyUsd: 0,
  annualUsd: 0,
  maxFileMb: 10,
  maxRows: 25_000,
  pdfLimitPerMonth: 3,
  pdfFairUseCap: 3,
  aiQueriesPerMonth: 5,
  teamSeats: 1,
  features: {},
};

const LOCAL_PDF_STORAGE_KEY = 'folio_local_pdf_count';

function getLocalMonthlyPdfCount(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  try {
    const ym = new Date().toISOString().slice(0, 7);
    const raw = window.localStorage.getItem(`${LOCAL_PDF_STORAGE_KEY}:${ym}`);
    return raw ? Math.max(0, Number(raw) || 0) : 0;
  } catch {
    return 0;
  }
}

function incrementLocalMonthlyPdfCount(): number {
  const next = getLocalMonthlyPdfCount() + 1;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const ym = new Date().toISOString().slice(0, 7);
      window.localStorage.setItem(`${LOCAL_PDF_STORAGE_KEY}:${ym}`, String(next));
    } catch {
      // ignore
    }
  }
  return next;
}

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
  const initialRoute = useMemo(() => resolveInitialRoute(), []);
  const [pageView, setPageViewState] = useState<PageView>(initialRoute.pageView);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [planLimits, setPlanLimits] = useState<PlanDefinition>(DEFAULT_LIMITS);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [usage, setUsage] = useState<UsageRecord | null>(null);
  const [organization, setOrganization] = useState<OrganizationRecord | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusPayload | null>(null);
  const [aiSidebarOpen, setAiSidebarOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem('folio_theme') === 'dark' ? 'dark' : 'light';
    }
    return 'light';
  });

  const [dataset, setDataset] = useState<ParsedDataset | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [exploreState, setExploreState] = useState<ExploreState>({
    chartType: 'bar',
    xCol: '',
    yCol: '',
    agg: 'sum',
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [legalTab, setLegalTab] = useState<SupportLegalTab | null>(initialRoute.legalTab);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [upgradePrompt, setUpgradePrompt] = useState<{
    title: string;
    reason: string;
    recommendedPlan: PlanId;
  } | null>(null);

  const replaceFileRef = useRef<HTMLInputElement | null>(null);

  const setPageView = useCallback((next: PageView) => {
    setPageViewState(next);
    if (typeof window !== 'undefined' && next !== 'not-found') {
      const targetPath = PAGE_TO_PATH[next] || '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ pageView: next }, '', targetPath);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePop = () => {
      const resolved = resolveInitialRoute();
      setPageViewState(resolved.pageView);
      setLegalTab(resolved.legalTab);
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetchCurrentSession();
      setCurrentUser(res.user);
      setPlanLimits(res.limits);
      setSubscription(res.subscription);
      setUsage(res.usage);
      setOrganization(res.organization);
      if (res.ai) setAiStatus(res.ai);
    } catch {
      // Ignore standalone failures
    }
  }, []);

  useEffect(() => {
    void refreshSession();
    let unsubscribe = () => {};
    let active = true;
    void subscribeToAuthStateChanges((event) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
        setPageView('login');
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        void refreshSession();
      } else if (event === 'SIGNED_OUT') {
        setCurrentUser(null);
        setPlanLimits(DEFAULT_LIMITS);
        setSubscription(null);
        setUsage(null);
        setOrganization(null);
      }
    }).then((unsub) => {
      if (active) unsubscribe = unsub;
      else unsub();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshSession, setPageView]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem('folio_theme', theme);
      } catch {
        // ignore storage quota errors
      }
    }
  }, [theme]);

  const activePlan: PlanId = currentUser?.plan ?? 'free';
  const entitlements = useMemo(() => getPlanEntitlements(activePlan), [activePlan]);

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
    if (sheet.rows.length > planLimits.maxRows) {
      setUpgradePrompt({
        title: 'Dataset Row Limit Exceeded',
        reason: `This sheet contains ${sheet.rows.length.toLocaleString()} rows, exceeding the ${planLimits.maxRows.toLocaleString()} row limit on your ${planLimits.name} plan.`,
        recommendedPlan: activePlan === 'free' ? 'student' : activePlan === 'student' ? 'pro' : 'business',
      });
      return;
    }
    const nextProfile = profileDataset(sheet);
    setDataset(next);
    setExploreState(defaultExploreState(nextProfile));
    setActiveTab('overview');
    setPageView('workbench');
    setError(null);
    setNotice(null);
  };

  const handleFileSelected = async (file: File) => {
    setIsLoading(true);
    setError(null);
    setNotice(null);
    const maxBytes = planLimits.maxFileMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setIsLoading(false);
      setUpgradePrompt({
        title: 'File Size Limit Reached',
        reason: `"${file.name}" (${formatBytes(file.size)}) exceeds the ${planLimits.maxFileMb} MB limit on your ${planLimits.name} plan.`,
        recommendedPlan: activePlan === 'free' ? 'student' : activePlan === 'student' ? 'pro' : 'business',
      });
      return;
    }
    try {
      const parsed = await parseUploadedFile(file, {
        maxFileBytes: maxBytes,
        maxRows: planLimits.maxRows,
      });
      loadParsedDataset(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse the selected file.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleTextPasted = (text: string, label: string) => {
    setError(null);
    setNotice(null);
    try {
      const parsed = parseRawText(text, label, undefined, {
        maxFileBytes: planLimits.maxFileMb * 1024 * 1024,
        maxRows: planLimits.maxRows,
      });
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
    const sheet = dataset.sheets[index];
    if (!sheet) return;
    if (sheet.rows.length > planLimits.maxRows) {
      setUpgradePrompt({
        title: 'Sheet Row Limit Exceeded',
        reason: `Sheet "${sheet.name}" contains ${sheet.rows.length.toLocaleString()} rows, exceeding the ${planLimits.maxRows.toLocaleString()} row limit on your ${planLimits.name} plan.`,
        recommendedPlan: activePlan === 'free' ? 'student' : activePlan === 'student' ? 'pro' : 'business',
      });
      return;
    }
    const nextDataset = { ...dataset, activeSheetIndex: index };
    const nextProf = profileDataset(sheet);
    setExploreState(defaultExploreState(nextProf));
    setDataset(nextDataset);
  };

  const handlePdfExport = async () => {
    if (!dataset || !activeSheet || !profile) return;
    setError(null);
    setNotice(null);

    let effectiveBranding = entitlements.pdfBranding;

    if (currentUser) {
      try {
        const res = await consumeUsage('pdf');
        setUsage(res.usage);
        if (res.user) setCurrentUser(res.user);
        if (res.usedCredit) {
          effectiveBranding = 'watermark-free';
        }
      } catch (err) {
        setUpgradePrompt({
          title: 'Monthly PDF Report Quota Reached',
          reason: err instanceof Error ? err.message : 'You reached your monthly PDF export limit.',
          recommendedPlan: activePlan === 'free' ? 'student' : 'pro',
        });
        return;
      }
    } else {
      const used = getLocalMonthlyPdfCount();
      if (used >= 3) {
        setUpgradePrompt({
          title: 'Free PDF Quota Reached (3 / month)',
          reason: 'Guest/Free usage allows 3 PDF reports per month. Upgrade to Student (30/mo) or Analyst Pro (unlimited fair-use, watermark-free).',
          recommendedPlan: 'pro',
        });
        return;
      }
      incrementLocalMonthlyPdfCount();
    }

    const [{ exportDatasetPdf }] = await Promise.all([import('./engine/exportPdf')]);
    exportDatasetPdf(dataset, activeSheet, profile, {
      brandingMode: effectiveBranding,
      companyName: organization?.brandName,
    });
  };

  const handleExcelExport = async () => {
    if (!dataset || !activeSheet || !profile) return;
    if (!canUseFeature(activePlan, 'excelReportExport')) {
      setUpgradePrompt({
        title: 'Excel Report Export (Analyst Pro)',
        reason: 'Multi-sheet Excel (.xlsx) analytical report exports unlock on Analyst Pro (₹299/mo) and Business (₹999/mo).',
        recommendedPlan: 'pro',
      });
      return;
    }
    if (currentUser) {
      await consumeUsage('excel').then((r) => setUsage(r.usage)).catch(() => {});
    }
    const { exportDatasetExcel } = await import('./engine/exportExcel');
    exportDatasetExcel(dataset, activeSheet, profile);
  };

  const handleAutoClean = async () => {
    if (!dataset || !activeSheet || !profile) return;
    if (!canUseFeature(activePlan, 'autoDataCleaning')) {
      setUpgradePrompt({
        title: 'Automatic Data Cleaning (Analyst Pro)',
        reason: 'Automatic data cleaning unlocks on Analyst Pro (₹299/mo).',
        recommendedPlan: 'pro',
      });
      return;
    }
    const { cleanedSheet, summary } = applyAutoCleaning(activeSheet, profile);
    const nextSheets = dataset.sheets.map((s, idx) =>
      idx === dataset.activeSheetIndex ? cleanedSheet : s
    );
    setDataset({ ...dataset, sheets: nextSheets });
    if (currentUser) {
      await consumeUsage('cleaning').then((r) => setUsage(r.usage)).catch(() => {});
    }
    setNotice(
      `Cleaned "${activeSheet.name}": removed ${summary.duplicatesRemoved} duplicate row(s), normalized ${summary.whitespaceTrimmed} cell(s), dropped ${summary.constantColumnsDropped.length} constant column(s).`
    );
  };

  const handleSaveSnapshot = () => {
    if (!dataset || !activeSheet || !profile) return;
    saveAnalysisSnapshot(
      {
        fileName: dataset.fileName,
        sheetName: activeSheet.name,
        rowCount: profile.rowCount,
        columnCount: profile.columnCount,
        completenessScore: profile.quality.completenessScore,
        topInsight: profile.insights[0]?.headline ?? 'No flagged anomalies',
      },
      currentUser?.id
    );
    setNotice('Saved analysis snapshot to your history (viewable under Account & Billing).');
  };

  const handleAuthSuccess = () => {
    setPageView('workbench');
    void refreshSession();
  };

  const handleLogout = async () => {
    try {
      await logoutSession();
    } finally {
      setCurrentUser(null);
      setPlanLimits(DEFAULT_LIMITS);
      setSubscription(null);
      setUsage(null);
      setOrganization(null);
      if (pageView === 'admin' || pageView === 'account') {
        setPageView('workbench');
      }
    }
  };

  const handleTabChange = (tab: ActiveTab) => {
    if (tab === 'columns' && !canUseFeature(activePlan, 'dataProfiling')) {
      setUpgradePrompt({
        title: 'Column Profiling Inspector (Student+)',
        reason: 'Detailed per-column distribution, quartile, and outlier profiling unlocks on the Student plan (₹99/mo) and above.',
        recommendedPlan: 'student',
      });
      return;
    }
    setActiveTab(tab);
  };

  return (
    <div>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            className="brand"
            style={{ cursor: dataset || pageView !== 'workbench' ? 'pointer' : 'default' }}
            onClick={() => {
              if (pageView !== 'workbench') {
                setPageView('workbench');
              } else if (dataset) {
                setDataset(null);
              }
            }}
          >
            <span className="brand-mark">Folio</span>
            {!dataset && <span className="brand-tag">Data Workbench</span>}
          </div>

          {dataset && pageView === 'workbench' && (
            <div className="file-meta-pill" title={dataset.fileName}>
              <span className="file-meta-name">{dataset.fileName}</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                {formatBytes(dataset.fileSize)}
              </span>
            </div>
          )}
        </div>

        {dataset && profile && pageView === 'workbench' && (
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
                onClick={() => handleTabChange(tab)}
              >
                {tab === 'columns' && !canUseFeature(activePlan, 'dataProfiling') && <Lock size={11} />}
                {label}
              </button>
            ))}
          </nav>
        )}

        <div className="topbar-actions">
          {dataset && activeSheet && profile && pageView === 'workbench' && (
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
                <Download size={13} /> Brief
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleExcelExport()}
              >
                {!canUseFeature(activePlan, 'excelReportExport') && <Lock size={11} />}
                <FileSpreadsheet size={13} /> Excel
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handlePdfExport()}
              >
                <FileText size={13} /> PDF
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => replaceFileRef.current?.click()}
              >
                <FilePlus2 size={13} /> Open file
              </button>
            </>
          )}

          {(!dataset || pageView !== 'workbench') && (
            <span className="panel-sub mono" style={{ fontSize: 11, marginRight: 4 }}>
              Client-side · Zero upload
            </span>
          )}

          <button
            type="button"
            className={`btn btn-sm ${pageView === 'ai' ? 'btn-primary' : ''}`}
            onClick={() => setPageView(pageView === 'ai' ? 'workbench' : 'ai')}
          >
            <Bot size={13} /> Folio AI
          </button>

          {pageView === 'workbench' && dataset && (
            <button
              type="button"
              className={`btn btn-sm ${aiSidebarOpen ? 'btn-primary' : ''}`}
              onClick={() => setAiSidebarOpen((v) => !v)}
              title="Toggle Folio AI Assistant Sidebar"
            >
              <PanelRightOpen size={13} /> AI Sidebar
            </button>
          )}

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
          >
            {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
          </button>

          <button
            type="button"
            className={`btn btn-ghost btn-sm ${pageView === 'pricing' ? 'btn-active-pill' : ''}`}
            onClick={() => setPageView(pageView === 'pricing' ? 'workbench' : 'pricing')}
          >
            Pricing
          </button>

          {currentUser?.role === 'admin' && (
            <button
              type="button"
              className={`btn btn-sm ${pageView === 'admin' ? 'btn-primary' : ''}`}
              onClick={() => setPageView(pageView === 'admin' ? 'workbench' : 'admin')}
            >
              <Shield size={13} /> Admin
            </button>
          )}

          {currentUser ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="user-pill"
                style={{ cursor: 'pointer' }}
                title="Open Subscription & Billing Dashboard"
                onClick={() => setPageView(pageView === 'account' ? 'workbench' : 'account')}
              >
                <CreditCard size={12} color="#1d4e6b" />
                <span className="user-pill-name">{currentUser.name}</span>
                <span className="mono user-pill-plan">{currentUser.plan}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void handleLogout()}
                title="Sign out"
              >
                <LogOut size={13} />
              </button>
            </div>
          ) : (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPageView('login')}
              >
                Sign in
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setPageView('signup')}
              >
                Sign up
              </button>
            </div>
          )}
        </div>
      </header>

      <Suspense fallback={<ViewLoadingFallback />}>
      {pageView === 'login' && (
        <Login
          onSuccess={handleAuthSuccess}
          onNavigateSignup={() => setPageView('signup')}
          onCancel={() => {
            setPasswordRecoveryMode(false);
            setPageView('workbench');
          }}
          recoveryMode={passwordRecoveryMode}
          onRecoveryComplete={() => {
            setPasswordRecoveryMode(false);
            void refreshSession();
            setPageView('workbench');
          }}
        />
      )}

      {pageView === 'signup' && (
        <Signup
          onSuccess={handleAuthSuccess}
          onNavigateLogin={() => setPageView('login')}
          onCancel={() => setPageView('workbench')}
        />
      )}

      {pageView === 'pricing' && (
        <Pricing
          currentUser={currentUser}
          subscription={subscription}
          onSessionRefresh={refreshSession}
          onRequireAuth={() => setPageView('login')}
          onBack={() => setPageView('workbench')}
        />
      )}

      {pageView === 'account' && (
        currentUser ? (
          <AccountDashboard
            currentUser={currentUser}
            usage={usage}
            aiStatus={aiStatus}
            onSessionRefresh={refreshSession}
            onAccountDeleted={() => {
              setCurrentUser(null);
              setPlanLimits(DEFAULT_LIMITS);
              setSubscription(null);
              setUsage(null);
              setOrganization(null);
              setPageView('workbench');
            }}
            onNavigatePricing={() => setPageView('pricing')}
            onBack={() => setPageView('workbench')}
          />
        ) : (
          <Login
            onSuccess={handleAuthSuccess}
            onNavigateSignup={() => setPageView('signup')}
            onCancel={() => setPageView('workbench')}
          />
        )
      )}

      {pageView === 'admin' && (
        currentUser ? (
          <AdminDashboard
            currentUser={currentUser}
            onUserUpdated={setCurrentUser}
            onBack={() => setPageView('workbench')}
          />
        ) : (
          <div className="container" style={{ maxWidth: 640 }}>
            <div className="panel" style={{ padding: 24 }}>
              <h2 className="panel-title">Authentication Required (401)</h2>
              <p className="panel-sub" style={{ margin: '8px 0 14px' }}>
                Sign in with an administrator account to access the governance console.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setPageView('login')}>
                Sign in
              </button>
            </div>
          </div>
        )
      )}

      {pageView === 'not-found' && (
        <div className="container" style={{ maxWidth: 620 }}>
          <div className="panel" style={{ padding: 28, textAlign: 'center' }}>
            <div className="landing-eyebrow">404 · Page Not Found</div>
            <h1 className="dataset-title" style={{ marginBottom: 8 }}>Route not found</h1>
            <p className="panel-sub" style={{ margin: '0 0 18px' }}>
              The requested Folio URL does not match an active workspace view.
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPageView('workbench')}>
              Return to workbench
            </button>
          </div>
        </div>
      )}

      {pageView === 'ai' && (
        <FolioAiView
          variant="workspace"
          currentUser={currentUser}
          dataset={dataset}
          activeSheet={activeSheet}
          profile={profile}
          onSelectSampleDataset={handleSampleSelected}
          onApplyClean={(cleanedSheet, summary) => {
            if (!dataset) return;
            const nextSheets = dataset.sheets.map((s, idx) =>
              idx === dataset.activeSheetIndex ? cleanedSheet : s
            );
            setDataset({ ...dataset, sheets: nextSheets });
            setNotice(
              `Cleaned "${cleanedSheet.name}": removed ${summary.duplicatesRemoved} duplicate(s), trimmed ${summary.whitespaceTrimmed} cell(s).`
            );
          }}
          onExportPdf={() => void handlePdfExport()}
          onExportExcel={() => void handleExcelExport()}
          onRequireAuth={() => setPageView('login')}
          onRequireUpgrade={(title, reason) =>
            setUpgradePrompt({ title, reason, recommendedPlan: activePlan === 'free' ? 'student' : 'pro' })
          }
        />
      )}
      </Suspense>

      {pageView === 'workbench' && (!dataset || !activeSheet || !profile) && (
        <LandingView
          onFileSelected={handleFileSelected}
          onTextPasted={handleTextPasted}
          onSampleSelected={handleSampleSelected}
          error={error}
          isLoading={isLoading}
        />
      )}

      {pageView === 'workbench' && dataset && activeSheet && profile && (
        <div className={aiSidebarOpen ? 'workbench-with-ai-sidebar' : undefined}>
        <main className="container" style={aiSidebarOpen ? { margin: 0, maxWidth: 'none' } : undefined}>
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
          {notice && <div className="success-banner" style={{ marginBottom: 16 }}>{notice}</div>}

          {activeTab === 'overview' && (
            <OverviewView
              sheet={activeSheet}
              profile={profile}
              currentPlan={activePlan}
              onAutoClean={() => void handleAutoClean()}
              onSaveSnapshot={handleSaveSnapshot}
              onRequireUpgrade={(title, reason, recommendedPlan) =>
                setUpgradePrompt({ title, reason, recommendedPlan })
              }
              onNavigateTab={handleTabChange}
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
            <Suspense fallback={<ViewLoadingFallback label="Loading chart explorer…" />}>
              <ExploreView
                sheet={activeSheet}
                profile={profile}
                state={exploreState}
                onChange={setExploreState}
              />
            </Suspense>
          )}

          {activeTab === 'columns' && (
            <Suspense fallback={<ViewLoadingFallback label="Loading column profiler…" />}>
              <ColumnsView profile={profile} />
            </Suspense>
          )}

          {activeTab === 'table' && (
            <Suspense fallback={<ViewLoadingFallback label="Loading data grid…" />}>
              <DataGridView
                sheet={activeSheet}
                profile={profile}
                fileName={dataset.fileName}
              />
            </Suspense>
          )}
        </main>
        {aiSidebarOpen && (
          <Suspense fallback={<ViewLoadingFallback label="Loading Folio AI assistant…" />}>
            <FolioAiView
              variant="sidebar"
              currentUser={currentUser}
              dataset={dataset}
              activeSheet={activeSheet}
              profile={profile}
              onSelectSampleDataset={handleSampleSelected}
              onApplyClean={(cleanedSheet, summary) => {
                const nextSheets = dataset.sheets.map((s, idx) =>
                  idx === dataset.activeSheetIndex ? cleanedSheet : s
                );
                setDataset({ ...dataset, sheets: nextSheets });
                setNotice(
                  `Cleaned "${cleanedSheet.name}": removed ${summary.duplicatesRemoved} duplicate(s), trimmed ${summary.whitespaceTrimmed} cell(s).`
                );
              }}
              onExportPdf={() => void handlePdfExport()}
              onExportExcel={() => void handleExcelExport()}
              onRequireAuth={() => setPageView('login')}
              onRequireUpgrade={(title, reason) =>
                setUpgradePrompt({ title, reason, recommendedPlan: activePlan === 'free' ? 'student' : 'pro' })
              }
              onCloseSidebar={() => setAiSidebarOpen(false)}
            />
          </Suspense>
        )}
        </div>
      )}

      <footer className="site-footer">
        <span className="panel-sub">
          Folio Data Workbench · Client-side analysis · Privacy-first SaaS
        </span>
        <div className="site-footer-links">
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('privacy')}>
            Privacy
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('terms')}>
            Terms
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('refunds')}>
            Refunds
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('cancellation')}>
            Cancellation
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('subscription')}>
            Subscription Terms
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('contact')}>
            Contact
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('support')}>
            Support
          </button>
        </div>
      </footer>

      {legalTab && (
        <Suspense fallback={<ViewLoadingFallback label="Loading legal document…" />}>
          <SupportAndLegalView
            tab={legalTab}
            onChangeTab={setLegalTab}
            onClose={() => setLegalTab(null)}
          />
        </Suspense>
      )}

      {upgradePrompt && (
        <Suspense fallback={<ViewLoadingFallback label="Loading upgrade options…" />}>
          <UpgradeModal
            title={upgradePrompt.title}
            reason={upgradePrompt.reason}
            currentPlan={activePlan}
            recommendedPlan={upgradePrompt.recommendedPlan}
            canStartTrial={Boolean(currentUser && (!subscription || subscription.trialStatus === 'none') && activePlan === 'free')}
            onStartTrial={() => {
              void startFreeTrial()
                .then(() => refreshSession())
                .then(() => {
                  setUpgradePrompt(null);
                  setNotice('7-day Analyst Pro trial activated!');
                })
                .catch((err) => setError(err instanceof Error ? err.message : 'Unable to start trial.'));
            }}
            onUpgrade={() => {
              setUpgradePrompt(null);
              setPageView('pricing');
            }}
            onClose={() => setUpgradePrompt(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
