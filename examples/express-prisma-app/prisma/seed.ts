import { PrismaPg } from '@prisma/adapter-pg';
import { Redis as IORedis } from 'ioredis';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';

const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://queryguard:queryguard@127.0.0.1:5433/queryguard_example';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

async function main() {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });
  const redis = new IORedis(REDIS_URL);

  try {
    await prisma.post.deleteMany();
    await prisma.user.deleteMany();

    const totalUsers = 1000;
    await prisma.user.createMany({
      data: Array.from({ length: totalUsers }, (_, idx) => ({
        email: `user${idx + 1}@example.com`,
        name: `User ${idx + 1}`,
      })),
    });

    const createdUsers = await prisma.user.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });

    const postRows = createdUsers.flatMap((user) => [
      { title: `First post by ${user.name}`, published: true, userId: user.id },
      { title: `Second post by ${user.name}`, published: true, userId: user.id },
    ]);

    // Insert in chunks to keep parameter count comfortable
    const chunkSize = 500;
    for (let i = 0; i < postRows.length; i += chunkSize) {
      await prisma.post.createMany({ data: postRows.slice(i, i + chunkSize) });
    }

    const pipe = redis.pipeline();
    for (const user of createdUsers) {
      pipe.set(`user:${user.id}:summary`, JSON.stringify({ id: user.id, posts: 2 }));
    }
    await pipe.exec();

    console.log(`Seeded ${createdUsers.length} users, ${postRows.length} posts, and ${createdUsers.length} Redis keys.`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
    await redis.quit();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
