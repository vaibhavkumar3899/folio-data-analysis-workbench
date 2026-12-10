# FOLIO AI — RAZORPAY PAYMENT & SUBSCRIPTION TEST REPORT

**Date:** 2026-12-10  
**Mode:** Razorpay **TEST / SANDBOX MODE ONLY** (No live keys, no live charges)  
**Test Suites:** `testing/comprehensive.test.ts`, `testing/saas.test.ts`, `testing/security.test.ts`, `testing/api_and_security_matrix.test.ts`, `testing/frontend_interactions.test.ts`, `testing/browser_audit.mjs` (J2+J3+J4)

---

## 1. Pricing Plans & Entitlement Alignment

Verified exact match between `api/plans.ts` (authoritative backend catalog) and `src/engine/entitlements.ts` (client catalog):

| Plan | Monthly (INR) | Annual (INR) | Savings Badge | File Limit | Row Limit | Monthly AI Queries | Monthly PDF Reports | Verified |
|---|---:|---:|---|---:|---:|---:|---:|---|
| Free | ₹0 | ₹0 | — | 10 MB | 25,000 | 5 | 3 | **PASS** |
| Student | ₹99 | ₹999 | ~16% (`(1188-999)/1188 = 15.9%`) | 25 MB | 50,000 | 50 | 30 | **PASS** |
| Analyst Pro | ₹299 | ₹2,999 | ~16% (`(3588-2999)/3588 = 16.4%`) | 50 MB | 100,000 | 200 | Unlimited (fair-use) | **PASS** |
| Business | ₹999 | ₹9,999 | ~16% (`(11988-9999)/11988 = 16.6%`) | 100 MB | 250,000 | 750 | Unlimited (Company-branded) | **PASS** |
| Enterprise | Custom (`₹2,499+` inquiry) | Custom | Custom | Configurable (`500 MB` default cap) | Configurable (`500,000`) | `2,500` (Configurable) | Unlimited | **PASS** |

- **International Pricing:** USD prices (`$0`, `$2`, `$5`, `$15`) display cleanly via currency toggle; live USD checkout stays safely disabled (`USD payments disabled until merchant eligibility`).

---

## 2. Payment, Verification & Webhook Test Matrix

| Scenario | Test Coverage | Result |
|---|---|---|
| Order Creation (`POST /api/billing/order`) for Monthly & Annual plans | `saas.test.ts`, `comprehensive.test.ts` | **PASS** |
| Client Price Tampering Ignored (tampered `amount`/`price` overridden by server `api/plans.ts`) | `security.test.ts` | **PASS** |
| Sandbox Order Confirmation & HMAC-SHA256 `/api/billing/verify` | `saas.test.ts`, `comprehensive.test.ts`, `browser_audit.mjs` | **PASS** |
| Invalid Payment / Order ID / Signature Rejection (`400`/`403`) | `comprehensive.test.ts`, `api_and_security_matrix.test.ts` | **PASS** |
| Webhook Signature Verification (`X-Razorpay-Signature`, `payment.captured`, `payment.failed`, `refund.processed`) | `comprehensive.test.ts`, `api_and_security_matrix.test.ts` | **PASS** |
| Duplicate Webhook / Duplicate Verification Idempotency (no double-credit or duplicate invoices) | `comprehensive.test.ts`, `saas.test.ts` | **PASS** |
| Promotional Coupons (`STUDENT49`, `PRO199`, invalid/expired/max-redemptions) | `comprehensive.test.ts`, `frontend_interactions.test.ts` (`BUG-005` & `BUG-007` fixes) | **PASS** |
| ₹49 One-Time `premium-pdf` Service Purchase & Credit Deduction via Verify + Webhook | `comprehensive.test.ts`, `api_and_security_matrix.test.ts` (`BUG-005` fixed) | **PASS** |
| 7-Day Analyst Pro Trial Activation Without Auto-Charge & Automatic Downgrade on Expiry | `saas.test.ts` | **PASS** |
| Subscription Cancellation, Upgrade (Free -> Student -> Pro -> Business), Invoice Generation | `saas.test.ts`, `browser_audit.mjs` (J2+J3+J4) | **PASS** |
| Preserving Existing User Data After Subscription Expiry | `saas.test.ts` | **PASS** |

---

## 3. Payment Go-Live Blockers
- Live Razorpay credentials (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) are intentionally unset in this audit environment; complete Razorpay KYC/business onboarding and configure webhooks before accepting real payments.
- Live international USD checkouts remain intentionally gated off until Razorpay international currency settlement is activated on the merchant account.
