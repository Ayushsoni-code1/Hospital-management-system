import type http from 'node:http';
import mongoose from 'mongoose';
import { Server, type Socket } from 'socket.io';
import { env } from '../config/env.js';
import type { AuthPrincipal } from '../config/roles.js';
import { AuthSession } from '../models/AuthSession.js';
import { User } from '../models/User.js';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../services/auth.service.js';
import { getQueueSnapshotForPrincipal } from '../services/visit.service.js';
import { logger } from '../utils/logger.js';
import { CLINIC_ALL_ROOM, doctorRoom, setSocketServer } from './socketBus.js';

function parseCookies(headerValue?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!headerValue) return cookies;
  const parts = headerValue.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

async function authenticateSocket(socket: Socket): Promise<AuthPrincipal> {
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const token = cookies[ACCESS_COOKIE_NAME];
  if (!token) {
    throw new Error('UNAUTHORIZED: missing access token');
  }

  const payload = verifyAccessToken(token);
  if (
    !mongoose.Types.ObjectId.isValid(payload.sub) ||
    !mongoose.Types.ObjectId.isValid(payload.sid)
  ) {
    throw new Error('UNAUTHORIZED: invalid token payload');
  }

  const [session, user] = await Promise.all([
    AuthSession.findById(payload.sid),
    User.findById(payload.sub),
  ]);

  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now.getTime()) {
    throw new Error('UNAUTHORIZED: session invalid or revoked');
  }
  if (String(session.userId) !== payload.sub) {
    throw new Error('UNAUTHORIZED: session mismatch');
  }
  if (!user || !user.isActive) {
    throw new Error('UNAUTHORIZED: account inactive');
  }

  const idleLimitMs = env.IDLE_TIMEOUT_MINUTES * 60 * 1000;
  if (now.getTime() - session.lastActivityAt.getTime() > idleLimitMs) {
    throw new Error('UNAUTHORIZED: session idle expired');
  }

  return {
    id: user.id,
    sessionId: session.id,
    roles: user.roles,
  };
}

async function verifyActivePrincipal(principal: AuthPrincipal): Promise<AuthPrincipal> {
  const [session, user] = await Promise.all([
    AuthSession.findById(principal.sessionId),
    User.findById(principal.id),
  ]);
  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now.getTime()) {
    throw new Error('UNAUTHORIZED: session invalid or revoked');
  }
  if (String(session.userId) !== principal.id) {
    throw new Error('UNAUTHORIZED: session mismatch');
  }
  if (!user || !user.isActive) {
    throw new Error('UNAUTHORIZED: account inactive');
  }
  const idleLimitMs = env.IDLE_TIMEOUT_MINUTES * 60 * 1000;
  if (now.getTime() - session.lastActivityAt.getTime() > idleLimitMs) {
    throw new Error('UNAUTHORIZED: session idle expired');
  }
  return {
    id: user.id,
    sessionId: session.id,
    roles: user.roles,
  };
}

export function initSocketServer(httpServer: http.Server): Server {
  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || env.CLIENT_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS_REJECTED'));
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const principal = await authenticateSocket(socket);
      socket.data.principal = principal;
      next();
    } catch (err) {
      next(err instanceof Error ? err : new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const principal = socket.data.principal as AuthPrincipal | undefined;
    if (!principal) {
      socket.disconnect(true);
      return;
    }

    if (principal.roles.includes('receptionist') || principal.roles.includes('admin')) {
      void socket.join(CLINIC_ALL_ROOM);
    }
    if (principal.roles.includes('doctor')) {
      void socket.join(doctorRoom(principal.id));
    }

    void getQueueSnapshotForPrincipal(principal)
      .then((snapshot) => {
        socket.emit('queue:snapshot', snapshot);
      })
      .catch((err) => {
        logger.error('Failed to emit initial queue:snapshot', {
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      });

    socket.on(
      'queue:resync',
      (
        payloadOrAck?: { doctorId?: string } | ((result: { ok: boolean; error?: string }) => void),
        maybeAck?: (result: { ok: boolean; error?: string }) => void,
      ) => {
        const payload = typeof payloadOrAck === 'function' ? undefined : payloadOrAck;
        const ack = typeof payloadOrAck === 'function' ? payloadOrAck : maybeAck;
        const requestedDoctorId =
          payload?.doctorId && mongoose.Types.ObjectId.isValid(payload.doctorId)
            ? payload.doctorId
            : undefined;

        void verifyActivePrincipal(principal)
          .then((freshPrincipal) => getQueueSnapshotForPrincipal(freshPrincipal, requestedDoctorId))
          .then((snapshot) => {
            socket.emit('queue:snapshot', snapshot);
            ack?.({ ok: true });
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : 'Failed to resync queue';
            ack?.({
              ok: false,
              error: msg,
            });
            if (msg.startsWith('UNAUTHORIZED:')) {
              setTimeout(() => socket.disconnect(true), 10);
            }
          });
      },
    );
  });

  setSocketServer(io);
  return io;
}
