import { describe, expect, it, vi } from 'vitest';
import { QueryCollector } from '../../src/capture/collector.js';
import { runWithTestContext } from '../../src/capture/context.js';
import { createPrismaExtension, instrumentPrisma } from '../../src/capture/prisma.js';
import type { PrismaQueryEventLike } from '../../src/capture/types.js';

describe('Prisma 6/7 $on and Prisma 7/8 $extends adapters', () => {
  it('captures Prisma $on("query") events without double counting', () => {
    const collector = new QueryCollector();
    let registeredCb: ((ev: PrismaQueryEventLike) => void) | undefined;

    const fakePrisma = {
      $on(_event: 'query', cb: (ev: PrismaQueryEventLike) => void) {
        registeredCb = cb;
      },
    };

    instrumentPrisma(fakePrisma, { collector });
    instrumentPrisma(fakePrisma, { collector }); // idempotent second call

    expect(registeredCb).toBeTypeOf('function');
    registeredCb?.({
      query: 'SELECT "id", "email" FROM "User" WHERE "id" = $1',
      params: '[42]',
      duration: 3.4,
    });

    const summary = collector.getTestSummary('__global__');
    expect(summary.sqlQueries).toBe(1);
    expect(summary.queries[0]?.normalizedPattern).toBe(
      'select "id", "email" from "User" where "id" = $1'
    );
  });

  it('enriches SQL events with Prisma model.operation without double counting, and falls back when raw SQL is absent', async () => {
    const collector = new QueryCollector();
    const ext = createPrismaExtension(collector);
    const runOp = ext.query.$allModels.$allOperations;

    await runWithTestContext('prisma-ext-test', async () => {
      // Case 1: raw SQL was captured inside operation
      await runOp({
        model: 'Post',
        operation: 'findMany',
        args: { where: { userId: 1 } },
        query: async () => {
          collector.captureSql({
            query: 'SELECT * FROM "Post" WHERE "userId" = $1',
            durationMs: 2.1,
            source: 'pg-pool',
          });
          return [];
        },
      });

      // Case 2: driver adapter without SQL logging -> fallback model.operation recorded
      await runOp({
        model: 'User',
        operation: 'count',
        args: {},
        query: async () => 10,
      });
    });

    const summary = collector.getTestSummary('prisma-ext-test');
    expect(summary.sqlQueries).toBe(2);
    const postEntry = summary.queries.find((q) => q.tables.includes('Post'));
    expect(postEntry?.count).toBe(1);
    expect(postEntry?.modelOperations).toEqual(['Post.findMany']);

    const fallbackEntry = summary.queries.find((q) => q.fingerprint === 'sql:prisma:User.count');
    expect(fallbackEntry?.count).toBe(1);
  });
});
