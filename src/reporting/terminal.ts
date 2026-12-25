import type { QueryComparisonFinding, RegressionReport } from '../analysis/regression.js';
import { redactConnectionStrings } from './redact.js';

export interface TerminalFormatOptions {
  verbose?: boolean;
}

function formatDelta(delta: number, percent: number): string {
  const sign = delta > 0 ? '+' : '';
  const pctSign = percent > 0 ? '+' : '';
  return `${sign}${delta} (${pctSign}${percent}%)`;
}

function getFindingTag(finding: QueryComparisonFinding): string {
  if (finding.isRegression) {
    return finding.possibleNPlusOne ? '[REGRESSION / POSSIBLE N+1]' : '[REGRESSION]';
  }
  if (finding.status === 'new_query') {
    return finding.possibleNPlusOne ? '[NEW PATTERN / POSSIBLE N+1]' : '[NEW PATTERN]';
  }
  if (finding.status === 'improved') return '[IMPROVED]';
  return '[INFO]';
}

function formatFindingLine(finding: QueryComparisonFinding): string[] {
  const lines: string[] = [];
  const tag = getFindingTag(finding);

  lines.push(`  ${tag} ${finding.label} (${finding.kind.toUpperCase()})`);
  lines.push(
    `    Executions: ${finding.baselineCount} -> ${finding.actualCount} [${formatDelta(
      finding.delta,
      finding.percentChange
    )}]`
  );
  lines.push(
    `    Pattern: ${redactConnectionStrings(finding.normalizedPattern)}`
  );
  if (finding.modelOperations.length > 0) {
    lines.push(`    Prisma ops: ${finding.modelOperations.join(', ')}`);
  }
  if (finding.totalDurationMs > 0) {
    lines.push(
      `    Duration (info): total=${finding.totalDurationMs.toFixed(2)}ms avg=${finding.averageDurationMs.toFixed(2)}ms`
    );
  }
  if (finding.recommendation) {
    lines.push(`    Hint: ${finding.recommendation}`);
  }
  return lines;
}

export function formatTerminalReport(
  report: RegressionReport,
  options?: TerminalFormatOptions
): string {
  const lines: string[] = [];
  const statusLabel = report.passed ? 'PASS' : 'FAIL';

  lines.push('');
  lines.push(`QueryGuard Report [${statusLabel}] — ${report.project}`);
  lines.push('='.repeat(60));
  lines.push(
    `Tests evaluated: ${report.summary.testsEvaluated} | Regressions: ${report.summary.totalRegressions} | Potential N+1: ${report.summary.potentialNPlusOneCount}`
  );
  lines.push(
    `Queries: ${report.summary.baselineTotalQueries} (baseline) -> ${report.summary.actualTotalQueries} (actual) | New patterns: ${report.summary.newQueryCount} | Improved: ${report.summary.improvedCount}`
  );

  if (report.regressions.length > 0) {
    lines.push('');
    lines.push('Regressions detected:');
    lines.push('-'.repeat(60));
    for (const test of report.tests.filter((t) => t.hasRegression)) {
      lines.push(`Test: ${test.testId} (${test.baselineTotalQueries} -> ${test.actualTotalQueries} queries)`);
      for (const finding of test.findings.filter((f) => f.isRegression)) {
        lines.push(...formatFindingLine(finding));
      }
    }
  }

  const unflaggedNew = report.newQueries.filter((q) => !q.isRegression);
  if (unflaggedNew.length > 0) {
    lines.push('');
    lines.push('New query patterns observed (informational):');
    lines.push('-'.repeat(60));
    for (const finding of unflaggedNew) {
      lines.push(`Test: ${finding.testId}`);
      lines.push(...formatFindingLine(finding));
    }
  }

  if (options?.verbose) {
    const cleanTests = report.tests.filter((t) => !t.hasRegression && !t.hasNewQuery);
    if (cleanTests.length > 0) {
      lines.push('');
      lines.push('Passing tests:');
      lines.push('-'.repeat(60));
      for (const test of cleanTests) {
        lines.push(
          `  PASS ${test.testId}: ${test.baselineTotalQueries} -> ${test.actualTotalQueries} queries (${test.totalDurationMs.toFixed(2)}ms)`
        );
      }
    }
  }

  if (!report.passed) {
    lines.push('');
    lines.push(`Result: ${report.exitReason ?? 'Regression threshold exceeded.'}`);
    lines.push(
      'Next steps: inspect relation loading / batching, run "npx queryguard explain", or run "npx queryguard update" if intentional.'
    );
  } else {
    lines.push('');
    lines.push('Result: No database or Redis query regressions exceeded configured thresholds.');
  }

  lines.push('');
  return lines.join('\n');
}
