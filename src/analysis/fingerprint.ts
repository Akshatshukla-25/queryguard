import { createHash } from 'node:crypto';
import type { QueryKind } from '../config/defaults.js';
import {
  normalizeRedisCommand,
  normalizeSql,
  type NormalizedRedisResult,
  type NormalizedSqlResult,
} from './normalize.js';

export interface FingerprintResult {
  kind: QueryKind;
  fingerprint: string;
  label: string;
  normalizedPattern: string;
  tables: string[];
  operation: string;
}

function shortHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

function buildSqlLabel(norm: NormalizedSqlResult): string {
  const tableSlug =
    norm.tables.length > 0 ? norm.tables.slice(0, 2).join('+') : 'raw';
  return `${norm.operation}:${tableSlug}`;
}

export function fingerprintSql(rawSql: string): {
  fingerprint: string;
  label: string;
  normalized: NormalizedSqlResult;
} {
  const normalized = normalizeSql(rawSql);
  const hash = shortHash(`sql:${normalized.normalizedSql}`);
  const baseLabel = buildSqlLabel(normalized);
  return {
    fingerprint: `sql:${baseLabel}:${hash}`,
    label: baseLabel,
    normalized,
  };
}

export function fingerprintRedis(
  rawCommand: string,
  args: unknown[] = [],
  mode: 'strict' | 'prefix' = 'strict'
): {
  fingerprint: string;
  label: string;
  normalized: NormalizedRedisResult;
} {
  const normalized = normalizeRedisCommand(rawCommand, args, mode);
  const hash = shortHash(`redis:${normalized.normalizedCommand}`);
  const label = normalized.keyPattern
    ? `redis:${normalized.command}:${normalized.keyPattern}`
    : `redis:${normalized.command}`;
  return {
    fingerprint: `redis:${normalized.command.toLowerCase()}:${hash}`,
    label,
    normalized,
  };
}
