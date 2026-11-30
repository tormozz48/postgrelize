import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'vitest';

const src = fileURLToPath(new URL('../../src/', import.meta.url));
// Type roots resolve from the config's own folder; the written config lives in a temp folder.
const typeRoots = [fileURLToPath(new URL('../../node_modules/@types', import.meta.url))];

/** Path of `file` (relative to `src`, `.ts`) among the declarations emitted for this run. */
export const declarationOf = (file: string): string =>
  join(inject('declarationsDir'), file.replace(/(?<!\.d)\.ts$/, '.d.ts'));

/**
 * Writes a tsconfig that extends `config` with its `paths` into `src` pointed at the declarations
 * emitted for this run (`tests/support/global-setup-declarations.ts`), and returns its path.
 */
export const againstDeclarations = (config: string): string => {
  const { compilerOptions } = JSON.parse(readFileSync(config, 'utf8')) as {
    compilerOptions: { paths: Record<string, string[]> };
  };
  const paths = Object.fromEntries(
    Object.entries(compilerOptions.paths).map(([key, targets]) => [
      key,
      targets.map((target) => {
        const absolute = resolve(dirname(config), target);
        return absolute.startsWith(src) ? declarationOf(absolute.slice(src.length)) : absolute;
      }),
    ]),
  );
  const file = join(mkdtempSync(join(inject('declarationsDir'), 'tsconfig-')), 'tsconfig.json');
  writeFileSync(file, JSON.stringify({ extends: config, compilerOptions: { paths, typeRoots } }));
  return file;
};
