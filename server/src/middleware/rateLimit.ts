import rateLimit from 'express-rate-limit';
import type { Request } from 'express';
import { TooManyRequestsError } from '../utils/errors.js';

export function createLoginRateLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const body = req.body as { email?: unknown } | undefined;
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : 'anonymous';
      return `${req.ip ?? 'unknown'}:${email}`;
    },
    handler: (_req, _res, next) => {
      next(
        new TooManyRequestsError(
          'Too many login attempts. Please try again in 15 minutes.',
          'LOGIN_RATE_LIMITED',
        ),
      );
    },
  });
}
