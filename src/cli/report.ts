import { loadConfig } from '../config/load.js';
import { renderHtmlReport, writeHtmlReport } from '../reporting/html.js';
import { readJsonReport } from '../reporting/json.js';
import { formatTerminalReport } from '../reporting/terminal.js';

export interface ReportCommandOptions {
  cwd?: string;
  config?: string;
  format?: 'terminal' | 'json' | 'html';
  out?: string;
  verbose?: boolean;
}

export function runReportCommand(options?: ReportCommandOptions): {
  exitCode: number;
  output: string;
  writtenPath?: string;
} {
  const { config, cwd } = loadConfig({
    cwd: options?.cwd,
    configPath: options?.config,
  });

  const report = readJsonReport(config.reportPath, cwd);
  const format = options?.format ?? 'terminal';

  if (format === 'json') {
    return {
      exitCode: 0,
      output: JSON.stringify(report, null, 2),
    };
  }

  if (format === 'html') {
    const targetPath = options?.out ?? config.htmlReportPath;
    const writtenPath = writeHtmlReport(report, targetPath, cwd);
    return {
      exitCode: 0,
      writtenPath,
      output: `HTML report written to ${writtenPath}`,
    };
  }

  if (options?.out) {
    const writtenPath = writeHtmlReport(report, options.out, cwd);
    return {
      exitCode: 0,
      writtenPath,
      output: `${formatTerminalReport(report, { verbose: options?.verbose })}\nHTML report written to ${writtenPath}`,
    };
  }

  return {
    exitCode: 0,
    output: formatTerminalReport(report, { verbose: options?.verbose }),
  };
}

export { renderHtmlReport };
