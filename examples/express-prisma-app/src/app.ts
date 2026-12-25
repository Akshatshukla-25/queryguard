import express from 'express';
import type { AppClients } from './db.js';

export async function fetchUsersWithPosts(
  clients: Pick<AppClients, 'prisma'>,
  limit: number,
  useN1: boolean
) {
  if (useN1) {
    const users = await clients.prisma.user.findMany({
      take: limit,
      orderBy: { id: 'asc' },
    });

    const enriched = [];
    for (const user of users) {
      const posts = await clients.prisma.post.findMany({
        where: { userId: user.id },
      });
      enriched.push({ ...user, posts });
    }
    return enriched;
  }

  return clients.prisma.user.findMany({
    take: limit,
    orderBy: { id: 'asc' },
    include: { posts: true },
  });
}

export function createApp(clients: Pick<AppClients, 'prisma' | 'redis'>) {
  const app = express();

  app.get('/users', async (req, res, next) => {
    try {
      const limit = Math.min(1000, Math.max(1, Number(req.query.limit ?? 25)));
      const useN1 = process.env.DEMO_REGRESSION === '1' || req.query.mode === 'n1';
      const users = await fetchUsersWithPosts(clients, limit, useN1);
      res.json({ mode: useN1 ? 'n1' : 'optimized', count: users.length, users });
    } catch (err) {
      next(err);
    }
  });

  app.get('/users-cached', async (req, res, next) => {
    try {
      const limit = Math.min(1000, Math.max(1, Number(req.query.limit ?? 25)));
      const useRedisN1 = process.env.DEMO_REGRESSION === '1' || req.query.mode === 'n1';

      const users = await clients.prisma.user.findMany({
        take: limit,
        orderBy: { id: 'asc' },
        select: { id: true, name: true },
      });
      const keys = users.map((u) => `user:${u.id}:summary`);

      if (useRedisN1) {
        const summaries: Array<string | null> = [];
        for (const key of keys) {
          summaries.push(await clients.redis.get(key));
        }
        res.json({ mode: 'redis-n1', count: summaries.length });
        return;
      }

      const summaries = keys.length > 0 ? await clients.redis.mget(...keys) : [];
      res.json({ mode: 'redis-mget', count: summaries.length });
    } catch (err) {
      next(err);
    }
  });

  return app;
}
