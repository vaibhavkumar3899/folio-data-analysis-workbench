export type PlanId = 'free' | 'student' | 'pro' | 'business' | 'enterprise';
export type BillingCycle = 'monthly' | 'annual';

export interface ServerPlanDefinition {
  id: PlanId;
  name: string;
  monthlyInr: number;
  annualInr: number;
  monthlyUsd: number;
  annualUsd: number;
  maxFileMb: number;
  maxRows: number;
  pdfLimitPerMonth: number | null; // null = unlimited subject to fair-use
  pdfFairUseCap: number;
  aiQueriesPerMonth: number;
  teamSeats: number;
  features: {
    advancedCharts: boolean;
    correlations: boolean;
    outliers: boolean;
    dataProfiling: boolean;
    educationalTemplates: boolean;
    naturalLanguageQueries: boolean;
    advancedStatistics: boolean;
    autoDataCleaning: boolean;
    dashboardCustomization: boolean;
    trendAnalysis: boolean;
    excelReportExport: boolean;
    savedAnalysisHistory: boolean;
    watermarkFreeReports: boolean;
    teamCollaboration: boolean;
    customBusinessDashboards: boolean;
    companyBrandedReports: boolean;
    salesInventoryMarketingAnalytics: boolean;
    revenueForecasting: boolean;
    businessTemplates: boolean;
    rolesAndPermissions: boolean;
  };
}

export interface ServiceOffering {
  id: string;
  name: string;
  startingPriceInr: number;
  billingType: 'one_time' | 'annual' | 'monthly';
  deliverables: string[];
  terms: string;
  enabled: boolean;
}

export interface PromoOffer {
  id: string;
  title: string;
  planId: PlanId | 'service';
  promoPriceInr: number;
  regularPriceInr: number;
  durationMonths: number;
  maxRedemptions: number;
  redemptionsCount: number;
  expiresAt: string;
  terms: string;
  enabled: boolean;
}

export interface PromoCoupon {
  code: string;
  description: string;
  applicablePlans: PlanId[];
  discountType: 'percent' | 'fixed_inr' | 'override_inr';
  discountValue: number;
  maxRedemptions: number;
  redemptionsCount: number;
  expiresAt: string;
  enabled: boolean;
}

export const DEFAULT_SERVER_PLANS: Record<PlanId, ServerPlanDefinition> = {
  free: {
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
    features: {
      advancedCharts: false,
      correlations: false,
      outliers: false,
      dataProfiling: false,
      educationalTemplates: false,
      naturalLanguageQueries: false,
      advancedStatistics: false,
      autoDataCleaning: false,
      dashboardCustomization: false,
      trendAnalysis: false,
      excelReportExport: false,
      savedAnalysisHistory: false,
      watermarkFreeReports: false,
      teamCollaboration: false,
      customBusinessDashboards: false,
      companyBrandedReports: false,
      salesInventoryMarketingAnalytics: false,
      revenueForecasting: false,
      businessTemplates: false,
      rolesAndPermissions: false,
    },
  },
  student: {
    id: 'student',
    name: 'Student',
    monthlyInr: 99,
    annualInr: 999,
    monthlyUsd: 2,
    annualUsd: 20,
    maxFileMb: 25,
    maxRows: 50_000,
    pdfLimitPerMonth: 30,
    pdfFairUseCap: 30,
    aiQueriesPerMonth: 50,
    teamSeats: 1,
    features: {
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      naturalLanguageQueries: false,
      advancedStatistics: false,
      autoDataCleaning: false,
      dashboardCustomization: false,
      trendAnalysis: false,
      excelReportExport: false,
      savedAnalysisHistory: false,
      watermarkFreeReports: false,
      teamCollaboration: false,
      customBusinessDashboards: false,
      companyBrandedReports: false,
      salesInventoryMarketingAnalytics: false,
      revenueForecasting: false,
      businessTemplates: false,
      rolesAndPermissions: false,
    },
  },
  pro: {
    id: 'pro',
    name: 'Analyst Pro',
    monthlyInr: 299,
    annualInr: 2999,
    monthlyUsd: 5,
    annualUsd: 50,
    maxFileMb: 50,
    maxRows: 100_000,
    pdfLimitPerMonth: null,
    pdfFairUseCap: 500,
    aiQueriesPerMonth: 200,
    teamSeats: 1,
    features: {
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      naturalLanguageQueries: true,
      advancedStatistics: true,
      autoDataCleaning: true,
      dashboardCustomization: true,
      trendAnalysis: true,
      excelReportExport: true,
      savedAnalysisHistory: true,
      watermarkFreeReports: true,
      teamCollaboration: false,
      customBusinessDashboards: false,
      companyBrandedReports: false,
      salesInventoryMarketingAnalytics: false,
      revenueForecasting: false,
      businessTemplates: false,
      rolesAndPermissions: false,
    },
  },
  business: {
    id: 'business',
    name: 'Business',
    monthlyInr: 999,
    annualInr: 9999,
    monthlyUsd: 15,
    annualUsd: 150,
    maxFileMb: 100,
    maxRows: 250_000,
    pdfLimitPerMonth: null,
    pdfFairUseCap: 2000,
    aiQueriesPerMonth: 750,
    teamSeats: 5,
    features: {
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      naturalLanguageQueries: true,
      advancedStatistics: true,
      autoDataCleaning: true,
      dashboardCustomization: true,
      trendAnalysis: true,
      excelReportExport: true,
      savedAnalysisHistory: true,
      watermarkFreeReports: true,
      teamCollaboration: true,
      customBusinessDashboards: true,
      companyBrandedReports: true,
      salesInventoryMarketingAnalytics: true,
      revenueForecasting: true,
      businessTemplates: true,
      rolesAndPermissions: true,
    },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    monthlyInr: 2499,
    annualInr: 24999,
    monthlyUsd: 35,
    annualUsd: 350,
    maxFileMb: 250,
    maxRows: 500_000,
    pdfLimitPerMonth: null,
    pdfFairUseCap: 5000,
    aiQueriesPerMonth: 2500,
    teamSeats: 100,
    features: {
      advancedCharts: true,
      correlations: true,
      outliers: true,
      dataProfiling: true,
      educationalTemplates: true,
      naturalLanguageQueries: true,
      advancedStatistics: true,
      autoDataCleaning: true,
      dashboardCustomization: true,
      trendAnalysis: true,
      excelReportExport: true,
      savedAnalysisHistory: true,
      watermarkFreeReports: true,
      teamCollaboration: true,
      customBusinessDashboards: true,
      companyBrandedReports: true,
      salesInventoryMarketingAnalytics: true,
      revenueForecasting: true,
      businessTemplates: true,
      rolesAndPermissions: true,
    },
  },
};

export const DEFAULT_SERVICES: ServiceOffering[] = [
  {
    id: 'premium-pdf',
    name: 'Premium PDF Report',
    startingPriceInr: 49,
    billingType: 'one_time',
    deliverables: [
      'One watermark-free executive PDF credit for any active dataset',
      'Full hygiene diagnostics, correlation summary & schema profile',
    ],
    terms: 'Single-use report credit valid for 30 days. Non-recurring.',
    enabled: true,
  },
  {
    id: 'custom-analysis',
    name: 'Custom Data Analysis Report',
    startingPriceInr: 499,
    billingType: 'one_time',
    deliverables: [
      'Analyst-reviewed statistical report on your workbook',
      'Delivered as formatted PDF + cleaned Excel summary within 48 hours',
    ],
    terms: 'Scope confirmed after file schema review via Sales/Support.',
    enabled: true,
  },
  {
    id: 'custom-dashboard',
    name: 'Custom Business Dashboard',
    startingPriceInr: 4999,
    billingType: 'one_time',
    deliverables: [
      'Bespoke KPI views, sales/inventory templates & custom metrics',
      '1 revision round + handover guide',
    ],
    terms: 'Starting price per project; final quote based on KPI complexity.',
    enabled: true,
  },
  {
    id: 'college-license',
    name: 'College Annual License',
    startingPriceInr: 9999,
    billingType: 'annual',
    deliverables: [
      'Student-tier access for up to 100 students for 12 months',
      'Educational dashboard templates & bulk onboarding support',
    ],
    terms: 'Valid for accredited educational institutions.',
    enabled: true,
  },
  {
    id: 'enterprise-sub',
    name: 'Enterprise Subscription',
    startingPriceInr: 2499,
    billingType: 'monthly',
    deliverables: [
      'Custom dataset limits, org-level access control & dedicated support',
      'Custom integrations & tailored reporting workflows',
    ],
    terms: 'Monthly or annual invoicing via Sales agreement.',
    enabled: true,
  },
  {
    id: 'whitelabel',
    name: 'White-label Solution',
    startingPriceInr: 19999,
    billingType: 'one_time',
    deliverables: [
      'Custom domain, organization logo, color tokens & branded PDF headers',
      'Deployment assistance on your Vercel/cloud infrastructure',
    ],
    terms: 'One-time setup license; optional annual support contract.',
    enabled: true,
  },
];

export const DEFAULT_PROMO_OFFERS: PromoOffer[] = [
  {
    id: 'offer-student-launch',
    title: 'Student Launch Offer',
    planId: 'student',
    promoPriceInr: 49,
    regularPriceInr: 99,
    durationMonths: 3,
    maxRedemptions: 100,
    redemptionsCount: 0,
    expiresAt: '2027-03-31T23:59:59.000Z',
    terms: '₹49/month for the first 3 months for the first 100 eligible customers; renews at ₹99/month. Coupon: STUDENT49.',
    enabled: true,
  },
  {
    id: 'offer-pro-launch',
    title: 'Analyst Pro Launch Offer',
    planId: 'pro',
    promoPriceInr: 199,
    regularPriceInr: 299,
    durationMonths: 3,
    maxRedemptions: 100,
    redemptionsCount: 0,
    expiresAt: '2027-03-31T23:59:59.000Z',
    terms: '₹199/month for the first 3 months for the first 100 eligible customers; renews at ₹299/month. Coupon: PRO199.',
    enabled: true,
  },
  {
    id: 'offer-pro-trial',
    title: 'Analyst Pro 7-Day Free Trial',
    planId: 'pro',
    promoPriceInr: 0,
    regularPriceInr: 299,
    durationMonths: 0,
    maxRedemptions: 1000,
    redemptionsCount: 0,
    expiresAt: '2027-12-31T23:59:59.000Z',
    terms: '7-day full Analyst Pro trial with zero automatic charging. Reverts to Free after 7 days unless you explicitly upgrade.',
    enabled: true,
  },
  {
    id: 'offer-college-license',
    title: 'College Annual License',
    planId: 'service',
    promoPriceInr: 9999,
    regularPriceInr: 14999,
    durationMonths: 12,
    maxRedemptions: 100,
    redemptionsCount: 0,
    expiresAt: '2027-06-30T23:59:59.000Z',
    terms: 'Starting at ₹9,999/year for up to 100 students. Contact Sales for institutional verification.',
    enabled: true,
  },
  {
    id: 'offer-premium-pdf',
    title: 'One-Time Premium PDF Report',
    planId: 'service',
    promoPriceInr: 49,
    regularPriceInr: 99,
    durationMonths: 0,
    maxRedemptions: 10000,
    redemptionsCount: 0,
    expiresAt: '2027-12-31T23:59:59.000Z',
    terms: 'Pay ₹49 once for a watermark-free executive PDF report without a monthly subscription.',
    enabled: true,
  },
  {
    id: 'offer-custom-dashboard',
    title: 'Custom Dashboard Development',
    planId: 'service',
    promoPriceInr: 4999,
    regularPriceInr: 7999,
    durationMonths: 0,
    maxRedemptions: 50,
    redemptionsCount: 0,
    expiresAt: '2027-12-31T23:59:59.000Z',
    terms: 'Starting at ₹4,999/project depending on dataset schema and KPI requirements.',
    enabled: true,
  },
];

export const DEFAULT_PROMO_COUPONS: PromoCoupon[] = [
  {
    code: 'STUDENT49',
    description: 'Introductory Student Launch: ₹49/mo (first 3 months, first 100 customers)',
    applicablePlans: ['student'],
    discountType: 'override_inr',
    discountValue: 49,
    maxRedemptions: 100,
    redemptionsCount: 0,
    expiresAt: '2027-03-31T23:59:59.000Z',
    enabled: true,
  },
  {
    code: 'PRO199',
    description: 'Introductory Analyst Pro Launch: ₹199/mo (first 3 months, first 100 customers)',
    applicablePlans: ['pro'],
    discountType: 'override_inr',
    discountValue: 199,
    maxRedemptions: 100,
    redemptionsCount: 0,
    expiresAt: '2027-03-31T23:59:59.000Z',
    enabled: true,
  },
];
