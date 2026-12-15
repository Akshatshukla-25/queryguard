import type { AggregatedQueryStat, CaptureRunData } from '../capture/types.js';

export interface GroupedPatternSummary {
  fingerprint: string;
  kind: 'sql' | 'redis';
  label: string;
  normalizedPattern: string;
  totalExecutions: number;
  testsAffected: string[];
  totalDurationMs: number;
  averageDurationMs: number;
}

export function groupPatternsAcrossTests(capture: CaptureRunData): GroupedPatternSummary[] {
  const byFingerprint = new Map<string, GroupedPatternSummary>();

  for (const [testId, summary] of Object.entries(capture.tests)) {
    for (const q of summary.queries) {
      const existing = byFingerprint.get(q.fingerprint);
      if (!existing) {
        byFingerprint.set(q.fingerprint, {
          fingerprint: q.fingerprint,
          kind: q.kind,
          label: q.label,
          normalizedPattern: q.normalizedPattern,
          totalExecutions: q.count,
          testsAffected: [testId],
          totalDurationMs: q.totalDurationMs,
          averageDurationMs: q.averageDurationMs,
        });
        continue;
      }

      existing.totalExecutions += q.count;
      if (!existing.testsAffected.includes(testId)) {
        existing.testsAffected.push(testId);
      }
      existing.totalDurationMs += q.totalDurationMs;
      existing.averageDurationMs = existing.totalDurationMs / existing.totalExecutions;
    }
  }

  return Array.from(byFingerprint.values())
    .map((item) => ({
      ...item,
      totalDurationMs: Number(item.totalDurationMs.toFixed(3)),
      averageDurationMs: Number(item.averageDurationMs.toFixed(3)),
      testsAffected: [...item.testsAffected].sort(),
    }))
    .sort((a, b) => b.totalExecutions - a.totalExecutions);
}

export function sortTestQueries(queries: AggregatedQueryStat[]): AggregatedQueryStat[] {
  return [...queries].sort((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint));
}
