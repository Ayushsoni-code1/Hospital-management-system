import type { ClientSession, Types } from 'mongoose';
import { AuditLog, type AuditLogDocument } from '../models/AuditLog.js';
import { redactSensitive } from '../utils/logger.js';

export interface RecordAuditInput {
  actorId?: string | Types.ObjectId;
  actorRoles?: string[];
  action: string;
  entity: string;
  entityId?: string;
  diff?: Record<string, unknown>;
  ip: string;
  userAgent?: string;
  session?: ClientSession;
}

export async function recordAudit(input: RecordAuditInput): Promise<AuditLogDocument> {
  const sanitizedDiff = input.diff
    ? (redactSensitive(input.diff) as Record<string, unknown>)
    : undefined;

  const docs = await AuditLog.create(
    [
      {
        actorId: input.actorId,
        actorRoles: input.actorRoles ?? [],
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        diff: sanitizedDiff,
        ip: input.ip,
        userAgent: input.userAgent,
        at: new Date(),
      },
    ],
    input.session ? { session: input.session } : undefined,
  );
  return docs[0]!;
}

export interface ListAuditLogsQuery {
  entity?: string;
  action?: string;
  actorId?: string;
  page: number;
  limit: number;
}

export async function listAuditLogs(query: ListAuditLogsQuery) {
  const filter: Record<string, unknown> = {};
  if (query.entity) filter.entity = query.entity;
  if (query.action) filter.action = query.action;
  if (query.actorId) filter.actorId = query.actorId;

  const skip = (query.page - 1) * query.limit;
  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ at: -1 })
      .skip(skip)
      .limit(query.limit)
      .populate('actorId', 'name email roles')
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  return {
    items,
    total,
    page: query.page,
    limit: query.limit,
  };
}
