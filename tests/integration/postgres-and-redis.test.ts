import { Redis as IORedis } from 'ioredis';
import { Pool } from 'pg';
import { createClient as createNodeRedisClient } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueryCollector } from '../../src/capture/collector.js';
import { runWithTestContext } from '../../src/capture/context.js';
import { instrumentPgPool } from '../../src/capture/pg-pool.js';
import { instrumentRedis } from '../../src/capture/redis.js';

const PG_URL =
  process.env.QUERYGUARD_TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://queryguard:queryguard@127.0.0.1:5433/queryguard_test';
const REDIS_URL =
  process.env.QUERYGUARD_TEST_REDIS_URL ??
  process.env.REDIS_URL ??
  'redis://127.0.0.1:6379';

describe('Real PostgreSQL 16 + Redis 7 instrumentation integration', () => {
  const collector = new QueryCollector();
  let pool: Pool;
  let ioredis: IORedis;
  let nodeRedis: ReturnType<typeof createNodeRedisClient>;

  beforeAll(async () => {
    pool = instrumentPgPool(new Pool({ connectionString: PG_URL }), collector);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "qg_items" (
        "id" SERIAL PRIMARY KEY,
        "groupId" INT NOT NULL,
        "name" TEXT NOT NULL
      );
      TRUNCATE TABLE "qg_items" RESTART IDENTITY;
      INSERT INTO "qg_items" ("groupId", "name") VALUES (1, 'alpha'), (1, 'beta'), (2, 'gamma');
    `);

    ioredis = instrumentRedis(new IORedis(REDIS_URL), collector);
    nodeRedis = createNodeRedisClient({ url: REDIS_URL });
    await nodeRedis.connect();
    instrumentRedis(nodeRedis, collector);
    await ioredis.set('qg:item:1', 'alpha');
    await ioredis.set('qg:item:2', 'beta');
    collector.reset();
  });

  afterAll(async () => {
    await pool?.query('DROP TABLE IF EXISTS "qg_items"').catch(() => {});
    await pool?.end();
    await ioredis?.quit();
    await nodeRedis?.quit();
  });

  it('captures PostgreSQL pool.query and checked-out client.query without double counting', async () => {
    await runWithTestContext('pg-pool-check', async () => {
      await pool.query('SELECT * FROM "qg_items" WHERE "groupId" = $1', [1]);

      const client = await pool.connect();
      try {
        await client.query('SELECT * FROM "qg_items" WHERE "groupId" = $1', [2]);
      } finally {
        client.release();
      }
    });

    const summary = collector.getTestSummary('pg-pool-check');
    expect(summary.sqlQueries).toBe(2);
    expect(summary.queries).toHaveLength(1);
    expect(summary.queries[0]?.count).toBe(2);
    expect(summary.queries[0]?.normalizedPattern).toBe(
      'select * from "qg_items" where "groupId" = $1'
    );
  });

  it('captures both ioredis (including pipeline) and node-redis commands accurately', async () => {
    await runWithTestContext('redis-clients-check', async () => {
      await ioredis.get('qg:item:1');
      await ioredis.get('qg:item:2');

      const pipe = ioredis.pipeline();
      pipe.get('qg:item:1');
      pipe.get('qg:item:2');
      await pipe.exec();

      await nodeRedis.get('qg:item:3');
      await nodeRedis.mGet(['qg:item:1', 'qg:item:2']);
    });

    const summary = collector.getTestSummary('redis-clients-check');
    expect(summary.redisQueries).toBe(6);

    const getEntry = summary.queries.find((q) => q.normalizedPattern === 'GET qg:item:{id}');
    const mgetEntry = summary.queries.find((q) => q.normalizedPattern === 'MGET qg:item:{id} ...');

    expect(getEntry?.count).toBe(5);
    expect(mgetEntry?.count).toBe(1);
  });

  it('surfaces clear connection error when database is unavailable', async () => {
    const badPool = instrumentPgPool(
      new Pool({
        connectionString: 'postgresql://queryguard:queryguard@127.0.0.1:5999/nonexistent',
        connectionTimeoutMillis: 1000,
      }),
      collector
    );
    await expect(badPool.query('SELECT 1')).rejects.toThrow();
    await badPool.end();
  });
});
