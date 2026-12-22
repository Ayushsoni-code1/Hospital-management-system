import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  CreditCard,
  FileText,
  IndianRupee,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';
import { apiFetch } from '../../lib/api';
import {
  buildWhatsAppLink,
  formatDateIST,
  formatDateTimeIST,
  formatINR,
  formatISTDateKeyFromDate,
  rupeesToPaise,
} from '../../lib/format';
import type {
  InstallmentFrequency,
  InstallmentItemStatus,
  InstallmentPlanRecord,
  InvoiceRecord,
  OverdueInstallmentEntry,
  PaymentLabelStatus,
  PaymentMode,
  PaymentRecord,
  PaymentsSummaryResponse,
  ServiceRecord,
} from '../../types/billing';
import type { PatientRecord, PatientSummary } from '../../types/patient';
import { useAuth } from '../auth/authContextStore';

const PAYMENT_MODES: PaymentMode[] = ['cash', 'upi', 'card', 'bank_transfer', 'cheque'];

interface DraftLineState {
  serviceId: string;
  description: string;
  quantity: string;
  rateRupees: string;
  discountRupees: string;
  taxPct: string;
}

function emptyDraftLine(): DraftLineState {
  return {
    serviceId: '',
    description: '',
    quantity: '1',
    rateRupees: '',
    discountRupees: '0',
    taxPct: '0',
  };
}

function installmentStatusVariant(status: InstallmentItemStatus) {
  switch (status) {
    case 'Paid':
      return 'green' as const;
    case 'Partial':
      return 'blue' as const;
    case 'Overdue':
      return 'red' as const;
    case 'Pending':
      return 'amber' as const;
  }
}

function paymentStatusVariant(status: PaymentLabelStatus) {
  switch (status) {
    case 'PAID':
      return 'green' as const;
    case 'PARTLY PAID':
      return 'amber' as const;
    case 'DUE':
      return 'red' as const;
  }
}

function addDaysToKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function ReceptionPaymentsPanel({
  selectedPatient,
  onSelectPatient,
  onOpenBillTab,
}: {
  selectedPatient: PatientRecord | null;
  onSelectPatient: (patientId: string) => void;
  onOpenBillTab?: (invoiceId: string) => void;
}) {
  const { t } = useTranslation();

  const summaryQuery = useQuery({
    queryKey: ['payments', 'summary'],
    queryFn: () => apiFetch<PaymentsSummaryResponse>('/api/payments/summary'),
  });

  const overdueQuery = useQuery({
    queryKey: ['payments', 'overdue'],
    queryFn: () =>
      apiFetch<{ dateIST: string; items: OverdueInstallmentEntry[] }>('/api/payments/overdue'),
  });

  const summary = summaryQuery.data;
  const overdueItems = overdueQuery.data?.items ?? [];

  return (
    <div className="space-y-4">
      {/* Collection Summary & Total Outstanding */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-slate-600">{t('billing.todayCollection')}</p>
            <p className="mt-1 text-xl font-semibold text-emerald-800">
              {formatINR(summary?.todayTotalPaise ?? 0)}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
              {PAYMENT_MODES.map((mode) => {
                const amt = summary?.byMode?.[mode] ?? 0;
                if (amt === 0) return null;
                return (
                  <Badge key={mode} variant="neutral">
                    {t(`billing.modes.${mode}`)}: {formatINR(amt)}
                  </Badge>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-slate-600">{t('billing.totalOutstanding')}</p>
            <p
              className={`mt-1 text-xl font-semibold ${
                (summary?.totalOutstandingPaise ?? 0) > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {formatINR(summary?.totalOutstandingPaise ?? 0)}
            </p>
            <p className="mt-1 text-xs text-slate-600">Across all active clinic invoices</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-slate-600">{t('billing.pendingReversals')}</p>
            <p className="mt-1 text-xl font-semibold text-slate-900">
              {summary?.pendingReversalCount ?? 0}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {overdueItems.length} overdue installment(s)
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Overdue Installments List with tel: and wa.me reminder links */}
      <Card>
        <CardHeader className="py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-red-700" />
              <CardTitle className="text-base">{t('billing.overdueTitle')}</CardTitle>
            </div>
            <Badge variant={overdueItems.length > 0 ? 'red' : 'neutral'}>
              {overdueItems.length}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-2">
          {overdueQuery.isLoading ? (
            <div className="h-16 animate-pulse rounded bg-slate-100" />
          ) : overdueItems.length === 0 ? (
            <p className="text-sm text-slate-600">{t('billing.overdueEmpty')}</p>
          ) : (
            <ul className="space-y-2">
              {overdueItems.map((entry) => {
                const waText = `Namaste ${entry.patientName}, gentle reminder from clinic regarding installment #${entry.sequence} (${formatINR(entry.remainingPaise)}) for ${entry.invoiceRef}, due on ${formatDateIST(entry.dueDateIST)}.`;
                return (
                  <li
                    key={entry.scheduleItemId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50/40 px-3 py-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectPatient(entry.patientId)}
                          className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                        >
                          {entry.patientName}
                        </button>
                        <span className="text-slate-600">{entry.patientUhid}</span>
                        <Badge variant="red">{entry.daysOverdue}d overdue</Badge>
                      </div>
                      <p className="text-slate-600">
                        {entry.invoiceRef} · Installment #{entry.sequence} · Due{' '}
                        {formatDateIST(entry.dueDateIST)} · Balance{' '}
                        <span className="font-semibold text-red-800">
                          {formatINR(entry.remainingPaise)}
                        </span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`tel:${entry.patientMobile}`}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
                      >
                        <Phone className="h-3.5 w-3.5 text-teal-700" />
                        <span>{t('billing.callPatient')}</span>
                      </a>
                      <a
                        href={buildWhatsAppLink(entry.patientMobile, waText)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        <span>{t('billing.whatsappReminder')}</span>
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Selected Patient Billing Workspace */}
      {!selectedPatient ? (
        <Alert variant="info">{t('billing.selectPatientPrompt')}</Alert>
      ) : (
        <PatientBillingWorkspace
          key={selectedPatient.id}
          selectedPatient={selectedPatient}
          onOpenBillTab={onOpenBillTab}
        />
      )}
    </div>
  );
}

function PatientBillingWorkspace({
  selectedPatient,
  onOpenBillTab,
}: {
  selectedPatient: PatientRecord;
  onOpenBillTab?: (invoiceId: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(['admin']);

  // Create invoice state
  const [showCreateInvoice, setShowCreateInvoice] = useState(false);
  const [draftLines, setDraftLines] = useState<DraftLineState[]>([emptyDraftLine()]);
  const [selectedVisitId, setSelectedVisitId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [invoiceError, setInvoiceError] = useState<string | null>(null);

  // Edit draft invoice state
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [editLines, setEditLines] = useState<DraftLineState[]>([]);
  const [editNotes, setEditNotes] = useState('');

  // Record payment state (per-invoice open form)
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [payAmountRupees, setPayAmountRupees] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('upi');
  const [payReference, setPayReference] = useState('');
  const [payNote, setPayNote] = useState('');
  const [payError, setPayError] = useState<string | null>(null);

  // Installment plan setup state
  const [planningInvoiceId, setPlanningInvoiceId] = useState<string | null>(null);
  const [downPaymentRupees, setDownPaymentRupees] = useState('0');
  const [numInstallments, setNumInstallments] = useState('4');
  const [frequency, setFrequency] = useState<InstallmentFrequency>('monthly');
  const [firstDueDate, setFirstDueDate] = useState(() =>
    addDaysToKey(formatISTDateKeyFromDate(new Date()), 30),
  );
  const [customDates, setCustomDates] = useState<string[]>([]);
  const [downPaymentMode, setDownPaymentMode] = useState<PaymentMode>('cash');
  const [downPaymentRef, setDownPaymentRef] = useState('');
  const [planError, setPlanError] = useState<string | null>(null);

  // Reversal request inline state
  const [reversingPaymentId, setReversingPaymentId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState('');

  const servicesQuery = useQuery({
    queryKey: ['services', 'active'],
    queryFn: () => apiFetch<{ services: ServiceRecord[] }>('/api/services?activeOnly=true'),
  });

  const patientDetailQuery = useQuery({
    queryKey: ['patients', 'detail', selectedPatient.id],
    queryFn: () =>
      apiFetch<{ patient: PatientRecord; summary: PatientSummary }>(
        `/api/patients/${selectedPatient.id}`,
      ),
  });

  const invoicesQuery = useQuery({
    queryKey: ['invoices', 'patient', selectedPatient.id],
    queryFn: () =>
      apiFetch<{ invoices: InvoiceRecord[] }>(
        `/api/invoices?patientId=${selectedPatient.id}&limit=50`,
      ),
  });

  const paymentsQuery = useQuery({
    queryKey: ['payments', 'patient', selectedPatient.id],
    queryFn: () =>
      apiFetch<{ payments: PaymentRecord[] }>(
        `/api/payments?patientId=${selectedPatient.id}&limit=100`,
      ),
  });

  const installmentsQuery = useQuery({
    queryKey: ['installments', 'patient', selectedPatient.id],
    queryFn: () =>
      apiFetch<{ installmentPlans: InstallmentPlanRecord[] }>(
        `/api/installments?patientId=${selectedPatient.id}`,
      ),
  });

  const invalidateBillingQueries = () => {
    void qc.invalidateQueries({ queryKey: ['payments'] });
    void qc.invalidateQueries({ queryKey: ['invoices'] });
    void qc.invalidateQueries({ queryKey: ['installments'] });
    void qc.invalidateQueries({ queryKey: ['patients', 'detail', selectedPatient.id] });
    void qc.invalidateQueries({ queryKey: ['patients', 'search'] });
    void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
  };

  const buildApiItems = (lines: DraftLineState[]) => {
    return lines.map((line, index) => {
      const desc = line.description.trim();
      const qty = Number(line.quantity);
      const ratePaise = rupeesToPaise(line.rateRupees);
      const discountPaise = rupeesToPaise(line.discountRupees || '0');
      const taxPct = Number(line.taxPct || '0');

      if (!desc) {
        throw new Error(`Row ${index + 1}: Description is required`);
      }
      if (!Number.isInteger(qty) || qty < 1) {
        throw new Error(`Row ${index + 1}: Quantity must be a positive whole number`);
      }
      if (ratePaise === null) {
        throw new Error(`Row ${index + 1}: Enter a valid rate in ₹ (max 2 decimals)`);
      }
      if (discountPaise === null) {
        throw new Error(`Row ${index + 1}: Enter a valid discount in ₹`);
      }
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
        throw new Error(`Row ${index + 1}: Tax % must be between 0 and 100`);
      }
      return {
        ...(line.serviceId ? { serviceId: line.serviceId } : {}),
        description: desc,
        quantity: qty,
        ratePaise,
        discountPaise,
        taxPct,
      };
    });
  };

  const createInvoiceMutation = useMutation({
    mutationFn: () => {
      const items = buildApiItems(draftLines);
      return apiFetch<{ invoice: InvoiceRecord }>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patientId: selectedPatient.id,
          ...(selectedVisitId ? { visitId: selectedVisitId } : {}),
          ...(selectedPlanId ? { planId: selectedPlanId } : {}),
          items,
          ...(invoiceNotes.trim() ? { notes: invoiceNotes.trim() } : {}),
        }),
      });
    },
    onSuccess: () => {
      setShowCreateInvoice(false);
      setDraftLines([emptyDraftLine()]);
      setSelectedVisitId('');
      setSelectedPlanId('');
      setInvoiceNotes('');
      setInvoiceError(null);
      invalidateBillingQueries();
      toast.success('Draft invoice created.');
    },
    onError: (err: Error) => {
      setInvoiceError(err.message);
      toast.error(err.message);
    },
  });

  const updateInvoiceMutation = useMutation({
    mutationFn: (invoiceId: string) => {
      const items = buildApiItems(editLines);
      return apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${invoiceId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          items,
          notes: editNotes.trim() || null,
        }),
      });
    },
    onSuccess: () => {
      setEditingInvoiceId(null);
      invalidateBillingQueries();
      toast.success('Draft invoice updated.');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const recordPaymentMutation = useMutation({
    mutationFn: (invoice: InvoiceRecord) => {
      const amountPaise = rupeesToPaise(payAmountRupees);
      if (amountPaise === null || amountPaise <= 0) {
        throw new Error('Enter a valid payment amount greater than ₹0');
      }
      if (amountPaise > invoice.balancePaise) {
        throw new Error(
          `Payment cannot exceed remaining balance (${formatINR(invoice.balancePaise)})`,
        );
      }
      return apiFetch<{ payment: PaymentRecord }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: invoice.id,
          amountPaise,
          mode: payMode,
          ...(payReference.trim() ? { reference: payReference.trim() } : {}),
          ...(payNote.trim() ? { note: payNote.trim() } : {}),
        }),
      });
    },
    onSuccess: (data) => {
      setPayingInvoiceId(null);
      setPayAmountRupees('');
      setPayReference('');
      setPayNote('');
      setPayError(null);
      invalidateBillingQueries();
      toast.success(t('billing.paymentRecorded', { receiptNo: data.payment.receiptNo }));
    },
    onError: (err: Error) => {
      setPayError(err.message);
      toast.error(err.message);
    },
  });

  const createPlanMutation = useMutation({
    mutationFn: (invoice: InvoiceRecord) => {
      const downPaise = rupeesToPaise(downPaymentRupees || '0');
      const count = Number(numInstallments);
      if (downPaise === null || downPaise < 0) {
        throw new Error('Enter a valid down payment in ₹');
      }
      if (downPaise >= invoice.totalPaise) {
        throw new Error('Down payment must be less than the invoice total');
      }
      if (!Number.isInteger(count) || count < 1 || count > 60) {
        throw new Error('Number of installments must be between 1 and 60');
      }
      if (frequency === 'custom') {
        if (
          customDates.length !== count ||
          customDates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))
        ) {
          throw new Error(`Provide ${count} valid custom due dates`);
        }
      }
      return apiFetch<{ installmentPlan: InstallmentPlanRecord }>('/api/installments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: invoice.id,
          downPaymentPaise: downPaise,
          numberOfInstallments: count,
          frequency,
          ...(frequency === 'custom' ? { customDates } : { firstDueDate }),
          ...(downPaise > 0
            ? {
                downPaymentMode,
                ...(downPaymentRef.trim() ? { downPaymentReference: downPaymentRef.trim() } : {}),
              }
            : {}),
        }),
      });
    },
    onSuccess: () => {
      setPlanningInvoiceId(null);
      setDownPaymentRupees('0');
      setDownPaymentRef('');
      setPlanError(null);
      invalidateBillingQueries();
      toast.success(t('billing.planCreated'));
    },
    onError: (err: Error) => {
      setPlanError(err.message);
      toast.error(err.message);
    },
  });

  const requestReversalMutation = useMutation({
    mutationFn: (input: { paymentId: string; reason: string }) =>
      apiFetch<{ payment: PaymentRecord }>(`/api/payments/${input.paymentId}/request-reversal`, {
        method: 'POST',
        body: JSON.stringify({ reason: input.reason.trim() }),
      }),
    onSuccess: () => {
      setReversingPaymentId(null);
      setReversalReason('');
      invalidateBillingQueries();
      toast.success(t('billing.reversalRequested'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const approveReversalMutation = useMutation({
    mutationFn: (input: { paymentId: string; reason: string }) =>
      apiFetch<{ reversalPayment: PaymentRecord }>(`/api/payments/${input.paymentId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: input.reason.trim() }),
      }),
    onSuccess: () => {
      setReversingPaymentId(null);
      setReversalReason('');
      invalidateBillingQueries();
      toast.success(t('admin.reversalApproved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const services = servicesQuery.data?.services ?? [];
  const invoices = invoicesQuery.data?.invoices ?? [];
  const payments = paymentsQuery.data?.payments ?? [];
  const installmentPlans = installmentsQuery.data?.installmentPlans ?? [];
  const planByInvoice = new Map(installmentPlans.map((p) => [p.invoiceId, p]));
  const patientVisits = patientDetailQuery.data?.summary?.historyTimeline ?? [];
  const patientPlans = patientDetailQuery.data?.summary?.activeTreatmentPlans ?? [];

  const handleSelectServiceForRow = (
    setter: React.Dispatch<React.SetStateAction<DraftLineState[]>>,
    rowIndex: number,
    serviceId: string,
  ) => {
    const svc = services.find((s) => s.id === serviceId);
    setter((prev) =>
      prev.map((row, idx) => {
        if (idx !== rowIndex) return row;
        if (!svc) return { ...row, serviceId: '' };
        return {
          ...row,
          serviceId: svc.id,
          description: svc.name,
          rateRupees: (svc.defaultPricePaise / 100).toString(),
          taxPct: String(svc.taxPct),
        };
      }),
    );
  };

  const computePreviewTotalPaise = (lines: DraftLineState[]) => {
    let total = 0;
    for (const line of lines) {
      const qty = Number(line.quantity);
      const rate = rupeesToPaise(line.rateRupees) ?? 0;
      const disc = rupeesToPaise(line.discountRupees || '0') ?? 0;
      const taxPct = Number(line.taxPct || '0');
      if (!Number.isInteger(qty) || qty < 1) continue;
      const taxable = Math.max(0, qty * rate - disc);
      const tax = Math.round(
        (taxable * Math.round((Number.isFinite(taxPct) ? taxPct : 0) * 100)) / 10000,
      );
      total += taxable + tax;
    }
    return total;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Billing for {selectedPatient.name} ({selectedPatient.uhid})
          </h2>
          <p className="text-xs text-slate-600">{selectedPatient.mobile}</p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setShowCreateInvoice((prev) => !prev);
            setInvoiceError(null);
          }}
        >
          <Plus className="h-4 w-4" />
          <span>{t('billing.newInvoiceBtn')}</span>
        </Button>
      </div>

      {showCreateInvoice && (
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-base">{t('billing.createInvoiceTitle')}</CardTitle>
            <CardDescription className="text-xs">
              Select from the clinic price list or add custom line items. Server calculates final
              paise totals.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {invoiceError && (
              <Alert variant="error" role="alert">
                {invoiceError}
              </Alert>
            )}

            {(patientVisits.length > 0 || patientPlans.length > 0) && (
              <div className="grid gap-2 sm:grid-cols-2">
                {patientVisits.length > 0 && (
                  <div className="space-y-1">
                    <Label htmlFor="inv-visit-link" className="text-xs">
                      Link visit (optional)
                    </Label>
                    <select
                      id="inv-visit-link"
                      value={selectedVisitId}
                      onChange={(e) => setSelectedVisitId(e.target.value)}
                      className="min-h-11 sm:h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                    >
                      <option value="">No specific visit</option>
                      {patientVisits.map((v) => (
                        <option key={v.visitId} value={v.visitId}>
                          {formatDateIST(v.date)} · {v.doctorName}
                          {v.chiefComplaint ? ` — ${v.chiefComplaint}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {patientPlans.length > 0 && (
                  <div className="space-y-1">
                    <Label htmlFor="inv-plan-link" className="text-xs">
                      Link treatment plan (optional)
                    </Label>
                    <select
                      id="inv-plan-link"
                      value={selectedPlanId}
                      onChange={(e) => setSelectedPlanId(e.target.value)}
                      className="min-h-11 sm:h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                    >
                      <option value="">No linked plan</option>
                      {patientPlans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({formatINR(p.estimatedTotalPaise)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              {draftLines.map((line, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-12"
                >
                  <select
                    aria-label={`Price list item ${idx + 1}`}
                    value={line.serviceId}
                    onChange={(e) => handleSelectServiceForRow(setDraftLines, idx, e.target.value)}
                    className="min-h-11 sm:h-9 rounded-md border border-slate-300 bg-white px-2 text-xs sm:col-span-3 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                  >
                    <option value="">Custom line item</option>
                    {services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {svc.name} ({formatINR(svc.defaultPricePaise)})
                      </option>
                    ))}
                  </select>
                  <Input
                    aria-label={`Description ${idx + 1}`}
                    placeholder="Description *"
                    value={line.description}
                    onChange={(e) =>
                      setDraftLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-3"
                  />
                  <Input
                    aria-label={`Quantity ${idx + 1}`}
                    type="number"
                    min={1}
                    step={1}
                    placeholder="Qty"
                    value={line.quantity}
                    onChange={(e) =>
                      setDraftLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-1"
                  />
                  <Input
                    aria-label={`Rate rupees ${idx + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Rate (₹)"
                    value={line.rateRupees}
                    onChange={(e) =>
                      setDraftLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, rateRupees: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-2"
                  />
                  <Input
                    aria-label={`Discount rupees ${idx + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Disc (₹)"
                    value={line.discountRupees}
                    onChange={(e) =>
                      setDraftLines((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, discountRupees: e.target.value } : r,
                        ),
                      )
                    }
                    className="h-9 text-xs sm:col-span-1"
                  />
                  <Input
                    aria-label={`Tax pct ${idx + 1}`}
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    placeholder="Tax %"
                    value={line.taxPct}
                    onChange={(e) =>
                      setDraftLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, taxPct: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-1"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={draftLines.length <= 1}
                    aria-label={`Remove line ${idx + 1}`}
                    onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="h-9 px-2 text-red-700 sm:col-span-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setDraftLines((prev) => [...prev, emptyDraftLine()])}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('billing.addCustomLine')}</span>
              </Button>
              <p className="text-sm font-semibold text-slate-900">
                Estimated Total: {formatINR(computePreviewTotalPaise(draftLines))}
              </p>
            </div>

            <Input
              placeholder="Notes on invoice (optional)"
              value={invoiceNotes}
              onChange={(e) => setInvoiceNotes(e.target.value)}
            />

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowCreateInvoice(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={createInvoiceMutation.isPending}
                onClick={() => createInvoiceMutation.mutate()}
              >
                Create Draft Invoice
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {invoicesQuery.isLoading ? (
        <div className="h-32 animate-pulse rounded-lg border border-slate-200 bg-slate-100" />
      ) : invoices.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-center text-sm text-slate-600">
            No invoices created for this patient yet.
          </CardContent>
        </Card>
      ) : (
        invoices.map((inv) => {
          const plan = planByInvoice.get(inv.id) ?? null;
          const invPayments = payments.filter((p) => p.invoiceId === inv.id);
          const isPaying = payingInvoiceId === inv.id;
          const isPlanning = planningInvoiceId === inv.id;
          const isEditing = editingInvoiceId === inv.id;

          return (
            <Card key={inv.id} data-testid={`invoice-card-${inv.id}`}>
              <CardHeader className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">{inv.invoiceRef}</CardTitle>
                    <Badge variant={inv.status === 'finalized' ? 'teal' : 'neutral'}>
                      {inv.status}
                    </Badge>
                    {inv.kind === 'credit_note' ? (
                      <Badge variant="amber">Credit Note</Badge>
                    ) : inv.hasCreditNote ? (
                      <Badge variant="amber">
                        Credited{inv.creditNoteNo ? ` (${inv.creditNoteNo})` : ''}
                      </Badge>
                    ) : (
                      <Badge variant={paymentStatusVariant(inv.paymentStatus)}>
                        {inv.paymentStatus}
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="text-slate-600">
                      Total: <strong className="text-slate-900">{formatINR(inv.totalPaise)}</strong>
                    </span>
                    <span className="text-emerald-800">
                      Paid: <strong>{formatINR(inv.paidPaise)}</strong>
                    </span>
                    <span className={inv.balancePaise > 0 ? 'text-red-700' : 'text-slate-700'}>
                      Balance: <strong>{formatINR(inv.balancePaise)}</strong>
                    </span>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {/* Items Table or Draft Editor */}
                {isEditing ? (
                  <div className="space-y-2 rounded-md border border-teal-200 bg-teal-50/30 p-3">
                    {editLines.map((line, idx) => (
                      <div key={idx} className="grid gap-2 sm:grid-cols-12">
                        <Input
                          aria-label={`Edit description ${idx + 1}`}
                          value={line.description}
                          onChange={(e) =>
                            setEditLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, description: e.target.value } : r,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-4"
                        />
                        <Input
                          aria-label={`Edit quantity ${idx + 1}`}
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) =>
                            setEditLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, quantity: e.target.value } : r,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-2"
                        />
                        <Input
                          aria-label={`Edit rate rupees ${idx + 1}`}
                          type="number"
                          min={0}
                          step="0.01"
                          value={line.rateRupees}
                          onChange={(e) =>
                            setEditLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, rateRupees: e.target.value } : r,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-2"
                        />
                        <Input
                          aria-label={`Edit discount rupees ${idx + 1}`}
                          type="number"
                          min={0}
                          step="0.01"
                          value={line.discountRupees}
                          onChange={(e) =>
                            setEditLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, discountRupees: e.target.value } : r,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-2"
                        />
                        <Input
                          aria-label={`Edit tax pct ${idx + 1}`}
                          type="number"
                          min={0}
                          max={100}
                          step="0.5"
                          value={line.taxPct}
                          onChange={(e) =>
                            setEditLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, taxPct: e.target.value } : r,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-1"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Remove edit line ${idx + 1}`}
                          disabled={editLines.length <= 1}
                          onClick={() => setEditLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="h-8 text-red-700 sm:col-span-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                    <div className="flex justify-between gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditLines((prev) => [...prev, emptyDraftLine()])}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t('billing.addCustomLine')}</span>
                      </Button>
                      <p className="text-xs font-semibold text-slate-900">
                        Updated Total: {formatINR(computePreviewTotalPaise(editLines))}
                      </p>
                    </div>
                    <Input
                      placeholder="Invoice notes"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="h-8 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditingInvoiceId(null)}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={updateInvoiceMutation.isPending}
                        onClick={() => updateInvoiceMutation.mutate(inv.id)}
                      >
                        {t('billing.saveDraft')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-600">
                          <th className="py-1.5 pr-2">Item</th>
                          <th className="px-2 py-1.5 text-right">Qty</th>
                          <th className="px-2 py-1.5 text-right">Rate</th>
                          <th className="px-2 py-1.5 text-right">Discount</th>
                          <th className="px-2 py-1.5 text-right">Tax</th>
                          <th className="py-1.5 pl-2 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inv.items.map((item, idx) => (
                          <tr key={idx} className="border-b border-slate-100 text-slate-800">
                            <td className="py-1.5 pr-2">{item.description}</td>
                            <td className="px-2 py-1.5 text-right">{item.quantity}</td>
                            <td className="px-2 py-1.5 text-right">{formatINR(item.ratePaise)}</td>
                            <td className="px-2 py-1.5 text-right">
                              {item.discountPaise > 0 ? formatINR(item.discountPaise) : '—'}
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              {item.taxPaise > 0
                                ? `${formatINR(item.taxPaise)} (${item.taxPct}%)`
                                : '—'}
                            </td>
                            <td className="py-1.5 pl-2 text-right font-semibold">
                              {formatINR(item.amountPaise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Action bar */}
                {inv.status !== 'cancelled' && (
                  <div className="flex flex-wrap items-center gap-2">
                    {inv.balancePaise > 0 && inv.kind !== 'credit_note' && !inv.hasCreditNote && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setPayingInvoiceId(isPaying ? null : inv.id);
                          setPayAmountRupees(String(inv.balancePaise / 100));
                          setPayError(null);
                          setPlanningInvoiceId(null);
                        }}
                      >
                        <IndianRupee className="h-3.5 w-3.5" />
                        <span>{t('billing.recordPayment')}</span>
                      </Button>
                    )}
                    {!plan &&
                      inv.balancePaise > 0 &&
                      inv.kind !== 'credit_note' &&
                      !inv.hasCreditNote && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setPlanningInvoiceId(isPlanning ? null : inv.id);
                            setPlanError(null);
                            setPayingInvoiceId(null);
                          }}
                        >
                          <CreditCard className="h-3.5 w-3.5" />
                          <span>{t('billing.setupInstallments')}</span>
                        </Button>
                      )}
                    {inv.status === 'draft' && !isEditing && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingInvoiceId(inv.id);
                          setEditLines(
                            inv.items.map((item) => ({
                              serviceId: item.serviceId ?? '',
                              description: item.description,
                              quantity: String(item.quantity),
                              rateRupees: String(item.ratePaise / 100),
                              discountRupees: String(item.discountPaise / 100),
                              taxPct: String(item.taxPct),
                            })),
                          );
                          setEditNotes(inv.notes);
                        }}
                      >
                        {t('billing.editDraft')}
                      </Button>
                    )}
                    {onOpenBillTab && (
                      <Button size="sm" variant="outline" onClick={() => onOpenBillTab(inv.id)}>
                        <FileText className="h-3.5 w-3.5" />
                        <span>{t('billing.bills.viewBillTab')}</span>
                      </Button>
                    )}
                  </div>
                )}

                {/* Record Payment Form */}
                {isPaying && (
                  <form
                    className="space-y-3 rounded-md border border-teal-200 bg-teal-50/40 p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      recordPaymentMutation.mutate(inv);
                    }}
                  >
                    <p className="text-xs font-semibold text-teal-950">
                      {t('billing.recordPayment')} (Max {formatINR(inv.balancePaise)})
                    </p>
                    {payError && (
                      <Alert variant="error" role="alert">
                        {payError}
                      </Alert>
                    )}
                    <div className="grid gap-2 sm:grid-cols-4">
                      <div className="space-y-1">
                        <Label htmlFor={`pay-amt-${inv.id}`} className="text-xs">
                          Amount (₹)
                        </Label>
                        <Input
                          id={`pay-amt-${inv.id}`}
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={payAmountRupees}
                          onChange={(e) => setPayAmountRupees(e.target.value)}
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`pay-mode-${inv.id}`} className="text-xs">
                          Mode
                        </Label>
                        <select
                          id={`pay-mode-${inv.id}`}
                          value={payMode}
                          onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                          className="min-h-11 sm:h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                        >
                          {PAYMENT_MODES.map((m) => (
                            <option key={m} value={m}>
                              {t(`billing.modes.${m}`)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`pay-ref-${inv.id}`} className="text-xs">
                          Reference
                        </Label>
                        <Input
                          id={`pay-ref-${inv.id}`}
                          placeholder="UPI / Txn / Cheque #"
                          value={payReference}
                          onChange={(e) => setPayReference(e.target.value)}
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`pay-note-${inv.id}`} className="text-xs">
                          Note
                        </Label>
                        <Input
                          id={`pay-note-${inv.id}`}
                          placeholder="Optional note"
                          value={payNote}
                          onChange={(e) => setPayNote(e.target.value)}
                          className="h-9 text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPayingInvoiceId(null)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={recordPaymentMutation.isPending}>
                        Confirm Payment
                      </Button>
                    </div>
                  </form>
                )}

                {/* Installment Setup Form */}
                {isPlanning && (
                  <form
                    className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      createPlanMutation.mutate(inv);
                    }}
                  >
                    <p className="text-xs font-semibold text-slate-900">
                      {t('billing.setupInstallments')} for {formatINR(inv.totalPaise)}
                    </p>
                    {planError && (
                      <Alert variant="error" role="alert">
                        {planError}
                      </Alert>
                    )}
                    <div className="grid gap-2 sm:grid-cols-4">
                      <div className="space-y-1">
                        <Label htmlFor={`plan-down-${inv.id}`} className="text-xs">
                          Down payment (₹)
                        </Label>
                        <Input
                          id={`plan-down-${inv.id}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={downPaymentRupees}
                          onChange={(e) => setDownPaymentRupees(e.target.value)}
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`plan-count-${inv.id}`} className="text-xs">
                          Installments
                        </Label>
                        <Input
                          id={`plan-count-${inv.id}`}
                          type="number"
                          min={1}
                          max={60}
                          value={numInstallments}
                          onChange={(e) => {
                            setNumInstallments(e.target.value);
                            const cnt = Number(e.target.value);
                            if (frequency === 'custom' && Number.isInteger(cnt) && cnt > 0) {
                              const clamped = Math.min(cnt, 60);
                              const todayKey = formatISTDateKeyFromDate(new Date());
                              setCustomDates((prev) =>
                                Array.from(
                                  { length: clamped },
                                  (_, i) => prev[i] ?? addDaysToKey(todayKey, (i + 1) * 30),
                                ),
                              );
                            }
                          }}
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`plan-freq-${inv.id}`} className="text-xs">
                          Frequency
                        </Label>
                        <select
                          id={`plan-freq-${inv.id}`}
                          value={frequency}
                          onChange={(e) => {
                            const nextFreq = e.target.value as InstallmentFrequency;
                            setFrequency(nextFreq);
                            const cnt = Number(numInstallments) || 1;
                            if (nextFreq === 'custom') {
                              const clamped = Math.min(Math.max(cnt, 1), 60);
                              const todayKey = formatISTDateKeyFromDate(new Date());
                              setCustomDates((prev) =>
                                Array.from(
                                  { length: clamped },
                                  (_, i) => prev[i] ?? addDaysToKey(todayKey, (i + 1) * 30),
                                ),
                              );
                            }
                          }}
                          className="min-h-11 sm:h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                        >
                          <option value="monthly">Monthly</option>
                          <option value="weekly">Weekly</option>
                          <option value="custom">Custom dates</option>
                        </select>
                      </div>
                      {frequency !== 'custom' && (
                        <div className="space-y-1">
                          <Label htmlFor={`plan-first-due-${inv.id}`} className="text-xs">
                            First due date
                          </Label>
                          <Input
                            id={`plan-first-due-${inv.id}`}
                            type="date"
                            value={firstDueDate}
                            onChange={(e) => setFirstDueDate(e.target.value)}
                            className="h-9 text-xs"
                          />
                        </div>
                      )}
                    </div>

                    {(rupeesToPaise(downPaymentRupees || '0') ?? 0) > inv.paidPaise && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Down payment mode</Label>
                          <select
                            aria-label="Down payment mode"
                            value={downPaymentMode}
                            onChange={(e) => setDownPaymentMode(e.target.value as PaymentMode)}
                            className="min-h-11 sm:h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                          >
                            {PAYMENT_MODES.map((m) => (
                              <option key={m} value={m}>
                                {t(`billing.modes.${m}`)}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Down payment reference</Label>
                          <Input
                            value={downPaymentRef}
                            onChange={(e) => setDownPaymentRef(e.target.value)}
                            placeholder="Optional reference"
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {frequency === 'custom' && customDates.length > 0 && (
                      <div className="grid gap-2 sm:grid-cols-4">
                        {customDates.map((cd, idx) => (
                          <div key={idx} className="space-y-1">
                            <Label className="text-xs">Due #{idx + 1}</Label>
                            <Input
                              type="date"
                              value={cd}
                              onChange={(e) =>
                                setCustomDates((prev) =>
                                  prev.map((d, i) => (i === idx ? e.target.value : d)),
                                )
                              }
                              className="h-8 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPlanningInvoiceId(null)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={createPlanMutation.isPending}>
                        Create Schedule
                      </Button>
                    </div>
                  </form>
                )}

                {/* Installment Schedule Table */}
                {plan && (
                  <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        Installment Schedule ({plan.frequency})
                      </span>
                      <span className="text-slate-600">
                        Down payment: <strong>{formatINR(plan.downPaymentPaise)}</strong>
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-600">
                            <th className="py-1 pr-2">#</th>
                            <th className="px-2 py-1">Due Date</th>
                            <th className="px-2 py-1 text-right">Amount</th>
                            <th className="px-2 py-1 text-right">Paid</th>
                            <th className="px-2 py-1 text-right">Remaining</th>
                            <th className="py-1 pl-2 text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plan.schedule.map((row) => (
                            <tr
                              key={row.id}
                              data-testid={`installment-row-${row.sequence}`}
                              className="border-b border-slate-100 text-slate-800"
                            >
                              <td className="py-1.5 pr-2 font-mono">#{row.sequence}</td>
                              <td className="px-2 py-1.5">{formatDateIST(row.dueDateIST)}</td>
                              <td className="px-2 py-1.5 text-right">
                                {formatINR(row.amountPaise)}
                              </td>
                              <td className="px-2 py-1.5 text-right text-emerald-800">
                                {formatINR(row.paidPaise)}
                              </td>
                              <td className="px-2 py-1.5 text-right font-medium">
                                {formatINR(row.remainingPaise)}
                              </td>
                              <td className="py-1.5 pl-2 text-right">
                                <Badge variant={installmentStatusVariant(row.status)}>
                                  {t(`billing.installmentStatus.${row.status}`)}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Payment Receipts Ledger */}
                {invPayments.length > 0 && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <p className="text-xs font-semibold text-slate-800">Payments & Receipts</p>
                    <ul className="space-y-1.5">
                      {invPayments.map((pay) => (
                        <li
                          key={pay.id}
                          className="space-y-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-semibold text-slate-900">
                                  {pay.receiptNo}
                                </span>
                                <Badge variant={pay.isReversal ? 'red' : 'neutral'}>
                                  {t(`billing.modes.${pay.mode}`)}
                                </Badge>
                                {pay.isReversal && <Badge variant="red">Reversal</Badge>}
                                {pay.isReversed && <Badge variant="neutral">Reversed</Badge>}
                                {pay.reversalRequestStatus === 'pending' && (
                                  <Badge variant="amber">Reversal Pending</Badge>
                                )}
                              </div>
                              <p className="text-slate-600">
                                {formatDateTimeIST(pay.paidAt)} · {pay.receivedBy.name}
                                {pay.reference ? ` · Ref: ${pay.reference}` : ''}
                                {pay.note ? ` · ${pay.note}` : ''}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-sm font-semibold ${
                                  pay.amountPaise < 0 ? 'text-red-700' : 'text-emerald-800'
                                }`}
                              >
                                {formatINR(pay.amountPaise)}
                              </span>
                              <a
                                href={`/api/payments/${pay.id}/receipt`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <FileText className="h-3 w-3" />
                                <span>{t('billing.viewReceipt')}</span>
                              </a>
                              {!pay.isReversal &&
                                !pay.isReversed &&
                                pay.reversalRequestStatus !== 'pending' && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="px-2 text-xs text-red-700"
                                    onClick={() => {
                                      setReversingPaymentId(
                                        reversingPaymentId === pay.id ? null : pay.id,
                                      );
                                      setReversalReason('');
                                    }}
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    <span>
                                      {isAdmin ? 'Reverse' : t('billing.requestReversal')}
                                    </span>
                                  </Button>
                                )}
                            </div>
                          </div>

                          {reversingPaymentId === pay.id && (
                            <form
                              className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (reversalReason.trim().length < 3) return;
                                if (isAdmin) {
                                  approveReversalMutation.mutate({
                                    paymentId: pay.id,
                                    reason: reversalReason,
                                  });
                                } else {
                                  requestReversalMutation.mutate({
                                    paymentId: pay.id,
                                    reason: reversalReason,
                                  });
                                }
                              }}
                            >
                              <Input
                                placeholder="Reason for reversal (min 3 chars)"
                                value={reversalReason}
                                onChange={(e) => setReversalReason(e.target.value)}
                                className="h-8 flex-1 text-xs"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                className="h-8 text-xs"
                                disabled={
                                  reversalReason.trim().length < 3 ||
                                  requestReversalMutation.isPending ||
                                  approveReversalMutation.isPending
                                }
                              >
                                {isAdmin ? t('admin.approveReversal') : 'Submit Request'}
                              </Button>
                            </form>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
