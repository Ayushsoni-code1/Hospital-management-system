import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { ForbiddenError } from '../utils/errors.js';

export const CSRF_COOKIE_NAME = 'clinic_csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function signNonce(nonce: string): string {
  return crypto.createHmac('sha256', env.CSRF_SECRET).update(nonce).digest('hex');
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifySignedCsrfToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [nonce, sig] = parts as [string, string];
  if (!nonce || !sig) {
    return false;
  }
  const expected = signNonce(nonce);
  return timingSafeEqualString(sig, expected);
}

export function issueCsrfToken(res: Response): string {
  const nonce = crypto.randomBytes(24).toString('hex');
  const token = `${nonce}.${signNonce(nonce)}`;
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    sameSite: 'strict',
    secure: env.IS_COOKIE_SECURE,
    path: '/',
  });
  return token;
}

export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME] as unknown;
  const headerToken = req.get(CSRF_HEADER_NAME);

  if (
    typeof cookieToken !== 'string' ||
    typeof headerToken !== 'string' ||
    !timingSafeEqualString(cookieToken, headerToken) ||
    !verifySignedCsrfToken(cookieToken)
  ) {
    throw new ForbiddenError('Invalid or missing CSRF token', 'CSRF_INVALID');
  }

  next();
}
