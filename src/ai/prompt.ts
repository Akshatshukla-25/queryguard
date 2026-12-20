import type { QueryComparisonFinding } from '../analysis/regression.js';
import { redactConnectionStrings } from '../reporting/redact.js';

export interface RedactedFindingForAi {
  testId: string;
  kind: 'sql' | 'redis';
  label: string;
  normalizedPattern: string;
  expectedExecutions: number;
  actualExecutions: number;
  delta: number;
  percentChange: number;
  possibleNPlusOne: boolean;
  modelOperations: string[];
}

export function sanitizeFindingForAi(finding: QueryComparisonFinding): RedactedFindingForAi {
  return {
    testId: finding.testId,
    kind: finding.kind,
    label: finding.label,
    normalizedPattern: redactConnectionStrings(finding.normalizedPattern),
    expectedExecutions: finding.baselineCount,
    actualExecutions: finding.actualCount,
    delta: finding.delta,
    percentChange: finding.percentChange,
    possibleNPlusOne: finding.possibleNPlusOne,
    modelOperations: finding.modelOperations,
  };
}

export function buildExplainPrompt(findings: QueryComparisonFinding[]): string {
  const sanitized = findings.map(sanitizeFindingForAi);
  const blocks = sanitized.map((f, idx) => {
    const ops = f.modelOperations.length > 0 ? `\nPrisma operations: ${f.modelOperations.join(', ')}` : '';
    return [
      `Finding #${idx + 1}:`,
      `Test: ${f.testId}`,
      `Engine: ${f.kind.toUpperCase()}`,
      `Query pattern: ${f.normalizedPattern}`,
      `Expected executions: ${f.expectedExecutions}`,
      `Actual executions: ${f.actualExecutions} (+${f.delta}, +${f.percentChange}%)`,
      `Suspected N+1: ${f.possibleNPlusOne ? 'yes' : 'no'}${ops}`,
    ].join('\n');
  });

  return [
    'Analyze the deterministic query-count regression findings below.',
    'Do not invent table names, stack traces, or row data not present below.',
    'Do not decide whether CI should pass or fail.',
    'For each finding, briefly explain why the count increased and suggest concrete Prisma/SQL or Redis fixes (e.g., include/select, WHERE ... IN, Redis MGET/pipeline) while reminding the developer to verify the generated query shape.',
    '',
    blocks.join('\n\n'),
  ].join('\n');
}
