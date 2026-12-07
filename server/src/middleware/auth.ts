import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { AuthSession } from '../models/AuthSession.js';
import { User } from '../models/User.js';
import { recordAudit } from '../services/audit.service.js';
import {
  ACCESS_COOKIE_NAME,
  clearAuthCookies,
  verifyAccessToken,
} from '../services/auth.service.js';
import { UnauthorizedError } from '../utils/errors.js';

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[ACCESS_COOKIE_NAME] as unknown;
  if (typeof token !== 'string' || !token) {
    throw new UnauthorizedError('Authentication required', 'MISSING_ACCESS_TOKEN');
  }

  const payload = verifyAccessToken(token);
  if (
    !mongoose.Types.ObjectId.isValid(payload.sub) ||
    !mongoose.Types.ObjectId.isValid(payload.sid)
  ) {
    throw new UnauthorizedError('Invalid session payload', 'INVALID_ACCESS_TOKEN');
  }

  const [session, user] = await Promise.all([
    AuthSession.findById(payload.sid),
    User.findById(payload.sub),
  ]);

  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now.getTime()) {
    clearAuthCookies(res);
    throw new UnauthorizedError('Session is invalid or revoked', 'SESSION_REVOKED');
  }

  if (String(session.userId) !== payload.sub) {
    clearAuthCookies(res);
    throw new UnauthorizedError('Session mismatch', 'SESSION_INVALID');
  }

  if (!user || !user.isActive) {
    await AuthSession.updateOne({ _id: session._id }, { $set: { revokedAt: now } });
    clearAuthCookies(res);
    throw new UnauthorizedError('Account is inactive or unavailable', 'ACCOUNT_INACTIVE');
  }

  const idleLimitMs = env.IDLE_TIMEOUT_MINUTES * 60 * 1000;
  if (now.getTime() - session.lastActivityAt.getTime() > idleLimitMs) {
    await AuthSession.updateOne({ _id: session._id }, { $set: { revokedAt: now } });
    clearAuthCookies(res);
    await recordAudit({
      actorId: user._id,
      actorRoles: user.roles,
      action: 'auth.session_idle_expired',
      entity: 'AuthSession',
      entityId: session.id,
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    throw new UnauthorizedError('Session expired due to inactivity', 'SESSION_IDLE_EXPIRED');
  }

  await AuthSession.updateOne({ _id: session._id }, { $set: { lastActivityAt: now } });

  req.auth = {
    id: user.id,
    sessionId: session.id,
    roles: user.roles,
  };

  next();
}
