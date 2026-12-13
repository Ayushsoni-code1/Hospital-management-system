import mongoose, { type Types } from 'mongoose';
import { canReadShowcaseDraft, type AuthPrincipal } from '../config/roles.js';
import type { PatientGender } from '../models/Patient.js';
import {
  MAX_SHOWCASE_IMAGES,
  ShowcaseCase,
  type ShowcaseCaseDocument,
  type ShowcaseImageKind,
  type ShowcaseStatus,
} from '../models/ShowcaseCase.js';
import { User, type UserDocument } from '../models/User.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { recordAudit } from './audit.service.js';
import { createSignedReadUrl, saveUploadedBuffer } from './storage.service.js';

const SHOWCASE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_SHOWCASE_IMAGE_DIMENSION = 1600;

const PII_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'phone number', regex: /(?:\+91[\s-]?)?(?<!\d)[6-9]\d{9}(?!\d)/ },
  { label: 'email address', regex: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  { label: 'patient UHID', regex: /\bCL-\d{4}-\d{3,}\b/i },
  { label: '12-digit government ID', regex: /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/ },
];

export function assertNoShowcasePii(texts: Array<{ field: string; value?: string | null }>): void {
  for (const item of texts) {
    if (!item.value) continue;
    for (const pattern of PII_PATTERNS) {
      if (pattern.regex.test(item.value)) {
        throw new BadRequestError(
          `Showcase ${item.field} must be anonymized and cannot contain a ${pattern.label}`,
          { field: item.field, pattern: pattern.label },
          'PII_DETECTED',
        );
      }
    }
  }
}

function normalizeTags(tags?: string[]): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed.slice(0, 60));
    if (out.length >= 10) break;
  }
  return out;
}

function assertOwnerOrAdmin(doc: ShowcaseCaseDocument, actor: AuthPrincipal): void {
  if (actor.roles.includes('admin')) return;
  if (actor.roles.includes('doctor') && String(doc.doctorId) === actor.id) return;
  throw new ForbiddenError('You can only modify your own showcase cases');
}

function assertConsentAndAnonymizationGate(doc: ShowcaseCaseDocument): void {
  const missing: string[] = [];
  if (!doc.title.trim()) missing.push('title');
  if (!doc.story.problem.trim()) missing.push('story.problem');
  if (!doc.story.treatment.trim()) missing.push('story.treatment');
  if (!doc.story.outcome.trim()) missing.push('story.outcome');
  if (!doc.identifiersRemoved) missing.push('identifiersRemoved confirmation');
  if (!doc.consent.obtained) missing.push('written patient consent');
  if (!doc.consent.date) missing.push('consent date');
  if (!doc.consent.recordedBy?.trim()) missing.push('who recorded consent');

  if (missing.length > 0) {
    throw new ConflictError(
      `Cannot submit or publish showcase case; missing: ${missing.join(', ')}`,
      { missing },
      'CONSENT_GATE_FAILED',
    );
  }

  for (const img of doc.images) {
    if (!img.alt.trim()) {
      throw new ConflictError(
        'Every showcase image must have descriptive alt text',
        undefined,
        'CONSENT_GATE_FAILED',
      );
    }
  }

  assertNoShowcasePii([
    { field: 'title', value: doc.title },
    { field: 'problem', value: doc.story.problem },
    { field: 'treatment', value: doc.story.treatment },
    { field: 'outcome', value: doc.story.outcome },
    { field: 'durationText', value: doc.durationText },
    ...doc.tags.map((tag, idx) => ({ field: `tags[${idx}]`, value: tag })),
    ...doc.images.flatMap((img, idx) => [
      { field: `images[${idx}].alt`, value: img.alt },
      { field: `images[${idx}].caption`, value: img.caption },
    ]),
  ]);
}

export interface SerializedPublicShowcaseCase {
  id: string;
  title: string;
  tags: string[];
  story: {
    problem: string;
    treatment: string;
    outcome: string;
  };
  durationText: string;
  ageBand: string | null;
  gender: PatientGender | null;
  doctorName: string;
  doctorSpeciality: string;
  images: Array<{
    id: string;
    url: string;
    caption: string;
    alt: string;
    kind: ShowcaseImageKind;
  }>;
  publishedAt: string | null;
}

export interface SerializedStaffShowcaseCase extends SerializedPublicShowcaseCase {
  doctorId: string;
  identifiersRemoved: boolean;
  consent: {
    obtained: boolean;
    date: string | null;
    recordedBy: string;
    fileUrl: string | null;
    withdrawnAt: string | null;
    withdrawalReason: string;
  };
  status: ShowcaseStatus;
  submittedAt: string | null;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  unpublishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

async function loadUsersMap(docs: ShowcaseCaseDocument[]): Promise<Map<string, UserDocument>> {
  const userIds = Array.from(
    new Set(
      docs
        .flatMap((d) => [String(d.doctorId), d.approvedBy ? String(d.approvedBy) : ''])
        .filter(Boolean),
    ),
  ).map((id) => new mongoose.Types.ObjectId(id));

  if (userIds.length === 0) return new Map();
  const users = await User.find({ _id: { $in: userIds } })
    .setOptions({ includeDeleted: true })
    .select('name doctorProfile.speciality');
  return new Map(users.map((u) => [u.id, u]));
}

export async function serializeShowcaseForPublic(
  docs: ShowcaseCaseDocument[],
): Promise<SerializedPublicShowcaseCase[]> {
  if (docs.length === 0) return [];
  const userMap = await loadUsersMap(docs);

  return docs.map((doc) => {
    const doctor = userMap.get(String(doc.doctorId));
    return {
      id: doc.id,
      title: doc.title,
      tags: doc.tags,
      story: {
        problem: doc.story.problem,
        treatment: doc.story.treatment,
        outcome: doc.story.outcome,
      },
      durationText: doc.durationText,
      ageBand: doc.ageBand ?? null,
      gender: doc.gender ?? null,
      doctorName: doctor?.name ?? 'Clinic Doctor',
      doctorSpeciality: doctor?.doctorProfile?.speciality ?? '',
      images: doc.images.map((img) => ({
        id: String(img._id),
        url: createSignedReadUrl(img.key, 900),
        caption: img.caption,
        alt: img.alt,
        kind: img.kind,
      })),
      publishedAt: doc.publishedAt ? doc.publishedAt.toISOString() : null,
    };
  });
}

export async function serializeShowcaseForStaff(
  docs: ShowcaseCaseDocument[],
): Promise<SerializedStaffShowcaseCase[]> {
  if (docs.length === 0) return [];
  const userMap = await loadUsersMap(docs);

  return docs.map((doc) => {
    const doctor = userMap.get(String(doc.doctorId));
    const approver = doc.approvedBy ? userMap.get(String(doc.approvedBy)) : undefined;
    return {
      id: doc.id,
      doctorId: String(doc.doctorId),
      title: doc.title,
      tags: doc.tags,
      story: {
        problem: doc.story.problem,
        treatment: doc.story.treatment,
        outcome: doc.story.outcome,
      },
      durationText: doc.durationText,
      ageBand: doc.ageBand ?? null,
      gender: doc.gender ?? null,
      doctorName: doctor?.name ?? 'Clinic Doctor',
      doctorSpeciality: doctor?.doctorProfile?.speciality ?? '',
      identifiersRemoved: doc.identifiersRemoved,
      images: doc.images.map((img) => ({
        id: String(img._id),
        url: createSignedReadUrl(img.key, 900),
        caption: img.caption,
        alt: img.alt,
        kind: img.kind,
      })),
      consent: {
        obtained: doc.consent.obtained,
        date: doc.consent.date ? doc.consent.date.toISOString() : null,
        recordedBy: doc.consent.recordedBy ?? '',
        fileUrl: doc.consent.fileKey ? createSignedReadUrl(doc.consent.fileKey, 300) : null,
        withdrawnAt: doc.consent.withdrawnAt ? doc.consent.withdrawnAt.toISOString() : null,
        withdrawalReason: doc.consent.withdrawalReason ?? '',
      },
      status: doc.status,
      submittedAt: doc.submittedAt ? doc.submittedAt.toISOString() : null,
      approvedBy: approver ? { id: approver.id, name: approver.name } : null,
      approvedAt: doc.approvedAt ? doc.approvedAt.toISOString() : null,
      publishedAt: doc.publishedAt ? doc.publishedAt.toISOString() : null,
      unpublishedAt: doc.unpublishedAt ? doc.unpublishedAt.toISOString() : null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  });
}

export async function listPublishedShowcaseCases(query?: { tag?: string }) {
  const filter: Record<string, unknown> = {
    status: 'Published',
    'consent.obtained': true,
  };
  if (query?.tag?.trim()) {
    filter.tags = { $regex: new RegExp(`^${escapeRegExp(query.tag.trim())}$`, 'i') };
  }

  const docs = await ShowcaseCase.find(filter).sort({ publishedAt: -1, updatedAt: -1 });
  const cases = await serializeShowcaseForPublic(docs);

  const allPublishedTagsDocs = await ShowcaseCase.find({
    status: 'Published',
    'consent.obtained': true,
  }).select('tags');
  const availableTags = Array.from(
    new Set(allPublishedTagsDocs.flatMap((d) => d.tags.map((t) => t.trim())).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  return { cases, availableTags };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function listShowcaseDrafts(
  query: { status?: ShowcaseStatus; doctorId?: string; tag?: string },
  actor: AuthPrincipal,
) {
  const filter: Record<string, unknown> = {};
  if (actor.roles.includes('admin')) {
    if (query.doctorId) {
      filter.doctorId = new mongoose.Types.ObjectId(query.doctorId);
    }
  } else {
    filter.doctorId = new mongoose.Types.ObjectId(actor.id);
  }

  if (query.status) {
    filter.status = query.status;
  }
  if (query.tag?.trim()) {
    filter.tags = { $regex: new RegExp(`^${escapeRegExp(query.tag.trim())}$`, 'i') };
  }

  const docs = await ShowcaseCase.find(filter).sort({ updatedAt: -1 });
  return { cases: await serializeShowcaseForStaff(docs) };
}

export async function getShowcaseCaseById(id: string, actor: AuthPrincipal) {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  const isPublicVisible = doc.status === 'Published' && doc.consent.obtained;
  if (!isPublicVisible && !canReadShowcaseDraft(actor, String(doc.doctorId))) {
    throw new ForbiddenError('You do not have permission to view this showcase draft');
  }
  const [serialized] = await serializeShowcaseForStaff([doc]);
  return { caseItem: serialized! };
}

export interface CreateShowcaseInput {
  doctorId?: string;
  title: string;
  tags?: string[];
  story: {
    problem: string;
    treatment: string;
    outcome: string;
  };
  durationText?: string;
  ageBand?: string;
  gender?: PatientGender;
  identifiersRemoved?: boolean;
  consent?: {
    obtained: boolean;
    date?: Date;
    recordedBy?: string;
  };
}

export async function createShowcaseCase(
  input: CreateShowcaseInput,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const tags = normalizeTags(input.tags);
  assertNoShowcasePii([
    { field: 'title', value: input.title },
    { field: 'problem', value: input.story.problem },
    { field: 'treatment', value: input.story.treatment },
    { field: 'outcome', value: input.story.outcome },
    { field: 'durationText', value: input.durationText },
    ...tags.map((tag, idx) => ({ field: `tags[${idx}]`, value: tag })),
  ]);

  let targetDoctorId = actor.id;
  if (input.doctorId && actor.roles.includes('admin')) {
    const docUser = await User.findById(input.doctorId).select('_id roles isActive');
    if (!docUser || !docUser.roles.includes('doctor')) {
      throw new NotFoundError('Target doctor not found');
    }
    targetDoctorId = docUser.id;
  }

  const consentObtained = Boolean(input.consent?.obtained);
  const actorUser = await User.findById(actor.id).select('name');

  const doc = await ShowcaseCase.create({
    doctorId: new mongoose.Types.ObjectId(targetDoctorId),
    title: input.title.trim(),
    tags,
    story: {
      problem: input.story.problem.trim(),
      treatment: input.story.treatment.trim(),
      outcome: input.story.outcome.trim(),
    },
    durationText: input.durationText?.trim() ?? '',
    ageBand: input.ageBand?.trim() || undefined,
    gender: input.gender,
    identifiersRemoved: Boolean(input.identifiersRemoved),
    consent: {
      obtained: consentObtained,
      ...(input.consent?.date ? { date: input.consent.date } : {}),
      ...(consentObtained
        ? {
            recordedBy: input.consent?.recordedBy?.trim() || actorUser?.name || 'Clinic Staff',
            recordedById: new mongoose.Types.ObjectId(actor.id),
          }
        : input.consent?.recordedBy?.trim()
          ? { recordedBy: input.consent.recordedBy.trim() }
          : {}),
    },
    status: 'Draft',
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.create',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { status: doc.status, doctorId: String(doc.doctorId) },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export interface UpdateShowcaseInput {
  title?: string;
  tags?: string[];
  story?: {
    problem?: string;
    treatment?: string;
    outcome?: string;
  };
  durationText?: string;
  ageBand?: string | null;
  gender?: PatientGender | null;
  identifiersRemoved?: boolean;
  consent?: {
    obtained?: boolean;
    date?: Date | null;
    recordedBy?: string | null;
  };
}

export async function updateShowcaseCase(
  id: string,
  input: UpdateShowcaseInput,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  const nextTitle = input.title !== undefined ? input.title.trim() : doc.title;
  const nextTags = input.tags !== undefined ? normalizeTags(input.tags) : doc.tags;
  const nextProblem =
    input.story?.problem !== undefined ? input.story.problem.trim() : doc.story.problem;
  const nextTreatment =
    input.story?.treatment !== undefined ? input.story.treatment.trim() : doc.story.treatment;
  const nextOutcome =
    input.story?.outcome !== undefined ? input.story.outcome.trim() : doc.story.outcome;
  const nextDuration =
    input.durationText !== undefined ? input.durationText.trim() : doc.durationText;

  assertNoShowcasePii([
    { field: 'title', value: nextTitle },
    { field: 'problem', value: nextProblem },
    { field: 'treatment', value: nextTreatment },
    { field: 'outcome', value: nextOutcome },
    { field: 'durationText', value: nextDuration },
    ...nextTags.map((tag, idx) => ({ field: `tags[${idx}]`, value: tag })),
  ]);

  doc.title = nextTitle;
  doc.tags = nextTags;
  doc.story = {
    problem: nextProblem,
    treatment: nextTreatment,
    outcome: nextOutcome,
  };
  doc.durationText = nextDuration;

  if (input.ageBand !== undefined) {
    doc.ageBand = input.ageBand === null || input.ageBand === '' ? undefined : input.ageBand.trim();
  }
  if (input.gender !== undefined) {
    doc.gender = input.gender === null ? undefined : input.gender;
  }
  if (input.identifiersRemoved !== undefined) {
    doc.identifiersRemoved = input.identifiersRemoved;
  }

  if (input.consent) {
    if (input.consent.obtained !== undefined) {
      doc.consent.obtained = input.consent.obtained;
      if (input.consent.obtained) {
        doc.consent.withdrawnAt = undefined;
        doc.consent.withdrawnBy = undefined;
        doc.consent.withdrawalReason = undefined;
        if (!doc.consent.recordedById) {
          doc.consent.recordedById = new mongoose.Types.ObjectId(actor.id);
        }
      }
    }
    if (input.consent.date !== undefined) {
      doc.consent.date = input.consent.date ?? undefined;
    }
    if (input.consent.recordedBy !== undefined) {
      doc.consent.recordedBy =
        input.consent.recordedBy === null || input.consent.recordedBy === ''
          ? undefined
          : input.consent.recordedBy.trim();
    }
  }

  // Editing an already-published case requires re-approval so unapproved text never stays live.
  if (doc.status === 'Published') {
    doc.status = doc.consent.obtained ? 'Draft' : 'Unpublished';
    doc.approvedBy = undefined;
    doc.approvedAt = undefined;
    doc.publishedAt = undefined;
  }

  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.update',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { status: doc.status },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function addShowcaseImage(
  id: string,
  file: { buffer: Buffer; mimetype: string },
  input: { kind: ShowcaseImageKind; alt: string; caption?: string },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  if (doc.images.length >= MAX_SHOWCASE_IMAGES) {
    throw new ConflictError(
      `A showcase case can contain at most ${MAX_SHOWCASE_IMAGES} images`,
      undefined,
      'SHOWCASE_IMAGE_LIMIT',
    );
  }

  const alt = input.alt.trim();
  const caption = input.caption?.trim() ?? '';
  if (!alt) {
    throw new BadRequestError('Descriptive alt text is required for every showcase image');
  }
  assertNoShowcasePii([
    { field: 'alt', value: alt },
    { field: 'caption', value: caption },
  ]);

  const saved = await saveUploadedBuffer(file.buffer, file.mimetype, {
    strictImageValidation: true,
    allowedMimes: SHOWCASE_IMAGE_MIMES,
    maxDimension: MAX_SHOWCASE_IMAGE_DIMENSION,
  });

  doc.images.push({
    _id: new mongoose.Types.ObjectId(),
    key: saved.storageKey,
    caption,
    alt,
    kind: input.kind,
    mime: saved.mime as 'image/jpeg' | 'image/png' | 'image/webp',
    size: saved.size,
  });

  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.image_upload',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { kind: input.kind, mime: saved.mime, size: saved.size },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function updateShowcaseImageMeta(
  id: string,
  imageId: string,
  input: { kind?: ShowcaseImageKind; alt?: string; caption?: string },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  const img = doc.images.find((i) => String(i._id) === imageId);
  if (!img) {
    throw new NotFoundError('Showcase image not found');
  }

  const nextAlt = input.alt !== undefined ? input.alt.trim() : img.alt;
  const nextCaption = input.caption !== undefined ? input.caption.trim() : img.caption;
  if (!nextAlt) {
    throw new BadRequestError('Descriptive alt text is required for every showcase image');
  }
  assertNoShowcasePii([
    { field: 'alt', value: nextAlt },
    { field: 'caption', value: nextCaption },
  ]);

  img.alt = nextAlt;
  img.caption = nextCaption;
  if (input.kind) {
    img.kind = input.kind;
  }
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.image_update',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { imageId },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function removeShowcaseImage(
  id: string,
  imageId: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  const idx = doc.images.findIndex((i) => String(i._id) === imageId);
  if (idx === -1) {
    throw new NotFoundError('Showcase image not found');
  }
  doc.images.splice(idx, 1);
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.image_remove',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { imageId },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function uploadShowcaseConsentFile(
  id: string,
  file: { buffer: Buffer; mimetype: string },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  const saved = await saveUploadedBuffer(file.buffer, file.mimetype, {
    strictImageValidation: true,
  });

  doc.consent.fileKey = saved.storageKey;
  doc.consent.fileMime = saved.mime;
  doc.consent.fileSize = saved.size;
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.consent_file_upload',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { mime: saved.mime, size: saved.size },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function submitShowcaseForApproval(
  id: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  if (doc.status === 'Published') {
    throw new ConflictError('Showcase case is already published');
  }

  assertConsentAndAnonymizationGate(doc);

  doc.status = 'Pending approval';
  doc.submittedAt = new Date();
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.submit',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { status: doc.status },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function approveShowcaseCase(
  id: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }

  assertConsentAndAnonymizationGate(doc);

  const now = new Date();
  doc.status = 'Published';
  doc.approvedBy = new mongoose.Types.ObjectId(actor.id);
  doc.approvedAt = now;
  doc.publishedAt = now;
  doc.unpublishedAt = undefined;
  doc.unpublishedBy = undefined;
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.approve',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { status: doc.status },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function unpublishShowcaseCase(
  id: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }
  assertOwnerOrAdmin(doc, actor);

  doc.status = 'Unpublished';
  doc.unpublishedAt = new Date();
  doc.unpublishedBy = new mongoose.Types.ObjectId(actor.id);
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.unpublish',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { status: doc.status },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function withdrawShowcaseConsent(
  id: string,
  reason: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedStaffShowcaseCase> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }

  const now = new Date();
  doc.consent.obtained = false;
  doc.consent.withdrawnAt = now;
  doc.consent.withdrawnBy = new mongoose.Types.ObjectId(actor.id);
  doc.consent.withdrawalReason = reason.trim() || 'Consent withdrawn by patient';
  doc.status = 'Unpublished';
  doc.unpublishedAt = now;
  doc.unpublishedBy = new mongoose.Types.ObjectId(actor.id);
  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.withdraw_consent',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    diff: { status: doc.status, consentObtained: false },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeShowcaseForStaff([doc]);
  return serialized!;
}

export async function softDeleteShowcaseCase(
  id: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<void> {
  const doc = await ShowcaseCase.findById(id);
  if (!doc) {
    throw new NotFoundError('Showcase case not found');
  }

  doc.status = 'Unpublished';
  await markSoftDeleted(doc, actor.id);

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'showcase.soft_delete',
    entity: 'ShowcaseCase',
    entityId: doc.id,
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });
}

export type ShowcaseIdLike = Types.ObjectId | string;
