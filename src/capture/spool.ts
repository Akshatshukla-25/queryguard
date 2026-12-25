import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { buildTestCaptureSummary, mergeStatIntoMap } from './collector.js';
import type { AggregatedQueryStat, CaptureRunData, TestCaptureSummary } from './types.js';

export const ENV_RUN_DIR = 'QUERYGUARD_RUN_DIR';
export const ENV_MODE = 'QUERYGUARD_MODE';

export function createSpoolDirectory(baseDir: string, runId: string): string {
  const dir = resolve(baseDir, '.tmp', runId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getWorkerSpoolFilename(workerId?: string): string {
  const wid = workerId ?? process.env.VITEST_POOL_ID ?? '0';
  return `worker-${process.pid}-${wid}.jsonl`;
}

export function writeTestSummaryToSpool(
  runDir: string,
  summary: TestCaptureSummary,
  workerId?: string
): void {
  mkdirSync(runDir, { recursive: true });
  appendFileSync(join(runDir, getWorkerSpoolFilename(workerId)), `${JSON.stringify(summary)}\n`, 'utf8');
}

export function writeRunDataToSpool(runDir: string, data: CaptureRunData, workerId?: string): void {
  mkdirSync(runDir, { recursive: true });
  const lines = Object.values(data.tests).map((summary) => JSON.stringify(summary));
  if (lines.length > 0) {
    appendFileSync(join(runDir, getWorkerSpoolFilename(workerId)), `${lines.join('\n')}\n`, 'utf8');
  }
  markWorkerDoneInSpool(runDir, workerId);
}

export function markWorkerDoneInSpool(runDir: string, workerId?: string): void {
  if (!existsSync(runDir)) return;
  writeFileSync(join(runDir, `${getWorkerSpoolFilename(workerId)}.done`), new Date().toISOString(), 'utf8');
}

export function mergeSpoolSummaries(summaries: TestCaptureSummary[], runId: string): CaptureRunData {
  const byTest = new Map<string, Map<string, AggregatedQueryStat>>();

  for (const summary of summaries) {
    let testMap = byTest.get(summary.testId);
    if (!testMap) {
      testMap = new Map<string, AggregatedQueryStat>();
      byTest.set(summary.testId, testMap);
    }
    for (const q of summary.queries) {
      mergeStatIntoMap(testMap, q);
    }
  }

  const tests: Record<string, TestCaptureSummary> = {};
  for (const [testId, map] of byTest.entries()) {
    tests[testId] = buildTestCaptureSummary(testId, map);
  }

  return {
    runId,
    createdAt: new Date().toISOString(),
    tests,
  };
}

export function readSpoolDirectory(runDir: string, runId: string): {
  data: CaptureRunData;
  workerFiles: number;
  doneMarkers: number;
} {
  if (!existsSync(runDir)) {
    return {
      data: { runId, createdAt: new Date().toISOString(), tests: {} },
      workerFiles: 0,
      doneMarkers: 0,
    };
  }

  const entries = readdirSync(runDir);
  const jsonlFiles = entries.filter((f) => f.endsWith('.jsonl'));
  const doneMarkers = entries.filter((f) => f.endsWith('.done')).length;
  const summaries: TestCaptureSummary[] = [];

  for (const file of jsonlFiles) {
    const content = readFileSync(join(runDir, file), 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) summaries.push(JSON.parse(trimmed) as TestCaptureSummary);
    }
  }

  return {
    data: mergeSpoolSummaries(summaries, runId),
    workerFiles: jsonlFiles.length,
    doneMarkers,
  };
}

export function cleanupSpoolDirectory(runDir: string): void {
  if (existsSync(runDir)) {
    rmSync(runDir, { recursive: true, force: true });
  }
}
