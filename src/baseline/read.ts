import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BaselineNotFoundError,
  BaselineValidationError,
  validateBaselineDocument,
  type BaselineDocument,
} from './schema.js';

export function readBaseline(baselinePath: string, cwd: string = process.cwd()): BaselineDocument {
  const fullPath = resolve(cwd, baselinePath);
  if (!existsSync(fullPath)) {
    throw new BaselineNotFoundError(fullPath);
  }

  const rawText = readFileSync(fullPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new BaselineValidationError(
      `Failed to parse baseline JSON at "${fullPath}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return validateBaselineDocument(parsed);
}
