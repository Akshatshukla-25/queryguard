import { explainReportFindings } from '../ai/explain.js';
import { loadConfig } from '../config/load.js';
import { readJsonReport } from '../reporting/json.js';

export interface ExplainCommandOptions {
  cwd?: string;
  config?: string;
  model?: string;
  maxFindings?: number;
}

export async function runExplainCommand(options?: ExplainCommandOptions): Promise<{
  exitCode: number;
  usedAi: boolean;
  output: string;
}> {
  const { config, cwd } = loadConfig({
    cwd: options?.cwd,
    configPath: options?.config,
  });

  const report = readJsonReport(config.reportPath, cwd);
  const result = await explainReportFindings(report, {
    model: options?.model ?? config.ai.model,
    maxFindings: options?.maxFindings ?? config.ai.maxFindings,
  });

  const header = result.usedAi
    ? `QueryGuard AI Explanation (${result.model}, ${result.findingsAnalyzed} finding(s))`
    : `QueryGuard Explanation (${result.findingsAnalyzed} finding(s))`;

  return {
    exitCode: 0,
    usedAi: result.usedAi,
    output: `\n${header}\n${'='.repeat(60)}\n${result.explanation}\n`,
  };
}
