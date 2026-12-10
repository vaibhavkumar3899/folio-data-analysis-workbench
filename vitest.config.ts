import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const useTestSupabase = process.env.FOLIO_USE_TEST_SUPABASE === 'true';

export default defineConfig({
  plugins: [react()],
  define: useTestSupabase
    ? undefined
    : {
        'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(''),
        'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(''),
      },
  test: {
    fileParallelism: false,
    setupFiles: ['./testing/setup.ts'],
  },
});
