import { describe, expect, it } from 'vitest';
import { fingerprintRedis, fingerprintSql } from '../../src/analysis/fingerprint.js';
import { analyzeRegressions } from '../../src/analysis/regression.js';
import { analyzeScalingBehavior } from '../../src/analysis/scaling.js';
import type { BaselineDocument } from '../../src/baseline/schema.js';
import type { CaptureRunData } from '../../src/capture/types.js';
import { validateConfig } from '../../src/config/schema.js';

function makeBaseline(entries: Record<string, Array<{ fp: string; sql: string; count: number; kind?: 'sql' | 'redis'; tables?: string[] }>>): BaselineDocument {
  const tests: BaselineDocument['tests'] = {};
  for (const [testId, items] of Object.entries(entries)) {
    tests[testId] = {
      totalQueries: items.reduce((a, b) => a + b.count, 0),
      queries: items.map((item) => ({
        fingerprint: item.fp,
        kind: item.kind ?? 'sql',
        label: item.kind === 'redis' ? 'redis:GET' : 'select:Post',
        normalizedPattern: item.sql,
        tables: item.tables ?? ['Post'],
        operation: item.kind === 'redis' ? 'get' : 'select',
        count: item.count,
      })),
    };
  }
  return {
    version: 1,
    project: 'test-api',
    updatedAt: '2026-12-10T00:00:00.000Z',
    tests,
  };
}

function makeCapture(entries: Record<string, Array<{ fp: string; sql: string; count: number; kind?: 'sql' | 'redis'; tables?: string[] }>>): CaptureRunData {
  const tests: CaptureRunData['tests'] = {};
  for (const [testId, items] of Object.entries(entries)) {
    const sqlQueries = items.filter((i) => i.kind !== 'redis').reduce((a, b) => a + b.count, 0);
    const redisQueries = items.filter((i) => i.kind === 'redis').reduce((a, b) => a + b.count, 0);
    tests[testId] = {
      testId,
      totalQueries: sqlQueries + redisQueries,
      sqlQueries,
      redisQueries,
      totalDurationMs: 12.5,
      queries: items.map((item) => ({
        fingerprint: item.fp,
        kind: item.kind ?? 'sql',
        label: item.kind === 'redis' ? 'redis:GET' : 'select:Post',
        normalizedPattern: item.sql,
        tables: item.tables ?? ['Post'],
        operation: item.kind === 'redis' ? 'get' : 'select',
        count: item.count,
        totalDurationMs: 12.5,
        averageDurationMs: 12.5 / item.count,
        maxDurationMs: 3,
        modelOperations: [],
      })),
    };
  }
  return {
    runId: 'run-1',
    createdAt: '2026-12-10T00:00:00.000Z',
    tests,
  };
}

describe('Regression engine & scaling detector', () => {
  const fpPosts = fingerprintSql('SELECT * FROM "Post" WHERE "userId" = $1');
  const fpUsers = fingerprintSql('SELECT * FROM "User"');
  const fpRedis = fingerprintRedis('GET', ['user:1:posts']);
  const cfg = validateConfig({ queryCountThreshold: 20, minAbsoluteIncrease: 2, nPlusOneThreshold: 5 });

  it('passes when query counts are unchanged or decreased', () => {
    const baseline = makeBaseline({
      'GET /users': [
        { fp: fpUsers.fingerprint, sql: fpUsers.normalized.normalizedSql, count: 1 },
        { fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 4 },
      ],
    });
    const unchanged = makeCapture({
      'GET /users': [
        { fp: fpUsers.fingerprint, sql: fpUsers.normalized.normalizedSql, count: 1 },
        { fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 4 },
      ],
    });
    const decreased = makeCapture({
      'GET /users': [
        { fp: fpUsers.fingerprint, sql: fpUsers.normalized.normalizedSql, count: 1 },
        { fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 1 },
      ],
    });

    expect(analyzeRegressions(baseline, unchanged, cfg).passed).toBe(true);
    const decReport = analyzeRegressions(baseline, decreased, cfg);
    expect(decReport.passed).toBe(true);
    expect(decReport.summary.improvedCount).toBe(1);
  });

  it('flags regressions above threshold and detects N+1 SQL and Redis loops', () => {
    const baseline = makeBaseline({
      'GET /users': [
        { fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 2 },
        { fp: fpRedis.fingerprint, sql: fpRedis.normalized.normalizedCommand, count: 1, kind: 'redis', tables: ['user:{id}:posts'] },
      ],
    });
    const regressed = makeCapture({
      'GET /users': [
        { fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 50 },
        { fp: fpRedis.fingerprint, sql: fpRedis.normalized.normalizedCommand, count: 50, kind: 'redis', tables: ['user:{id}:posts'] },
      ],
    });

    const report = analyzeRegressions(baseline, regressed, cfg);
    expect(report.passed).toBe(false);
    expect(report.summary.totalRegressions).toBe(2);
    expect(report.summary.potentialNPlusOneCount).toBe(2);
    expect(report.regressions[0]?.possibleNPlusOne).toBe(true);
  });

  it('respects minAbsoluteIncrease and reports new patterns clearly', () => {
    const fpNew = fingerprintSql('SELECT * FROM "Profile" WHERE "userId" = $1');
    const baseline = makeBaseline({
      'GET /users': [{ fp: fpUsers.fingerprint, sql: fpUsers.normalized.normalizedSql, count: 1 }],
    });
    const current = makeCapture({
      'GET /users': [
        { fp: fpUsers.fingerprint, sql: fpUsers.normalized.normalizedSql, count: 2 },
        { fp: fpNew.fingerprint, sql: fpNew.normalized.normalizedSql, count: 1, tables: ['Profile'] },
      ],
    });

    // 1 -> 2 is +100% but delta=1 < minAbsoluteIncrease=2; new pattern is informational by default
    const report = analyzeRegressions(baseline, current, cfg);
    expect(report.passed).toBe(true);
    expect(report.summary.newQueryCount).toBe(1);
    expect(report.newQueries[0]?.fingerprint).toBe(fpNew.fingerprint);

    // Strict config fails on new query and 1-query increase
    const strict = validateConfig({ minAbsoluteIncrease: 1, failOnNewQuery: true });
    const strictReport = analyzeRegressions(baseline, current, strict);
    expect(strictReport.passed).toBe(false);
    expect(strictReport.summary.totalRegressions).toBe(2);

    // Rewriting a batched IN query into a new N+1 loop (0 -> 25) fails CI even with failOnNewQuery: false
    const fpLoop = fingerprintSql('SELECT * FROM "Post" WHERE "userId" = $1');
    const rewrittenN1 = makeCapture({
      'GET /users': [
        { fp: fpUsers.fingerprint, sql: fpUsers.normalized.normalizedSql, count: 1 },
        { fp: fpLoop.fingerprint, sql: fpLoop.normalized.normalizedSql, count: 25, tables: ['Post'] },
      ],
    });
    const n1RewrittenReport = analyzeRegressions(baseline, rewrittenN1, cfg);
    expect(n1RewrittenReport.passed).toBe(false);
    expect(n1RewrittenReport.summary.potentialNPlusOneCount).toBe(1);
  });

  it('honors ignore rules, excludeTables, and noisy test overrides', () => {
    const baseline = makeBaseline({
      'GET /users': [{ fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 1, tables: ['Post'] }],
    });
    const current = makeCapture({
      'GET /users': [{ fp: fpPosts.fingerprint, sql: fpPosts.normalized.normalizedSql, count: 20, tables: ['Post'] }],
    });

    const ignoredByTable = validateConfig({ excludeTables: ['Post'] });
    expect(analyzeRegressions(baseline, current, ignoredByTable).passed).toBe(true);

    const ignoredByPattern = validateConfig({ ignore: [{ table: 'Post', testId: 'GET /users' }] });
    expect(analyzeRegressions(baseline, current, ignoredByPattern).passed).toBe(true);

    const noisyCfg = validateConfig({ tests: { 'GET /users': { noisy: true } } });
    expect(analyzeRegressions(baseline, current, noisyCfg).passed).toBe(true);
  });

  it('distinguishes O(1) constant loading from O(N) linear N+1 scaling across 10/100/1000 rows', () => {
    const n1 = analyzeScalingBehavior([
      { inputSize: 10, queryCount: 11 },
      { inputSize: 100, queryCount: 101 },
      { inputSize: 1000, queryCount: 1001 },
    ]);
    expect(n1.classification).toBe('linear_ON');
    expect(n1.suspectedNPlusOne).toBe(true);

    const opt = analyzeScalingBehavior([
      { inputSize: 10, queryCount: 2 },
      { inputSize: 100, queryCount: 2 },
      { inputSize: 1000, queryCount: 2 },
    ]);
    expect(opt.classification).toBe('constant_O1');
    expect(opt.suspectedNPlusOne).toBe(false);
  });
});
