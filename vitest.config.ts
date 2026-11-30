import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import { decoratorsPlugin } from './build/decorators-plugin.ts';

// Type-level parity tests compile corpora with `tsc` child processes; they need no database and do
// not depend on the PostgreSQL version, so they form their own project (one CI job, not one per server).
const typeTests = [
  'tests/compat/type-parity.test.ts',
  'tests/compat/type-generated.test.ts',
  'tests/compat/type-equality.test.ts',
  'tests/compat/type-diff.test.ts',
  'tests/compat/v6-types.test.ts',
];

// Locally several sessions often run the suite at once, and DB tests share one PostgreSQL:
// half the cores per run keeps the machine usable. CI runners keep Vitest's default.
// Projects with `extends: false` need it too: Vitest rejects mixed limits in one run.
const workerLimit = process.env['CI'] ? {} : { maxWorkers: '50%' };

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
        test: {
          name: 'decorators-legacy',
          include: ['tests/legacy-decorators/**/*.test.ts'],
          ...workerLimit,
        },
      },
      dbProject('integration'),
      {
        extends: true,
        test: {
          ...dbProject('compat').test,
          exclude: [...configDefaults.exclude, ...typeTests],
          setupFiles: ['tests/support/file-database.ts'],
        },
      },
      {
        extends: true,
        // One file at a time: each file already runs two `tsc` processes at once.
        test: {
          name: 'types',
          include: typeTests,
          maxWorkers: 1,
          globalSetup: ['tests/support/global-setup-declarations.ts'],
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
    ...workerLimit,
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
