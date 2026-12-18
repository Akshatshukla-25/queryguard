import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { DEFAULT_CONFIG } from '../config/defaults.js';
import { DEFAULT_CONFIG_FILENAME } from '../config/load.js';

export interface InitCommandOptions {
  cwd?: string;
  force?: boolean;
  testCommand?: string;
}

function detectProjectAndTestCommand(cwd: string): { project: string; testCommand: string } {
  const pkgPath = resolve(cwd, 'package.json');
  let project = basename(cwd) || 'my-node-app';
  let testCommand = DEFAULT_CONFIG.testCommand;

  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        name?: string;
        scripts?: Record<string, string>;
      };
      if (pkg.name) project = pkg.name;
      if (pkg.scripts?.test && pkg.scripts.test.includes('vitest')) {
        testCommand = 'npm test';
      }
    } catch {
      // Keep inferred defaults
    }
  }

  return { project, testCommand };
}

export function runInitCommand(options?: InitCommandOptions): {
  configPath: string;
  baselineDir: string;
  createdConfig: boolean;
} {
  const cwd = resolve(options?.cwd ?? process.cwd());
  const configPath = resolve(cwd, DEFAULT_CONFIG_FILENAME);
  const baselineDir = resolve(cwd, '.queryguard');

  mkdirSync(baselineDir, { recursive: true });

  const { project, testCommand } = detectProjectAndTestCommand(cwd);
  let createdConfig = false;

  if (!existsSync(configPath) || options?.force) {
    const initialConfig = {
      project,
      testCommand: options?.testCommand ?? testCommand,
      baselinePath: DEFAULT_CONFIG.baselinePath,
      reportPath: DEFAULT_CONFIG.reportPath,
      htmlReportPath: DEFAULT_CONFIG.htmlReportPath,
      failOnRegression: DEFAULT_CONFIG.failOnRegression,
      failOnNewQuery: DEFAULT_CONFIG.failOnNewQuery,
      queryCountThreshold: DEFAULT_CONFIG.queryCountThreshold,
      minAbsoluteIncrease: DEFAULT_CONFIG.minAbsoluteIncrease,
      nPlusOneThreshold: DEFAULT_CONFIG.nPlusOneThreshold,
      ignore: [],
      excludeTables: [],
      redis: {
        enabled: true,
        keyNormalization: 'strict',
        ignoreCommands: DEFAULT_CONFIG.redis.ignoreCommands,
      },
      privacy: {
        redactParams: true,
        redactSqlLiterals: true,
        excludeTables: [],
      },
    };
    writeFileSync(configPath, `${JSON.stringify(initialConfig, null, 2)}\n`, 'utf8');
    createdConfig = true;
  }

  return { configPath, baselineDir, createdConfig };
}
