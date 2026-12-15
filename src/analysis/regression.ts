import type { BaselineDocument } from '../baseline/schema.js';
import type { CaptureRunData } from '../capture/types.js';
import type { QueryGuardConfig, QueryKind } from '../config/defaults.js';
import { shouldIgnoreQuery } from '../reporting/redact.js';

export type FindingStatus =
  | 'regression'
  | 'new_query'
  | 'removed_query'
  | 'increased_below_threshold'
  | 'improved'
  | 'unchanged';

export interface QueryComparisonFinding {
  testId: string;
  kind: QueryKind;
  fingerprint: string;
  label: string;
  normalizedPattern: string;
  tables: string[];
  modelOperations: string[];
  baselineCount: number;
  actualCount: number;
  delta: number;
  percentChange: number;
  status: FindingStatus;
  isRegression: boolean;
  possibleNPlusOne: boolean;
  totalDurationMs: number;
  averageDurationMs: number;
  recommendation?: string;
}

export interface TestComparisonResult {
  testId: string;
  noisy: boolean;
  hasRegression: boolean;
  hasNewQuery: boolean;
  baselineTotalQueries: number;
  actualTotalQueries: number;
  totalDurationMs: number;
  findings: QueryComparisonFinding[];
}

export interface RegressionReport {
  version: 1;
  project: string;
  generatedAt: string;
  passed: boolean;
  exitReason?: string;
  summary: {
    testsEvaluated: number;
    testsWithRegressions: number;
    totalRegressions: number;
    potentialNPlusOneCount: number;
    newQueryCount: number;
    removedQueryCount: number;
    improvedCount: number;
    baselineTotalQueries: number;
    actualTotalQueries: number;
  };
  tests: TestComparisonResult[];
  regressions: QueryComparisonFinding[];
  newQueries: QueryComparisonFinding[];
}

export interface RegressionPolicyResult {
  isRegression: boolean;
  percentIncrease: number;
  delta: number;
}

export function evaluateCountIncrease(
  baselineCount: number,
  actualCount: number,
  thresholdPercent: number,
  minAbsoluteIncrease = 1
): RegressionPolicyResult {
  const delta = actualCount - baselineCount;
  if (delta <= 0) {
    return {
      isRegression: false,
      percentIncrease: baselineCount === 0 ? 0 : (delta / baselineCount) * 100,
      delta,
    };
  }

  const percentIncrease =
    baselineCount === 0 ? 100 : (delta / baselineCount) * 100;

  const isRegression =
    delta >= minAbsoluteIncrease && percentIncrease >= thresholdPercent;

  return {
    isRegression,
    percentIncrease: Number(percentIncrease.toFixed(2)),
    delta,
  };
}

function buildRecommendation(kind: QueryKind, possibleNPlusOne: boolean): string | undefined {
  if (!possibleNPlusOne) return undefined;
  if (kind === 'redis') {
    return 'Possible Redis N+1 loop. Batch lookups with MGET/pipeline or cache aggregate payloads.';
  }
  return 'Possible SQL N+1 pattern. Review Prisma relation loading (include/select) or batch with WHERE ... IN (...).';
}

export function analyzeRegressions(
  baseline: BaselineDocument,
  capture: CaptureRunData,
  config: QueryGuardConfig
): RegressionReport {
  const allTestIds = Array.from(
    new Set([...Object.keys(baseline.tests), ...Object.keys(capture.tests)])
  ).sort();

  const tests: TestComparisonResult[] = [];
  const regressions: QueryComparisonFinding[] = [];
  const newQueries: QueryComparisonFinding[] = [];

  let totalRegressions = 0;
  let potentialNPlusOneCount = 0;
  let newQueryCount = 0;
  let removedQueryCount = 0;
  let improvedCount = 0;
  let baselineTotalQueries = 0;
  let actualTotalQueries = 0;

  for (const testId of allTestIds) {
    const baseTest = baseline.tests[testId];
    const currTest = capture.tests[testId];
    const override = config.tests[testId];

    const thresholdPercent = override?.queryCountThreshold ?? config.queryCountThreshold;
    const minAbsIncrease = override?.minAbsoluteIncrease ?? config.minAbsoluteIncrease;
    const failOnNewQuery = override?.failOnNewQuery ?? config.failOnNewQuery;
    const noisy = override?.noisy ?? false;

    const baseMap = new Map(
      (baseTest?.queries ?? [])
        .filter((q) =>
          !shouldIgnoreQuery(
            {
              testId,
              kind: q.kind,
              fingerprint: q.fingerprint,
              normalizedPattern: q.normalizedPattern,
              label: q.label,
              tables: q.tables,
            },
            config
          )
        )
        .map((q) => [q.fingerprint, q])
    );

    const currMap = new Map(
      (currTest?.queries ?? [])
        .filter((q) =>
          !shouldIgnoreQuery(
            {
              testId,
              kind: q.kind,
              fingerprint: q.fingerprint,
              normalizedPattern: q.normalizedPattern,
              label: q.label,
              tables: q.tables,
            },
            config
          )
        )
        .map((q) => [q.fingerprint, q])
    );

    const allFingerprints = Array.from(new Set([...baseMap.keys(), ...currMap.keys()])).sort();
    const findings: QueryComparisonFinding[] = [];
    let testHasRegression = false;
    let testHasNewQuery = false;
    let testBaseTotal = 0;
    let testCurrTotal = 0;

    for (const fp of allFingerprints) {
      const baseEntry = baseMap.get(fp);
      const currEntry = currMap.get(fp);
      const baseCount = baseEntry?.count ?? 0;
      const currCount = currEntry?.count ?? 0;

      testBaseTotal += baseCount;
      testCurrTotal += currCount;

      const kind = currEntry?.kind ?? baseEntry?.kind ?? 'sql';
      const label = currEntry?.label ?? baseEntry?.label ?? fp;
      const normalizedPattern =
        currEntry?.normalizedPattern ?? baseEntry?.normalizedPattern ?? fp;
      const tables = currEntry?.tables ?? baseEntry?.tables ?? [];
      const modelOperations = currEntry?.modelOperations ?? [];
      const totalDurationMs = currEntry?.totalDurationMs ?? 0;
      const averageDurationMs = currEntry?.averageDurationMs ?? 0;

      if (!baseEntry && currEntry) {
        const possibleNPlusOne = currCount >= config.nPlusOneThreshold;
        const isRegression =
          !noisy &&
          ((failOnNewQuery && currCount >= minAbsIncrease) ||
            (config.failOnPotentialNPlusOne && possibleNPlusOne));

        newQueryCount++;
        testHasNewQuery = true;
        if (isRegression) {
          testHasRegression = true;
          totalRegressions++;
          if (possibleNPlusOne) potentialNPlusOneCount++;
        }

        const finding: QueryComparisonFinding = {
          testId,
          kind,
          fingerprint: fp,
          label,
          normalizedPattern,
          tables,
          modelOperations,
          baselineCount: 0,
          actualCount: currCount,
          delta: currCount,
          percentChange: 100,
          status: isRegression ? 'regression' : 'new_query',
          isRegression,
          possibleNPlusOne,
          totalDurationMs,
          averageDurationMs,
          recommendation: buildRecommendation(kind, possibleNPlusOne),
        };
        findings.push(finding);
        newQueries.push(finding);
        if (isRegression) regressions.push(finding);
        continue;
      }

      if (baseEntry && !currEntry) {
        removedQueryCount++;
        findings.push({
          testId,
          kind,
          fingerprint: fp,
          label,
          normalizedPattern,
          tables,
          modelOperations,
          baselineCount: baseCount,
          actualCount: 0,
          delta: -baseCount,
          percentChange: -100,
          status: 'removed_query',
          isRegression: false,
          possibleNPlusOne: false,
          totalDurationMs: 0,
          averageDurationMs: 0,
        });
        continue;
      }

      const policy = evaluateCountIncrease(
        baseCount,
        currCount,
        thresholdPercent,
        minAbsIncrease
      );

      let status: FindingStatus = 'unchanged';
      let isRegression = false;
      let possibleNPlusOne = false;

      if (policy.delta > 0) {
        if (!noisy && policy.isRegression) {
          status = 'regression';
          isRegression = true;
          possibleNPlusOne = currCount >= config.nPlusOneThreshold;
          testHasRegression = true;
          totalRegressions++;
          if (possibleNPlusOne) potentialNPlusOneCount++;
        } else {
          status = 'increased_below_threshold';
          possibleNPlusOne = !noisy && currCount >= config.nPlusOneThreshold && policy.delta >= minAbsIncrease;
        }
      } else if (policy.delta < 0) {
        status = 'improved';
        improvedCount++;
      }

      const finding: QueryComparisonFinding = {
        testId,
        kind,
        fingerprint: fp,
        label,
        normalizedPattern,
        tables,
        modelOperations,
        baselineCount: baseCount,
        actualCount: currCount,
        delta: policy.delta,
        percentChange: policy.percentIncrease,
        status,
        isRegression,
        possibleNPlusOne,
        totalDurationMs,
        averageDurationMs,
        recommendation: buildRecommendation(kind, possibleNPlusOne),
      };

      findings.push(finding);
      if (isRegression) {
        regressions.push(finding);
      }
    }

    baselineTotalQueries += testBaseTotal;
    actualTotalQueries += testCurrTotal;

    tests.push({
      testId,
      noisy,
      hasRegression: testHasRegression,
      hasNewQuery: testHasNewQuery,
      baselineTotalQueries: testBaseTotal,
      actualTotalQueries: testCurrTotal,
      totalDurationMs: currTest?.totalDurationMs ?? 0,
      findings,
    });
  }

  const testsWithRegressions = tests.filter((t) => t.hasRegression).length;
  const passed = !config.failOnRegression || totalRegressions === 0;

  return {
    version: 1,
    project: config.project,
    generatedAt: new Date().toISOString(),
    passed,
    exitReason: passed
      ? undefined
      : `${totalRegressions} regression(s) across ${testsWithRegressions} test(s) exceeded thresholds.`,
    summary: {
      testsEvaluated: tests.length,
      testsWithRegressions,
      totalRegressions,
      potentialNPlusOneCount,
      newQueryCount,
      removedQueryCount,
      improvedCount,
      baselineTotalQueries,
      actualTotalQueries,
    },
    tests,
    regressions,
    newQueries,
  };
}
