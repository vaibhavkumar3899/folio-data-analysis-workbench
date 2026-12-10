# FOLIO AI — PERFORMANCE & LOAD TEST REPORT

**Date:** 2026-12-10  
**Environment:** `Node.js v24.18.0`, Windows 11, Production build served via `node server.mjs` (`vite build`)  
**Artifacts:** `QA/perf-results.json`, `QA/scaling-results.json`

---

## 1. Production Bundle Footprint (`npm run build`)

| Asset | Uncompressed Size | Gzip Size | Assessment |
|---|---:|---:|---|
| `dist/index.html` | `0.82 kB` | `0.45 kB` | Optimal |
| `dist/assets/index-lEngVo_1.css` | `22.41 kB` (`22,410 B`) | `4.81 kB` | Lightweight |
| `dist/assets/index-CIQQRztC.js` | `1,168.06 kB` (`1,168,059 B`) | `353.47 kB` | **Optimization Opportunity:** Eagerly bundles `xlsx` (`SheetJS`). Dynamic `import('xlsx')` on file upload/export can split ~300–450 kB out of initial load. |

---

## 2. Dataset Parsing & Profiling Scaling Benchmark (`testing/scaling_perf.test.ts` — Uninstrumented)

Measured across synthetic datasets up to the **Business Plan 250,000-row** cap (`parseTextContent` + `profileDataset`, fixed in `BUG-009` by eliminating per-row `Intl` formatting and `Object.defineProperty` calls):

| Dataset Rows | Parse Time | Profile Time | Total Time | Process Heap Used |
|---:|---:|---:|---:|---:|
| 100 *(warm-up JIT)* | `3.79 ms` | `404.00 ms` | `407.80 ms` | `27.1 MB` |
| 1,000 | `3.55 ms` | `19.27 ms` | `22.82 ms` | `34.4 MB` |
| 10,000 | `29.81 ms` | `107.76 ms` | `137.57 ms` | `39.0 MB` |
| 25,000 *(Free cap)* | `40.47 ms` | `203.81 ms` | `244.28 ms` | `66.1 MB` |
| 50,000 *(Student cap)* | `102.04 ms` | `928.62 ms` | `1,030.66 ms` | `84.8 MB` |
| 100,000 *(Pro cap)* | `333.32 ms` | `1,323.60 ms` | `1,656.92 ms` | `167.8 MB` |
| 250,000 *(Business cap)* | `751.60 ms` | `3,034.34 ms` | `3,785.93 ms` | `367.5 MB` |

Under V8 `--coverage` instrumentation (`QA` coverage run), the same 7-tier scaling test finished in `22.24s` total (`13.28s` at 250k rows), confirming fast CPU/memory headroom even under heavy profiler instrumentation.

---

## 3. Controlled HTTP Concurrency Load Test (`testing/load_and_perf_benchmark.mjs`)

Executed against isolated local `node server.mjs` API/static server (`GET /api/health` + `GET /api/billing/plan`):

| Concurrent Virtual Users | Total Requests | Error Rate | Avg Latency | Median Latency | P95 Latency | Throughput | Server RSS Memory |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | `0%` (`0/1`) | `41.12 ms` | `41.12 ms` | `41.12 ms` | `24.1 req/s` | `97.3 MB` |
| 10 | 10 | `0%` (`0/10`) | `33.38 ms` | `30.11 ms` | `40.47 ms` | `228.8 req/s` | `98.7 MB` |
| 25 | 25 | `0%` (`0/25`) | `57.16 ms` | `52.08 ms` | `63.57 ms` | `369.2 req/s` | `99.4 MB` |
| 50 | 50 | `0%` (`0/50`) | `101.39 ms` | `89.09 ms` | `122.64 ms` | `385.4 req/s` | `108.3 MB` |
| 100 | 100 | `0%` (`0/100`) | `155.66 ms` | `152.23 ms` | `172.85 ms` | `547.7 req/s` | `120.3 MB` |

All 1–100 concurrent user bursts completed cleanly with `0%` error rate and `P95 <= 172.85 ms`. (External AI API load tests were intentionally excluded to avoid external rate limits and costs.)
