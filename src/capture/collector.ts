import { fingerprintRedis, fingerprintSql } from '../analysis/fingerprint.js';
import type { QueryGuardConfig } from '../config/defaults.js';
import { DEFAULT_CONFIG } from '../config/defaults.js';
import { getActiveContext, getActiveModelOperation, getActiveTestId } from './context.js';
import type {
  AggregatedQueryStat,
  CaptureRedisInput,
  CaptureRunData,
  CaptureSqlInput,
  CapturedQueryEvent,
  TestCaptureSummary,
} from './types.js';

function countParams(params: unknown): number | undefined {
  if (params === undefined || params === null) return undefined;
  if (Array.isArray(params)) return params.length;
  if (typeof params === 'string') {
    const trimmed = params.trim();
    if (!trimmed || trimmed === '[]') return 0;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.length;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function mergeStatIntoMap(
  testMap: Map<string, AggregatedQueryStat>,
  incoming: AggregatedQueryStat
): void {
  const existing = testMap.get(incoming.fingerprint);
  if (!existing) {
    testMap.set(incoming.fingerprint, {
      ...incoming,
      tables: [...incoming.tables],
      modelOperations: [...incoming.modelOperations],
    });
    return;
  }

  existing.count += incoming.count;
  existing.totalDurationMs += incoming.totalDurationMs;
  existing.averageDurationMs = existing.totalDurationMs / existing.count;
  existing.maxDurationMs = Math.max(existing.maxDurationMs, incoming.maxDurationMs);
  for (const op of incoming.modelOperations) {
    if (!existing.modelOperations.includes(op)) {
      existing.modelOperations.push(op);
    }
  }
}

export function buildTestCaptureSummary(
  testId: string,
  testMap: Map<string, AggregatedQueryStat> | undefined
): TestCaptureSummary {
  const rawQueries = testMap ? Array.from(testMap.values()) : [];
  let totalQueries = 0;
  let sqlQueries = 0;
  let redisQueries = 0;
  let totalDurationMs = 0;

  const queries = rawQueries.map((q) => {
    totalQueries += q.count;
    if (q.kind === 'redis') redisQueries += q.count;
    else sqlQueries += q.count;
    totalDurationMs += q.totalDurationMs;

    return {
      ...q,
      totalDurationMs: Number(q.totalDurationMs.toFixed(3)),
      averageDurationMs: Number(q.averageDurationMs.toFixed(3)),
      maxDurationMs: Number(q.maxDurationMs.toFixed(3)),
    };
  });

  return {
    testId,
    queries,
    totalQueries,
    sqlQueries,
    redisQueries,
    totalDurationMs: Number(totalDurationMs.toFixed(3)),
  };
}

export class QueryCollector {
  private statsByTest = new Map<string, Map<string, AggregatedQueryStat>>();
  private excludeTables: Set<string>;
  private redisEnabled: boolean;
  private redisKeyMode: 'strict' | 'prefix';
  private redisIgnoreCommands: Set<string>;
  private runId: string;

  constructor(config?: Partial<QueryGuardConfig>, runId?: string) {
    this.excludeTables = new Set(
      (config?.excludeTables ?? config?.privacy?.excludeTables ?? DEFAULT_CONFIG.excludeTables).map((t) =>
        t.toLowerCase()
      )
    );
    this.redisEnabled = config?.redis?.enabled ?? DEFAULT_CONFIG.redis.enabled;
    this.redisKeyMode = config?.redis?.keyNormalization ?? DEFAULT_CONFIG.redis.keyNormalization;
    this.redisIgnoreCommands = new Set(
      (config?.redis?.ignoreCommands ?? DEFAULT_CONFIG.redis.ignoreCommands).map((c) => c.toUpperCase())
    );
    this.runId = runId ?? `${Date.now()}-${process.pid}`;
  }

  configure(config: Partial<QueryGuardConfig>): void {
    this.excludeTables = new Set(
      (config.excludeTables ?? config.privacy?.excludeTables ?? []).map((t) => t.toLowerCase())
    );
    if (config.redis) {
      this.redisEnabled = config.redis.enabled;
      this.redisKeyMode = config.redis.keyNormalization;
      this.redisIgnoreCommands = new Set(config.redis.ignoreCommands.map((c) => c.toUpperCase()));
    }
  }

  captureSql(input: CaptureSqlInput): CapturedQueryEvent | null {
    const raw = input.query.trim();
    if (!raw) return null;

    const fp = fingerprintSql(raw);
    if (fp.normalized.tables.some((t) => this.excludeTables.has(t.toLowerCase()))) {
      return null;
    }

    const activeCtx = getActiveContext();
    if (activeCtx?.sqlCapturedCount && input.source !== 'prisma-extension') {
      activeCtx.sqlCapturedCount.count += 1;
    }

    const event: CapturedQueryEvent = {
      testId: input.testId ?? getActiveTestId(),
      kind: 'sql',
      fingerprint: fp.fingerprint,
      label: fp.label,
      normalizedPattern: fp.normalized.normalizedSql,
      tables: fp.normalized.tables,
      operation: fp.normalized.operation,
      durationMs: Math.max(0, Number(input.durationMs ?? 0)),
      timestamp: Date.now(),
      modelOperation: input.modelOperation ?? getActiveModelOperation(),
      paramCount: countParams(input.params) ?? fp.normalized.parameterCount,
    };

    this.recordEvent(event);
    return event;
  }

  capturePrismaFallback(modelOperation: string, durationMs = 0, testId?: string): CapturedQueryEvent {
    const event: CapturedQueryEvent = {
      testId: testId ?? getActiveTestId(),
      kind: 'sql',
      fingerprint: `sql:prisma:${modelOperation}`,
      label: `prisma:${modelOperation}`,
      normalizedPattern: `prisma:${modelOperation}`,
      tables: [modelOperation.split('.')[0]?.toLowerCase() ?? 'prisma'],
      operation: modelOperation.split('.')[1] ?? 'operation',
      durationMs: Math.max(0, Number(durationMs)),
      timestamp: Date.now(),
      modelOperation,
    };

    this.recordEvent(event);
    return event;
  }

  captureRedis(input: CaptureRedisInput): CapturedQueryEvent | null {
    if (!this.redisEnabled) return null;
    const command = input.command.trim().toUpperCase();
    if (!command || this.redisIgnoreCommands.has(command)) return null;

    const fp = fingerprintRedis(command, input.args ?? [], this.redisKeyMode);
    const event: CapturedQueryEvent = {
      testId: input.testId ?? getActiveTestId(),
      kind: 'redis',
      fingerprint: fp.fingerprint,
      label: fp.label,
      normalizedPattern: fp.normalized.normalizedCommand,
      tables: fp.normalized.keyPattern ? [fp.normalized.keyPattern] : [],
      operation: fp.normalized.command.toLowerCase(),
      durationMs: Math.max(0, Number(input.durationMs ?? 0)),
      timestamp: Date.now(),
      modelOperation: getActiveModelOperation(),
    };

    this.recordEvent(event);
    return event;
  }

  private recordEvent(event: CapturedQueryEvent): void {
    let testMap = this.statsByTest.get(event.testId);
    if (!testMap) {
      testMap = new Map<string, AggregatedQueryStat>();
      this.statsByTest.set(event.testId, testMap);
    }

    mergeStatIntoMap(testMap, {
      fingerprint: event.fingerprint,
      kind: event.kind,
      label: event.label,
      normalizedPattern: event.normalizedPattern,
      tables: event.tables,
      operation: event.operation,
      count: 1,
      totalDurationMs: event.durationMs,
      averageDurationMs: event.durationMs,
      maxDurationMs: event.durationMs,
      modelOperations: event.modelOperation ? [event.modelOperation] : [],
    });
  }

  getTestSummary(testId: string): TestCaptureSummary {
    return buildTestCaptureSummary(testId, this.statsByTest.get(testId));
  }

  exportRunData(): CaptureRunData {
    const tests: Record<string, TestCaptureSummary> = {};
    for (const testId of this.statsByTest.keys()) {
      tests[testId] = this.getTestSummary(testId);
    }
    return {
      runId: this.runId,
      createdAt: new Date().toISOString(),
      tests,
    };
  }

  clearTest(testId: string): void {
    this.statsByTest.delete(testId);
  }

  reset(): void {
    this.statsByTest.clear();
  }
}

const GLOBAL_COLLECTOR_SYMBOL = Symbol.for('queryguard.defaultCollector');

function getOrCreateDefaultCollector(): QueryCollector {
  const g = globalThis as Record<symbol, QueryCollector | undefined>;
  if (!g[GLOBAL_COLLECTOR_SYMBOL]) {
    g[GLOBAL_COLLECTOR_SYMBOL] = new QueryCollector();
  }
  return g[GLOBAL_COLLECTOR_SYMBOL]!;
}

export const defaultCollector = getOrCreateDefaultCollector();
