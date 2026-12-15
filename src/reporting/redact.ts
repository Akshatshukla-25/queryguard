import type { IgnoreRule, QueryGuardConfig, QueryKind } from '../config/defaults.js';

export interface FilterCandidate {
  testId: string;
  kind: QueryKind;
  fingerprint: string;
  normalizedPattern: string;
  label: string;
  tables: string[];
}

function matchesPattern(value: string, rule: string): boolean {
  if (value.includes(rule)) return true;
  try {
    const regex = new RegExp(rule, 'i');
    return regex.test(value);
  } catch {
    return false;
  }
}

export function matchesIgnoreRule(candidate: FilterCandidate, rule: IgnoreRule): boolean {
  if (typeof rule === 'string') {
    return (
      matchesPattern(candidate.fingerprint, rule) ||
      matchesPattern(candidate.normalizedPattern, rule) ||
      matchesPattern(candidate.label, rule)
    );
  }

  if (rule.kind && rule.kind !== candidate.kind) return false;
  if (rule.testId && !matchesPattern(candidate.testId, rule.testId)) return false;
  if (rule.fingerprint && rule.fingerprint !== candidate.fingerprint) return false;
  if (rule.table) {
    const targetTable = rule.table.toLowerCase();
    if (!candidate.tables.some((t) => t.toLowerCase() === targetTable)) {
      return false;
    }
  }
  if (rule.pattern) {
    const patternHit =
      matchesPattern(candidate.normalizedPattern, rule.pattern) ||
      matchesPattern(candidate.label, rule.pattern) ||
      matchesPattern(candidate.fingerprint, rule.pattern);
    if (!patternHit) return false;
  }

  return true;
}

export function shouldIgnoreQuery(candidate: FilterCandidate, config: QueryGuardConfig): boolean {
  const excludedTables = new Set(
    [...config.excludeTables, ...config.privacy.excludeTables].map((t) => t.toLowerCase())
  );

  if (candidate.tables.some((t) => excludedTables.has(t.toLowerCase()))) {
    return true;
  }

  const testIgnore = config.tests[candidate.testId]?.ignore ?? [];
  const allRules = [...config.ignore, ...testIgnore];

  return allRules.some((rule) => matchesIgnoreRule(candidate, rule));
}

const SECRET_KEYS_RE =
  /(postgres(?:ql)?:\/\/|redis(?:s)?:\/\/|mysql:\/\/|mongodb(?:\+srv)?:\/\/)[^\s'"]+/gi;

export function redactConnectionStrings(input: string): string {
  return input.replace(SECRET_KEYS_RE, '$1[REDACTED]');
}
