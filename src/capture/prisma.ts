import { performance } from 'node:perf_hooks';
import { defaultCollector, type QueryCollector } from './collector.js';
import { withExecutionScope } from './context.js';
import { instrumentPgPool } from './pg-pool.js';
import type { PgPoolLike, PrismaOnClientLike, PrismaQueryEventLike } from './types.js';

const PRISMA_INSTRUMENTED = Symbol.for('queryguard.prismaInstrumented');

export interface InstrumentPrismaOptions {
  collector?: QueryCollector;
  /**
   * Optional underlying pg.Pool (for Prisma 7/8 with @prisma/adapter-pg).
   * When supplied, QueryGuard captures SQL directly from the driver pool to avoid
   * double-counting alongside $on('query').
   */
  pool?: PgPoolLike;
}

export function instrumentPrisma<T extends PrismaOnClientLike>(
  prisma: T,
  options?: InstrumentPrismaOptions
): T {
  const collector = options?.collector ?? defaultCollector;
  const flagged = prisma as T & { [PRISMA_INSTRUMENTED]?: boolean };
  if (flagged[PRISMA_INSTRUMENTED]) return prisma;

  if (options?.pool) {
    instrumentPgPool(options.pool, collector);
    flagged[PRISMA_INSTRUMENTED] = true;
    return prisma;
  }

  if (typeof prisma.$on === 'function') {
    prisma.$on('query', (event: PrismaQueryEventLike) => {
      collector.captureSql({
        query: event.query,
        params: event.params,
        durationMs: event.duration,
        source: 'prisma-event',
      });
    });
  }

  flagged[PRISMA_INSTRUMENTED] = true;
  return prisma;
}

export interface PrismaOperationHookParams {
  model?: string;
  operation: string;
  args: unknown;
  query: (args: unknown) => Promise<unknown>;
}

/**
 * Returns a Prisma Client Extension config compatible with Prisma 6/7/8 `$extends`.
 *
 * Inside `$allOperations`, QueryGuard tags the async execution scope with `model.operation`.
 * If raw SQL was already captured by `$on('query')` or `instrumentPgPool`, it adds context
 * without double-counting. If no raw SQL was captured (e.g. driver adapter without `pool` or
 * query logging enabled), it records a `prisma:<Model>.<operation>` fallback entry.
 */
export function createPrismaExtension(collector: QueryCollector = defaultCollector) {
  return {
    name: 'queryguard',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }: PrismaOperationHookParams) {
          const modelOp = `${model ?? 'Raw'}.${operation}`;
          const sqlCapturedCount = { count: 0 };
          const start = performance.now();

          return withExecutionScope({ modelOperation: modelOp, sqlCapturedCount }, async () => {
            const result = await query(args);
            if (sqlCapturedCount.count === 0) {
              collector.capturePrismaFallback(modelOp, performance.now() - start);
            }
            return result;
          });
        },
      },
    },
  };
}
