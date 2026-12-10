import type { QueryKind } from '../config/defaults.js';

export interface CaptureSqlInput {
  query: string;
  params?: unknown;
  durationMs?: number;
  testId?: string;
  modelOperation?: string;
  source?: 'prisma-event' | 'prisma-extension' | 'pg-pool' | 'manual';
}

export interface CaptureRedisInput {
  command: string;
  args?: unknown[];
  durationMs?: number;
  testId?: string;
  source?: 'ioredis' | 'node-redis' | 'manual';
}

export interface CapturedQueryEvent {
  testId: string;
  kind: QueryKind;
  fingerprint: string;
  label: string;
  normalizedPattern: string;
  tables: string[];
  operation: string;
  durationMs: number;
  timestamp: number;
  modelOperation?: string;
  paramCount?: number;
}

export interface AggregatedQueryStat {
  fingerprint: string;
  kind: QueryKind;
  label: string;
  normalizedPattern: string;
  tables: string[];
  operation: string;
  count: number;
  totalDurationMs: number;
  averageDurationMs: number;
  maxDurationMs: number;
  modelOperations: string[];
}

export interface TestCaptureSummary {
  testId: string;
  queries: AggregatedQueryStat[];
  totalQueries: number;
  sqlQueries: number;
  redisQueries: number;
  totalDurationMs: number;
}

export interface CaptureRunData {
  runId: string;
  createdAt: string;
  tests: Record<string, TestCaptureSummary>;
}

export interface PrismaQueryEventLike {
  timestamp?: Date;
  query: string;
  params?: string;
  duration: number;
  target?: string;
}

export interface PrismaOnClientLike {
  $on?(eventType: 'query', callback: (event: PrismaQueryEventLike) => void): void;
}

export interface PgClientLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(...args: any[]): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  release?(...args: any[]): unknown;
}

export interface PgPoolLike extends PgClientLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  connect?(...args: any[]): unknown;
}

export interface RedisClientLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sendCommand?(...args: any[]): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  call?(...args: any[]): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  multi?(...args: any[]): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pipeline?(...args: any[]): unknown;
}
