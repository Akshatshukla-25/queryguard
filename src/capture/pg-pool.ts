import { performance } from 'node:perf_hooks';
import { defaultCollector, type QueryCollector } from './collector.js';
import { getActiveContext, withExecutionScopeSync } from './context.js';
import type { PgClientLike, PgPoolLike } from './types.js';

const PG_INSTRUMENTED = Symbol.for('queryguard.pgInstrumented');

function extractQueryDetails(args: unknown[]): {
  sql: string | null;
  params: unknown;
  callbackIndex: number;
} {
  const first = args[0];
  let sql: string | null = null;
  let params: unknown;

  if (typeof first === 'string') {
    sql = first;
    if (Array.isArray(args[1])) {
      params = args[1];
    }
  } else if (first && typeof first === 'object' && 'text' in first) {
    const cfg = first as { text?: unknown; values?: unknown };
    if (typeof cfg.text === 'string') {
      sql = cfg.text;
    }
    if (Array.isArray(cfg.values)) {
      params = cfg.values;
    }
  }

  let callbackIndex = -1;
  for (let i = args.length - 1; i >= 0; i--) {
    if (typeof args[i] === 'function') {
      callbackIndex = i;
      break;
    }
  }

  return { sql, params, callbackIndex };
}

function wrapQueryMethod<T extends PgClientLike>(
  target: T,
  collector: QueryCollector,
  isPoolLevel: boolean
): void {
  const originalQuery = target.query;
  if (typeof originalQuery !== 'function') return;

  target.query = function wrappedQuery(...args: unknown[]): unknown {
    const { sql, params, callbackIndex } = extractQueryDetails(args);
    const activeCtx = getActiveContext();
    const shouldRecord = Boolean(sql) && (isPoolLevel || !activeCtx?.insidePoolQuery);
    const start = performance.now();

    let recorded = false;
    const recordOnce = () => {
      if (recorded || !shouldRecord || !sql) return;
      recorded = true;
      collector.captureSql({
        query: sql,
        params,
        durationMs: performance.now() - start,
        source: 'pg-pool',
      });
    };

    const invokeOriginal = (): unknown => {
      if (callbackIndex >= 0) {
        const origCb = args[callbackIndex] as (...cbArgs: unknown[]) => unknown;
        const patchedArgs = [...args];
        patchedArgs[callbackIndex] = function wrappedCallback(...cbArgs: unknown[]) {
          recordOnce();
          return origCb.apply(this, cbArgs);
        };
        return originalQuery.apply(target, patchedArgs);
      }

      const result = originalQuery.apply(target, args);
      if (
        result &&
        typeof result === 'object' &&
        'then' in result &&
        typeof (result as Promise<unknown>).then === 'function'
      ) {
        return (result as Promise<unknown>).then(
          (val) => {
            recordOnce();
            return val;
          },
          (err) => {
            recordOnce();
            throw err;
          }
        );
      }

      recordOnce();
      return result;
    };

    if (isPoolLevel) {
      return withExecutionScopeSync({ insidePoolQuery: true }, invokeOriginal);
    }
    return invokeOriginal();
  };
}

export function instrumentPgClient<T extends PgClientLike>(
  client: T,
  collector: QueryCollector = defaultCollector
): T {
  const flagged = client as T & { [PG_INSTRUMENTED]?: boolean };
  if (flagged[PG_INSTRUMENTED]) return client;

  wrapQueryMethod(client, collector, false);
  flagged[PG_INSTRUMENTED] = true;
  return client;
}

export function instrumentPgPool<T extends PgPoolLike>(
  pool: T,
  collector: QueryCollector = defaultCollector
): T {
  const flagged = pool as T & { [PG_INSTRUMENTED]?: boolean };
  if (flagged[PG_INSTRUMENTED]) return pool;

  wrapQueryMethod(pool, collector, true);

  if (typeof pool.connect === 'function') {
    const originalConnect = pool.connect;
    pool.connect = function wrappedConnect(...args: unknown[]): unknown {
      const cbIndex = args.findIndex((a) => typeof a === 'function');
      if (cbIndex >= 0) {
        const origCb = args[cbIndex] as (err: unknown, client?: PgClientLike, done?: unknown) => void;
        const patchedArgs = [...args];
        patchedArgs[cbIndex] = function (err: unknown, client?: PgClientLike, done?: unknown) {
          if (client) {
            instrumentPgClient(client, collector);
          }
          return origCb.call(this, err, client, done);
        };
        return originalConnect.apply(pool, patchedArgs);
      }

      const res = originalConnect.apply(pool, args);
      if (
        res &&
        typeof res === 'object' &&
        'then' in res &&
        typeof (res as Promise<PgClientLike>).then === 'function'
      ) {
        return (res as Promise<PgClientLike>).then((client) => {
          if (client) {
            instrumentPgClient(client, collector);
          }
          return client;
        });
      }
      return res;
    };
  }

  flagged[PG_INSTRUMENTED] = true;
  return pool;
}
