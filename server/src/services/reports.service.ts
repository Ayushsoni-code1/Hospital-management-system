import mongoose, { type Types } from 'mongoose';
import { Invoice } from '../models/Invoice.js';
import { Patient } from '../models/Patient.js';
import { PAYMENT_MODES, Payment, type PaymentMode } from '../models/Payment.js';
import { User } from '../models/User.js';
import { VISIT_STATUSES, Visit, type VisitStatus } from '../models/Visit.js';
import { BadRequestError } from '../utils/errors.js';
import {
  addISTDays,
  diffISTDays,
  getISTDateKey,
  isValidISTDateKey,
  istDateKeyToDate,
} from '../utils/time.js';
import { getOverdueInstallments } from './billing.service.js';

function emptyByMode(): Record<PaymentMode, number> {
  return {
    cash: 0,
    upi: 0,
    card: 0,
    bank_transfer: 0,
    cheque: 0,
  };
}

function resolveDateRange(
  fromIST?: string,
  toIST?: string,
  defaultSpanDays = 6,
): { fromIST: string; toIST: string; dayKeys: string[] } {
  const resolvedTo = toIST ?? getISTDateKey(new Date());
  const resolvedFrom = fromIST ?? addISTDays(resolvedTo, -defaultSpanDays);

  if (!isValidISTDateKey(resolvedFrom) || !isValidISTDateKey(resolvedTo)) {
    throw new BadRequestError('Dates must be valid YYYY-MM-DD strings in IST');
  }
  const span = diffISTDays(resolvedFrom, resolvedTo);
  if (span < 0) {
    throw new BadRequestError('"from" date must be on or before "to" date');
  }
  if (span > 365) {
    throw new BadRequestError('Report date range cannot exceed 366 days');
  }

  const dayKeys: string[] = [];
  for (let i = 0; i <= span; i += 1) {
    dayKeys.push(addISTDays(resolvedFrom, i));
  }

  return { fromIST: resolvedFrom, toIST: resolvedTo, dayKeys };
}

export async function getDailyCollectionReport(query: { from?: string; to?: string }) {
  const { fromIST, toIST, dayKeys } = resolveDateRange(query.from, query.to, 6);

  const payments = await Payment.find({
    paidDateIST: { $gte: fromIST, $lte: toIST },
  }).select('paidDateIST amountPaise mode');

  const summaryByMode = emptyByMode();
  let summaryTotalPaise = 0;
  let summaryPaymentCount = 0;
  let summaryReversalCount = 0;

  const dayMap = new Map<
    string,
    {
      dateIST: string;
      totalPaise: number;
      paymentCount: number;
      reversalCount: number;
      byMode: Record<PaymentMode, number>;
    }
  >();

  for (const dk of dayKeys) {
    dayMap.set(dk, {
      dateIST: dk,
      totalPaise: 0,
      paymentCount: 0,
      reversalCount: 0,
      byMode: emptyByMode(),
    });
  }

  for (const p of payments) {
    const mode = PAYMENT_MODES.includes(p.mode) ? p.mode : 'cash';
    summaryByMode[mode] += p.amountPaise;
    summaryTotalPaise += p.amountPaise;
    if (p.amountPaise > 0) summaryPaymentCount += 1;
    else summaryReversalCount += 1;

    const bucket = dayMap.get(p.paidDateIST);
    if (bucket) {
      bucket.byMode[mode] += p.amountPaise;
      bucket.totalPaise += p.amountPaise;
      if (p.amountPaise > 0) bucket.paymentCount += 1;
      else bucket.reversalCount += 1;
    }
  }

  const days = Array.from(dayMap.values()).sort((a, b) => b.dateIST.localeCompare(a.dateIST));

  return {
    fromIST,
    toIST,
    summary: {
      totalPaise: summaryTotalPaise,
      paymentCount: summaryPaymentCount,
      reversalCount: summaryReversalCount,
      byMode: summaryByMode,
    },
    days,
  };
}

export async function getDuesReport() {
  const [activeInvoices, allPayments, overdue] = await Promise.all([
    Invoice.find({ status: { $in: ['draft', 'finalized'] } }).select(
      '_id kind creditNoteForInvoiceId patientId totalPaise createdAt',
    ),
    Payment.aggregate<{ _id: Types.ObjectId; paidPaise: number }>([
      { $match: { isDeleted: { $ne: true } } },
      { $group: { _id: '$invoiceId', paidPaise: { $sum: '$amountPaise' } } },
    ]),
    getOverdueInstallments(new Date()),
  ]);

  const creditedIds = new Set<string>(
    activeInvoices
      .filter((inv) => inv.kind === 'credit_note' && inv.creditNoteForInvoiceId)
      .map((inv) => String(inv.creditNoteForInvoiceId)),
  );
  const paidByInvoice = new Map<string, number>(
    allPayments.map((r) => [String(r._id), r.paidPaise]),
  );

  let totalOutstandingPaise = 0;
  let unpaidInvoiceCount = 0;

  const patientBuckets = new Map<
    string,
    {
      patientId: string;
      invoiceCount: number;
      totalBilledPaise: number;
      totalPaidPaise: number;
      balancePaise: number;
      oldestCreatedAt: Date;
    }
  >();

  for (const inv of activeInvoices) {
    if (inv.kind === 'credit_note' || creditedIds.has(inv.id)) continue;
    const paid = Math.max(0, paidByInvoice.get(inv.id) ?? 0);
    const balance = Math.max(0, inv.totalPaise - paid);
    if (balance <= 0) continue;

    totalOutstandingPaise += balance;
    unpaidInvoiceCount += 1;

    const pid = String(inv.patientId);
    const existing = patientBuckets.get(pid);
    if (!existing) {
      patientBuckets.set(pid, {
        patientId: pid,
        invoiceCount: 1,
        totalBilledPaise: inv.totalPaise,
        totalPaidPaise: paid,
        balancePaise: balance,
        oldestCreatedAt: inv.createdAt,
      });
    } else {
      existing.invoiceCount += 1;
      existing.totalBilledPaise += inv.totalPaise;
      existing.totalPaidPaise += paid;
      existing.balancePaise += balance;
      if (inv.createdAt < existing.oldestCreatedAt) {
        existing.oldestCreatedAt = inv.createdAt;
      }
    }
  }

  const patientIds = Array.from(patientBuckets.keys()).map((id) => new mongoose.Types.ObjectId(id));
  const patients =
    patientIds.length > 0
      ? await Patient.find({ _id: { $in: patientIds } })
          .setOptions({ includeDeleted: true })
          .select('uhid name mobile')
      : [];
  const patientMap = new Map(patients.map((p) => [p.id, p]));

  const patientsWithDues = Array.from(patientBuckets.values())
    .map((bucket) => {
      const patient = patientMap.get(bucket.patientId);
      return {
        patientId: bucket.patientId,
        uhid: patient?.uhid ?? '',
        name: patient?.name ?? 'Unknown Patient',
        mobile: patient?.mobile ?? '',
        invoiceCount: bucket.invoiceCount,
        totalBilledPaise: bucket.totalBilledPaise,
        totalPaidPaise: bucket.totalPaidPaise,
        balancePaise: bucket.balancePaise,
        oldestInvoiceDateIST: getISTDateKey(bucket.oldestCreatedAt),
      };
    })
    .sort((a, b) => b.balancePaise - a.balancePaise);

  const overdueTotalPaise = overdue.items.reduce((sum, item) => sum + item.remainingPaise, 0);

  return {
    dateIST: overdue.dateIST,
    totalOutstandingPaise,
    unpaidInvoiceCount,
    overdueInstallmentCount: overdue.items.length,
    overdueTotalPaise,
    patientsWithDues,
    overdueInstallments: overdue.items,
  };
}

export async function getPatientCountsReport(query: { from?: string; to?: string }) {
  const { fromIST, toIST, dayKeys } = resolveDateRange(query.from, query.to, 29);

  const startUtc = istDateKeyToDate(fromIST);
  const endExclusiveUtc = istDateKeyToDate(addISTDays(toIST, 1));

  const [totalPatients, newPatients, visits] = await Promise.all([
    Patient.countDocuments({}),
    Patient.find({
      createdAt: { $gte: startUtc, $lt: endExclusiveUtc },
    }).select('createdAt'),
    Visit.find({
      date: { $gte: fromIST, $lte: toIST },
    }).select('date status type doctorId'),
  ]);

  const byStatus = Object.fromEntries(VISIT_STATUSES.map((s) => [s, 0])) as Record<
    VisitStatus,
    number
  >;
  const byType = { new: 0, 'follow-up': 0 };

  const dayMap = new Map<
    string,
    {
      dateIST: string;
      registrations: number;
      totalVisits: number;
      completedVisits: number;
      newVisits: number;
      followUpVisits: number;
    }
  >();

  for (const dk of dayKeys) {
    dayMap.set(dk, {
      dateIST: dk,
      registrations: 0,
      totalVisits: 0,
      completedVisits: 0,
      newVisits: 0,
      followUpVisits: 0,
    });
  }

  for (const p of newPatients) {
    const dk = getISTDateKey(p.createdAt);
    const bucket = dayMap.get(dk);
    if (bucket) bucket.registrations += 1;
  }

  const doctorBuckets = new Map<
    string,
    { doctorId: string; totalVisits: number; completedVisits: number }
  >();

  for (const v of visits) {
    byStatus[v.status] = (byStatus[v.status] ?? 0) + 1;
    if (v.type === 'follow-up') byType['follow-up'] += 1;
    else byType.new += 1;

    const bucket = dayMap.get(v.date);
    if (bucket) {
      bucket.totalVisits += 1;
      if (v.status === 'Completed') bucket.completedVisits += 1;
      if (v.type === 'follow-up') bucket.followUpVisits += 1;
      else bucket.newVisits += 1;
    }

    const did = String(v.doctorId);
    const dBucket = doctorBuckets.get(did) ?? {
      doctorId: did,
      totalVisits: 0,
      completedVisits: 0,
    };
    dBucket.totalVisits += 1;
    if (v.status === 'Completed') dBucket.completedVisits += 1;
    doctorBuckets.set(did, dBucket);
  }

  const doctorIds = Array.from(doctorBuckets.keys()).map((id) => new mongoose.Types.ObjectId(id));
  const doctors =
    doctorIds.length > 0
      ? await User.find({ _id: { $in: doctorIds } })
          .setOptions({ includeDeleted: true })
          .select('name')
      : [];
  const doctorMap = new Map(doctors.map((d) => [d.id, d.name]));

  const byDoctor = Array.from(doctorBuckets.values())
    .map((d) => ({
      doctorId: d.doctorId,
      doctorName: doctorMap.get(d.doctorId) ?? 'Doctor',
      totalVisits: d.totalVisits,
      completedVisits: d.completedVisits,
    }))
    .sort((a, b) => b.totalVisits - a.totalVisits);

  const days = Array.from(dayMap.values()).sort((a, b) => b.dateIST.localeCompare(a.dateIST));

  return {
    fromIST,
    toIST,
    totalPatients,
    newRegistrationsInRange: newPatients.length,
    totalVisitsInRange: visits.length,
    byStatus,
    byType,
    byDoctor,
    days,
  };
}
