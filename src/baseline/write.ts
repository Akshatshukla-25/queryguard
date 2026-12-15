import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { CaptureRunData } from '../capture/types.js';
import type { QueryGuardConfig } from '../config/defaults.js';
import { shouldIgnoreQuery } from '../reporting/redact.js';
import type { BaselineDocument, BaselineQueryEntry, BaselineTestEntry } from './schema.js';

export function buildBaselineFromCapture(
  capture: CaptureRunData,
  config: QueryGuardConfig,
  existingBaseline?: BaselineDocument
): BaselineDocument {
  const tests: Record<string, BaselineTestEntry> = existingBaseline
    ? { ...existingBaseline.tests }
    : {};

  const sortedTestIds = Object.keys(capture.tests).sort();
  for (const testId of sortedTestIds) {
    const summary = capture.tests[testId]!;
    const queries: BaselineQueryEntry[] = summary.queries
      .filter(
        (q) =>
          !shouldIgnoreQuery(
            {
              testId,
              kind: q.kind,
              fingerprint: q.fingerprint,
              normalizedPattern: q.normalizedPattern,
              label: q.label,
              tables: q.tables,
            },
            config
          )
      )
      .sort((a, b) => a.fingerprint.localeCompare(b.fingerprint))
      .map((q) => ({
        fingerprint: q.fingerprint,
        kind: q.kind,
        label: q.label,
        normalizedPattern: q.normalizedPattern,
        tables: [...q.tables].sort(),
        operation: q.operation,
        count: q.count,
      }));

    const totalQueries = queries.reduce((acc, q) => acc + q.count, 0);
    tests[testId] = { totalQueries, queries };
  }

  // Re-sort all test keys deterministically for clean git diffs
  const deterministicTests: Record<string, BaselineTestEntry> = {};
  for (const key of Object.keys(tests).sort()) {
    deterministicTests[key] = tests[key]!;
  }

  return {
    version: 1,
    project: config.project,
    updatedAt: new Date().toISOString(),
    tests: deterministicTests,
  };
}

export function writeBaseline(
  baseline: BaselineDocument,
  baselinePath: string,
  cwd: string = process.cwd()
): string {
  const fullPath = resolve(cwd, baselinePath);
  const parent = dirname(fullPath);
  mkdirSync(parent, { recursive: true });

  const tmpPath = `${fullPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, fullPath);
  return fullPath;
}
