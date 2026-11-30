import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    declarationsDir: string;
  }
}

const root = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url));

// The type tests compile their corpora against declarations, like a consumer of the package does.
// Emitting them once per run replaces a full check of `src` in every `tsc` the tests start.
export const setup = (project: TestProject): (() => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'pgz-declarations-'));
  const tsc = root('node_modules/typescript/bin/tsc');
  try {
    execFileSync(process.execPath, [tsc, '-p', root('tsconfig.build.json'), '--outDir', dir], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    const output = String((error as { stdout?: string }).stdout ?? error);
    throw new Error(`Declarations of src could not be emitted:\n${output}`, { cause: error });
  }
  project.provide('declarationsDir', dir);
  return () => rmSync(dir, { recursive: true, force: true });
};
