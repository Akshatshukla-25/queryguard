import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { QueryGuardConfig } from './defaults.js';
import { validateConfig } from './schema.js';

export const DEFAULT_CONFIG_FILENAME = 'queryguard.config.json';

export interface LoadedConfig {
  config: QueryGuardConfig;
  configPath: string;
  cwd: string;
  found: boolean;
}

function inferProjectName(cwd: string): string {
  const pkgPath = resolve(cwd, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: unknown };
      if (typeof pkg.name === 'string' && pkg.name.trim().length > 0) {
        return pkg.name.trim();
      }
    } catch {
      // Fall back to directory name when package.json is malformed
    }
  }
  return basename(cwd) || 'my-node-app';
}

export function loadConfig(options?: { cwd?: string; configPath?: string }): LoadedConfig {
  const cwd = resolve(options?.cwd ?? process.cwd());
  const configPath = resolve(cwd, options?.configPath ?? DEFAULT_CONFIG_FILENAME);
  const projectFallback = inferProjectName(cwd);

  if (!existsSync(configPath)) {
    return {
      config: validateConfig({}, projectFallback),
      configPath,
      cwd,
      found: false,
    };
  }

  const rawText = readFileSync(configPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Failed to parse QueryGuard config at ${configPath}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return {
    config: validateConfig(parsed, projectFallback),
    configPath,
    cwd,
    found: true,
  };
}
