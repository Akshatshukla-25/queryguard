import { performance } from 'node:perf_hooks';
import { defaultCollector, type QueryCollector } from './collector.js';
import type { RedisClientLike } from './types.js';

const REDIS_INSTRUMENTED = Symbol.for('queryguard.redisInstrumented');
const REDIS_CMD_TRACKED = Symbol.for('queryguard.redisCommandTracked');

interface IoredisCommandLike {
  name: string;
  args?: unknown[];
  promise?: Promise<unknown>;
  [REDIS_CMD_TRACKED]?: boolean;
}

function isIoredisCommandObject(value: unknown): value is IoredisCommandLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'name' in value &&
    typeof (value as { name?: unknown }).name === 'string'
  );
}

export function instrumentRedis<T extends RedisClientLike>(
  client: T,
  collector: QueryCollector = defaultCollector
): T {
  const flagged = client as T & { [REDIS_INSTRUMENTED]?: boolean; _self?: RedisClientLike };
  if (flagged[REDIS_INSTRUMENTED]) return client;

  const target = (flagged._self ?? client) as RedisClientLike & {
    [REDIS_INSTRUMENTED]?: boolean;
  };
  if (target[REDIS_INSTRUMENTED]) {
    flagged[REDIS_INSTRUMENTED] = true;
    return client;
  }

  if (typeof target.sendCommand === 'function') {
    const originalSendCommand = target.sendCommand;

    target.sendCommand = function wrappedSendCommand(...args: unknown[]): unknown {
      const first = args[0];

      // Case 1: ioredis -> sendCommand(Command, stream?)
      if (isIoredisCommandObject(first)) {
        if (first[REDIS_CMD_TRACKED]) {
          return originalSendCommand.apply(this, args);
        }
        first[REDIS_CMD_TRACKED] = true;
        const start = performance.now();
        const cmdName = first.name;
        const cmdArgs = Array.isArray(first.args) ? first.args : [];
        const result = originalSendCommand.apply(this, args);

        const record = () => {
          collector.captureRedis({
            command: cmdName,
            args: cmdArgs,
            durationMs: performance.now() - start,
            source: 'ioredis',
          });
        };

        const promise =
          result && typeof result === 'object' && 'then' in result
            ? (result as Promise<unknown>)
            : first.promise;

        if (promise && typeof promise.then === 'function') {
          promise.then(record, record);
        } else {
          record();
        }
        return result;
      }

      // Case 2: node-redis (@redis/client) -> sendCommand(args: RedisArgument[], options?)
      if (Array.isArray(first) && first.length > 0) {
        const start = performance.now();
        const cmdName = String(first[0]);
        const cmdArgs = first.slice(1);
        const result = originalSendCommand.apply(this, args);

        const record = () => {
          collector.captureRedis({
            command: cmdName,
            args: cmdArgs,
            durationMs: performance.now() - start,
            source: 'node-redis',
          });
        };

        if (
          result &&
          typeof result === 'object' &&
          'then' in result &&
          typeof (result as Promise<unknown>).then === 'function'
        ) {
          return (result as Promise<unknown>).then(
            (val) => {
              record();
              return val;
            },
            (err) => {
              record();
              throw err;
            }
          );
        }

        record();
        return result;
      }

      return originalSendCommand.apply(this, args);
    };
  } else if (typeof target.call === 'function') {
    // Fallback for lightweight custom/mock Redis clients exposing only .call(cmd, ...args)
    const originalCall = target.call;
    target.call = function wrappedCall(command: unknown, ...rest: unknown[]): unknown {
      const start = performance.now();
      const cmdName = String(command ?? '');
      const result = originalCall.apply(this, [command, ...rest]);
      const record = () => {
        if (cmdName) {
          collector.captureRedis({
            command: cmdName,
            args: rest,
            durationMs: performance.now() - start,
            source: 'manual',
          });
        }
      };

      if (
        result &&
        typeof result === 'object' &&
        'then' in result &&
        typeof (result as Promise<unknown>).then === 'function'
      ) {
        return (result as Promise<unknown>).then(
          (val) => {
            record();
            return val;
          },
          (err) => {
            record();
            throw err;
          }
        );
      }

      record();
      return result;
    };
  }

  target[REDIS_INSTRUMENTED] = true;
  flagged[REDIS_INSTRUMENTED] = true;
  return client;
}
