# Prisma Compatibility Guide (Prisma 6, 7, and 8)

QueryGuard avoids importing generated `@prisma/client` code directly so it works regardless of custom generator output directories (`../generated/prisma`) or Prisma major versions.

## Prisma 7 / 8 (`@prisma/adapter-pg` + `pg.Pool`)

Prisma 7/8 executes queries through JavaScript driver adapters rather than a Rust binary engine. Recommended setup:

```ts
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { createPrismaExtension, instrumentPgPool } from '@akshat21shukla/queryguard';
import { PrismaClient } from '../generated/prisma/client.js';

const pool = instrumentPgPool(new Pool({ connectionString: process.env.DATABASE_URL }));
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter }).$extends(createPrismaExtension());
```

- `instrumentPgPool(pool)` captures exact PostgreSQL SQL statements and durations.
- `createPrismaExtension()` attaches `Model.operation` labels (e.g., `Post.findMany`) to the SQL statements captured within that operation.
- If `instrumentPgPool` is omitted, `createPrismaExtension()` automatically falls back to recording `prisma:<Model>.<operation>` counts without double-counting when SQL capture is active.

## Prisma 6 / Early 7 (`$on('query')`)

```ts
import { PrismaClient } from '@prisma/client';
import { instrumentPrisma } from '@akshat21shukla/queryguard';

const prisma = instrumentPrisma(
  new PrismaClient({
    log: [{ level: 'query', emit: 'event' }],
  })
);
```

If you pass `{ pool }` to `instrumentPrisma(prisma, { pool })`, QueryGuard captures at the `pg.Pool` layer and skips `$on('query')` registration to guarantee zero double-counting.
