import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { RegressionReport } from '../analysis/regression.js';
import { redactConnectionStrings } from './redact.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderHtmlReport(report: RegressionReport): string {
  const badgeClass = report.passed ? 'badge-pass' : 'badge-fail';
  const badgeText = report.passed ? 'PASS' : 'REGRESSION DETECTED';

  const testSections = report.tests
    .map((test) => {
      const rows = test.findings
        .map((f) => {
          const statusClass =
            f.status === 'regression'
              ? 'status-fail'
              : f.status === 'new_query'
                ? 'status-warn'
                : f.status === 'improved'
                  ? 'status-good'
                  : 'status-neutral';

          const statusText = f.possibleNPlusOne
            ? `${f.status} (N+1 suspect)`
            : f.status;

          return `
            <tr>
              <td><span class="pill ${statusClass}">${escapeHtml(statusText)}</span></td>
              <td><code>${escapeHtml(f.kind.toUpperCase())}</code></td>
              <td><code>${escapeHtml(redactConnectionStrings(f.normalizedPattern))}</code></td>
              <td class="num">${f.baselineCount}</td>
              <td class="num">${f.actualCount}</td>
              <td class="num">${f.delta >= 0 ? `+${f.delta}` : f.delta} (${f.percentChange}%)</td>
              <td class="num">${f.averageDurationMs.toFixed(2)} ms</td>
            </tr>
          `;
        })
        .join('');

      return `
        <section class="test-card">
          <div class="test-header">
            <h3>${escapeHtml(test.testId)}</h3>
            <span class="meta">${test.baselineTotalQueries} &rarr; ${test.actualTotalQueries} queries &middot; ${test.totalDurationMs.toFixed(2)} ms</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Status</th>
                <th>Kind</th>
                <th>Normalized Pattern</th>
                <th class="num">Baseline</th>
                <th class="num">Actual</th>
                <th class="num">Delta</th>
                <th class="num">Avg Time</th>
              </tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="7" class="empty">No queries captured</td></tr>'}</tbody>
          </table>
        </section>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>QueryGuard Report — ${escapeHtml(report.project)}</title>
  <style>
    :root {
      --bg: #0b0d12;
      --panel: #131722;
      --border: #232a3b;
      --text: #e6ebf5;
      --muted: #93a0b8;
      --pass: #22c55e;
      --fail: #ef4444;
      --warn: #f59e0b;
      --good: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container { max-width: 1120px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      gap: 16px;
      flex-wrap: wrap;
    }
    h1 { margin: 0; font-size: 1.6rem; }
    .sub { color: var(--muted); font-size: 0.9rem; margin-top: 4px; }
    .badge {
      padding: 6px 12px;
      border-radius: 999px;
      font-weight: 600;
      font-size: 0.8rem;
      letter-spacing: 0.04em;
    }
    .badge-pass { background: rgba(34, 197, 94, 0.16); color: var(--pass); border: 1px solid rgba(34, 197, 94, 0.35); }
    .badge-fail { background: rgba(239, 68, 68, 0.16); color: var(--fail); border: 1px solid rgba(239, 68, 68, 0.35); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin-bottom: 28px;
    }
    .stat {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .stat-label { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; }
    .stat-val { font-size: 1.45rem; font-weight: 700; margin-top: 4px; }
    .test-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      margin-bottom: 18px;
      overflow: hidden;
    }
    .test-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
      gap: 12px;
      flex-wrap: wrap;
    }
    .test-header h3 { margin: 0; font-size: 1rem; }
    .meta { color: var(--muted); font-size: 0.86rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    th, td { padding: 10px 14px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
    th { color: var(--muted); font-weight: 600; font-size: 0.78rem; text-transform: uppercase; }
    tr:last-child td { border-bottom: none; }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; word-break: break-word; }
    .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 0.76rem;
      font-weight: 600;
      white-space: nowrap;
    }
    .status-fail { background: rgba(239, 68, 68, 0.16); color: var(--fail); }
    .status-warn { background: rgba(245, 158, 11, 0.16); color: var(--warn); }
    .status-good { background: rgba(56, 189, 248, 0.16); color: var(--good); }
    .status-neutral { background: rgba(147, 160, 184, 0.14); color: var(--muted); }
    .empty { color: var(--muted); text-align: center; padding: 20px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>QueryGuard Report &mdash; ${escapeHtml(report.project)}</h1>
        <div class="sub">Generated ${escapeHtml(report.generatedAt)}</div>
      </div>
      <span class="badge ${badgeClass}">${badgeText}</span>
    </header>
    <div class="grid">
      <div class="stat"><div class="stat-label">Tests Evaluated</div><div class="stat-val">${report.summary.testsEvaluated}</div></div>
      <div class="stat"><div class="stat-label">Regressions</div><div class="stat-val">${report.summary.totalRegressions}</div></div>
      <div class="stat"><div class="stat-label">Potential N+1</div><div class="stat-val">${report.summary.potentialNPlusOneCount}</div></div>
      <div class="stat"><div class="stat-label">Baseline &rarr; Actual</div><div class="stat-val">${report.summary.baselineTotalQueries} &rarr; ${report.summary.actualTotalQueries}</div></div>
    </div>
    ${testSections}
  </div>
</body>
</html>
`;
}

export function writeHtmlReport(
  report: RegressionReport,
  htmlPath: string,
  cwd: string = process.cwd()
): string {
  const fullPath = resolve(cwd, htmlPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  const tmpPath = `${fullPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, renderHtmlReport(report), 'utf8');
  renameSync(tmpPath, fullPath);
  return fullPath;
}
