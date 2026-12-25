import { PrismaPg } from '@prisma/adapter-pg';
import { Redis as IORedis } from 'ioredis';
import { Pool } from 'pg';
import { createPrismaExtension, instrumentPgPool, instrumentRedis } from '@akshat21shukla/queryguard';
import { PrismaClient } from '../generated/prisma/client.js';

export const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://queryguard:queryguard@127.0.0.1:5433/queryguard_example';
export const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

export function createAppClients() {
  const pool = instrumentPgPool(new Pool({ connectionString: DATABASE_URL }));
  const adapter = new PrismaPg(pool);
  const basePrisma = new PrismaClient({ adapter });
  const prisma = basePrisma.$extends(createPrismaExtension());
  const redis = instrumentRedis(new IORedis(REDIS_URL));

  return { pool, prisma, redis };
}

export type AppClients = ReturnType<typeof createAppClients>;
