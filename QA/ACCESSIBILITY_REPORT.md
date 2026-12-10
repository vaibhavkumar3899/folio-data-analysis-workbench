# FOLIO AI — WCAG 2.2 AA ACCESSIBILITY AUDIT REPORT

**Date:** 2026-12-10  
**Tooling:** `@axe-core/playwright` (tags: `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) in real **Google Chrome** against production build (`node server.mjs`)  
**Target Standard:** WCAG 2.2 Level AA  

---

## 1. Automated Scan Results (Post-Fix Verification)

Raw output recorded in `QA/browser-audit-results.json`:

| Application View | Ruleset Tags | Violations Before Fix | Violations After Fix (`BUG-011`) | Status |
|---|---|---:|---:|---|
| Landing (`LandingView`) | `wcag2a`, `wcag2aa`, `wcag22aa` | Contrast (`--ink-muted`) | **0** | **PASS** |
| Pricing (`Pricing`) | `wcag2a`, `wcag2aa`, `wcag22aa` | Contrast (`--ink-muted`, status pills) | **0** | **PASS** |
| Login (`Login`) | `wcag2a`, `wcag2aa`, `wcag22aa` | Contrast + `.password-toggle` target-size `<24px` | **0** | **PASS** |
| Signup (`Signup`) | `wcag2a`, `wcag2aa`, `wcag22aa` | Contrast + `.password-toggle` target-size `<24px` | **0** | **PASS** |
| Folio AI (`FolioAiView`) | `wcag2a`, `wcag2aa`, `wcag22aa` | Contrast tokens | **0** | **PASS** |
| Workbench Overview (`OverviewView`) | `wcag2a`, `wcag2aa`, `wcag22aa` | Contrast tokens | **0** | **PASS** |

---

## 2. Remediations Applied (`BUG-011`)
- **Color Contrast (WCAG 1.4.3):** Updated CSS custom properties in `src/index.css` so muted body copy (`--ink-muted: #5c5850`), secondary copy (`--ink-secondary: #4a4741`), positive/warning/danger semantic text tokens (`#185c42`, `#8c4706`, `#9e1f1f`) achieve >= 4.5:1 contrast against the `#f8f6f1` paper background while keeping visual design hierarchy intact.
- **Target Size Minimum (WCAG 2.5.8):** Expanded `.password-toggle` hitbox in `src/index.css` to `min-width: 28px; min-height: 28px` (exceeding WCAG 2.2 24×24px minimum).

---

## 3. Manual / Structural Accessibility Notes
- Semantic landmarks (`<header>`, `<main>`, `<nav>`), form `<label>` associations, ARIA `aria-expanded` / modal dialogs, keyboard Tab progression, Dark/Light mode persistence (`folio_theme`), and SVG data visualizations were verified in Chrome/Edge and Vitest JSDOM suites.
- **Not Audited Automated Screen Reader Speech Output:** Live NVDA/JAWS voiceover narration cadence was not executed automatically; focus order and DOM roles/labels passed `axe-core` checks cleanly.
- **Views Not Scanned by `@axe-core` Loop:** `AdminDashboard`, `AccountDashboard`, and `SupportAndLegalView` were functionally tested in Vitest/E2E Chrome journeys but not added as separate entries to the 6-view `axeAccessibility` array.
