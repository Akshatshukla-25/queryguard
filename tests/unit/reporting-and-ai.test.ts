import { describe, expect, it } from 'vitest';
import { explainReportFindings } from '../../src/ai/explain.js';
import { buildExplainPrompt } from '../../src/ai/prompt.js';
import type { RegressionReport } from '../../src/analysis/regression.js';
import { renderHtmlReport } from '../../src/reporting/html.js';
import { redactConnectionStrings } from '../../src/reporting/redact.js';

function makeSampleReport(): RegressionReport {
  return {
    version: 1,
    project: 'demo-app',
    generatedAt: '2026-12-12T10:00:00.000Z',
    passed: false,
    exitReason: '1 regression(s) across 1 test(s) exceeded thresholds.',
    summary: {
      testsEvaluated: 1,
      testsWithRegressions: 1,
      totalRegressions: 1,
      potentialNPlusOneCount: 1,
      newQueryCount: 0,
      removedQueryCount: 0,
      improvedCount: 0,
      baselineTotalQueries: 2,
      actualTotalQueries: 50,
    },
    tests: [
      {
        testId: 'users.test.ts: GET /users <script>alert(1)</script>',
        noisy: false,
        hasRegression: true,
        hasNewQuery: false,
        baselineTotalQueries: 2,
        actualTotalQueries: 50,
        totalDurationMs: 42.5,
        findings: [
          {
            testId: 'users.test.ts: GET /users <script>alert(1)</script>',
            kind: 'sql',
            fingerprint: 'sql:select:Post:123',
            label: 'select:Post',
            normalizedPattern: 'select * from "Post" where "userId" = $1',
            tables: ['Post'],
            modelOperations: ['Post.findMany'],
            baselineCount: 2,
            actualCount: 50,
            delta: 48,
            percentChange: 2400,
            status: 'regression',
            isRegression: true,
            possibleNPlusOne: true,
            totalDurationMs: 42.5,
            averageDurationMs: 0.85,
          },
        ],
      },
    ],
    regressions: [
      {
        testId: 'users.test.ts: GET /users',
        kind: 'sql',
        fingerprint: 'sql:select:Post:123',
        label: 'select:Post',
        normalizedPattern: 'select * from "Post" where "userId" = $1',
        tables: ['Post'],
        modelOperations: ['Post.findMany'],
        baselineCount: 2,
        actualCount: 50,
        delta: 48,
        percentChange: 2400,
        status: 'regression',
        isRegression: true,
        possibleNPlusOne: true,
        totalDurationMs: 42.5,
        averageDurationMs: 0.85,
      },
    ],
    newQueries: [],
  };
}

describe('Reporting, privacy redaction, HTML, and AI explainer', () => {
  it('redacts connection URIs and escapes HTML safely', () => {
    const redacted = redactConnectionStrings(
      'Failed connecting to postgres://admin:supersecret@db.internal:5432/prod and redis://:token@cache:6379'
    );
    expect(redacted).not.toContain('supersecret');
    expect(redacted).not.toContain('token@cache');
    expect(redacted).toContain('postgres://[REDACTED]');
    expect(redacted).toContain('redis://[REDACTED]');

    const html = renderHtmlReport(makeSampleReport());
    expect(html).toContain('QueryGuard Report');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('builds redacted AI prompts and falls back cleanly when GEMINI_API_KEY is unset', async () => {
    const report = makeSampleReport();
    const prompt = buildExplainPrompt(report.regressions);
    expect(prompt).toContain('select * from "Post" where "userId" = $1');
    expect(prompt).toContain('Expected executions: 2');
    expect(prompt).toContain('Actual executions: 50');

    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGoogle = process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;

    try {
      const explained = await explainReportFindings(report);
      expect(explained.usedAi).toBe(false);
      expect(explained.findingsAnalyzed).toBe(1);
      expect(explained.explanation).toContain('GEMINI_API_KEY is not set');
    } finally {
      if (prevGemini) process.env.GEMINI_API_KEY = prevGemini;
      if (prevGoogle) process.env.GOOGLE_API_KEY = prevGoogle;
    }
  });
});
