import { readBaseline } from '../baseline/read.js';
import { BaselineNotFoundError, type BaselineDocument } from '../baseline/schema.js';
import { buildBaselineFromCapture, writeBaseline } from '../baseline/write.js';
import { loadConfig } from '../config/load.js';
import {
  ensureBaselineWritableWarning,
  executeInstrumentedTestSuite,
  hasExistingBaseline,
  isCaptureComplete,
} from './runner.js';

export interface UpdateCommandOptions {
  cwd?: string;
  config?: string;
  command?: string;
  test?: string;
}

export async function runUpdateCommand(options?: UpdateCommandOptions): Promise<{
  exitCode: number;
  baselineFile?: string;
  message: string;
}> {
  const { config, cwd } = loadConfig({
    cwd: options?.cwd,
    configPath: options?.config,
  });

  let existing: BaselineDocument | undefined;
  if (hasExistingBaseline(config.baselinePath, cwd)) {
    try {
      existing = readBaseline(config.baselinePath, cwd);
    } catch (err) {
      if (!(err instanceof BaselineNotFoundError)) {
        throw err;
      }
    }
  }

  if (options?.test && !existing) {
    return {
      exitCode: 1,
      message: `Cannot update test "${options.test}" because no baseline exists yet. Run "npx queryguard baseline" first.`,
    };
  }

  const runResult = await executeInstrumentedTestSuite({
    cwd,
    command: options?.command ?? config.testCommand,
    baselinePath: config.baselinePath,
    mode: 'update',
  });

  if (!isCaptureComplete(runResult)) {
    return {
      exitCode: runResult.exitCode || 1,
      message: `Test suite failed (exit code ${runResult.exitCode}). Existing baseline was NOT modified.`,
    };
  }

  const emptyWarning = ensureBaselineWritableWarning(runResult.capture);
  if (emptyWarning) {
    return {
      exitCode: 1,
      message: emptyWarning,
    };
  }

  let filteredCapture = runResult.capture;
  if (options?.test) {
    const matchedEntries = Object.entries(runResult.capture.tests).filter(([id]) =>
      id.includes(options.test!)
    );
    if (matchedEntries.length === 0) {
      return {
        exitCode: 1,
        message: `No captured test matched filter "${options.test}". Baseline was NOT modified.`,
      };
    }
    filteredCapture = {
      ...runResult.capture,
      tests: Object.fromEntries(matchedEntries),
    };
  }

  const nextBaseline = buildBaselineFromCapture(
    filteredCapture,
    config,
    options?.test ? existing : undefined
  );
  const writtenPath = writeBaseline(nextBaseline, config.baselinePath, cwd);

  return {
    exitCode: 0,
    baselineFile: writtenPath,
    message: options?.test
      ? `Updated baseline entries matching "${options.test}" in ${writtenPath}.`
      : `Updated full baseline at ${writtenPath} (${Object.keys(nextBaseline.tests).length} test(s)).`,
  };
}
