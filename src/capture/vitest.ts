import { basename, relative } from 'node:path';
import * as vitestApi from 'vitest';
import { defaultCollector, type QueryCollector } from './collector.js';
import { registerTestIdResolver, runWithTestContext, setFallbackTestId } from './context.js';
import {
  ENV_RUN_DIR,
  markWorkerDoneInSpool,
  writeRunDataToSpool,
  writeTestSummaryToSpool,
} from './spool.js';

interface TaskLike {
  name?: string;
  file?: { name?: string };
  suite?: TaskLike;
  parent?: TaskLike;
}

function formatTestFilePath(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  const rel = relative(process.cwd(), filePath).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') ? rel : basename(filePath);
}

function buildTestIdFromTask(task?: TaskLike): string {
  if (!task) return '__global__';

  const parts: string[] = [];
  let cursor: TaskLike | undefined = task;
  while (cursor && cursor.name) {
    parts.unshift(cursor.name);
    cursor = cursor.suite ?? cursor.parent;
  }

  const fileName = formatTestFilePath(task.file?.name);
  const fullName = parts.join(' > ') || 'anonymous';
  return fileName ? `${fileName}: ${fullName}` : fullName;
}

export interface VitestSetupOptions {
  collector?: QueryCollector;
  spoolDir?: string;
}

const VITEST_INSTALLED_SYMBOL = Symbol.for('queryguard.vitestInstalled');

export function setupQueryGuardVitest(options?: VitestSetupOptions): void {
  const g = globalThis as Record<symbol, boolean | undefined>;
  if (g[VITEST_INSTALLED_SYMBOL]) return;
  g[VITEST_INSTALLED_SYMBOL] = true;

  const collector = options?.collector ?? defaultCollector;
  const getSpoolDir = () => options?.spoolDir ?? process.env[ENV_RUN_DIR];

  registerTestIdResolver(() => {
    try {
      const state = vitestApi.expect.getState() as {
        currentTestName?: string;
        testPath?: string;
      };
      if (state.currentTestName) {
        const file = formatTestFilePath(state.testPath);
        return file ? `${file}: ${state.currentTestName}` : state.currentTestName;
      }
    } catch {
      // Ignore outside active test runner context
    }
    return undefined;
  });

  const flushedTests = new Set<string>();

  const flushTest = (testId: string) => {
    const runDir = getSpoolDir();
    if (!runDir) return;
    const summary = collector.getTestSummary(testId);
    if (summary.totalQueries > 0) {
      writeTestSummaryToSpool(runDir, summary);
    }
    flushedTests.add(testId);
  };

  if (typeof vitestApi.aroundEach === 'function') {
    vitestApi.aroundEach(async (runTest, context) => {
      const task = (context as { task?: TaskLike }).task;
      const testId = buildTestIdFromTask(task);
      await runWithTestContext(testId, async () => {
        await runTest();
      });
      flushTest(testId);
    });
  } else {
    vitestApi.beforeEach((context) => {
      const task = (context as { task?: TaskLike }).task;
      setFallbackTestId(buildTestIdFromTask(task));
    });

    vitestApi.afterEach((context) => {
      const task = (context as { task?: TaskLike }).task;
      const testId = buildTestIdFromTask(task);
      flushTest(testId);
      setFallbackTestId(undefined);
    });
  }

  vitestApi.afterAll(() => {
    const runDir = getSpoolDir();
    if (!runDir) return;

    const remaining = collector.exportRunData();
    const unFlushed: typeof remaining.tests = {};
    for (const [testId, summary] of Object.entries(remaining.tests)) {
      if (!flushedTests.has(testId) && summary.totalQueries > 0) {
        unFlushed[testId] = summary;
        flushedTests.add(testId);
      }
    }

    if (Object.keys(unFlushed).length > 0) {
      writeRunDataToSpool(runDir, { ...remaining, tests: unFlushed });
    } else {
      markWorkerDoneInSpool(runDir);
    }
  });
}
