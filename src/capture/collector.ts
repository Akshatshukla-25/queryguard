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

export class QueryCollector {
  private statsByTest = new Map<string, Map<string, AggregatedQueryStat>>();
  private excludeTables: Set<string>;
  private redisEnabled: boolean;
  private redisKeyMode: 'strict' | 'prefix';
  private redisIgnoreCommands: Set<string>;
  private runId: string;

  constructor(config?: Partial<QueryGuardConfig>, runId?: string) {
    this.excludeTables = new Set(
      (config?.excludeTables ?? config?.privacy?.excludeTables ?? DEFAULT_CONFIG.excludeTables).map(
        (t) => t.toLowerCase()
      )
    );
    this.redisEnabled = config?.redis?.enabled ?? DEFAULT_CONFIG.redis.enabled;
    this.redisKeyMode = config?.redis?.keyNormalization ?? DEFAULT_CONFIG.redis.keyNormalization;
    this.redisIgnoreCommands = new Set(
      (config?.redis?.ignoreCommands ?? DEFAULT_CONFIG.redis.ignoreCommands).map((c) =>
        c.toUpperCase()
      )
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

    const testId = input.testId ?? getActiveTestId();
    const modelOperation = input.modelOperation ?? getActiveModelOperation();
    const durationMs = Math.max(0, Number(input.durationMs ?? 0));

    const event: CapturedQueryEvent = {
      testId,
      kind: 'sql',
      fingerprint: fp.fingerprint,
      label: fp.label,
      normalizedPattern: fp.normalized.normalizedSql,
      tables: fp.normalized.tables,
      operation: fp.normalized.operation,
      durationMs,
      timestamp: Date.now(),
      modelOperation,
      paramCount: countParams(input.params) ?? fp.normalized.parameterCount,
    };

    this.recordEvent(event);
    return event;
  }

  capturePrismaFallback(modelOperation: string, durationMs = 0, testId?: string): CapturedQueryEvent {
    const resolvedTestId = testId ?? getActiveTestId();
    const normalizedPattern = `prisma:${modelOperation}`;
    const event: CapturedQueryEvent = {
      testId: resolvedTestId,
      kind: 'sql',
      fingerprint: `sql:prisma:${modelOperation}`,
      label: `prisma:${modelOperation}`,
      normalizedPattern,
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
    if (!command || this.redisIgnoreCommands.has(command)) {
      return null;
    }

    const fp = fingerprintRedis(command, input.args ?? [], this.redisKeyMode);
    const testId = input.testId ?? getActiveTestId();
    const durationMs = Math.max(0, Number(input.durationMs ?? 0));

    const event: CapturedQueryEvent = {
      testId,
      kind: 'redis',
      fingerprint: fp.fingerprint,
      label: fp.label,
      normalizedPattern: fp.normalized.normalizedCommand,
      tables: fp.normalized.keyPattern ? [fp.normalized.keyPattern] : [],
      operation: fp.normalized.command.toLowerCase(),
      durationMs,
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

    const existing = testMap.get(event.fingerprint);
    if (!existing) {
      testMap.set(event.fingerprint, {
        fingerprint: event.fingerprint,
        kind: event.kind,
        label: event.label,
        normalizedPattern: event.normalizedPattern,
        tables: [...event.tables],
        operation: event.operation,
        count: 1,
        totalDurationMs: event.durationMs,
        averageDurationMs: event.durationMs,
        maxDurationMs: event.durationMs,
        modelOperations: event.modelOperation ? [event.modelOperation] : [],
      });
      return;
    }

    existing.count += 1;
    existing.totalDurationMs += event.durationMs;
    existing.averageDurationMs = existing.totalDurationMs / existing.count;
    if (event.durationMs > existing.maxDurationMs) {
      existing.maxDurationMs = event.durationMs;
    }
    if (event.modelOperation && !existing.modelOperations.includes(event.modelOperation)) {
      existing.modelOperations.push(event.modelOperation);
    }
  }

  getTestSummary(testId: string): TestCaptureSummary {
    const testMap = this.statsByTest.get(testId);
    const queries = testMap ? Array.from(testMap.values()) : [];
    let totalQueries = 0;
    let sqlQueries = 0;
    let redisQueries = 0;
    let totalDurationMs = 0;

    for (const q of queries) {
      totalQueries += q.count;
      if (q.kind === 'redis') redisQueries += q.count;
      else sqlQueries += q.count;
      totalDurationMs += q.totalDurationMs;
    }

    return {
      testId,
      queries: queries.map((q) => ({
        ...q,
        totalDurationMs: Number(q.totalDurationMs.toFixed(3)),
        averageDurationMs: Number(q.averageDurationMs.toFixed(3)),
        maxDurationMs: Number(q.maxDurationMs.toFixed(3)),
      })),
      totalQueries,
      sqlQueries,
      redisQueries,
      totalDurationMs: Number(totalDurationMs.toFixed(3)),
    };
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
