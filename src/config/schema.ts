import {
  DEFAULT_CONFIG,
  type IgnoreRule,
  type QueryGuardConfig,
  type TestThresholdOverride,
} from './defaults.js';

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNonNegativeNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new ConfigValidationError(`"${field}" must be a non-negative number.`);
  }
  return value;
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigValidationError(`"${field}" must be a non-empty string.`);
  }
  return value.trim();
}

function validateIgnoreRules(value: unknown, field: string): IgnoreRule[] {
  if (!Array.isArray(value)) {
    throw new ConfigValidationError(`"${field}" must be an array.`);
  }

  return value.map((item, idx) => {
    if (typeof item === 'string') {
      if (item.trim().length === 0) {
        throw new ConfigValidationError(`"${field}[${idx}]" cannot be empty.`);
      }
      return item;
    }

    if (!isPlainObject(item)) {
      throw new ConfigValidationError(`"${field}[${idx}]" must be a string or object.`);
    }

    if (
      item.pattern === undefined &&
      item.fingerprint === undefined &&
      item.table === undefined &&
      item.kind === undefined &&
      item.testId === undefined
    ) {
      throw new ConfigValidationError(
        `"${field}[${idx}]" must specify at least one of pattern, fingerprint, table, kind, or testId.`
      );
    }

    if (item.kind !== undefined && item.kind !== 'sql' && item.kind !== 'redis') {
      throw new ConfigValidationError(`"${field}[${idx}].kind" must be "sql" or "redis".`);
    }

    return {
      pattern: typeof item.pattern === 'string' ? item.pattern : undefined,
      fingerprint: typeof item.fingerprint === 'string' ? item.fingerprint : undefined,
      table: typeof item.table === 'string' ? item.table : undefined,
      kind: item.kind,
      testId: typeof item.testId === 'string' ? item.testId : undefined,
      reason: typeof item.reason === 'string' ? item.reason : undefined,
    };
  });
}

function validateStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ConfigValidationError(`"${field}" must be an array of strings.`);
  }
  return value;
}

function validateTestOverrides(value: unknown): Record<string, TestThresholdOverride> {
  if (!isPlainObject(value)) {
    throw new ConfigValidationError('"tests" must be an object keyed by testId.');
  }

  const out: Record<string, TestThresholdOverride> = {};
  for (const [testId, raw] of Object.entries(value)) {
    if (!isPlainObject(raw)) {
      throw new ConfigValidationError(`"tests.${testId}" must be an object.`);
    }
    const override: TestThresholdOverride = {};
    if (raw.queryCountThreshold !== undefined) {
      override.queryCountThreshold = assertNonNegativeNumber(
        raw.queryCountThreshold,
        `tests.${testId}.queryCountThreshold`
      );
    }
    if (raw.minAbsoluteIncrease !== undefined) {
      override.minAbsoluteIncrease = assertNonNegativeNumber(
        raw.minAbsoluteIncrease,
        `tests.${testId}.minAbsoluteIncrease`
      );
    }
    if (raw.failOnNewQuery !== undefined) {
      if (typeof raw.failOnNewQuery !== 'boolean') {
        throw new ConfigValidationError(`"tests.${testId}.failOnNewQuery" must be a boolean.`);
      }
      override.failOnNewQuery = raw.failOnNewQuery;
    }
    if (raw.noisy !== undefined) {
      if (typeof raw.noisy !== 'boolean') {
        throw new ConfigValidationError(`"tests.${testId}.noisy" must be a boolean.`);
      }
      override.noisy = raw.noisy;
    }
    if (raw.ignore !== undefined) {
      override.ignore = validateIgnoreRules(raw.ignore, `tests.${testId}.ignore`);
    }
    out[testId] = override;
  }

  return out;
}

export function validateConfig(raw: unknown, projectFallback?: string): QueryGuardConfig {
  if (!isPlainObject(raw)) {
    throw new ConfigValidationError('Configuration must be a JSON object.');
  }

  const base: QueryGuardConfig = {
    ...DEFAULT_CONFIG,
    project: projectFallback ?? DEFAULT_CONFIG.project,
    redis: { ...DEFAULT_CONFIG.redis, ignoreCommands: [...DEFAULT_CONFIG.redis.ignoreCommands] },
    privacy: { ...DEFAULT_CONFIG.privacy, excludeTables: [...DEFAULT_CONFIG.privacy.excludeTables] },
    ai: { ...DEFAULT_CONFIG.ai },
    ignore: [],
    excludeTables: [],
    tests: {},
  };

  if (raw.project !== undefined) {
    base.project = assertNonEmptyString(raw.project, 'project');
  }
  if (raw.testCommand !== undefined) {
    base.testCommand = assertNonEmptyString(raw.testCommand, 'testCommand');
  }
  if (raw.baselinePath !== undefined) {
    base.baselinePath = assertNonEmptyString(raw.baselinePath, 'baselinePath');
  }
  if (raw.reportPath !== undefined) {
    base.reportPath = assertNonEmptyString(raw.reportPath, 'reportPath');
  }
  if (raw.htmlReportPath !== undefined) {
    base.htmlReportPath = assertNonEmptyString(raw.htmlReportPath, 'htmlReportPath');
  }
  if (raw.failOnRegression !== undefined) {
    if (typeof raw.failOnRegression !== 'boolean') {
      throw new ConfigValidationError('"failOnRegression" must be a boolean.');
    }
    base.failOnRegression = raw.failOnRegression;
  }
  if (raw.failOnNewQuery !== undefined) {
    if (typeof raw.failOnNewQuery !== 'boolean') {
      throw new ConfigValidationError('"failOnNewQuery" must be a boolean.');
    }
    base.failOnNewQuery = raw.failOnNewQuery;
  }
  if (raw.failOnPotentialNPlusOne !== undefined) {
    if (typeof raw.failOnPotentialNPlusOne !== 'boolean') {
      throw new ConfigValidationError('"failOnPotentialNPlusOne" must be a boolean.');
    }
    base.failOnPotentialNPlusOne = raw.failOnPotentialNPlusOne;
  }
  if (raw.queryCountThreshold !== undefined) {
    base.queryCountThreshold = assertNonNegativeNumber(raw.queryCountThreshold, 'queryCountThreshold');
  }
  if (raw.minAbsoluteIncrease !== undefined) {
    base.minAbsoluteIncrease = assertNonNegativeNumber(raw.minAbsoluteIncrease, 'minAbsoluteIncrease');
  }
  if (raw.nPlusOneThreshold !== undefined) {
    base.nPlusOneThreshold = Math.max(
      2,
      assertNonNegativeNumber(raw.nPlusOneThreshold, 'nPlusOneThreshold')
    );
  }
  if (raw.ignore !== undefined) {
    base.ignore = validateIgnoreRules(raw.ignore, 'ignore');
  }
  if (raw.excludeTables !== undefined) {
    base.excludeTables = validateStringArray(raw.excludeTables, 'excludeTables');
  }
  if (raw.tests !== undefined) {
    base.tests = validateTestOverrides(raw.tests);
  }

  if (raw.redis !== undefined) {
    if (!isPlainObject(raw.redis)) {
      throw new ConfigValidationError('"redis" must be an object.');
    }
    if (raw.redis.enabled !== undefined) {
      if (typeof raw.redis.enabled !== 'boolean') {
        throw new ConfigValidationError('"redis.enabled" must be a boolean.');
      }
      base.redis.enabled = raw.redis.enabled;
    }
    if (raw.redis.keyNormalization !== undefined) {
      if (raw.redis.keyNormalization !== 'strict' && raw.redis.keyNormalization !== 'prefix') {
        throw new ConfigValidationError('"redis.keyNormalization" must be "strict" or "prefix".');
      }
      base.redis.keyNormalization = raw.redis.keyNormalization;
    }
    if (raw.redis.ignoreCommands !== undefined) {
      base.redis.ignoreCommands = validateStringArray(raw.redis.ignoreCommands, 'redis.ignoreCommands').map(
        (c) => c.toUpperCase()
      );
    }
  }

  if (raw.privacy !== undefined) {
    if (!isPlainObject(raw.privacy)) {
      throw new ConfigValidationError('"privacy" must be an object.');
    }
    if (raw.privacy.redactParams !== undefined) {
      if (typeof raw.privacy.redactParams !== 'boolean') {
        throw new ConfigValidationError('"privacy.redactParams" must be a boolean.');
      }
      base.privacy.redactParams = raw.privacy.redactParams;
    }
    if (raw.privacy.redactSqlLiterals !== undefined) {
      if (typeof raw.privacy.redactSqlLiterals !== 'boolean') {
        throw new ConfigValidationError('"privacy.redactSqlLiterals" must be a boolean.');
      }
      base.privacy.redactSqlLiterals = raw.privacy.redactSqlLiterals;
    }
    if (raw.privacy.excludeTables !== undefined) {
      base.privacy.excludeTables = validateStringArray(raw.privacy.excludeTables, 'privacy.excludeTables');
    }
  }

  // Merge top-level excludeTables and privacy.excludeTables uniformly
  const mergedTables = Array.from(
    new Set([...base.excludeTables, ...base.privacy.excludeTables].map((t) => t.toLowerCase()))
  );
  base.excludeTables = mergedTables;
  base.privacy.excludeTables = mergedTables;

  if (raw.ai !== undefined) {
    if (!isPlainObject(raw.ai)) {
      throw new ConfigValidationError('"ai" must be an object.');
    }
    if (raw.ai.enabled !== undefined) {
      if (typeof raw.ai.enabled !== 'boolean') {
        throw new ConfigValidationError('"ai.enabled" must be a boolean.');
      }
      base.ai.enabled = raw.ai.enabled;
    }
    if (raw.ai.model !== undefined) {
      base.ai.model = assertNonEmptyString(raw.ai.model, 'ai.model');
    }
    if (raw.ai.maxFindings !== undefined) {
      base.ai.maxFindings = Math.max(1, assertNonNegativeNumber(raw.ai.maxFindings, 'ai.maxFindings'));
    }
  }

  return base;
}
