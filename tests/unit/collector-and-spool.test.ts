import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QueryCollector } from '../../src/capture/collector.js';
import { runWithTestContext } from '../../src/capture/context.js';
import { mergeSpoolSummaries, readSpoolDirectory, writeRunDataToSpool } from '../../src/capture/spool.js';

describe('Concurrent context attribution & worker spooling', () => {
  it('attributes concurrent interleaved queries strictly to their own AsyncLocalStorage test context', async () => {
    const collector = new QueryCollector();

    await Promise.all([
      runWithTestContext('test-A', async () => {
        collector.captureSql({ query: 'SELECT * FROM "User" WHERE "id" = 1', durationMs: 2 });
        await new Promise((r) => setTimeout(r, 15));
        for (let i = 0; i < 5; i++) {
          collector.captureSql({ query: `SELECT * FROM "Post" WHERE "userId" = ${i}`, durationMs: 1 });
        }
        collector.captureRedis({ command: 'GET', args: ['user:1:cache'], durationMs: 0.4 });
      }),
      runWithTestContext('test-B', async () => {
        await new Promise((r) => setTimeout(r, 5));
        collector.captureSql({ query: 'SELECT * FROM "User" WHERE "id" = 2', durationMs: 1.5 });
      }),
    ]);

    const summaryA = collector.getTestSummary('test-A');
    const summaryB = collector.getTestSummary('test-B');

    expect(summaryA.sqlQueries).toBe(6);
    expect(summaryA.redisQueries).toBe(1);
    expect(summaryB.sqlQueries).toBe(1);
    expect(summaryB.redisQueries).toBe(0);
  });

  it('excludes configured privacy tables and merges multi-worker spool files accurately', () => {
    const dir = mkdtempSync(join(tmpdir(), 'queryguard-spool-'));
    try {
      const c1 = new QueryCollector({ excludeTables: ['secret_tokens'] }, 'r1');
      c1.captureSql({ testId: 't1', query: 'SELECT * FROM "secret_tokens" WHERE "id" = 1' });
      c1.captureSql({ testId: 't1', query: 'SELECT * FROM "User" WHERE "id" = 1', durationMs: 2 });

      const c2 = new QueryCollector({}, 'r1');
      c2.captureSql({ testId: 't1', query: 'SELECT * FROM "User" WHERE "id" = 2', durationMs: 4 });
      c2.captureSql({ testId: 't2', query: 'SELECT * FROM "Post"', durationMs: 3 });

      writeRunDataToSpool(dir, c1.exportRunData(), 'worker-1');
      writeRunDataToSpool(dir, c2.exportRunData(), 'worker-2');

      const merged = readSpoolDirectory(dir, 'r1');
      expect(merged.workerFiles).toBe(2);
      expect(merged.doneMarkers).toBe(2);
      expect(merged.data.tests['t1']?.sqlQueries).toBe(2);
      expect(merged.data.tests['t1']?.queries).toHaveLength(1);
      expect(merged.data.tests['t2']?.sqlQueries).toBe(1);

      const directMerged = mergeSpoolSummaries(
        [c1.getTestSummary('t1'), c2.getTestSummary('t1')],
        'r2'
      );
      expect(directMerged.tests['t1']?.totalQueries).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
