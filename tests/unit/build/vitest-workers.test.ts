import { afterEach, describe, expect, it, vi } from 'vitest';

describe('vitest worker limit', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Vitest refuses to start when projects of one `sequence.groupOrder` differ in `maxWorkers`.
  it('reaches the local projects that do not extend the root config', async () => {
    vi.stubEnv('CI', '');
    vi.resetModules();
    const { default: config } = await import('../../../vitest.config.ts');
    const projects = (config.test?.projects ?? []) as {
      extends?: boolean;
      test: { maxWorkers?: unknown };
    }[];
    const standalone = projects.filter((project) => project.extends === false);

    expect(config.test?.maxWorkers).toBe('50%');
    expect(standalone.map((project) => project.test.maxWorkers)).toEqual(
      standalone.map(() => '50%'),
    );
  });
});
