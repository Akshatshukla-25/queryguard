import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runBaselineCommand } from '../../src/cli/baseline.js';
import { runInitCommand } from '../../src/cli/init.js';
import { runTestCommand } from '../../src/cli/test.js';

describe('Multi-worker Vitest integration via queryguard/vitest', () => {
  it('captures and merges queries across parallel Vitest test files and flags regressions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'queryguard-vitest-mw-'));
    const distIndex = resolve(process.cwd(), 'dist/index.js');
    const distVitest = resolve(process.cwd(), 'dist/capture/vitest.js');
    const vitestBin = resolve(process.cwd(), 'node_modules/.bin/vitest');

    try {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'mw-vitest-fixture', type: 'module' }),
        'utf8'
      );

      writeFileSync(
        join(dir, 'vitest.setup.mjs'),
        `import { setupQueryGuardVitest } from ${JSON.stringify(distVitest)};\nsetupQueryGuardVitest();\n`,
        'utf8'
      );

      writeFileSync(
        join(dir, 'vitest.config.mjs'),
        `export default { test: { setupFiles: ['./vitest.setup.mjs'], pool: 'threads', fileParallelism: true } };\n`,
        'utf8'
      );

      writeFileSync(
        join(dir, 'alpha.test.mjs'),
        `
import { describe, it, expect } from 'vitest';
import { QueryGuard } from ${JSON.stringify(distIndex)};

describe('Alpha suite', () => {
  it('GET /alpha', async () => {
    const count = process.env.INJECT_N1 === '1' ? 12 : 1;
    for (let i = 0; i < count; i++) {
      QueryGuard.capture({ query: 'SELECT * FROM "Alpha" WHERE "id" = $1', params: [i], durationMs: 1 });
    }
    expect(true).toBe(true);
  });
});
`,
        'utf8'
      );

      writeFileSync(
        join(dir, 'beta.test.mjs'),
        `
import { describe, it, expect } from 'vitest';
import { QueryGuard } from ${JSON.stringify(distIndex)};

describe('Beta suite', () => {
  it('GET /beta', async () => {
    QueryGuard.capture({ query: 'SELECT * FROM "Beta"', durationMs: 1 });
    QueryGuard.captureRedis({ command: 'GET', args: ['beta:42'], durationMs: 0.5 });
    expect(true).toBe(true);
  });
});
`,
        'utf8'
      );

      runInitCommand({ cwd: dir, testCommand: `${vitestBin} run` });

      const baseRes = await runBaselineCommand({ cwd: dir });
      expect(baseRes.exitCode).toBe(0);
      expect(baseRes.testsRecorded).toBe(2);

      const passRes = await runTestCommand({ cwd: dir });
      expect(passRes.exitCode).toBe(0);
      expect(passRes.report?.summary.testsEvaluated).toBe(2);

      process.env.INJECT_N1 = '1';
      try {
        const failRes = await runTestCommand({ cwd: dir });
        expect(failRes.exitCode).toBe(1);
        expect(failRes.report?.summary.potentialNPlusOneCount).toBe(1);
        expect(failRes.report?.regressions[0]?.testId).toContain('alpha.test.mjs');
      } finally {
        delete process.env.INJECT_N1;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
