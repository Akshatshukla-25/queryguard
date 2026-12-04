export type QueryKind = 'sql' | 'redis';

export interface IgnoreRuleObject {
  pattern?: string;
  fingerprint?: string;
  table?: string;
  kind?: QueryKind;
  testId?: string;
  reason?: string;
}

export type IgnoreRule = string | IgnoreRuleObject;

export interface TestThresholdOverride {
  queryCountThreshold?: number;
  minAbsoluteIncrease?: number;
  failOnNewQuery?: boolean;
  noisy?: boolean;
  ignore?: IgnoreRule[];
}

export interface RedisConfig {
  enabled: boolean;
  keyNormalization: 'strict' | 'prefix';
  ignoreCommands: string[];
}

export interface PrivacyConfig {
  redactParams: boolean;
  redactSqlLiterals: boolean;
  excludeTables: string[];
}

export interface AiConfig {
  enabled: boolean;
  model: string;
  maxFindings: number;
}

export interface QueryGuardConfig {
  project: string;
  testCommand: string;
  baselinePath: string;
  reportPath: string;
  htmlReportPath: string;
  failOnRegression: boolean;
  failOnNewQuery: boolean;
  failOnPotentialNPlusOne: boolean;
  queryCountThreshold: number;
  minAbsoluteIncrease: number;
  nPlusOneThreshold: number;
  ignore: IgnoreRule[];
  excludeTables: string[];
  tests: Record<string, TestThresholdOverride>;
  redis: RedisConfig;
  privacy: PrivacyConfig;
  ai: AiConfig;
}

export const DEFAULT_CONFIG: QueryGuardConfig = {
  project: 'my-node-app',
  testCommand: 'npx vitest run',
  baselinePath: '.queryguard/baseline.json',
  reportPath: '.queryguard/latest-report.json',
  htmlReportPath: '.queryguard/report.html',
  failOnRegression: true,
  failOnNewQuery: false,
  failOnPotentialNPlusOne: true,
  queryCountThreshold: 20,
  minAbsoluteIncrease: 2,
  nPlusOneThreshold: 5,
  ignore: [],
  excludeTables: [],
  tests: {},
  redis: {
    enabled: true,
    keyNormalization: 'strict',
    ignoreCommands: ['PING', 'QUIT', 'AUTH', 'HELLO', 'SELECT', 'INFO', 'CLIENT'],
  },
  privacy: {
    redactParams: true,
    redactSqlLiterals: true,
    excludeTables: [],
  },
  ai: {
    enabled: false,
    model: 'gemini-2.5-flash',
    maxFindings: 10,
  },
};
