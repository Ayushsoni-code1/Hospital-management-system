import type { NextFunction, Request, Response } from 'express';
import { BadRequestError } from '../utils/errors.js';

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertSafeObjectKeys(value: unknown, pathLabel: string, depth = 0): void {
  if (depth > 12 || value === null || value === undefined) {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertSafeObjectKeys(value[i], `${pathLabel}[${i}]`, depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (
        key.startsWith('$') ||
        key.includes('[$') ||
        key.includes('.') ||
        key.includes('\0') ||
        FORBIDDEN_PROTO_KEYS.has(key)
      ) {
        throw new BadRequestError(
          `Disallowed key "${key}" in ${pathLabel}`,
          undefined,
          'INVALID_INPUT_KEY',
        );
      }
      assertSafeObjectKeys(nested, `${pathLabel}.${key}`, depth + 1);
    }
  }
}

export function sanitizeNoSql(req: Request, _res: Response, next: NextFunction): void {
  assertSafeObjectKeys(req.body, 'body');
  assertSafeObjectKeys(req.query, 'query');
  assertSafeObjectKeys(req.params, 'params');
  next();
}
