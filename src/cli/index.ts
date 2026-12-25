#!/usr/bin/env node
import { Command } from 'commander';
import { runBaselineCommand } from './baseline.js';
import { runExplainCommand } from './explain.js';
import { runInitCommand } from './init.js';
import { runReportCommand } from './report.js';
import { runTestCommand } from './test.js';
import { runUpdateCommand } from './update.js';

function parsePositiveInt(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || String(parsed) !== value.trim()) {
    throw new Error(`Invalid integer value "${value}". Expected a positive integer.`);
  }
  return parsed;
}

const program = new Command();

program
  .name('queryguard')
  .description('Local-first, CI-friendly SQL and Redis query regression detector for Node.js')
  .version('0.1.0');

program
  .command('init')
  .description('Initialize queryguard.config.json and .queryguard directory')
  .option('-f, --force', 'Overwrite existing queryguard.config.json')
  .option('-c, --command <cmd>', 'Test command to execute')
  .action((opts: { force?: boolean; command?: string }) => {
    const res = runInitCommand({ force: opts.force, testCommand: opts.command });
    console.log(
      res.createdConfig
        ? `Created ${res.configPath} and ${res.baselineDir}`
        : `Config already exists at ${res.configPath} (pass --force to overwrite)`
    );
    console.log('\nNext steps:');
    console.log('  1. Add setupQueryGuardVitest() from "@akshat21shukla/queryguard/vitest" to your Vitest setup file.');
    console.log('  2. Instrument your Prisma client (instrumentPrisma), pg.Pool (instrumentPgPool), or Redis client (instrumentRedis).');
    console.log('  3. Run "npx queryguard baseline" on a passing test suite.');
    console.log('  4. Run "npx queryguard test" to detect query-count regressions.');
  });

program
  .command('baseline')
  .description('Run tests and save baseline query counts to .queryguard/baseline.json')
  .option('--config <path>', 'Path to queryguard config JSON')
  .option('-c, --command <cmd>', 'Override test command')
  .option('--allow-empty', 'Allow writing an empty baseline if no queries were captured')
  .action(async (opts: { config?: string; command?: string; allowEmpty?: boolean }) => {
    const res = await runBaselineCommand(opts);
    console.log(res.message);
    process.exitCode = res.exitCode;
  });

program
  .command('test')
  .description('Run tests and compare query patterns against the saved baseline')
  .option('--config <path>', 'Path to queryguard config JSON')
  .option('-c, --command <cmd>', 'Override test command')
  .option('--json', 'Print report as JSON')
  .option('--html', 'Also generate static HTML report artifact')
  .option('-v, --verbose', 'Include passing tests in terminal output')
  .option('--no-fail', 'Always exit 0 even when regressions exceed thresholds')
  .action(
    async (opts: {
      config?: string;
      command?: string;
      json?: boolean;
      html?: boolean;
      verbose?: boolean;
      fail: boolean;
    }) => {
      const res = await runTestCommand({
        config: opts.config,
        command: opts.command,
        json: opts.json,
        html: opts.html,
        verbose: opts.verbose,
        failOnRegression: opts.fail,
      });
      console.log(res.output);
      process.exitCode = res.exitCode;
    }
  );

program
  .command('update')
  .description('Update the saved baseline after intentional query changes')
  .option('--config <path>', 'Path to queryguard config JSON')
  .option('-c, --command <cmd>', 'Override test command')
  .option('-t, --test <filter>', 'Only update baseline entries whose testId contains this filter')
  .action(async (opts: { config?: string; command?: string; test?: string }) => {
    const res = await runUpdateCommand(opts);
    console.log(res.message);
    process.exitCode = res.exitCode;
  });

program
  .command('report')
  .description('Display or export the latest saved QueryGuard report')
  .option('--config <path>', 'Path to queryguard config JSON')
  .option('-f, --format <format>', 'Output format: terminal, json, or html', 'terminal')
  .option('-o, --out <path>', 'Write HTML report to specific path')
  .option('-v, --verbose', 'Include passing tests in terminal output')
  .action(
    (opts: {
      config?: string;
      format?: 'terminal' | 'json' | 'html';
      out?: string;
      verbose?: boolean;
    }) => {
      try {
        const res = runReportCommand(opts);
        console.log(res.output);
        process.exitCode = res.exitCode;
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = 1;
      }
    }
  );

program
  .command('explain')
  .description('Use optional Gemini AI (GEMINI_API_KEY) to explain detected query regressions')
  .option('--config <path>', 'Path to queryguard config JSON')
  .option('-m, --model <model>', 'Gemini model name (default: gemini-2.5-flash)')
  .option('--max-findings <n>', 'Maximum number of findings to analyze', parsePositiveInt)
  .action(async (opts: { config?: string; model?: string; maxFindings?: number }) => {
    try {
      const res = await runExplainCommand(opts);
      console.log(res.output);
      process.exitCode = res.exitCode;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
