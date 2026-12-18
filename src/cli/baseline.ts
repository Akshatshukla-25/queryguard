import { buildBaselineFromCapture, writeBaseline } from '../baseline/write.js';
import { loadConfig } from '../config/load.js';
import {
  ensureBaselineWritableWarning,
  executeInstrumentedTestSuite,
  isCaptureComplete,
} from './runner.js';

export interface BaselineCommandOptions {
  cwd?: string;
  config?: string;
  command?: string;
  allowEmpty?: boolean;
}

export async function runBaselineCommand(options?: BaselineCommandOptions): Promise<{
  exitCode: number;
  baselineFile?: string;
  testsRecorded: number;
  message: string;
}> {
  const { config, cwd } = loadConfig({
    cwd: options?.cwd,
    configPath: options?.config,
  });

  const testCommand = options?.command ?? config.testCommand;
  const result = await executeInstrumentedTestSuite({
    cwd,
    command: testCommand,
    baselinePath: config.baselinePath,
    mode: 'baseline',
  });

  if (!isCaptureComplete(result)) {
    return {
      exitCode: result.exitCode || 1,
      testsRecorded: 0,
      message:
        `Test suite failed or terminated before capture completed (exit code ${result.exitCode}` +
        `${result.signal ? `, signal ${result.signal}` : ''}). Baseline was NOT updated.`,
    };
  }

  const emptyWarning = ensureBaselineWritableWarning(result.capture);
  if (emptyWarning && !options?.allowEmpty) {
    return {
      exitCode: 1,
      testsRecorded: 0,
      message: `${emptyWarning} Pass --allow-empty to write an empty baseline intentionally.`,
    };
  }

  const baseline = buildBaselineFromCapture(result.capture, config);
  const writtenPath = writeBaseline(baseline, config.baselinePath, cwd);
  const testsRecorded = Object.keys(baseline.tests).length;

  return {
    exitCode: 0,
    baselineFile: writtenPath,
    testsRecorded,
    message: `QueryGuard baseline saved to ${writtenPath} (${testsRecorded} test(s)).`,
  };
}
