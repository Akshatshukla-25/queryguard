import { defaultCollector, QueryCollector } from './capture/collector.js';
import { runWithTestContext } from './capture/context.js';
import { instrumentPgClient, instrumentPgPool } from './capture/pg-pool.js';
import { createPrismaExtension, instrumentPrisma } from './capture/prisma.js';
import { instrumentRedis } from './capture/redis.js';
import type { CaptureRedisInput, CaptureSqlInput } from './capture/types.js';

export const QueryGuard = {
  collector: defaultCollector,
  capture(input: CaptureSqlInput) {
    return defaultCollector.captureSql(input);
  },
  captureRedis(input: CaptureRedisInput) {
    return defaultCollector.captureRedis(input);
  },
  runTest: runWithTestContext,
  reset() {
    defaultCollector.reset();
  },
};

export {
  QueryCollector,
  defaultCollector,
  runWithTestContext,
  instrumentPrisma,
  createPrismaExtension,
  instrumentPgPool,
  instrumentPgClient,
  instrumentRedis,
};

export { normalizeSql, normalizeRedisCommand, normalizeRedisKey } from './analysis/normalize.js';
export { fingerprintSql, fingerprintRedis } from './analysis/fingerprint.js';
export { analyzeRegressions, evaluateCountIncrease } from './analysis/regression.js';
export { analyzeScalingBehavior } from './analysis/scaling.js';
export { loadConfig } from './config/load.js';
export { validateConfig } from './config/schema.js';
export { readBaseline } from './baseline/read.js';
export { buildBaselineFromCapture, writeBaseline } from './baseline/write.js';
export { formatTerminalReport } from './reporting/terminal.js';
export { renderHtmlReport, writeHtmlReport } from './reporting/html.js';
export { explainReportFindings } from './ai/explain.js';
export type {
  QueryGuardConfig,
  IgnoreRule,
  TestThresholdOverride,
  QueryKind,
} from './config/defaults.js';
export type {
  CaptureRunData,
  CapturedQueryEvent,
  AggregatedQueryStat,
  TestCaptureSummary,
  CaptureSqlInput,
  CaptureRedisInput,
  PgClientLike,
  PgPoolLike,
  PrismaOnClientLike,
  PrismaQueryEventLike,
  RedisClientLike,
} from './capture/types.js';
export type { InstrumentPrismaOptions, PrismaOperationHookParams } from './capture/prisma.js';
export type {
  BaselineDocument,
  BaselineQueryEntry,
  BaselineTestEntry,
} from './baseline/schema.js';
export type {
  RegressionReport,
  TestComparisonResult,
  QueryComparisonFinding,
  FindingStatus,
} from './analysis/regression.js';
export type { ScalingAnalysis, ScalingSample } from './analysis/scaling.js';
