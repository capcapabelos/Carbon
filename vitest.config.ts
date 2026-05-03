// ═══════════════════════════════════════════════════════════════════
// vitest.config.ts
//
// Fase 7.1 — Test runner config.
//
// Tests unitarios (sin DB, sin Redis). Para integration tests futuros,
// crear vitest.config.integration.ts con `setupFiles` que levante
// docker-compose con postgres+redis.
//
// Alias `@/*` replica el tsconfig para que los tests importen con el
// mismo path que los módulos runtime.
// ═══════════════════════════════════════════════════════════════════

import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': rootDir,
    },
  },
  test: {
    environment: 'node',
    globals:     false,
    setupFiles:  ['./tests/setup.ts'],
    include: [
      'lib/**/*.test.ts',
      'lib/**/__tests__/**/*.test.ts',
      'tests/**/*.test.ts',
      'app/**/*.test.ts',
      'components/**/*.test.ts',
    ],
    exclude: [
      'node_modules/**',
      '.next/**',
      'dist/**',
    ],
    testTimeout: 10_000,
    hookTimeout: 10_000,
    clearMocks: true,
    restoreMocks: true,
  },
});
