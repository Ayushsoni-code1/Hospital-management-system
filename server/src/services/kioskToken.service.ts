import crypto from 'node:crypto';
import mongoose from 'mongoose';
import type { AuthPrincipal } from '../config/roles.js';
import { ClinicSettings, type KioskTokenEntry } from '../models/ClinicSettings.js';
import { User } from '../models/User.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { recordAudit } from './audit.service.js';
import { ensureDefaultClinicSettings } from './seed.service.js';
import { createSignedReadUrl } from './storage.service.js';

export interface SerializedKioskToken {
  id: string;
  label: string;
  createdBy: { id: string; name: string };
  createdAt: string;
  revokedAt: string | null;
  isActive: boolean;
}

export function hashKioskToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const bufA = Buffer.from(aHex, 'utf8');
  const bufB = Buffer.from(bHex, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function serializeKioskTokens(
  entries: Array<KioskTokenEntry & { _id?: mongoose.Types.ObjectId }>,
): Promise<SerializedKioskToken[]> {
  if (entries.length === 0) return [];
  const creatorIds = Array.from(new Set(entries.map((e) => String(e.createdBy)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const users = await User.find({ _id: { $in: creatorIds } })
    .setOptions({ includeDeleted: true })
    .select('name');
  const userMap = new Map(users.map((u) => [u.id, u.name]));

  return [...entries]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((entry) => ({
      id: String(entry._id ?? ''),
      label: entry.label,
      createdBy: {
        id: String(entry.createdBy),
        name: userMap.get(String(entry.createdBy)) ?? 'Admin',
      },
      createdAt: entry.createdAt.toISOString(),
      revokedAt: entry.revokedAt ? entry.revokedAt.toISOString() : null,
      isActive: !entry.revokedAt,
    }));
}

export async function listKioskTokens(): Promise<SerializedKioskToken[]> {
  const { settings } = await ensureDefaultClinicSettings();
  return serializeKioskTokens(
    settings.kioskTokens as Array<KioskTokenEntry & { _id?: mongoose.Types.ObjectId }>,
  );
}

export async function createKioskToken(
  label: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<{ token: string; kioskToken: SerializedKioskToken }> {
  const { settings } = await ensureDefaultClinicSettings();
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashKioskToken(rawToken);
  const subId = new mongoose.Types.ObjectId();

  settings.kioskTokens.push({
    _id: subId,
    tokenHash,
    label: label.trim(),
    createdBy: new mongoose.Types.ObjectId(actor.id),
    createdAt: new Date(),
  } as KioskTokenEntry);

  await settings.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'settings.kiosk_token_create',
    entity: 'ClinicSettings',
    entityId: settings.id,
    diff: { tokenId: subId.toString(), label: label.trim() },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const all = await serializeKioskTokens(
    settings.kioskTokens as Array<KioskTokenEntry & { _id?: mongoose.Types.ObjectId }>,
  );
  const created = all.find((item) => item.id === subId.toString())!;
  return { token: rawToken, kioskToken: created };
}

export async function revokeKioskToken(
  tokenId: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedKioskToken> {
  const { settings } = await ensureDefaultClinicSettings();
  const entries = settings.kioskTokens as Array<
    KioskTokenEntry & { _id?: mongoose.Types.ObjectId }
  >;
  const target = entries.find((e) => String(e._id) === tokenId);
  if (!target) {
    throw new NotFoundError('Kiosk token not found');
  }
  if (target.revokedAt) {
    throw new ConflictError('Kiosk token is already revoked');
  }

  target.revokedAt = new Date();
  await settings.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'settings.kiosk_token_revoke',
    entity: 'ClinicSettings',
    entityId: settings.id,
    diff: { tokenId, label: target.label },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const all = await serializeKioskTokens(entries);
  return all.find((item) => item.id === tokenId)!;
}

export async function verifyKioskToken(rawToken: string | undefined) {
  const trimmed = rawToken?.trim();
  if (!trimmed) {
    throw new UnauthorizedError('Valid kiosk token is required', 'INVALID_KIOSK_TOKEN');
  }

  await ensureDefaultClinicSettings();
  const settings = await ClinicSettings.findOne({ singletonKey: 'default' }).select(
    '+kioskTokens.tokenHash',
  );
  if (!settings) {
    throw new UnauthorizedError('Valid kiosk token is required', 'INVALID_KIOSK_TOKEN');
  }

  const candidateHash = hashKioskToken(trimmed);
  let matched: (KioskTokenEntry & { _id?: mongoose.Types.ObjectId }) | null = null;

  for (const entry of settings.kioskTokens as Array<
    KioskTokenEntry & { _id?: mongoose.Types.ObjectId }
  >) {
    if (entry.revokedAt) continue;
    if (entry.tokenHash && timingSafeHexEqual(entry.tokenHash, candidateHash)) {
      matched = entry;
      break;
    }
  }

  if (!matched) {
    throw new UnauthorizedError('Valid kiosk token is required', 'INVALID_KIOSK_TOKEN');
  }

  return {
    clinic: {
      name: settings.name,
      logoUrl: settings.logoKey ? createSignedReadUrl(settings.logoKey, 900) : null,
    },
    kioskLabel: matched.label,
  };
}
