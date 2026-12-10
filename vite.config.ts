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

export default defineConfig({
  plugins: [react(), folioApiDevPlugin()],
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
