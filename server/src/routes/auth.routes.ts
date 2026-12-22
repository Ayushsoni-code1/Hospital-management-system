import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Role } from '../config/roles.js';
import { requireAuth } from '../middleware/auth.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { validateBody } from '../middleware/validate.js';
import { User } from '../models/User.js';
import {
  ACCESS_COOKIE_NAME,
  clearAuthCookies,
  loginWithPassword,
  REFRESH_COOKIE_NAME,
  refreshAuthSession,
  revokeSession,
  serializeUserForClient,
  setAuthCookies,
  verifyAccessToken,
} from '../services/auth.service.js';
import { UnauthorizedError } from '../utils/errors.js';

const loginSchema = z
  .object({
    email: z.string().trim().email('Valid email is required'),
    password: z.string().min(1, 'Password is required').max(200),
  })
  .strict();

export function createAuthRouter(loginRateLimiter: RequestHandler) {
  const router = Router();

  router.get('/csrf', (_req, res) => {
    const csrfToken = issueCsrfToken(res);
    res.json({ csrfToken });
  });

  router.post('/login', loginRateLimiter, validateBody(loginSchema), async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const result = await loginWithPassword({
      email,
      password,
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    setAuthCookies(res, result.accessToken, result.refreshToken);
    const csrfToken = issueCsrfToken(res);

    res.json({
      user: result.user,
      csrfToken,
    });
  });

  router.post('/refresh', async (req, res) => {
    const refreshCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    try {
      const result = await refreshAuthSession({
        refreshCookie,
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      });
      setAuthCookies(res, result.accessToken, result.refreshToken);
      const csrfToken = issueCsrfToken(res);
      res.json({
        user: result.user,
        csrfToken,
      });
    } catch (err) {
      clearAuthCookies(res);
      throw err;
    }
  });

  router.post('/logout', async (req, res) => {
    let sessionId: string | undefined;
    let actorId: string | undefined;
    let actorRoles: Role[] | undefined;
    let refreshCookie: string | undefined;

    const accessCookie = req.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
    if (accessCookie) {
      try {
        const decoded = verifyAccessToken(accessCookie);
        sessionId = decoded.sid;
        actorId = decoded.sub;
        actorRoles = decoded.roles;
      } catch {
        // Ignore invalid/expired access token during logout; verify refresh cookie instead
      }
    }

    if (!sessionId) {
      refreshCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    }

    await revokeSession({
      sessionId,
      refreshCookie,
      actorId,
      actorRoles,
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    clearAuthCookies(res);
    const csrfToken = issueCsrfToken(res);
    res.json({ ok: true, csrfToken });
  });

  router.get('/me', requireAuth, async (req, res) => {
    const user = await User.findById(req.auth!.id);
    if (!user) {
      throw new UnauthorizedError('User not found');
    }
    res.json({ user: serializeUserForClient(user) });
  });

  return router;
}
