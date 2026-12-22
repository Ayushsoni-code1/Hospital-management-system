import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { CookieOptions, Response } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import type { Role } from '../config/roles.js';
import { AuthSession } from '../models/AuthSession.js';
import { User, type UserDocument } from '../models/User.js';
import { ForbiddenError, LockedError, UnauthorizedError } from '../utils/errors.js';
import { recordAudit } from './audit.service.js';
import { createSignedReadUrl } from './storage.service.js';

export const ACCESS_COOKIE_NAME = 'clinic_access_token';
export const REFRESH_COOKIE_NAME = 'clinic_refresh_token';

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ACCOUNT_LOCK_MS = 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 10;

let cachedDummyHash: string | null = null;

async function getDummyHash(): Promise<string> {
  if (!cachedDummyHash) {
    cachedDummyHash = await hashPassword('dummy-timing-constant-password-do-not-use');
  }
  return cachedDummyHash;
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

function hashTokenSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  roles: Role[];
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: ACCESS_TTL_SECONDS,
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    if (!decoded?.sub || !decoded?.sid || !Array.isArray(decoded.roles)) {
      throw new UnauthorizedError('Invalid access token', 'INVALID_ACCESS_TOKEN');
    }
    return decoded;
  } catch {
    throw new UnauthorizedError('Invalid or expired access token', 'INVALID_ACCESS_TOKEN');
  }
}

export function getAccessCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.IS_COOKIE_SECURE,
    maxAge: ACCESS_TTL_SECONDS * 1000,
    path: '/',
  };
}

export function getRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.IS_COOKIE_SECURE,
    maxAge: REFRESH_TTL_MS,
    path: '/api/auth',
  };
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  res.cookie(ACCESS_COOKIE_NAME, accessToken, getAccessCookieOptions());
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.IS_COOKIE_SECURE,
    path: '/',
  });
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.IS_COOKIE_SECURE,
    path: '/api/auth',
  });
}

export function serializeUserForClient(user: UserDocument) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    mobile: user.mobile,
    roles: user.roles,
    doctorProfile: user.doctorProfile
      ? {
          speciality: user.doctorProfile.speciality ?? '',
          registrationNo: user.doctorProfile.registrationNo ?? '',
          allowSignatureOnBills: user.doctorProfile.allowSignatureOnBills ?? false,
          hasSignature: Boolean(user.doctorProfile.signatureKey),
          signatureUrl: user.doctorProfile.signatureKey
            ? createSignedReadUrl(user.doctorProfile.signatureKey, 300)
            : null,
        }
      : null,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt ?? null,
  };
}

export async function loginWithPassword(input: {
  email: string;
  password: string;
  ip: string;
  userAgent?: string;
}) {
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    await verifyPassword(await getDummyHash(), input.password);
    await recordAudit({
      action: 'auth.login_failed',
      entity: 'AuthSession',
      diff: { reason: 'unknown_account' },
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    await recordAudit({
      actorId: user._id,
      actorRoles: user.roles,
      action: 'auth.login_failed',
      entity: 'User',
      entityId: user.id,
      diff: { reason: 'inactive_account' },
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new ForbiddenError('Account is deactivated', 'ACCOUNT_INACTIVE');
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    await recordAudit({
      actorId: user._id,
      actorRoles: user.roles,
      action: 'auth.login_failed',
      entity: 'User',
      entityId: user.id,
      diff: { reason: 'account_locked' },
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new LockedError(
      'Account is locked due to repeated failed login attempts. Contact an administrator.',
      'ACCOUNT_LOCKED',
    );
  }

  const passwordValid = await verifyPassword(user.passwordHash, input.password);
  if (!passwordValid) {
    const attempts = (user.failedLoginAttempts ?? 0) + 1;
    user.failedLoginAttempts = attempts;
    if (attempts >= MAX_FAILED_ATTEMPTS) {
      user.lockedUntil = new Date(Date.now() + ACCOUNT_LOCK_MS);
      await user.save();
      await recordAudit({
        actorId: user._id,
        actorRoles: user.roles,
        action: 'auth.locked',
        entity: 'User',
        entityId: user.id,
        diff: { failedLoginAttempts: attempts },
        ip: input.ip,
        userAgent: input.userAgent,
      });
      throw new LockedError(
        'Account locked after 10 failed login attempts. Contact an administrator.',
        'ACCOUNT_LOCKED',
      );
    }

    await user.save();
    await recordAudit({
      actorId: user._id,
      actorRoles: user.roles,
      action: 'auth.login_failed',
      entity: 'User',
      entityId: user.id,
      diff: { failedLoginAttempts: attempts },
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const now = new Date();
  user.failedLoginAttempts = 0;
  user.lockedUntil = undefined;
  user.lastLoginAt = now;
  await user.save();

  const refreshSecret = crypto.randomBytes(48).toString('hex');
  const session = await AuthSession.create({
    userId: user._id,
    refreshTokenHash: hashTokenSecret(refreshSecret),
    lastActivityAt: now,
    expiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
    ip: input.ip,
    userAgent: input.userAgent,
  });

  const accessToken = signAccessToken({
    sub: user.id,
    sid: session.id,
    roles: user.roles,
  });

  const refreshToken = `${session.id}.${refreshSecret}`;

  await recordAudit({
    actorId: user._id,
    actorRoles: user.roles,
    action: 'auth.login',
    entity: 'AuthSession',
    entityId: session.id,
    ip: input.ip,
    userAgent: input.userAgent,
  });

  return {
    user: serializeUserForClient(user),
    accessToken,
    refreshToken,
  };
}

export async function refreshAuthSession(input: {
  refreshCookie?: string;
  ip: string;
  userAgent?: string;
}) {
  if (!input.refreshCookie) {
    throw new UnauthorizedError('Missing refresh token', 'MISSING_REFRESH_TOKEN');
  }

  const dotIdx = input.refreshCookie.indexOf('.');
  if (dotIdx <= 0) {
    throw new UnauthorizedError('Malformed refresh token', 'INVALID_REFRESH_TOKEN');
  }
  const sessionId = input.refreshCookie.slice(0, dotIdx);
  const secret = input.refreshCookie.slice(dotIdx + 1);
  if (!mongoose.Types.ObjectId.isValid(sessionId) || !secret) {
    throw new UnauthorizedError('Malformed refresh token', 'INVALID_REFRESH_TOKEN');
  }

  const session = await AuthSession.findById(sessionId).select('+refreshTokenHash');
  if (!session) {
    throw new UnauthorizedError('Session not found', 'INVALID_REFRESH_TOKEN');
  }

  const now = new Date();
  if (session.revokedAt) {
    await AuthSession.updateMany(
      { userId: session.userId, revokedAt: { $exists: false } },
      { $set: { revokedAt: now } },
    );
    await recordAudit({
      actorId: session.userId,
      action: 'auth.refresh_reuse_detected',
      entity: 'AuthSession',
      entityId: session.id,
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new UnauthorizedError('Session has been revoked', 'SESSION_REVOKED');
  }

  if (session.expiresAt.getTime() <= now.getTime()) {
    session.revokedAt = now;
    await session.save();
    throw new UnauthorizedError('Refresh session expired', 'REFRESH_EXPIRED');
  }

  const idleLimitMs = env.IDLE_TIMEOUT_MINUTES * 60 * 1000;
  if (now.getTime() - session.lastActivityAt.getTime() > idleLimitMs) {
    session.revokedAt = now;
    await session.save();
    await recordAudit({
      actorId: session.userId,
      action: 'auth.session_idle_expired',
      entity: 'AuthSession',
      entityId: session.id,
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new UnauthorizedError('Session logged out due to inactivity', 'SESSION_IDLE_EXPIRED');
  }

  const presentedHash = hashTokenSecret(secret);
  if (!timingSafeEqualHex(presentedHash, session.refreshTokenHash)) {
    session.revokedAt = now;
    await session.save();
    await recordAudit({
      actorId: session.userId,
      action: 'auth.refresh_invalid_token',
      entity: 'AuthSession',
      entityId: session.id,
      ip: input.ip,
      userAgent: input.userAgent,
    });
    throw new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  const user = await User.findById(session.userId);
  if (!user || !user.isActive) {
    session.revokedAt = now;
    await session.save();
    throw new UnauthorizedError('Account is inactive or missing', 'ACCOUNT_INACTIVE');
  }

  const newSecret = crypto.randomBytes(48).toString('hex');
  session.refreshTokenHash = hashTokenSecret(newSecret);
  session.lastActivityAt = now;
  await session.save();

  const accessToken = signAccessToken({
    sub: user.id,
    sid: session.id,
    roles: user.roles,
  });

  return {
    user: serializeUserForClient(user),
    accessToken,
    refreshToken: `${session.id}.${newSecret}`,
  };
}

export async function revokeSession(input: {
  sessionId?: string;
  refreshCookie?: string;
  actorId?: string;
  actorRoles?: Role[];
  ip: string;
  userAgent?: string;
}): Promise<void> {
  let targetSessionId = input.sessionId;
  let resolvedActorId = input.actorId;

  if (!targetSessionId && input.refreshCookie) {
    const dotIdx = input.refreshCookie.indexOf('.');
    if (dotIdx <= 0) {
      return;
    }
    const candidateId = input.refreshCookie.slice(0, dotIdx);
    const secret = input.refreshCookie.slice(dotIdx + 1);
    if (!mongoose.Types.ObjectId.isValid(candidateId) || !secret) {
      return;
    }
    const session = await AuthSession.findById(candidateId).select(
      '+refreshTokenHash userId revokedAt',
    );
    if (!session || session.revokedAt) {
      return;
    }
    const presentedHash = hashTokenSecret(secret);
    if (!timingSafeEqualHex(presentedHash, session.refreshTokenHash)) {
      return;
    }
    targetSessionId = session.id;
    resolvedActorId = resolvedActorId ?? String(session.userId);
  }

  if (!targetSessionId || !mongoose.Types.ObjectId.isValid(targetSessionId)) {
    return;
  }

  const now = new Date();
  const updateResult = await AuthSession.updateOne(
    { _id: targetSessionId, revokedAt: { $exists: false } },
    { $set: { revokedAt: now } },
  );
  if (updateResult.modifiedCount === 0) {
    return;
  }

  await recordAudit({
    actorId: resolvedActorId,
    actorRoles: input.actorRoles,
    action: 'auth.logout',
    entity: 'AuthSession',
    entityId: targetSessionId,
    ip: input.ip,
    userAgent: input.userAgent,
  });
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  await AuthSession.updateMany(
    { userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
}
