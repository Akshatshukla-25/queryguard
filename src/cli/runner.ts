import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  cleanupSpoolDirectory,
  createSpoolDirectory,
  ENV_MODE,
  ENV_RUN_DIR,
  readSpoolDirectory,
} from '../capture/spool.js';
import type { CaptureRunData } from '../capture/types.js';

export interface RunTestCommandResult {
  exitCode: number;
  signal: NodeJS.Signals | null;
  capture: CaptureRunData;
  workerFiles: number;
  doneMarkers: number;
}

export async function executeInstrumentedTestSuite(options: {
  cwd: string;
  command: string;
  baselinePath: string;
  mode: 'baseline' | 'test' | 'update';
  stdio?: 'inherit' | 'pipe';
}): Promise<RunTestCommandResult> {
  const runId = `${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
  const guardRoot = dirname(resolve(options.cwd, options.baselinePath));
  mkdirSync(guardRoot, { recursive: true });
  const runDir = createSpoolDirectory(guardRoot, runId);

  try {
    const childResult = await new Promise<{
      exitCode: number;
      signal: NodeJS.Signals | null;
    }>((resolvePromise, rejectPromise) => {
      const child = spawn(options.command, {
        cwd: options.cwd,
        shell: true,
        stdio: options.stdio ?? 'inherit',
        env: {
          ...process.env,
          [ENV_RUN_DIR]: runDir,
          [ENV_MODE]: options.mode,
        },
      });

      child.on('error', (err) => rejectPromise(err));
      child.on('close', (code, signal) => {
        resolvePromise({
          exitCode: code ?? 1,
          signal,
        });
      });
    });

    const spooled = readSpoolDirectory(runDir, runId);
    return {
      exitCode: childResult.exitCode,
      signal: childResult.signal,
      capture: spooled.data,
      workerFiles: spooled.workerFiles,
      doneMarkers: spooled.doneMarkers,
    };
  } finally {
    cleanupSpoolDirectory(runDir);
  }
}

export function isCaptureComplete(result: RunTestCommandResult): boolean {
  if (result.exitCode !== 0 || result.signal !== null) return false;
  if (result.workerFiles > 0 && result.doneMarkers < result.workerFiles) {
    return false;
  }
  return true;
}

export function ensureBaselineWritableWarning(capture: CaptureRunData): string | null {
  if (Object.keys(capture.tests).length === 0) {
    return [
      'No queries were captured during test execution.',
      'Ensure your test setup calls setupQueryGuardVitest() from "@akshat21shukla/queryguard/vitest" and instruments Prisma, pg.Pool, or Redis.',
    ].join(' ');
  }
  return null;
}

export function hasExistingBaseline(baselinePath: string, cwd: string): boolean {
  return existsSync(resolve(cwd, baselinePath));
}
