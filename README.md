# QueryGuard

An open-source project by [Akshat Shukla](https://akshatshukla-25.github.io/).

Local-first, CI-friendly database and Redis performance regression detector for Node.js applications.

QueryGuard records SQL queries (via Prisma `$on('query')`, Prisma 7/8 `$extends`, or `pg.Pool`) and Redis commands (via `ioredis` or `node-redis`) during test execution, normalizes parameters into structural fingerprints, stores a version-control-friendly JSON baseline, and fails CI when a code change introduces a query-count regression or suspicious N+1 loop.

No hosted dashboard, account, monitoring server, or AI API key is required.

---

## Quick Start

### 1. Install

See the [npx queryguard install guide](https://akshatshukla-25.github.io/queryguard/). To try the CLI before adding it to your project, run:

```bash
npx @akshat21shukla/queryguard --help
```

To use `npx queryguard` in your project, install the scoped package first:

```bash
npm install --save-dev @akshat21shukla/queryguard
```

### 2. Initialize config and baseline directory

```bash
npx queryguard init
```

This creates `queryguard.config.json` and `.queryguard/`.

### 3. Wire into Vitest & database clients

In `tests/vitest.setup.ts`:

```ts
import { setupQueryGuardVitest } from '@akshat21shukla/queryguard/vitest';

setupQueryGuardVitest();
```

In your database setup (`src/db.ts`):

```ts
// Prisma 7/8 with @prisma/adapter-pg + pg.Pool
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { createPrismaExtension, instrumentPgPool, instrumentRedis } from '@akshat21shukla/queryguard';
import { PrismaClient } from '../generated/prisma/client.js';

const pool = instrumentPgPool(new Pool({ connectionString: process.env.DATABASE_URL }));
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) }).$extends(createPrismaExtension());
const redis = instrumentRedis(new Redis(process.env.REDIS_URL));
```

For Prisma 6/7 event-based logging without driver adapters:

```ts
import { PrismaClient } from '@prisma/client';
import { instrumentPrisma } from '@akshat21shukla/queryguard';

const prisma = instrumentPrisma(
  new PrismaClient({
    log: [{ level: 'query', emit: 'event' }],
  })
);
```

### 4. Capture baseline and run regression checks

```bash
npx queryguard baseline
npx queryguard test
```

---

## CLI Commands

| Command | Purpose |
| --- | --- |
| `queryguard init` | Generate `queryguard.config.json` and `.queryguard/` |
| `queryguard baseline` | Run tests and record `.queryguard/baseline.json` (aborts if tests fail) |
| `queryguard test` | Run tests and compare counts against baseline (`--json`, `--html`, `--no-fail`, `-v`) |
| `queryguard update` | Refresh baseline after intentional query changes (`--test <filter>` for scoped update) |
| `queryguard report` | Display or export `.queryguard/latest-report.json` (`--format terminal\|json\|html`) |
| `queryguard explain` | Opt-in Gemini explanation (`GEMINI_API_KEY`) or local deterministic summary |

---

## Configuration (`queryguard.config.json`)

```json
{
  "project": "my-express-api",
  "testCommand": "npx vitest run",
  "baselinePath": ".queryguard/baseline.json",
  "reportPath": ".queryguard/latest-report.json",
  "htmlReportPath": ".queryguard/report.html",
  "failOnRegression": true,
  "failOnNewQuery": false,
  "failOnPotentialNPlusOne": true,
  "queryCountThreshold": 20,
  "minAbsoluteIncrease": 2,
  "nPlusOneThreshold": 5,
  "ignore": [],
  "excludeTables": [],
  "tests": {},
  "redis": {
    "enabled": true,
    "keyNormalization": "strict",
    "ignoreCommands": ["PING", "QUIT", "AUTH", "HELLO", "SELECT", "INFO", "CLIENT"]
  },
  "privacy": {
    "redactParams": true,
    "redactSqlLiterals": true,
    "excludeTables": []
  },
  "ai": {
    "enabled": false,
    "model": "gemini-2.5-flash",
    "maxFindings": 10
  }
}
```

---

## Scope Boundary

QueryGuard detects measurable query-count increases, repeated SQL/Redis patterns, potential N+1 loops, and `O(N)` scaling across dataset sizes (`analyzeScalingBehavior`), with execution durations reported as informational data. It does not claim to detect missing indexes, query plan regressions, connection pool exhaustion, or production traffic bottlenecks.

---

## Local Development & Running the Example App

Start PostgreSQL 16 and Redis 7 via Docker Compose:

```bash
docker compose up -d --wait
npm install
npm run typecheck
npm run build
npm test
```

Run the Express + Prisma + PostgreSQL + Redis example app (with 1,000 seeded users):

```bash
cd examples/express-prisma-app
npm install
npx prisma generate
npx prisma db push
npx tsx prisma/seed.ts
npx queryguard test --html
```

Simulate an N+1 regression against the saved baseline:

```bash
DEMO_REGRESSION=1 npx queryguard test --html
```

---

## GitHub Actions

Use the included composite action in `.github/actions/queryguard/action.yml` or see `.github/workflows/ci.yml` for a complete workflow with PostgreSQL 16 and Redis 7 service containers.

## License

MIT
