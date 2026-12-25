# QueryGuard Architecture

QueryGuard keeps instrumentation and regression analysis separate from the host application while requiring zero external servers or accounts.

## Pipeline

1. **Capture Layer (`src/capture/`)**
   - `prisma.ts`: Attaches to `prisma.$on('query')` or enriches operations via `createPrismaExtension()` (`$allModels.$allOperations`).
   - `pg-pool.ts`: Wraps `pg.Pool.query` and checked-out `client.query` using an `AsyncLocalStorage` re-entrancy guard (`insidePoolQuery`) so `pool.query()` never double-counts internal client calls.
   - `redis.ts`: Wraps `sendCommand` across both `ioredis` (including pipelines via a per-command tracking Symbol) and `node-redis` (`_self.sendCommand` proxy target).
   - `context.ts` & `vitest.ts`: Attributes captured events to individual tests via `AsyncLocalStorage`, `aroundEach` (Vitest 5+), and `expect.getState().currentTestName`.
   - `spool.ts`: Spools per-worker summaries to `.queryguard/.tmp/<runId>/worker-*.jsonl` with `.done` completion markers so parallel Vitest threads/forks merge accurately after test completion.

2. **Normalization & Fingerprinting (`src/analysis/normalize.ts`, `fingerprint.ts`)**
   - Pure-TypeScript PostgreSQL tokenizer strips comments, preserves double-quoted identifiers verbatim, lowercases unquoted keywords, replaces literals and positional parameters sequentially (`$1`, `$2`, ...), and collapses homogeneous `IN (...)` / `VALUES (...), (...)` lists into `$?`.
   - Redis normalizer uppercases command names and replaces numeric IDs, UUIDs, emails, and long hex tokens in keys (`user:42:posts` -> `GET user:{id}:posts`).

3. **Regression & Scaling Engine (`src/analysis/regression.ts`, `scaling.ts`)**
   - Deterministic policy applies `excludeTables`, `ignore` rules, per-test overrides, `queryCountThreshold` (%), and `minAbsoluteIncrease`.
   - Flags repeated patterns meeting `nPlusOneThreshold` as `possibleNPlusOne` and offers `analyzeScalingBehavior()` for `O(1)` vs `O(N)` scaling verification.

4. **Baseline & Reporting (`src/baseline/`, `src/reporting/`, `src/ai/`)**
   - Atomic JSON baseline writes only when the test suite exits `0` and all worker `.done` markers exist.
   - Terminal, JSON, and self-contained HTML reports.
   - Optional `@google/genai` explainer (`queryguard explain`) operates strictly on redacted normalized patterns and counts.
