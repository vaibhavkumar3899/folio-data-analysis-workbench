import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function folioApiDevPlugin(): Plugin {
  return {
    name: 'folio-api-dev-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '/';
        if (!url.startsWith('/api/') && url !== '/api') {
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('X-Frame-Options', 'DENY');
          res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
          next();
          return;
        }

        try {
          const mod = await server.ssrLoadModule('/api/router.ts');
          const handled = await mod.handleApiRequest(req, res);
          if (!handled) next();
        } catch (err) {
          server.ssrFixStacktrace(err as Error);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'API middleware error.' }));
          }
        }
      });
    },
  };
}

function folioBuildEnvDiagnosticPlugin(): Plugin {
  let isBuild = false;
  return {
    name: 'folio-build-env-diagnostic',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    buildStart() {
      if (!isBuild || process.env.VERCEL !== '1') return;
      const hasUrl = Boolean(process.env.VITE_SUPABASE_URL?.trim());
      const hasAnon = Boolean(process.env.VITE_SUPABASE_ANON_KEY?.trim());
      if (!hasUrl || !hasAnon) {
        console.warn(
          `[folio-build] Missing Vercel build env variable(s): ${[
            !hasUrl ? 'VITE_SUPABASE_URL' : null,
            !hasAnon ? 'VITE_SUPABASE_ANON_KEY' : null,
          ]
            .filter(Boolean)
            .join(', ')}. Configure both in Vercel Project Settings -> Environment Variables (Production + Preview) and trigger a fresh redeploy.`
        );
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), folioApiDevPlugin(), folioBuildEnvDiagnosticPlugin()],
  server: {
    host: '127.0.0.1',
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react-dom') || id.includes('node_modules/react/')) {
              return 'vendor-react';
            }
            if (id.includes('@supabase/')) {
              return 'vendor-supabase';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('papaparse')) {
              return 'vendor-csv';
            }
            if (id.includes('xlsx')) {
              return 'vendor-xlsx';
            }
          }
          return undefined;
        },
      },
    },
  },
});
