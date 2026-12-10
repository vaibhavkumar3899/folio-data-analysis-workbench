export interface LegalAndSupportConfig {
  legalEntityName: string;
  businessAddress: string;
  supportEmail: string;
  billingEmail: string;
  privacyEmail: string;
  salesEmail: string;
  supportHours: string;
  governingJurisdiction: string;
  gstTaxDisclosure: string;
  refundWindowPolicy: string;
  cancellationPolicyNote: string;
  privacySummaryNote: string;
  termsSummaryNote: string;
  effectiveDate: string;
}

function readEnvString(key: string, fallback: string): string {
  const env = import.meta.env as Record<string, string | undefined>;
  const val = env[key]?.trim();
  return val && val.length > 0 ? val : fallback;
}

export const PLACEHOLDER_MARKERS = {
  legalEntityName: '[LEGAL ENTITY NAME]',
  businessAddress: '[REGISTERED ADDRESS]',
  supportEmail: '[SUPPORT EMAIL]',
  billingEmail: '[BILLING SUPPORT EMAIL]',
  privacyEmail: '[PRIVACY EMAIL]',
  salesEmail: '[SALES EMAIL]',
  supportHours: '[MON-FRI, 10:00 AM - 6:00 PM IST]',
  governingJurisdiction: '[STATE / COUNTRY JURISDICTION]',
  gstTaxDisclosure: '[OWNER INPUT: Specify GSTIN and whether displayed INR prices are inclusive or exclusive of 18% GST]',
  refundWindowPolicy:
    '[OWNER INPUT: Specify refund eligibility window for monthly/annual plans and non-refundable terms for delivered custom services]',
  cancellationPolicyNote:
    '[OWNER INPUT: Confirm self-service cancellation terms, billing period end access, and trial expiry behavior]',
  privacySummaryNote:
    '[OWNER INPUT: Confirm data retention windows, sub-processors (Supabase, Razorpay, Vercel, LLM providers), and DPDPA/GDPR grievance officer contact]',
  termsSummaryNote:
    '[OWNER INPUT: Confirm acceptable use limits, liability cap, and indemnification terms with legal counsel]',
  effectiveDate: '[EFFECTIVE DATE]',
} as const;

export function getLegalConfig(): LegalAndSupportConfig {
  return {
    legalEntityName: readEnvString('VITE_LEGAL_ENTITY_NAME', PLACEHOLDER_MARKERS.legalEntityName),
    businessAddress: readEnvString('VITE_LEGAL_BUSINESS_ADDRESS', PLACEHOLDER_MARKERS.businessAddress),
    supportEmail: readEnvString('VITE_SUPPORT_EMAIL', PLACEHOLDER_MARKERS.supportEmail),
    billingEmail: readEnvString('VITE_BILLING_EMAIL', PLACEHOLDER_MARKERS.billingEmail),
    privacyEmail: readEnvString('VITE_PRIVACY_EMAIL', PLACEHOLDER_MARKERS.privacyEmail),
    salesEmail: readEnvString('VITE_SALES_EMAIL', PLACEHOLDER_MARKERS.salesEmail),
    supportHours: readEnvString('VITE_SUPPORT_HOURS', PLACEHOLDER_MARKERS.supportHours),
    governingJurisdiction: readEnvString('VITE_LEGAL_JURISDICTION', PLACEHOLDER_MARKERS.governingJurisdiction),
    gstTaxDisclosure: readEnvString('VITE_LEGAL_GST_DISCLOSURE', PLACEHOLDER_MARKERS.gstTaxDisclosure),
    refundWindowPolicy: readEnvString('VITE_LEGAL_REFUND_POLICY', PLACEHOLDER_MARKERS.refundWindowPolicy),
    cancellationPolicyNote: readEnvString('VITE_LEGAL_CANCELLATION_POLICY', PLACEHOLDER_MARKERS.cancellationPolicyNote),
    privacySummaryNote: readEnvString('VITE_LEGAL_PRIVACY_NOTE', PLACEHOLDER_MARKERS.privacySummaryNote),
    termsSummaryNote: readEnvString('VITE_LEGAL_TERMS_NOTE', PLACEHOLDER_MARKERS.termsSummaryNote),
    effectiveDate: readEnvString('VITE_LEGAL_EFFECTIVE_DATE', PLACEHOLDER_MARKERS.effectiveDate),
  };
}

export function getUnconfiguredLegalFields(cfg: LegalAndSupportConfig = getLegalConfig()): string[] {
  const missing: string[] = [];
  if (cfg.legalEntityName.startsWith('[')) missing.push('Legal Entity Name (VITE_LEGAL_ENTITY_NAME)');
  if (cfg.businessAddress.startsWith('[')) missing.push('Registered Business Address (VITE_LEGAL_BUSINESS_ADDRESS)');
  if (cfg.supportEmail.startsWith('[')) missing.push('Support Email (VITE_SUPPORT_EMAIL)');
  if (cfg.billingEmail.startsWith('[')) missing.push('Billing Support Email (VITE_BILLING_EMAIL)');
  if (cfg.privacyEmail.startsWith('[')) missing.push('Privacy / Grievance Email (VITE_PRIVACY_EMAIL)');
  if (cfg.salesEmail.startsWith('[')) missing.push('Sales Email (VITE_SALES_EMAIL)');
  if (cfg.governingJurisdiction.startsWith('[')) missing.push('Governing Law & Jurisdiction (VITE_LEGAL_JURISDICTION)');
  if (cfg.gstTaxDisclosure.startsWith('[')) missing.push('GSTIN & Tax Disclosure (VITE_LEGAL_GST_DISCLOSURE)');
  if (cfg.refundWindowPolicy.startsWith('[')) missing.push('Refund Window Policy (VITE_LEGAL_REFUND_POLICY)');
  if (cfg.cancellationPolicyNote.startsWith('[')) missing.push('Cancellation Policy Confirmation (VITE_LEGAL_CANCELLATION_POLICY)');
  if (cfg.privacySummaryNote.startsWith('[')) missing.push('Privacy Retention & Sub-processor Notice (VITE_LEGAL_PRIVACY_NOTE)');
  if (cfg.termsSummaryNote.startsWith('[')) missing.push('Terms Liability & Acceptable Use Review (VITE_LEGAL_TERMS_NOTE)');
  return missing;
}
