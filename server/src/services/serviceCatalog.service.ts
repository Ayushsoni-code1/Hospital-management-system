import type { AuthPrincipal } from '../config/roles.js';
import { Service, type ServiceDocument } from '../models/Service.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { NotFoundError } from '../utils/errors.js';
import { recordAudit } from './audit.service.js';

export interface SerializedService {
  id: string;
  name: string;
  category: string;
  defaultPricePaise: number;
  taxPct: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function serializeService(doc: ServiceDocument): SerializedService {
  return {
    id: doc.id,
    name: doc.name,
    category: doc.category ?? '',
    defaultPricePaise: doc.defaultPricePaise,
    taxPct: doc.taxPct,
    isActive: doc.isActive,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function listServices(options?: {
  activeOnly?: boolean;
}): Promise<SerializedService[]> {
  const filter: Record<string, unknown> = {};
  if (options?.activeOnly) {
    filter.isActive = true;
  }
  const docs = await Service.find(filter).sort({ isActive: -1, category: 1, name: 1 });
  return docs.map(serializeService);
}

export async function createService(
  input: {
    name: string;
    category?: string;
    defaultPricePaise: number;
    taxPct: number;
    isActive: boolean;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedService> {
  const doc = await Service.create({
    name: input.name,
    category: input.category ?? '',
    defaultPricePaise: input.defaultPricePaise,
    taxPct: input.taxPct,
    isActive: input.isActive,
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'service.create',
    entity: 'Service',
    entityId: doc.id,
    diff: {
      name: doc.name,
      defaultPricePaise: doc.defaultPricePaise,
      taxPct: doc.taxPct,
      isActive: doc.isActive,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeService(doc);
}

export async function updateService(
  id: string,
  input: {
    name?: string;
    category?: string;
    defaultPricePaise?: number;
    taxPct?: number;
    isActive?: boolean;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedService> {
  const doc = await Service.findById(id);
  if (!doc) {
    throw new NotFoundError('Service not found');
  }

  const changedFields: string[] = [];
  if (input.name !== undefined) {
    doc.name = input.name;
    changedFields.push('name');
  }
  if (input.category !== undefined) {
    doc.category = input.category;
    changedFields.push('category');
  }
  if (input.defaultPricePaise !== undefined) {
    doc.defaultPricePaise = input.defaultPricePaise;
    changedFields.push('defaultPricePaise');
  }
  if (input.taxPct !== undefined) {
    doc.taxPct = input.taxPct;
    changedFields.push('taxPct');
  }
  if (input.isActive !== undefined) {
    doc.isActive = input.isActive;
    changedFields.push('isActive');
  }

  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'service.update',
    entity: 'Service',
    entityId: doc.id,
    diff: { changedFields },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeService(doc);
}

export async function softDeleteService(
  id: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<void> {
  const doc = await Service.findById(id);
  if (!doc) {
    throw new NotFoundError('Service not found');
  }

  doc.isActive = false;
  await markSoftDeleted(doc, actor.id);

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'service.soft_delete',
    entity: 'Service',
    entityId: doc.id,
    diff: { name: doc.name },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });
}

export async function ensureDefaultServices(): Promise<number> {
  const count = await Service.countDocuments({});
  if (count > 0) return 0;

  const defaults = [
    { name: 'OPD Consultation', category: 'Consultation', defaultPricePaise: 50000, taxPct: 0 },
    {
      name: 'Follow-up Consultation',
      category: 'Consultation',
      defaultPricePaise: 30000,
      taxPct: 0,
    },
    { name: 'Wound Dressing', category: 'Procedure', defaultPricePaise: 40000, taxPct: 0 },
    { name: 'Nebulization', category: 'Procedure', defaultPricePaise: 20000, taxPct: 0 },
    { name: 'ECG (12-Lead)', category: 'Diagnostics', defaultPricePaise: 35000, taxPct: 0 },
  ];

  await Service.insertMany(defaults.map((item) => ({ ...item, isActive: true })));
  return defaults.length;
}
