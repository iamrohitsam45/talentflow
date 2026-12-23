import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./apps/web/src', import.meta.url)) } },
  test: {
    include: ['packages/**/*.test.{ts,tsx}', 'apps/web/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./apps/web/src/test-setup.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage/unit',
      reporter: ['text-summary', 'lcov', 'json-summary'],
      include: [
        'packages/{shared-types,validation,ui}/src/**',
        'packages/server-core/src/{adapters,lib,resume,policies}/**',
        'apps/web/src/{lib,components,app}/**',
      ],
    },
  },
});
