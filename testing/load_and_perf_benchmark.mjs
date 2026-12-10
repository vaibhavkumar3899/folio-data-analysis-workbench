import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.VITE_SUPABASE_URL;
delete process.env.VITE_SUPABASE_ANON_KEY;

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const DIST_API_ROUTER = path.resolve(ROOT, 'dist-api', 'router.js');
const DIST_API_STORE = path.resolve(ROOT, 'dist-api', 'store.js');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Number(sorted[idx].toFixed(2));
}

async function runBenchmark() {
  const { handleApiRequest } = await import(pathToFileURL(DIST_API_ROUTER).href);
  const { store } = await import(pathToFileURL(DIST_API_STORE).href);
  const { parseRawText } = await import(pathToFileURL(path.resolve(ROOT, 'src/engine/parser.ts')).href).catch(() => ({ parseRawText: null }));

  store.resetForTests();

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath.startsWith('/api/') || urlPath === '/api') {
      await handleApiRequest(req, res);
      return;
    }
    const filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath.replace(/^[/\\]+/, ''));
    const resolved = fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()
      ? filePath
      : path.join(DIST_DIR, 'index.html');
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(resolved).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const results = {
    timestamp: new Date().toISOString(),
    nodeVersion: process.version,
    bundleSizesBytes: {},
    concurrencyLoadTests: [],
    datasetScalingNote: 'Measured in dedicated scaling test via Vitest / Node.',
  };

  try {
    // Measure built bundle sizes
    const assetsDir = path.join(DIST_DIR, 'assets');
    if (fs.existsSync(assetsDir)) {
      for (const f of fs.readdirSync(assetsDir)) {
        results.bundleSizesBytes[f] = fs.statSync(path.join(assetsDir, f)).size;
      }
    }

    // Controlled HTTP load tests at 1, 10, 25, 50, 100 concurrent virtual users
    // (20 requests per user or scaled slightly so high concurrency tests burst without tripping 150/ip/min limiter -> test both /api/health and / )
    for (const concurrency of [1, 10, 25, 50, 100]) {
      const { rateLimiter } = await import(pathToFileURL(path.resolve(ROOT, 'dist-api', 'security.js')).href);
      rateLimiter.reset();

      const latencies = [];
      let errors = 0;
      const tStart = performance.now();

      await Promise.all(
        Array.from({ length: concurrency }, async (_, idx) => {
          const url = idx % 2 === 0 ? `${baseUrl}/api/billing/plans` : `${baseUrl}/`;
          const t0 = performance.now();
          try {
            const res = await fetch(url);
            await res.arrayBuffer();
            if (!res.ok) errors++;
          } catch {
            errors++;
          }
          latencies.push(performance.now() - t0);
        })
      );

      const elapsedMs = performance.now() - tStart;
      latencies.sort((a, b) => a - b);
      const sum = latencies.reduce((a, b) => a + b, 0);

      results.concurrencyLoadTests.push({
        concurrentUsers: concurrency,
        totalRequests: concurrency,
        errorCount: errors,
        errorRatePct: Number(((errors / concurrency) * 100).toFixed(2)),
        avgMs: Number((sum / latencies.length).toFixed(2)),
        medianMs: percentile(latencies, 0.5),
        p95Ms: percentile(latencies, 0.95),
        throughputReqPerSec: Number(((concurrency / elapsedMs) * 1000).toFixed(1)),
        memoryRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
      });
    }
  } finally {
    server.close();
  }

  void parseRawText;
  fs.writeFileSync(path.join(ROOT, 'QA', 'perf-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
