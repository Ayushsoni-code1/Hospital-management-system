import mongoose, { type ClientSession, type Types } from 'mongoose';
import { Attachment, type AttachmentDocument } from '../models/Attachment.js';
import { ClinicalNote } from '../models/ClinicalNote.js';
import { nextSequence } from '../models/Counter.js';
import { Patient, type PatientDocument } from '../models/Patient.js';
import { TreatmentPlan } from '../models/TreatmentPlan.js';
import { User } from '../models/User.js';
import { Visit } from '../models/Visit.js';
import { getISTDateKey } from '../utils/time.js';
import { createSignedReadUrl } from './storage.service.js';

export type PatientBadge = 'NEW' | 'RETURNING';

export interface SerializedOtherMedication {
  id: string;
  name: string;
  dose: string;
  prescribedBy: 'this_clinic' | 'other_doctor' | 'self';
  since: string;
  active: boolean;
  updatedAt: string;
}

export interface SerializedOtherTreatment {
  id: string;
  description: string;
  provider: string;
  prescribedBy: 'this_clinic' | 'other_doctor' | 'self';
  since: string;
  active: boolean;
  updatedAt: string;
}

export interface SerializedPatient {
  id: string;
  uhid: string;
  name: string;
  gender: 'male' | 'female' | 'other';
  dob: string | null;
  ageYears: number | null;
  displayAgeYears: number | null;
  mobile: string;
  altMobile: string;
  email: string;
  address: {
    line: string;
    city: string;
    pin: string;
  };
  bloodGroup: string;
  emergencyContact: {
    name: string;
    relation: string;
    mobile: string;
  };
  referredBy: string;
  idProof: {
    type: string;
    last4: string;
  } | null;
  photoUrl: string | null;
  allergies: string[];
  chronicConditions: string[];
  otherMedications: SerializedOtherMedication[];
  otherTreatments: SerializedOtherTreatment[];
  consent: {
    given: boolean;
    givenAt: string;
    recordedBy: string;
  };
  initialChiefComplaint: string;
  createdAt: string;
  updatedAt: string;
}

export interface PatientSummary {
  statusBadge: PatientBadge;
  firstVisitDate: string | null;
  lastVisitDate: string | null;
  visitCount: number;
  lastDoctor: {
    id: string;
    name: string;
    speciality: string;
  } | null;
  activeTreatmentPlans: Array<{
    id: string;
    title: string;
    estimatedTotalPaise: number;
    status: string;
    doctorName: string;
  }>;
  totalBilledPaise: number;
  totalPaidPaise: number;
  outstandingBalancePaise: number;
  historyTimeline: Array<{
    visitId: string;
    date: string;
    doctorId: string;
    doctorName: string;
    type: string;
    chiefComplaint: string;
    diagnosis: string;
    treatmentDone: string;
    medicines: string[];
  }>;
}

export interface SerializedAttachment {
  id: string;
  patientId: string;
  visitId: string | null;
  kind: 'report' | 'xray' | 'photo' | 'consent';
  title: string;
  originalName: string;
  mime: string;
  size: number;
  url: string;
  createdAt: string;
}

export function computeDisplayAgeYears(dob?: Date | null, ageYears?: number | null): number | null {
  if (dob instanceof Date && !Number.isNaN(dob.getTime())) {
    const todayKey = getISTDateKey(new Date());
    const dobKey = getISTDateKey(dob);
    const [ty, tm, td] = todayKey.split('-').map(Number) as [number, number, number];
    const [dy, dm, dd] = dobKey.split('-').map(Number) as [number, number, number];
    let age = ty - dy;
    if (tm < dm || (tm === dm && td < dd)) {
      age -= 1;
    }
    return Math.max(0, age);
  }
  if (typeof ageYears === 'number' && Number.isFinite(ageYears)) {
    return ageYears;
  }
  return null;
}

export function serializePatient(patient: PatientDocument): SerializedPatient {
  return {
    id: patient.id,
    uhid: patient.uhid,
    name: patient.name,
    gender: patient.gender,
    dob: patient.dob ? patient.dob.toISOString() : null,
    ageYears: patient.ageYears ?? null,
    displayAgeYears: computeDisplayAgeYears(patient.dob, patient.ageYears),
    mobile: patient.mobile,
    altMobile: patient.altMobile ?? '',
    email: patient.email ?? '',
    address: {
      line: patient.address?.line ?? '',
      city: patient.address?.city ?? '',
      pin: patient.address?.pin ?? '',
    },
    bloodGroup: patient.bloodGroup ?? '',
    emergencyContact: {
      name: patient.emergencyContact?.name ?? '',
      relation: patient.emergencyContact?.relation ?? '',
      mobile: patient.emergencyContact?.mobile ?? '',
    },
    referredBy: patient.referredBy ?? '',
    idProof: patient.idProof
      ? {
          type: patient.idProof.type,
          last4: patient.idProof.last4,
        }
      : null,
    photoUrl: patient.photoKey ? createSignedReadUrl(patient.photoKey, 300) : null,
    allergies: patient.allergies ?? [],
    chronicConditions: patient.chronicConditions ?? [],
    otherMedications: (patient.otherMedications ?? []).map((m) => ({
      id: String(m._id),
      name: m.name,
      dose: m.dose ?? '',
      prescribedBy: m.prescribedBy,
      since: m.since ?? '',
      active: m.active,
      updatedAt: m.updatedAt.toISOString(),
    })),
    otherTreatments: (patient.otherTreatments ?? []).map((tr) => ({
      id: String(tr._id),
      description: tr.description,
      provider: tr.provider ?? '',
      prescribedBy: tr.prescribedBy,
      since: tr.since ?? '',
      active: tr.active,
      updatedAt: tr.updatedAt.toISOString(),
    })),
    consent: {
      given: patient.consent.given,
      givenAt: patient.consent.givenAt.toISOString(),
      recordedBy: patient.consent.recordedBy,
    },
    initialChiefComplaint: patient.initialChiefComplaint ?? '',
    createdAt: patient.createdAt.toISOString(),
    updatedAt: patient.updatedAt.toISOString(),
  };
}

export function serializeAttachment(att: AttachmentDocument): SerializedAttachment {
  return {
    id: att.id,
    patientId: String(att.patientId),
    visitId: att.visitId ? String(att.visitId) : null,
    kind: att.kind,
    title: att.title ?? '',
    originalName: att.originalName ?? '',
    mime: att.mime,
    size: att.size,
    url: createSignedReadUrl(att.storageKey, 300),
    createdAt: att.createdAt.toISOString(),
  };
}

export async function generateNextUhid(session?: ClientSession): Promise<string> {
  const year = getISTDateKey(new Date()).slice(0, 4);
  const seq = await nextSequence(`uhid:${year}`, session);
  return `CL-${year}-${String(seq).padStart(6, '0')}`;
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type DuplicateMatchReason = 'exact_mobile_name_dob' | 'mobile' | 'name_dob';

export interface DuplicateMatchItem {
  id: string;
  uhid: string;
  name: string;
  gender: string;
  dob: string | null;
  ageYears: number | null;
  displayAgeYears: number | null;
  mobile: string;
  reasons: DuplicateMatchReason[];
}

export async function findPotentialDuplicates(input: {
  mobile: string;
  name: string;
  dob?: Date;
}): Promise<DuplicateMatchItem[]> {
  const normalizedTargetName = normalizeName(input.name);
  const targetDobKey = input.dob ? getISTDateKey(input.dob) : null;

  const orConditions: Record<string, unknown>[] = [{ mobile: input.mobile }];
  if (normalizedTargetName && targetDobKey) {
    const startOfDay = new Date(`${targetDobKey}T00:00:00.000Z`);
    startOfDay.setUTCDate(startOfDay.getUTCDate() - 1);
    const endOfDay = new Date(`${targetDobKey}T23:59:59.999Z`);
    endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);
    const namePattern = escapeRegex(normalizedTargetName).replace(/\s+/g, '\\s+');
    orConditions.push({
      name: new RegExp(`^${namePattern}$`, 'i'),
      dob: { $gte: startOfDay, $lte: endOfDay },
    });
  }

  const candidates = await Patient.find({ $or: orConditions })
    .select('uhid name gender dob ageYears mobile')
    .limit(50);

  const matches: DuplicateMatchItem[] = [];
  for (const cand of candidates) {
    const sameMobile = cand.mobile === input.mobile;
    const sameName = normalizeName(cand.name) === normalizedTargetName;
    const candDobKey = cand.dob ? getISTDateKey(cand.dob) : null;
    const sameDob = Boolean(targetDobKey && candDobKey && targetDobKey === candDobKey);
    const sameNameAndDob = sameName && sameDob;

    const reasons: DuplicateMatchReason[] = [];
    if (sameMobile && sameNameAndDob) {
      reasons.push('exact_mobile_name_dob');
    }
    if (sameMobile) {
      reasons.push('mobile');
    }
    if (sameNameAndDob) {
      reasons.push('name_dob');
    }

    if (reasons.length > 0) {
      matches.push({
        id: cand.id,
        uhid: cand.uhid,
        name: cand.name,
        gender: cand.gender,
        dob: cand.dob ? cand.dob.toISOString() : null,
        ageYears: cand.ageYears ?? null,
        displayAgeYears: computeDisplayAgeYears(cand.dob, cand.ageYears),
        mobile: cand.mobile,
        reasons,
      });
    }
  }

  return matches;
}

function damerauLevenshtein(a: string, b: string): number {
  const lenA = a.length;
  const lenB = b.length;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () => Array<number>(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= lenB; j += 1) dp[0]![j] = j;

  for (let i = 1; i <= lenA; i += 1) {
    for (let j = 1; j <= lenB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = val;
    }
  }
  return dp[lenA]![lenB]!;
}

function scoreNameMatch(query: string, fullName: string): number {
  const qNorm = normalizeName(query);
  const nameNorm = normalizeName(fullName);
  if (!qNorm) return 1;
  if (nameNorm === qNorm) return 100;
  if (nameNorm.startsWith(qNorm)) return 90;
  if (nameNorm.includes(qNorm)) return 80;

  const qTokens = qNorm.split(' ').filter(Boolean);
  const nameTokens = nameNorm.split(' ').filter(Boolean);
  if (qTokens.length === 0 || nameTokens.length === 0) return 0;

  let matchedScore = 0;
  for (const qt of qTokens) {
    let bestTokenScore = 0;
    const maxAllowedDist = qt.length <= 3 ? 1 : qt.length <= 6 ? 1 : 2;
    for (const nt of nameTokens) {
      if (nt.startsWith(qt)) {
        bestTokenScore = Math.max(bestTokenScore, 75);
        continue;
      }
      if (nt.includes(qt)) {
        bestTokenScore = Math.max(bestTokenScore, 65);
        continue;
      }
      if (Math.abs(nt.length - qt.length) <= maxAllowedDist) {
        const dist = damerauLevenshtein(qt, nt);
        if (dist <= maxAllowedDist) {
          bestTokenScore = Math.max(bestTokenScore, 60 - dist * 15);
        }
      } else if (nt.length > qt.length && qt.length >= 3) {
        // Fuzzy prefix match against truncated word prefix
        const prefix = nt.slice(0, qt.length);
        const dist = damerauLevenshtein(qt, prefix);
        if (dist <= 1) {
          bestTokenScore = Math.max(bestTokenScore, 50 - dist * 10);
        }
      }
    }
    if (bestTokenScore === 0) {
      return 0;
    }
    matchedScore += bestTokenScore;
  }

  return matchedScore / qTokens.length;
}

interface RawVisitDoc {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId?: Types.ObjectId;
  date?: string;
  type?: string;
  chiefComplaint?: string;
  status?: string;
  checkInAt?: Date;
  createdAt?: Date;
}

interface RawClinicalNoteDoc {
  _id: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId?: Types.ObjectId;
  diagnosis?: string;
  treatmentDone?: string;
  prescription?: Array<{
    drug?: string;
    dose?: string;
    frequency?: string;
    duration?: string;
  }>;
}

interface RawTreatmentPlanDoc {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId?: Types.ObjectId;
  title?: string;
  estimatedTotalPaise?: number;
  status?: string;
}

interface RawInvoiceDoc {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  kind?: 'invoice' | 'credit_note';
  creditNoteForInvoiceId?: Types.ObjectId;
  status?: string;
  totalPaise?: number;
}

interface RawPaymentDoc {
  _id: Types.ObjectId;
  invoiceId?: Types.ObjectId;
  patientId: Types.ObjectId;
  amountPaise?: number;
}

async function fetchBatchSummaryStats(patientIds: Types.ObjectId[]): Promise<
  Map<
    string,
    {
      visitCount: number;
      statusBadge: PatientBadge;
      lastVisitDate: string | null;
      lastDoctorName: string | null;
      outstandingBalancePaise: number;
    }
  >
> {
  const result = new Map<
    string,
    {
      visitCount: number;
      statusBadge: PatientBadge;
      lastVisitDate: string | null;
      lastDoctorName: string | null;
      outstandingBalancePaise: number;
    }
  >();

  for (const pid of patientIds) {
    result.set(String(pid), {
      visitCount: 0,
      statusBadge: 'NEW',
      lastVisitDate: null,
      lastDoctorName: null,
      outstandingBalancePaise: 0,
    });
  }

  if (patientIds.length === 0 || !mongoose.connection.db) {
    return result;
  }

  const db = mongoose.connection.db;
  const [visits, invoices, payments] = await Promise.all([
    db
      .collection<RawVisitDoc>('visits')
      .find({
        patientId: { $in: patientIds },
        isDeleted: { $ne: true },
        status: { $nin: ['Cancelled', 'No-show'] },
      })
      .sort({ checkInAt: -1, createdAt: -1 })
      .project<RawVisitDoc>({ patientId: 1, doctorId: 1, date: 1, checkInAt: 1, createdAt: 1 })
      .toArray(),
    db
      .collection<RawInvoiceDoc>('invoices')
      .find({
        patientId: { $in: patientIds },
        isDeleted: { $ne: true },
        status: { $in: ['draft', 'finalized'] },
      })
      .project<RawInvoiceDoc>({
        _id: 1,
        patientId: 1,
        kind: 1,
        creditNoteForInvoiceId: 1,
        totalPaise: 1,
      })
      .toArray(),
    db
      .collection<RawPaymentDoc>('payments')
      .find({
        patientId: { $in: patientIds },
        isDeleted: { $ne: true },
      })
      .project<RawPaymentDoc>({ invoiceId: 1, patientId: 1, amountPaise: 1 })
      .toArray(),
  ]);

  const doctorIds = Array.from(
    new Set(visits.map((v) => (v.doctorId ? String(v.doctorId) : '')).filter(Boolean)),
  );
  const doctors =
    doctorIds.length > 0
      ? await User.find({ _id: { $in: doctorIds } })
          .setOptions({ includeDeleted: true })
          .select('name')
      : [];
  const doctorNameMap = new Map(doctors.map((d) => [d.id, d.name]));

  const creditedInvoiceIds = new Set<string>(
    invoices
      .filter((inv) => inv.kind === 'credit_note' && inv.creditNoteForInvoiceId)
      .map((inv) => String(inv.creditNoteForInvoiceId)),
  );

  const activeInvoicesById = new Map<string, { patientId: string; totalPaise: number }>();
  for (const inv of invoices) {
    if (inv.kind === 'credit_note' || creditedInvoiceIds.has(String(inv._id))) continue;
    activeInvoicesById.set(String(inv._id), {
      patientId: String(inv.patientId),
      totalPaise: inv.totalPaise ?? 0,
    });
  }

  const paidByInvoice = new Map<string, number>();
  const unlinkedPaidByPatient = new Map<string, number>();
  for (const pay of payments) {
    const pid = String(pay.patientId);
    if (pay.invoiceId) {
      const invId = String(pay.invoiceId);
      if (!activeInvoicesById.has(invId)) continue;
      paidByInvoice.set(invId, (paidByInvoice.get(invId) ?? 0) + (pay.amountPaise ?? 0));
    } else {
      unlinkedPaidByPatient.set(
        pid,
        (unlinkedPaidByPatient.get(pid) ?? 0) + (pay.amountPaise ?? 0),
      );
    }
  }

  const outstandingByPatient = new Map<string, number>();
  for (const [invId, inv] of activeInvoicesById.entries()) {
    const invPaid = Math.max(0, paidByInvoice.get(invId) ?? 0);
    const invBalance = Math.max(0, inv.totalPaise - invPaid);
    outstandingByPatient.set(
      inv.patientId,
      (outstandingByPatient.get(inv.patientId) ?? 0) + invBalance,
    );
  }

  for (const visit of visits) {
    const pid = String(visit.patientId);
    const entry = result.get(pid);
    if (!entry) continue;
    entry.visitCount += 1;
    entry.statusBadge = 'RETURNING';
    if (!entry.lastVisitDate) {
      entry.lastVisitDate =
        visit.checkInAt?.toISOString() ??
        visit.createdAt?.toISOString() ??
        (visit.date ? `${visit.date}T00:00:00.000Z` : null);
      entry.lastDoctorName = visit.doctorId
        ? (doctorNameMap.get(String(visit.doctorId)) ?? null)
        : null;
    }
  }

  for (const [pid, entry] of result.entries()) {
    const invOutstanding = outstandingByPatient.get(pid) ?? 0;
    const unlinkedPaid = Math.max(0, unlinkedPaidByPatient.get(pid) ?? 0);
    entry.outstandingBalancePaise = Math.max(0, invOutstanding - unlinkedPaid);
  }

  return result;
}

export async function searchPatients(input: { q?: string; page: number; limit: number }) {
  const q = (input.q ?? '').trim();
  const skip = (input.page - 1) * input.limit;

  if (!q) {
    const [docs, total] = await Promise.all([
      Patient.find({}).sort({ createdAt: -1 }).skip(skip).limit(input.limit),
      Patient.countDocuments({}),
    ]);
    const statsMap = await fetchBatchSummaryStats(docs.map((d) => d._id));
    return {
      items: docs.map((doc) => {
        const stats = statsMap.get(doc.id);
        return {
          ...serializePatient(doc),
          visitCount: stats?.visitCount ?? 0,
          statusBadge: stats?.statusBadge ?? ('NEW' as PatientBadge),
          lastVisitDate: stats?.lastVisitDate ?? null,
          lastDoctorName: stats?.lastDoctorName ?? null,
          outstandingBalancePaise: stats?.outstandingBalancePaise ?? 0,
        };
      }),
      total,
      page: input.page,
      limit: input.limit,
    };
  }

  const digits = q.replace(/\D/g, '');
  const escapedQ = escapeRegex(q);
  const directOr: Record<string, unknown>[] = [
    { uhid: new RegExp(escapedQ, 'i') },
    { name: new RegExp(escapedQ, 'i') },
  ];
  if (digits.length >= 3) {
    const escapedDigits = escapeRegex(digits);
    directOr.push({ mobile: new RegExp(escapedDigits) });
    directOr.push({ altMobile: new RegExp(escapedDigits) });
  }

  const directMatches = await Patient.find({ $or: directOr }).sort({ createdAt: -1 }).limit(100);
  const scoredMap = new Map<string, { doc: PatientDocument; score: number }>();

  for (const doc of directMatches) {
    let score: number;
    if (doc.uhid.toLowerCase() === q.toLowerCase()) score = 120;
    else if (doc.uhid.toLowerCase().includes(q.toLowerCase())) score = 105;
    else if (
      digits.length >= 4 &&
      (doc.mobile.includes(digits) || doc.altMobile?.includes(digits))
    ) {
      score = doc.mobile.endsWith(digits) ? 110 : 95;
    } else {
      score = scoreNameMatch(q, doc.name);
    }
    scoredMap.set(doc.id, { doc, score: Math.max(score, 40) });
  }

  // Typo-tolerant fallback scan when alphabetic query has few direct hits
  const alphaOnly = q
    .replace(/[^a-zA-Z\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (alphaOnly.length >= 3 && scoredMap.size < input.limit) {
    const candidateDocs = await Patient.find({})
      .select('_id name')
      .sort({ createdAt: -1 })
      .limit(500);
    const fuzzyIdsToLoad: Array<{ id: Types.ObjectId; score: number }> = [];
    for (const cand of candidateDocs) {
      if (scoredMap.has(cand.id)) continue;
      const fuzzyScore = scoreNameMatch(alphaOnly, cand.name);
      if (fuzzyScore >= 30) {
        fuzzyIdsToLoad.push({ id: cand._id, score: fuzzyScore });
      }
    }
    if (fuzzyIdsToLoad.length > 0) {
      const topFuzzy = fuzzyIdsToLoad
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.max(100, skip + input.limit));
      const scoreById = new Map(topFuzzy.map((f) => [String(f.id), f.score]));
      const loadedDocs = await Patient.find({ _id: { $in: topFuzzy.map((f) => f.id) } });
      for (const doc of loadedDocs) {
        scoredMap.set(doc.id, { doc, score: scoreById.get(doc.id) ?? 30 });
      }
    }
  }

  const sorted = Array.from(scoredMap.values()).sort((a, b) => b.score - a.score);
  const total = sorted.length;
  const pagedDocs = sorted.slice(skip, skip + input.limit).map((item) => item.doc);
  const statsMap = await fetchBatchSummaryStats(pagedDocs.map((d) => d._id));

  return {
    items: pagedDocs.map((doc) => {
      const stats = statsMap.get(doc.id);
      return {
        ...serializePatient(doc),
        visitCount: stats?.visitCount ?? 0,
        statusBadge: stats?.statusBadge ?? ('NEW' as PatientBadge),
        lastVisitDate: stats?.lastVisitDate ?? null,
        lastDoctorName: stats?.lastDoctorName ?? null,
        outstandingBalancePaise: stats?.outstandingBalancePaise ?? 0,
      };
    }),
    total,
    page: input.page,
    limit: input.limit,
  };
}

export async function getPatientSummary(patientId: Types.ObjectId): Promise<PatientSummary> {
  const emptySummary: PatientSummary = {
    statusBadge: 'NEW',
    firstVisitDate: null,
    lastVisitDate: null,
    visitCount: 0,
    lastDoctor: null,
    activeTreatmentPlans: [],
    totalBilledPaise: 0,
    totalPaidPaise: 0,
    outstandingBalancePaise: 0,
    historyTimeline: [],
  };

  if (!mongoose.connection.db) {
    return emptySummary;
  }

  const db = mongoose.connection.db;
  const [visits, notes, plans, invoices, payments] = await Promise.all([
    Visit.find({
      patientId,
      status: { $nin: ['Cancelled', 'No-show'] },
    })
      .sort({ checkInAt: -1, createdAt: -1 })
      .select('patientId doctorId date type chiefComplaint checkInAt createdAt')
      .lean<RawVisitDoc[]>(),
    ClinicalNote.find({ patientId })
      // Strictly project summary-only clinical fields; NEVER fetch privateNote or sharedNotes here
      .select('visitId patientId doctorId diagnosis treatmentDone prescription')
      .lean<RawClinicalNoteDoc[]>(),
    TreatmentPlan.find({
      patientId,
      status: { $in: ['active', 'in_progress', 'planned'] },
    })
      .select('doctorId title estimatedTotalPaise status')
      .lean<RawTreatmentPlanDoc[]>(),
    db
      .collection<RawInvoiceDoc>('invoices')
      .find({
        patientId,
        isDeleted: { $ne: true },
        status: { $in: ['draft', 'finalized'] },
      })
      .project<RawInvoiceDoc>({ _id: 1, kind: 1, creditNoteForInvoiceId: 1, totalPaise: 1 })
      .toArray(),
    db
      .collection<RawPaymentDoc>('payments')
      .find({
        patientId,
        isDeleted: { $ne: true },
      })
      .project<RawPaymentDoc>({ _id: 1, invoiceId: 1, amountPaise: 1 })
      .toArray(),
  ]);

  const doctorIds = Array.from(
    new Set(
      [...visits.map((v) => v.doctorId), ...plans.map((p) => p.doctorId)]
        .filter((id): id is Types.ObjectId => Boolean(id))
        .map(String),
    ),
  );
  const doctors =
    doctorIds.length > 0
      ? await User.find({ _id: { $in: doctorIds } })
          .setOptions({ includeDeleted: true })
          .select('name doctorProfile')
      : [];
  const doctorMap = new Map(doctors.map((d) => [d.id, d]));

  const notesByVisit = new Map<string, RawClinicalNoteDoc>();
  for (const note of notes) {
    notesByVisit.set(String(note.visitId), note);
  }

  const visitCount = visits.length;
  const lastVisit = visits[0];
  const firstVisit = visits[visits.length - 1];

  const resolveVisitIso = (v?: RawVisitDoc): string | null => {
    if (!v) return null;
    if (v.checkInAt) return v.checkInAt.toISOString();
    if (v.createdAt) return v.createdAt.toISOString();
    if (v.date) return `${v.date}T00:00:00.000Z`;
    return null;
  };

  const lastDocRecord = lastVisit?.doctorId ? doctorMap.get(String(lastVisit.doctorId)) : undefined;
  const lastDoctor = lastDocRecord
    ? {
        id: lastDocRecord.id,
        name: lastDocRecord.name,
        speciality: lastDocRecord.doctorProfile?.speciality ?? '',
      }
    : null;

  const creditedIds = new Set<string>(
    invoices
      .filter((inv) => inv.kind === 'credit_note' && inv.creditNoteForInvoiceId)
      .map((inv) => String(inv.creditNoteForInvoiceId)),
  );

  const activeInvoiceMap = new Map<string, number>();
  let billedPaise = 0;
  for (const inv of invoices) {
    if (inv.kind === 'credit_note') {
      billedPaise -= inv.totalPaise ?? 0;
      continue;
    }
    billedPaise += inv.totalPaise ?? 0;
    if (!creditedIds.has(String(inv._id))) {
      activeInvoiceMap.set(String(inv._id), inv.totalPaise ?? 0);
    }
  }
  billedPaise = Math.max(0, billedPaise);

  const nonCancelledInvoiceIds = new Set(invoices.map((i) => String(i._id)));
  const paidByInvoice = new Map<string, number>();
  let unlinkedPaidPaise = 0;

  for (const pay of payments) {
    if (pay.invoiceId) {
      const invId = String(pay.invoiceId);
      if (!nonCancelledInvoiceIds.has(invId)) continue;
      paidByInvoice.set(invId, (paidByInvoice.get(invId) ?? 0) + (pay.amountPaise ?? 0));
    } else {
      unlinkedPaidPaise += pay.amountPaise ?? 0;
    }
  }

  let linkedPaidPaise = 0;
  for (const paid of paidByInvoice.values()) {
    linkedPaidPaise += paid;
  }
  linkedPaidPaise = Math.max(0, linkedPaidPaise);
  let invOutstandingPaise = 0;
  for (const [invId, totalPaise] of activeInvoiceMap.entries()) {
    const invPaid = Math.max(0, paidByInvoice.get(invId) ?? 0);
    invOutstandingPaise += Math.max(0, totalPaise - invPaid);
  }
  const safeUnlinkedPaid = Math.max(0, unlinkedPaidPaise);
  const paidPaise = linkedPaidPaise + safeUnlinkedPaid;
  const outstandingBalancePaise = Math.max(0, invOutstandingPaise - safeUnlinkedPaid);

  const historyTimeline = visits.map((visit) => {
    const note = notesByVisit.get(String(visit._id));
    const docUser = visit.doctorId ? doctorMap.get(String(visit.doctorId)) : undefined;
    const medicines = (note?.prescription ?? [])
      .map((line) => [line.drug, line.dose].filter(Boolean).join(' '))
      .filter(Boolean);

    return {
      visitId: String(visit._id),
      date: resolveVisitIso(visit) ?? new Date().toISOString(),
      doctorId: visit.doctorId ? String(visit.doctorId) : '',
      doctorName: docUser?.name ?? 'Clinic Doctor',
      type: visit.type ?? 'new',
      chiefComplaint: visit.chiefComplaint ?? '',
      diagnosis: note?.diagnosis ?? '',
      treatmentDone: note?.treatmentDone ?? '',
      medicines,
    };
  });

  const activeTreatmentPlans = plans.map((p) => ({
    id: String(p._id),
    title: p.title ?? '',
    estimatedTotalPaise: p.estimatedTotalPaise ?? 0,
    status: p.status ?? 'active',
    doctorName: p.doctorId ? (doctorMap.get(String(p.doctorId))?.name ?? '') : '',
  }));

  return {
    statusBadge: visitCount > 0 ? 'RETURNING' : 'NEW',
    firstVisitDate: resolveVisitIso(firstVisit),
    lastVisitDate: resolveVisitIso(lastVisit),
    visitCount,
    lastDoctor,
    activeTreatmentPlans,
    totalBilledPaise: billedPaise,
    totalPaidPaise: paidPaise,
    outstandingBalancePaise,
    historyTimeline,
  };
}

export async function getPatientAttachments(patientId: Types.ObjectId) {
  const docs = await Attachment.find({ patientId }).sort({ createdAt: -1 });
  return docs.map(serializeAttachment);
}
