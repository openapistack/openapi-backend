import react from '@vitejs/plugin-react';
import { msw } from 'msw/vite';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    // serves the msw service worker and provides the virtual:msw module used in src/main.tsx
    msw(),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    // re-run tests in watch mode when the API definition changes
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/openapi.json'],
  },
});
