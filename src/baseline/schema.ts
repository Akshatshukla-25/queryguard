import type { QueryKind } from '../config/defaults.js';

export interface BaselineQueryEntry {
  fingerprint: string;
  kind: QueryKind;
  label: string;
  normalizedPattern: string;
  tables: string[];
  operation: string;
  count: number;
}

export interface BaselineTestEntry {
  totalQueries: number;
  queries: BaselineQueryEntry[];
}

export interface BaselineDocument {
  version: 1;
  project: string;
  updatedAt: string;
  tests: Record<string, BaselineTestEntry>;
}

export class BaselineNotFoundError extends Error {
  constructor(path: string) {
    super(
      `QueryGuard baseline not found at "${path}". Run "npx queryguard baseline" on a passing test suite first.`
    );
    this.name = 'BaselineNotFoundError';
  }
}

export class BaselineValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BaselineValidationError';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateBaselineDocument(raw: unknown): BaselineDocument {
  if (!isPlainObject(raw)) {
    throw new BaselineValidationError('Baseline file must contain a JSON object.');
  }
  if (raw.version !== 1) {
    throw new BaselineValidationError(`Unsupported baseline version: ${String(raw.version)}. Expected 1.`);
  }
  if (typeof raw.project !== 'string' || raw.project.trim().length === 0) {
    throw new BaselineValidationError('Baseline "project" must be a non-empty string.');
  }
  if (!isPlainObject(raw.tests)) {
    throw new BaselineValidationError('Baseline "tests" must be an object.');
  }

  const tests: Record<string, BaselineTestEntry> = {};
  for (const [testId, rawTest] of Object.entries(raw.tests)) {
    if (!isPlainObject(rawTest) || !Array.isArray(rawTest.queries)) {
      throw new BaselineValidationError(`Baseline entry for test "${testId}" must contain a "queries" array.`);
    }

    const queries: BaselineQueryEntry[] = rawTest.queries.map((q, idx) => {
      if (!isPlainObject(q)) {
        throw new BaselineValidationError(`Invalid query entry at "${testId}.queries[${idx}]".`);
      }
      if (typeof q.fingerprint !== 'string' || q.fingerprint.length === 0) {
        throw new BaselineValidationError(`Missing fingerprint at "${testId}.queries[${idx}]".`);
      }
      if (typeof q.count !== 'number' || q.count < 0 || !Number.isFinite(q.count)) {
        throw new BaselineValidationError(`Invalid count at "${testId}.queries[${idx}]".`);
      }

      const kind: QueryKind = q.kind === 'redis' ? 'redis' : 'sql';
      return {
        fingerprint: q.fingerprint,
        kind,
        label: typeof q.label === 'string' ? q.label : q.fingerprint,
        normalizedPattern:
          typeof q.normalizedPattern === 'string' ? q.normalizedPattern : q.fingerprint,
        tables: Array.isArray(q.tables) ? q.tables.filter((t): t is string => typeof t === 'string') : [],
        operation: typeof q.operation === 'string' ? q.operation : 'unknown',
        count: q.count,
      };
    });

    const computedTotal = queries.reduce((sum, item) => sum + item.count, 0);
    tests[testId] = {
      totalQueries: typeof rawTest.totalQueries === 'number' ? rawTest.totalQueries : computedTotal,
      queries,
    };
  }

  return {
    version: 1,
    project: raw.project,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    tests,
  };
}
