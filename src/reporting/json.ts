import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { RegressionReport } from '../analysis/regression.js';

export function writeJsonReport(
  report: RegressionReport,
  reportPath: string,
  cwd: string = process.cwd()
): string {
  const fullPath = resolve(cwd, reportPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  const tmpPath = `${fullPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, fullPath);
  return fullPath;
}

export function readJsonReport(reportPath: string, cwd: string = process.cwd()): RegressionReport {
  const fullPath = resolve(cwd, reportPath);
  if (!existsSync(fullPath)) {
    throw new Error(
      `No saved QueryGuard report found at "${fullPath}". Run "npx queryguard test" first.`
    );
  }
  return JSON.parse(readFileSync(fullPath, 'utf8')) as RegressionReport;
}
