export type PlanId = 'free' | 'student' | 'pro' | 'business' | 'enterprise';

export type BillingCycle = 'monthly' | 'annual';
export type CurrencyCode = 'INR' | 'USD';
export type PdfBrandingMode = 'standard' | 'watermark-free' | 'company-branded';

export interface PlanEntitlements {
  id: PlanId;
  name: string;
  tagline: string;
  targetAudience: string;
  ctaLabel: string;
  popular?: boolean;
  monthlyInr: number;
  annualInr: number;
  monthlyUsd: number;
  annualUsd: number;
  maxFileMb: number;
  maxRows: number;
  pdfReportsPerMonth: number | null; // null = unlimited (subject to fair use)
  pdfFairUseCap: number;
  aiQueriesPerMonth: number;
  teamSeats: number;
  pdfBranding: PdfBrandingMode;
  features: {
    basicAnalytics: boolean;
    advancedCharts: boolean;
    correlations: boolean;
    outliers: boolean;
    dataProfiling: boolean;
    educationalTemplates: boolean;
    adFree: boolean;
    naturalLanguageQueries: boolean;
    advancedStatistics: boolean;
    autoDataCleaning: boolean;
    dashboardCustomization: boolean;
    trendAnalysis: boolean;
    excelReportExport: boolean;
    savedAnalysisHistory: boolean;
    watermarkFreeReports: boolean;
    priorityEmailSupport: boolean;
    teamCollaboration: boolean;
    customBusinessDashboards: boolean;
    companyBrandedReports: boolean;
    salesInventoryMarketingAnalytics: boolean;
    revenueForecasting: boolean;
    businessTemplates: boolean;
    rolesAndPermissions: boolean;
    priorityCustomerSupport: boolean;
  };
}

export const PLAN_CATALOG: Record<PlanId, PlanEntitlements> = {
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'Beginners and trial users exploring local datasets',
    targetAudience: 'Beginners and trial users',
    ctaLabel: 'Get Started Free',
    monthlyInr: 0,
    annualInr: 0,
    monthlyUsd: 0,
    annualUsd: 0,
    maxFileMb: 10,
    maxRows: 25_000,
    pdfReportsPerMonth: 3,
    pdfFairUseCap: 3,
    aiQueriesPerMonth: 5,
    teamSeats: 1,
    pdfBranding: 'standard',
    features: {
      basicAnalytics: true,
      advancedCharts: false,
      correlations: false,
      outliers: false,
      dataProfiling: false,
      educationalTemplates: false,
      adFree: false,
      naturalLanguageQueries: false,
      advancedStatistics: false,
      autoDataCleaning: false,
      dashboardCustomization: false,
      trendAnalysis: false,
      excelReportExport: false,
      savedAnalysisHistory: false,
      watermarkFreeReports: false,
      priorityEmailSupport: false,
      teamCollaboration: false,
      customBusinessDashboards: false,
      companyBrandedReports: false,
      salesInventoryMarketingAnalytics: false,
      revenueForecasting: false,
      businessTemplates: false,
      rolesAndPermissions: false,
      priorityCustomerSupport: false,
    },
  },
  student: {
    id: 'student',
    name: 'Student',
    tagline: 'Students, researchers and learners profiling larger study tables',
    targetAudience: 'Students, researchers and learners',
    ctaLabel: 'Get Student Plan',
    monthlyInr: 99,
    annualInr: 999,
    monthlyUsd: 2,
    annualUsd: 20,
    maxFileMb: 25,
    maxRows: 50_000,
    pdfReportsPerMonth: 30,
    pdfFairUseCap: 30,
    aiQueriesPerMonth: 50,
    teamSeats: 1,
    pdfBranding: 'standard',
    features: {
      basicAnalytics: true,
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      adFree: true,
      naturalLanguageQueries: false,
      advancedStatistics: false,
      autoDataCleaning: false,
      dashboardCustomization: false,
      trendAnalysis: false,
      excelReportExport: false,
      savedAnalysisHistory: false,
      watermarkFreeReports: false,
      priorityEmailSupport: false,
      teamCollaboration: false,
      customBusinessDashboards: false,
      companyBrandedReports: false,
      salesInventoryMarketingAnalytics: false,
      revenueForecasting: false,
      businessTemplates: false,
      rolesAndPermissions: false,
      priorityCustomerSupport: false,
    },
  },
  pro: {
    id: 'pro',
    name: 'Analyst Pro',
    tagline: 'Data analysts, freelancers and working professionals',
    targetAudience: 'Data analysts, freelancers and working professionals',
    ctaLabel: 'Upgrade to Pro',
    popular: true,
    monthlyInr: 299,
    annualInr: 2999,
    monthlyUsd: 5,
    annualUsd: 50,
    maxFileMb: 50,
    maxRows: 100_000,
    pdfReportsPerMonth: null,
    pdfFairUseCap: 500,
    aiQueriesPerMonth: 200,
    teamSeats: 1,
    pdfBranding: 'watermark-free',
    features: {
      basicAnalytics: true,
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      adFree: true,
      naturalLanguageQueries: true,
      advancedStatistics: true,
      autoDataCleaning: true,
      dashboardCustomization: true,
      trendAnalysis: true,
      excelReportExport: true,
      savedAnalysisHistory: true,
      watermarkFreeReports: true,
      priorityEmailSupport: true,
      teamCollaboration: false,
      customBusinessDashboards: false,
      companyBrandedReports: false,
      salesInventoryMarketingAnalytics: false,
      revenueForecasting: false,
      businessTemplates: false,
      rolesAndPermissions: false,
      priorityCustomerSupport: false,
    },
  },
  business: {
    id: 'business',
    name: 'Business',
    tagline: 'Startups, agencies and small businesses collaborating across teams',
    targetAudience: 'Startups, agencies and small businesses',
    ctaLabel: 'Get Business Plan',
    monthlyInr: 999,
    annualInr: 9999,
    monthlyUsd: 15,
    annualUsd: 150,
    maxFileMb: 100,
    maxRows: 250_000,
    pdfReportsPerMonth: null,
    pdfFairUseCap: 2000,
    aiQueriesPerMonth: 750,
    teamSeats: 5,
    pdfBranding: 'company-branded',
    features: {
      basicAnalytics: true,
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      adFree: true,
      naturalLanguageQueries: true,
      advancedStatistics: true,
      autoDataCleaning: true,
      dashboardCustomization: true,
      trendAnalysis: true,
      excelReportExport: true,
      savedAnalysisHistory: true,
      watermarkFreeReports: true,
      priorityEmailSupport: true,
      teamCollaboration: true,
      customBusinessDashboards: true,
      companyBrandedReports: true,
      salesInventoryMarketingAnalytics: true,
      revenueForecasting: true,
      businessTemplates: true,
      rolesAndPermissions: true,
      priorityCustomerSupport: true,
    },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Custom limits, white-label dashboards & organization-level governance',
    targetAudience: 'Enterprises & universities',
    ctaLabel: 'Contact Sales',
    monthlyInr: 2499,
    annualInr: 24999,
    monthlyUsd: 35,
    annualUsd: 350,
    maxFileMb: 250,
    maxRows: 500_000,
    pdfReportsPerMonth: null,
    pdfFairUseCap: 5000,
    aiQueriesPerMonth: 2500,
    teamSeats: 100,
    pdfBranding: 'company-branded',
    features: {
      basicAnalytics: true,
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      adFree: true,
      naturalLanguageQueries: true,
      advancedStatistics: true,
      autoDataCleaning: true,
      dashboardCustomization: true,
      trendAnalysis: true,
      excelReportExport: true,
      savedAnalysisHistory: true,
      watermarkFreeReports: true,
      priorityEmailSupport: true,
      teamCollaboration: true,
      customBusinessDashboards: true,
      companyBrandedReports: true,
      salesInventoryMarketingAnalytics: true,
      revenueForecasting: true,
      businessTemplates: true,
      rolesAndPermissions: true,
      priorityCustomerSupport: true,
    },
  },
};

export const ORDERED_STANDARD_PLANS: PlanId[] = ['free', 'student', 'pro', 'business'];

export type FeatureKey = keyof PlanEntitlements['features'];

export function getPlanEntitlements(
  planId: PlanId | undefined | null,
  overrides?: Partial<Record<PlanId, Partial<PlanEntitlements>>>
): PlanEntitlements {
  const id: PlanId = planId && planId in PLAN_CATALOG ? planId : 'free';
  const base = PLAN_CATALOG[id];
  const ov = overrides?.[id];
  if (!ov) return base;
  return {
    ...base,
    ...ov,
    features: {
      ...base.features,
      ...(ov.features ?? {}),
    },
  };
}

export function canUseFeature(planId: PlanId | undefined | null, feature: FeatureKey): boolean {
  return getPlanEntitlements(planId).features[feature];
}

export function computeAnnualSavingsPct(monthly: number, annual: number): number {
  if (monthly <= 0 || annual <= 0) return 0;
  const fullYear = monthly * 12;
  return Math.round(((fullYear - annual) / fullYear) * 100);
}

export function getRequiredPlanForFeature(feature: FeatureKey): PlanId {
  for (const id of ORDERED_STANDARD_PLANS) {
    if (PLAN_CATALOG[id].features[feature]) return id;
  }
  return 'enterprise';
}
