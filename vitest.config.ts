import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { decoratorsPlugin } from './build/decorators-plugin.ts';

const dbProject = (name: string) => ({
  extends: true,
  test: {
    name,
    include: [`tests/${name}/**/*.test.ts`],
    globalSetup: ['tests/support/global-setup-db.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

export default defineConfig({
  plugins: [decoratorsPlugin()],
  test: {
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      { extends: true, test: { name: 'build', include: ['tests/build/**/*.test.ts'] } },
      {
        extends: false,
        plugins: [decoratorsPlugin({ legacy: true })],
        test: { name: 'decorators-legacy', include: ['tests/legacy-decorators/**/*.test.ts'] },
      },
      dbProject('integration'),
      {
        extends: true,
        test: {
          ...dbProject('compat').test,
          setupFiles: ['tests/support/file-database.ts'],
        },
      },
      {
        ...dbProject('docs'),
        resolve: {
          alias: [
            {
              find: /^postgrelize$/,
              replacement: fileURLToPath(new URL('src/index.ts', import.meta.url)),
            },
          ],
        },
      },
      {
        extends: true,
        test: { name: 'bench', include: ['bench/run.test.ts'], testTimeout: 900_000 },
      },
    ],
    passWithNoTests: true,
    // Locally several sessions often run the suite at once, and DB tests share one PostgreSQL:
    // half the cores per run keeps the machine usable. CI runners keep Vitest's default.
    ...(process.env['CI'] ? {} : { maxWorkers: '50%' }),
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json-summary', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      // S7: measured 99.7 / 99.5 / 99.2 / 91.7 (lines / statements / functions / branches).
      thresholds: { lines: 98, statements: 98, functions: 98, branches: 90 },
    },
  },
});
