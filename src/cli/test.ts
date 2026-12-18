import { analyzeRegressions, type RegressionReport } from '../analysis/regression.js';
import { readBaseline } from '../baseline/read.js';
import { BaselineNotFoundError } from '../baseline/schema.js';
import { loadConfig } from '../config/load.js';
import { writeHtmlReport } from '../reporting/html.js';
import { writeJsonReport } from '../reporting/json.js';
import { formatTerminalReport } from '../reporting/terminal.js';
import { executeInstrumentedTestSuite, isCaptureComplete } from './runner.js';

export interface TestCommandOptions {
  cwd?: string;
  config?: string;
  command?: string;
  json?: boolean;
  html?: boolean;
  verbose?: boolean;
  failOnRegression?: boolean;
}

export async function runTestCommand(options?: TestCommandOptions): Promise<{
  exitCode: number;
  report?: RegressionReport;
  output: string;
}> {
  const { config, cwd } = loadConfig({
    cwd: options?.cwd,
    configPath: options?.config,
  });

  if (options?.failOnRegression !== undefined) {
    config.failOnRegression = options.failOnRegression;
  }

  let baseline;
  try {
    baseline = readBaseline(config.baselinePath, cwd);
  } catch (err) {
    if (err instanceof BaselineNotFoundError) {
      return {
        exitCode: 1,
        output: err.message,
      };
    }
    throw err;
  }

  const testCommand = options?.command ?? config.testCommand;
  const runResult = await executeInstrumentedTestSuite({
    cwd,
    command: testCommand,
    baselinePath: config.baselinePath,
    mode: 'test',
  });

  if (!isCaptureComplete(runResult)) {
    return {
      exitCode: runResult.exitCode || 1,
      output: `Test suite failed (exit code ${runResult.exitCode}). Aborting regression comparison.`,
    };
  }

  const report = analyzeRegressions(baseline, runResult.capture, config);
  writeJsonReport(report, config.reportPath, cwd);

  if (options?.html) {
    writeHtmlReport(report, config.htmlReportPath, cwd);
  }

  const output = options?.json
    ? JSON.stringify(report, null, 2)
    : formatTerminalReport(report, { verbose: options?.verbose });

  return {
    exitCode: report.passed ? 0 : 1,
    report,
    output,
  };
}
