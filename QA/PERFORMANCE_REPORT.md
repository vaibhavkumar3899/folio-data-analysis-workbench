# FOLIO AI — PERFORMANCE & LOAD TEST REPORT

**Date:** 2026-12-10  
**Environment:** `Node.js v24.18.0`, Windows 11, Production build (`npm run build`)  
**Artifacts:** `QA/perf-results.json`, `QA/scaling-results.json`

---

## 1. Before-and-After Production Bundle Comparison (`npm run build`)

Optimizations implemented:
- Dynamic `await import('xlsx')` in `src/engine/parser.ts` (loaded only when uploading Excel/ODS files) and dynamic `import('./engine/exportExcel')` in `src/App.tsx`.
- Dynamic `import('./engine/exportPdf')` in `src/App.tsx`.
- Route/tab/modal code splitting via `React.lazy` + `<Suspense>` loading fallbacks for `AdminDashboard`, `FolioAiView`, `Pricing`, `AccountDashboard`, `ExploreView`, `ColumnsView`, `DataGridView`, `SupportAndLegalView`, `Login`, `Signup`, and `UpgradeModal`.
- `manualChunks` vendor separation in `vite.config.ts` (`vendor-react`, `vendor-supabase`, `vendor-icons`, `vendor-csv`, `vendor-xlsx`) without raising `chunkSizeWarningLimit`.
- `React.memo` on `LandingView` and `OverviewView` to reduce unnecessary re-renders.

### Bundle Size Comparison

| Metric / Chunk | Before Optimization | After Optimization | Change |
|---|---:|---:|---|
| **Main Entry JS (`dist/assets/index-*.js`)** | `1,168.15 kB` (`353.52 kB` gzip) | **`103.60 kB` (`33.33 kB` gzip)** | **-91.1% raw / -90.6% gzip** |
| **CSS (`dist/assets/index-*.css`)** | `22.41 kB` (`4.81 kB` gzip) | `22.41 kB` (`4.81 kB` gzip) | Unchanged |
| **HTML (`dist/index.html`)** | `0.82 kB` (`0.44 kB` gzip) | `1.15 kB` (`0.52 kB` gzip) | Modulepreload links |
| **Initial Eager JS Total (entry + vendor-react + vendor-supabase + vendor-icons + vendor-csv)** | `1,168.15 kB` (`353.52 kB` gzip) | `597.33 kB` (`174.07 kB` gzip) | **-48.9% raw / -50.8% gzip** |

### Split Async Route & Library Chunks (Loaded On Demand Only)

| Chunk | Uncompressed Size | Gzip Size | Trigger |
|---|---:|---:|---|
| `vendor-xlsx-*.js` | `500.05 kB` | `163.12 kB` | Excel/ODS upload or `.xlsx` export |
| `FolioAiView-*.js` | `39.35 kB` | `12.86 kB` | `/ai` route or AI Sidebar toggle |
| `AdminDashboard-*.js` | `27.76 kB` | `6.32 kB` | `/admin` route |
| `Pricing-*.js` | `27.16 kB` | `8.11 kB` | `/pricing` route |
| `AccountDashboard-*.js` | `14.36 kB` | `4.18 kB` | `/account` route |
| `SupportAndLegalView-*.js` | `11.52 kB` | `3.98 kB` | Footer legal/support modal |
| `exportPdf-*.js` | `6.43 kB` | `2.79 kB` | PDF export click |
| `ExploreView-*.js` | `5.46 kB` | `2.12 kB` | Charts tab |
| `ColumnsView-*.js` | `5.21 kB` | `1.74 kB` | Columns tab |
| `Signup-*.js` | `4.83 kB` | `1.85 kB` | `/signup` route |
| `DataGridView-*.js` | `4.20 kB` | `1.77 kB` | Data tab |
| `Login-*.js` | `3.23 kB` | `1.40 kB` | `/login` route |
| `UpgradeModal-*.js` | `2.27 kB` | `0.92 kB` | Entitlement upgrade prompt |
| `exportExcel-*.js` | `2.22 kB` | `1.11 kB` | Excel export click |

---

## 2. Dataset Parsing & Profiling Scaling (`testing/scaling_perf.test.ts` — `QA/scaling-results.json`)

| Dataset Rows | Parse Time | Profile Time | Total Time | Process Heap Used |
|---:|---:|---:|---:|---:|
| 100 | `6.13 ms` | `104.03 ms` | `110.17 ms` | `13.9 MB` |
| 1,000 | `4.97 ms` | `21.99 ms` | `26.96 ms` | `14.7 MB` |
| 10,000 | `58.68 ms` | `271.90 ms` | `330.59 ms` | `26.4 MB` |
| 25,000 *(Free cap)* | `402.02 ms` | `538.18 ms` | `940.19 ms` | `37.5 MB` |
| 50,000 *(Student cap)* | `559.82 ms` | `833.28 ms` | `1,393.11 ms` | `97.1 MB` |
| 100,000 *(Pro cap)* | `348.06 ms` | `1,051.05 ms` | `1,399.11 ms` | `112.6 MB` |
| 250,000 *(Business cap)* | `1,839.58 ms` | `2,686.59 ms` | `4,526.17 ms` | `257.1 MB` |

---

## 3. Controlled HTTP Concurrency Load Test (`testing/load_and_perf_benchmark.mjs`)

| Concurrent Virtual Users | Total Requests | Error Rate | Avg Latency | Median Latency | P95 Latency | Throughput | Server RSS Memory |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | `0%` (`0/1`) | `44.09 ms` | `44.09 ms` | `44.09 ms` | `22.6 req/s` | `78.8 MB` |
| 10 | 10 | `0%` (`0/10`) | `29.32 ms` | `26.18 ms` | `34.22 ms` | `274.8 req/s` | `85.2 MB` |
| 25 | 25 | `0%` (`0/25`) | `37.57 ms` | `35.48 ms` | `41.07 ms` | `570.5 req/s` | `78.4 MB` |
| 50 | 50 | `0%` (`0/50`) | `58.82 ms` | `54.15 ms` | `64.81 ms` | `716.5 req/s` | `84.0 MB` |
| 100 | 100 | `0%` (`0/100`) | `82.71 ms` | `79.79 ms` | `94.17 ms` | `990.5 req/s` | `96.6 MB` |
