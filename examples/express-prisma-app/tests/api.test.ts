import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeScalingBehavior, QueryGuard } from '@akshat21shukla/queryguard';
import { createApp, fetchUsersWithPosts } from '../src/app.js';
import { createAppClients, type AppClients } from '../src/db.js';

describe('Express + Prisma + PostgreSQL + Redis regression suite', () => {
  let clients: AppClients;
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let baseUrl: string;

  beforeAll(async () => {
    clients = createAppClients();
    const app = createApp(clients);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await clients.prisma.$disconnect();
    await clients.pool.end();
    await clients.redis.quit();
  });

  it('GET /users fetches 25 users with posts', async () => {
    const res = await fetch(`${baseUrl}/users?limit=25`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { count: number };
    expect(body.count).toBe(25);
  });

  it('GET /users-cached reads 25 cached user summaries from Redis', async () => {
    const res = await fetch(`${baseUrl}/users-cached?limit=25`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { count: number };
    expect(body.count).toBe(25);
  });

  it('proves O(1) vs O(N) scaling across 10, 100, and 1,000 users', async () => {
    const sizes = [10, 100, 1000] as const;
    const optimizedSamples: Array<{ inputSize: number; queryCount: number }> = [];
    const n1Samples: Array<{ inputSize: number; queryCount: number }> = [];

    for (const size of sizes) {
      const optId = `scaling-opt-${size}`;
      await QueryGuard.runTest(optId, async () => {
        const users = await fetchUsersWithPosts(clients, size, false);
        expect(users).toHaveLength(size);
      });
      optimizedSamples.push({
        inputSize: size,
        queryCount: QueryGuard.collector.getTestSummary(optId).sqlQueries,
      });
      QueryGuard.collector.clearTest(optId);

      const n1Id = `scaling-n1-${size}`;
      await QueryGuard.runTest(n1Id, async () => {
        const users = await fetchUsersWithPosts(clients, size, true);
        expect(users).toHaveLength(size);
      });
      n1Samples.push({
        inputSize: size,
        queryCount: QueryGuard.collector.getTestSummary(n1Id).sqlQueries,
      });
      QueryGuard.collector.clearTest(n1Id);
    }

    const optScaling = analyzeScalingBehavior(optimizedSamples);
    const n1Scaling = analyzeScalingBehavior(n1Samples);

    expect(optScaling.classification).toBe('constant_O1');
    expect(optScaling.suspectedNPlusOne).toBe(false);

    expect(n1Scaling.classification).toBe('linear_ON');
    expect(n1Scaling.suspectedNPlusOne).toBe(true);
  });
});
