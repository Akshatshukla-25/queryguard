import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runBaselineCommand } from '../../src/cli/baseline.js';
import { runInitCommand } from '../../src/cli/init.js';
import { runReportCommand } from '../../src/cli/report.js';
import { runTestCommand } from '../../src/cli/test.js';
import { runUpdateCommand } from '../../src/cli/update.js';

function writeHarnessScript(dir: string, rootDistIndex: string): string {
  const scriptPath = join(dir, 'run-fixture.mjs');
  writeFileSync(
    scriptPath,
    `
import { QueryCollector } from ${JSON.stringify(rootDistIndex)};
import { writeRunDataToSpool } from ${JSON.stringify(resolve(process.cwd(), 'src/capture/spool.ts'))};
`,
    'utf8'
  );
  return scriptPath;
}

describe('CLI end-to-end lifecycle & safety gates', () => {
  it('handles init, missing baseline, failed test non-update, regression failure, and intentional update', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'queryguard-cli-'));
    const distEntry = resolve(process.cwd(), 'dist/index.js');

    try {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'fixture-api', type: 'module' }),
        'utf8'
      );

      // Write a small Node test runner script that honors QUERYGUARD_RUN_DIR and mode flags
      const runnerScript = join(dir, 'fake-tests.mjs');
      writeFileSync(
        runnerScript,
        `
import { writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { QueryCollector } from ${JSON.stringify(distEntry)};

const runDir = process.env.QUERYGUARD_RUN_DIR;
const mode = process.env.FIXTURE_MODE || 'ok';
const collector = new QueryCollector();

collector.captureSql({ testId: 'users.test.ts: GET /users', query: 'SELECT * FROM "User"', durationMs: 2 });
const postQueries = mode === 'regress' ? 20 : mode === 'intentional' ? 4 : 2;
for (let i = 1; i <= postQueries; i++) {
  collector.captureSql({ testId: 'users.test.ts: GET /users', query: 'SELECT * FROM "Post" WHERE "userId" = $1', params: [i], durationMs: 1 });
}

if (runDir) {
  mkdirSync(runDir, { recursive: true });
  const data = collector.exportRunData();
  const lines = Object.values(data.tests).map((t) => JSON.stringify(t)).join('\\n') + '\\n';
  appendFileSync(join(runDir, 'worker-0.jsonl'), lines, 'utf8');
  if (mode !== 'crash') {
    writeFileSync(join(runDir, 'worker-0.jsonl.done'), 'done', 'utf8');
  }
}

if (mode === 'fail' || mode === 'crash') {
  process.exit(1);
}
`,
        'utf8'
      );

      // 1. Init
      const initRes = runInitCommand({ cwd: dir, testCommand: `node ${runnerScript}` });
      expect(initRes.createdConfig).toBe(true);
      expect(existsSync(join(dir, 'queryguard.config.json'))).toBe(true);

      // 2. Test before baseline -> clear setup message & exit 1
      const noBaseRes = await runTestCommand({ cwd: dir });
      expect(noBaseRes.exitCode).toBe(1);
      expect(noBaseRes.output).toContain('Run "npx queryguard baseline"');

      // 3. Failed test during baseline -> must NOT create baseline.json
      const prevMode = process.env.FIXTURE_MODE;
      process.env.FIXTURE_MODE = 'fail';
      const failedBase = await runBaselineCommand({ cwd: dir });
      expect(failedBase.exitCode).toBe(1);
      expect(existsSync(join(dir, '.queryguard/baseline.json'))).toBe(false);

      // 4. Passing baseline -> creates baseline.json
      process.env.FIXTURE_MODE = 'ok';
      const okBase = await runBaselineCommand({ cwd: dir });
      expect(okBase.exitCode).toBe(0);
      expect(okBase.testsRecorded).toBe(1);
      expect(existsSync(join(dir, '.queryguard/baseline.json'))).toBe(true);

      // 5. Passing test run -> exit 0
      const passTest = await runTestCommand({ cwd: dir, html: true });
      expect(passTest.exitCode).toBe(0);
      expect(passTest.report?.passed).toBe(true);
      expect(existsSync(join(dir, '.queryguard/report.html'))).toBe(true);

      // 6. Regressed test run -> exit 1 + potential N+1 flagged
      process.env.FIXTURE_MODE = 'regress';
      const regTest = await runTestCommand({ cwd: dir });
      expect(regTest.exitCode).toBe(1);
      expect(regTest.report?.passed).toBe(false);
      expect(regTest.report?.summary.potentialNPlusOneCount).toBe(1);

      // 7. Report command reads saved report cleanly
      const reportCmd = runReportCommand({ cwd: dir, format: 'json' });
      expect(reportCmd.exitCode).toBe(0);
      expect(JSON.parse(reportCmd.output).passed).toBe(false);

      // 8. Crashing test during update -> existing baseline stays untouched!
      const beforeCrash = readFileSync(join(dir, '.queryguard/baseline.json'), 'utf8');
      process.env.FIXTURE_MODE = 'crash';
      const crashedUpdate = await runUpdateCommand({ cwd: dir });
      expect(crashedUpdate.exitCode).toBe(1);
      expect(readFileSync(join(dir, '.queryguard/baseline.json'), 'utf8')).toBe(beforeCrash);

      // 9. Intentional update -> test passes cleanly afterwards
      process.env.FIXTURE_MODE = 'intentional';
      const okUpdate = await runUpdateCommand({ cwd: dir });
      expect(okUpdate.exitCode).toBe(0);

      const passAfterUpdate = await runTestCommand({ cwd: dir });
      expect(passAfterUpdate.exitCode).toBe(0);

      if (prevMode === undefined) delete process.env.FIXTURE_MODE;
      else process.env.FIXTURE_MODE = prevMode;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
