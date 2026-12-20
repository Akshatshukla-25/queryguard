import type { QueryComparisonFinding, RegressionReport } from '../analysis/regression.js';
import { buildExplainPrompt } from './prompt.js';

export interface ExplainOptions {
  apiKey?: string;
  model?: string;
  maxFindings?: number;
}

export interface ExplainResult {
  usedAi: boolean;
  model?: string;
  findingsAnalyzed: number;
  explanation: string;
}

function selectFindingsToExplain(
  report: RegressionReport,
  maxFindings: number
): QueryComparisonFinding[] {
  const candidates =
    report.regressions.length > 0
      ? report.regressions
      : report.newQueries.filter((q) => q.possibleNPlusOne);
  return candidates.slice(0, maxFindings);
}

export function buildDeterministicFallbackExplanation(
  findings: QueryComparisonFinding[]
): string {
  if (findings.length === 0) {
    return 'No regressions or suspected N+1 patterns require explanation.';
  }

  return findings
    .map((f, idx) => {
      const target =
        f.kind === 'redis'
          ? 'Redis command loop (consider MGET, pipeline batching, or coarse-grained cache keys)'
          : 'SQL loop / N+1 lookup (consider Prisma relation `include`/`select` or batching with `WHERE ... IN (...)`)';
      return [
        `${idx + 1}. [${f.testId}] ${f.label}`,
        `   Executions changed from ${f.baselineCount} to ${f.actualCount} (+${f.delta}, +${f.percentChange}%).`,
        `   Pattern: ${f.normalizedPattern}`,
        `   Suggested review: ${f.possibleNPlusOne ? `Likely ${target}` : 'Review added database work introduced in this path.'}`,
      ].join('\n');
    })
    .join('\n\n');
}

export async function explainReportFindings(
  report: RegressionReport,
  options?: ExplainOptions
): Promise<ExplainResult> {
  const maxFindings = options?.maxFindings ?? 10;
  const findings = selectFindingsToExplain(report, maxFindings);

  if (findings.length === 0) {
    return {
      usedAi: false,
      findingsAnalyzed: 0,
      explanation: 'No query regressions found in the latest report.',
    };
  }

  const apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return {
      usedAi: false,
      findingsAnalyzed: findings.length,
      explanation: [
        'GEMINI_API_KEY is not set; showing deterministic local summary instead (AI is strictly opt-in).',
        '',
        buildDeterministicFallbackExplanation(findings),
      ].join('\n'),
    };
  }

  const model = options?.model ?? 'gemini-2.5-flash';
  const prompt = buildExplainPrompt(findings);

  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a careful database performance assistant for Node.js, Prisma, PostgreSQL, and Redis. Explain deterministic query-count regression evidence concisely without claiming absolute root cause beyond the provided patterns.',
      temperature: 0.2,
    },
  });

  const text = response.text?.trim();
  return {
    usedAi: true,
    model,
    findingsAnalyzed: findings.length,
    explanation: text || buildDeterministicFallbackExplanation(findings),
  };
}
