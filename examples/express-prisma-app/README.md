# Express + Prisma 7 + PostgreSQL + Redis Example

Demonstrates QueryGuard catching both SQL N+1 loops (Prisma) and Redis `GET` loops against 1,000 seeded users.

## Setup

```bash
# From repo root:
docker compose up -d --wait
npm run build

# In this directory:
npm install
npx prisma generate
npx prisma db push
npx tsx prisma/seed.ts
```

## Run QueryGuard

```bash
# Capture clean O(1) baseline
npx queryguard baseline

# Verify passing state
npx queryguard test --html

# Trigger N+1 SQL + Redis regressions and inspect failure + HTML report
DEMO_REGRESSION=1 npx queryguard test --html
npx queryguard explain
```
