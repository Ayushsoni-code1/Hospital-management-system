import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  Lock,
  MessageCircle,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';
import { apiFetch } from '../../lib/api';
import {
  buildWhatsAppLink,
  formatDateIST,
  formatINR,
  paiseToIndianWords,
  rupeesToPaise,
} from '../../lib/format';
import type { DoctorSummary } from '../../types/auth';
import type {
  InvoiceDetailResponse,
  InvoiceRecord,
  PaymentLabelStatus,
  ServiceRecord,
} from '../../types/billing';
import type { PatientRecord } from '../../types/patient';
import type { ClinicSettings } from '../../types/settings';
import { useAuth } from '../auth/authContextStore';

interface LineDraft {
  serviceId: string;
  description: string;
  quantity: string;
  rateRupees: string;
  discountRupees: string;
  taxPct: string;
}

function emptyLine(): LineDraft {
  return {
    serviceId: '',
    description: '',
    quantity: '1',
    rateRupees: '',
    discountRupees: '0',
    taxPct: '0',
  };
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

export function ReceptionBillsPanel({
  selectedPatient,
  initialInvoiceId,
  onSelectPatient,
  onSelectInvoice,
}: {
  selectedPatient: PatientRecord | null;
  initialInvoiceId?: string | null;
  onSelectPatient: (patientId: string, invoiceId?: string) => void;
  onSelectInvoice?: (invoiceId: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(['admin']);

  const [manualInvoiceId, setManualInvoiceId] = useState<string | null>(initialInvoiceId ?? null);
  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [previewDuplicate, setPreviewDuplicate] = useState(false);

  // Quick create draft invoice state
  const [showCreateDraft, setShowCreateDraft] = useState(false);
  const [createDoctorId, setCreateDoctorId] = useState('');
  const [createLines, setCreateLines] = useState<LineDraft[]>([emptyLine()]);
  const [createNotes, setCreateNotes] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  // Credit note modal/panel state
  const [showCreditNoteForm, setShowCreditNoteForm] = useState(false);
  const [cnReason, setCnReason] = useState('');
  const [createReplacement, setCreateReplacement] = useState(true);
  const [repLines, setRepLines] = useState<LineDraft[]>([]);
  const [cnError, setCnError] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings', 'clinic'],
    queryFn: async () => {
      const res = await apiFetch<{ settings: ClinicSettings }>('/api/settings');
      return res.settings;
    },
  });

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
  });

  const servicesQuery = useQuery({
    queryKey: ['services', 'active'],
    queryFn: () => apiFetch<{ services: ServiceRecord[] }>('/api/services?activeOnly=true'),
  });

  const patientInvoicesQuery = useQuery({
    queryKey: ['invoices', 'patient', selectedPatient?.id ?? 'none'],
    queryFn: () =>
      apiFetch<{ invoices: InvoiceRecord[] }>(
        `/api/invoices?patientId=${selectedPatient!.id}&limit=50`,
      ),
    enabled: Boolean(selectedPatient?.id),
  });

  const recentInvoicesQuery = useQuery({
    queryKey: ['invoices', 'recent'],
    queryFn: () => apiFetch<{ invoices: InvoiceRecord[] }>('/api/invoices?limit=20'),
    enabled: !selectedPatient,
  });

  const patientInvoices = patientInvoicesQuery.data?.invoices ?? [];
  const activeInvoiceId =
    manualInvoiceId && patientInvoices.some((i) => i.id === manualInvoiceId)
      ? manualInvoiceId
      : initialInvoiceId && patientInvoices.some((i) => i.id === initialInvoiceId)
        ? initialInvoiceId
        : (patientInvoices[0]?.id ?? null);

  const invoiceDetailQuery = useQuery({
    queryKey: ['invoices', 'detail', activeInvoiceId],
    queryFn: () => apiFetch<InvoiceDetailResponse>(`/api/invoices/${activeInvoiceId}`),
    enabled: Boolean(activeInvoiceId),
  });

  const invalidateAllBilling = (patientId?: string) => {
    void qc.invalidateQueries({ queryKey: ['invoices'] });
    void qc.invalidateQueries({ queryKey: ['payments'] });
    void qc.invalidateQueries({ queryKey: ['installments'] });
    if (patientId) {
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
    }
    void qc.invalidateQueries({ queryKey: ['patients', 'search'] });
    void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
  };

  const selectActiveInvoice = (invoiceId: string) => {
    setManualInvoiceId(invoiceId);
    setConfirmFinalize(false);
    setConfirmDelete(false);
    setShowCreditNoteForm(false);
    setPreviewDuplicate(false);
    onSelectInvoice?.(invoiceId);
  };

  const parseLineItems = (lines: LineDraft[]) =>
    lines.map((line, index) => {
      const desc = line.description.trim();
      const qty = Number(line.quantity);
      const ratePaise = rupeesToPaise(line.rateRupees);
      const discountPaise = rupeesToPaise(line.discountRupees || '0');
      const taxPct = Number(line.taxPct || '0');
      if (!desc) throw new Error(`Row ${index + 1}: Description is required`);
      if (!Number.isInteger(qty) || qty < 1) {
        throw new Error(`Row ${index + 1}: Quantity must be a whole number >= 1`);
      }
      if (ratePaise === null) {
        throw new Error(`Row ${index + 1}: Enter a valid rate in ₹`);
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

  const createDraftMutation = useMutation({
    mutationFn: () => {
      if (!selectedPatient) throw new Error('Select a patient first');
      const items = parseLineItems(createLines);
      return apiFetch<{ invoice: InvoiceRecord }>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patientId: selectedPatient.id,
          ...(createDoctorId ? { doctorId: createDoctorId } : {}),
          items,
          ...(createNotes.trim() ? { notes: createNotes.trim() } : {}),
        }),
      });
    },
    onSuccess: (data) => {
      setShowCreateDraft(false);
      setCreateLines([emptyLine()]);
      setCreateDoctorId('');
      setCreateNotes('');
      setCreateError(null);
      selectActiveInvoice(data.invoice.id);
      invalidateAllBilling(selectedPatient?.id);
      toast.success('Draft invoice created.');
    },
    onError: (err: Error) => {
      setCreateError(err.message);
      toast.error(err.message);
    },
  });

  const assignDoctorMutation = useMutation({
    mutationFn: (input: { invoiceId: string; doctorId: string | null }) =>
      apiFetch<{ invoice: InvoiceRecord }>(`/api/invoices/${input.invoiceId}`, {
        method: 'PATCH',
        body: JSON.stringify({ doctorId: input.doctorId }),
      }),
    onSuccess: () => {
      invalidateAllBilling(selectedPatient?.id);
      toast.success('Consulting doctor updated on draft invoice.');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const finalizeMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      apiFetch<{ invoice: InvoiceRecord; verificationPath: string; qrDataUrl: string }>(
        `/api/invoices/${invoiceId}/finalize`,
        { method: 'POST' },
      ),
    onSuccess: (data) => {
      setConfirmFinalize(false);
      invalidateAllBilling(selectedPatient?.id);
      toast.success(
        t('billing.bills.finalizedSuccess', {
          invoiceNo: data.invoice.invoiceNo ?? data.invoice.invoiceRef,
        }),
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteDraftMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      apiFetch<{ ok: boolean }>(`/api/invoices/${invoiceId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirmDelete(false);
      setManualInvoiceId(null);
      invalidateAllBilling(selectedPatient?.id);
      toast.success(t('billing.bills.draftDeleted'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const creditNoteMutation = useMutation({
    mutationFn: (invoiceId: string) => {
      const reason = cnReason.trim();
      if (reason.length < 3) {
        throw new Error('Credit note reason must be at least 3 characters');
      }
      const replacementItems = createReplacement ? parseLineItems(repLines) : undefined;
      return apiFetch<{
        creditNote: InvoiceRecord;
        originalInvoice: InvoiceRecord;
        replacementInvoice: InvoiceRecord | null;
      }>(`/api/invoices/${invoiceId}/credit-note`, {
        method: 'POST',
        body: JSON.stringify({
          reason,
          createReplacement,
          ...(replacementItems ? { replacementItems } : {}),
        }),
      });
    },
    onSuccess: (data) => {
      setShowCreditNoteForm(false);
      setCnReason('');
      setCnError(null);
      invalidateAllBilling(selectedPatient?.id);
      selectActiveInvoice(data.replacementInvoice?.id ?? data.creditNote.id);
      toast.success(
        t('billing.bills.creditNoteIssued', {
          creditNoteNo: data.creditNote.invoiceNo ?? data.creditNote.invoiceRef,
        }),
      );
    },
    onError: (err: Error) => {
      setCnError(err.message);
      toast.error(err.message);
    },
  });

  const services = servicesQuery.data?.services ?? [];
  const doctors = doctorsQuery.data?.doctors ?? [];
  const settings = settingsQuery.data;

  const handleSelectCatalogRow = (
    setter: React.Dispatch<React.SetStateAction<LineDraft[]>>,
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
          rateRupees: String(svc.defaultPricePaise / 100),
          taxPct: String(svc.taxPct),
        };
      }),
    );
  };

  if (!selectedPatient) {
    const recentInvoices = recentInvoicesQuery.data?.invoices ?? [];
    return (
      <div className="space-y-4">
        <Alert variant="info">{t('billing.bills.selectInvoicePrompt')}</Alert>
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-base">{t('billing.bills.recentClinicBills')}</CardTitle>
          </CardHeader>
          <CardContent>
            {recentInvoicesQuery.isLoading ? (
              <div className="h-24 animate-pulse rounded bg-slate-100" />
            ) : recentInvoices.length === 0 ? (
              <p className="text-sm text-slate-600">{t('billing.bills.noInvoicesYet')}</p>
            ) : (
              <ul className="space-y-2">
                {recentInvoices.map((inv) => (
                  <li
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {inv.invoiceRef}
                        </span>
                        <Badge variant={inv.status === 'finalized' ? 'teal' : 'neutral'}>
                          {inv.status}
                        </Badge>
                        {inv.kind === 'credit_note' ? (
                          <Badge variant="amber">Credit Note</Badge>
                        ) : inv.hasCreditNote ? (
                          <Badge variant="amber">Credited</Badge>
                        ) : (
                          <Badge variant={paymentStatusVariant(inv.paymentStatus)}>
                            {inv.paymentStatus}
                          </Badge>
                        )}
                      </div>
                      <p className="text-slate-600">
                        {inv.patient.name} ({inv.patient.uhid}) · {formatINR(inv.totalPaise)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onSelectPatient(inv.patientId, inv.id)}
                    >
                      Open Bill
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  const detail = invoiceDetailQuery.data;
  const activeInvoice = detail?.invoice ?? null;
  const activePayments = detail?.payments ?? [];
  const snapshot = activeInvoice?.snapshot ?? null;

  const clinicName = snapshot?.clinic.name ?? settings?.name ?? t('app.defaultClinicName');
  const clinicAddress = snapshot?.clinic.address ?? settings?.address ?? '';
  const clinicPhone = snapshot?.clinic.phone ?? settings?.phone ?? '';
  const clinicRegNo = snapshot?.clinic.registrationNo ?? settings?.registrationNo ?? '';
  const clinicGstin = snapshot?.clinic.gstin ?? settings?.gstin ?? '';
  const clinicLogoUrl = snapshot ? snapshot.clinic.logoUrl : (settings?.logoUrl ?? null);
  const clinicStampUrl = snapshot ? snapshot.clinic.stampUrl : (settings?.stampUrl ?? null);

  const doctorName = snapshot?.doctor?.name ?? activeInvoice?.doctor?.name ?? '';
  const doctorRegNo =
    snapshot?.doctor?.registrationNo ?? activeInvoice?.doctor?.registrationNo ?? '';
  const doctorSpeciality = snapshot?.doctor?.speciality ?? '';
  const doctorAllowSig = Boolean(
    snapshot?.doctor
      ? snapshot.doctor.allowSignatureOnBills
      : activeInvoice?.doctor?.allowSignatureOnBills,
  );
  const doctorSignatureUrl =
    snapshot?.doctor && doctorAllowSig ? snapshot.doctor.signatureUrl : null;

  const isFinalized = activeInvoice?.status === 'finalized';
  const isCreditNote = activeInvoice?.kind === 'credit_note';
  const isDuplicatePreview =
    Boolean(isFinalized) && ((activeInvoice?.pdfPrintCount ?? 0) > 0 || previewDuplicate);

  const verificationOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const verificationPath =
    detail?.verificationPath ??
    (activeInvoice?.verificationToken ? `/verify/${activeInvoice.verificationToken}` : null);
  const fullVerificationUrl = verificationPath ? `${verificationOrigin}${verificationPath}` : '';

  const whatsappBillMessage = activeInvoice
    ? `Namaste ${activeInvoice.patient.name}, your bill ${activeInvoice.invoiceRef} from ${clinicName} for ${formatINR(activeInvoice.totalPaise)} is ready.${fullVerificationUrl ? ` Verify online: ${fullVerificationUrl}` : ''}`
    : '';

  return (
    <div className="space-y-4">
      {/* Patient Bills Header & Selector (hidden when printing) */}
      <div className="no-print space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t('billing.bills.title')} — {selectedPatient.name} ({selectedPatient.uhid})
            </h2>
            <p className="text-xs text-slate-600">{selectedPatient.mobile}</p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              setShowCreateDraft((prev) => !prev);
              setCreateError(null);
            }}
          >
            <FilePlus2 className="h-4 w-4" />
            <span>{t('billing.newInvoiceBtn')}</span>
          </Button>
        </div>

        {showCreateDraft && (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-900">
              {t('billing.createInvoiceTitle')}
            </p>
            {createError && (
              <Alert variant="error" role="alert">
                {createError}
              </Alert>
            )}
            <div className="max-w-xs space-y-1">
              <Label htmlFor="bill-create-doctor" className="text-xs">
                Consulting Doctor (optional)
              </Label>
              <select
                id="bill-create-doctor"
                value={createDoctorId}
                onChange={(e) => setCreateDoctorId(e.target.value)}
                className="min-h-11 sm:h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
              >
                <option value="">No specific doctor</option>
                {doctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              {createLines.map((line, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12">
                  <select
                    aria-label={`Bill service item ${idx + 1}`}
                    value={line.serviceId}
                    onChange={(e) => handleSelectCatalogRow(setCreateLines, idx, e.target.value)}
                    className="min-h-11 sm:h-9 rounded-md border border-slate-300 bg-white px-2 text-xs sm:col-span-3 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                  >
                    <option value="">Custom line</option>
                    {services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {svc.name} ({formatINR(svc.defaultPricePaise)})
                      </option>
                    ))}
                  </select>
                  <Input
                    aria-label={`Bill description ${idx + 1}`}
                    placeholder="Description *"
                    value={line.description}
                    onChange={(e) =>
                      setCreateLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-3"
                  />
                  <Input
                    aria-label={`Bill qty ${idx + 1}`}
                    type="number"
                    min={1}
                    value={line.quantity}
                    onChange={(e) =>
                      setCreateLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-1"
                  />
                  <Input
                    aria-label={`Bill rate ${idx + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Rate (₹)"
                    value={line.rateRupees}
                    onChange={(e) =>
                      setCreateLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, rateRupees: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-2"
                  />
                  <Input
                    aria-label={`Bill disc ${idx + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Disc (₹)"
                    value={line.discountRupees}
                    onChange={(e) =>
                      setCreateLines((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, discountRupees: e.target.value } : r,
                        ),
                      )
                    }
                    className="h-9 text-xs sm:col-span-1"
                  />
                  <Input
                    aria-label={`Bill tax ${idx + 1}`}
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    placeholder="Tax %"
                    value={line.taxPct}
                    onChange={(e) =>
                      setCreateLines((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, taxPct: e.target.value } : r)),
                      )
                    }
                    className="h-9 text-xs sm:col-span-1"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={createLines.length <= 1}
                    onClick={() => setCreateLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="h-9 text-red-700 sm:col-span-1"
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
                onClick={() => setCreateLines((prev) => [...prev, emptyLine()])}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('billing.addCustomLine')}</span>
              </Button>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShowCreateDraft(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={createDraftMutation.isPending}
                  onClick={() => createDraftMutation.mutate()}
                >
                  Create Draft Invoice
                </Button>
              </div>
            </div>
          </div>
        )}

        {patientInvoicesQuery.isLoading ? (
          <div className="h-12 animate-pulse rounded bg-slate-100" />
        ) : patientInvoices.length === 0 ? (
          <p className="text-sm text-slate-600">{t('billing.bills.noInvoicesYet')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {patientInvoices.map((inv) => {
              const selected = inv.id === activeInvoice?.id;
              return (
                <button
                  key={inv.id}
                  type="button"
                  data-testid={`bill-selector-${inv.id}`}
                  onClick={() => selectActiveInvoice(inv.id)}
                  className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-teal-700 bg-teal-50 text-teal-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="font-mono font-semibold">{inv.invoiceRef}</span>
                  <span>·</span>
                  <span>{formatINR(inv.totalPaise)}</span>
                  <Badge variant={inv.status === 'finalized' ? 'teal' : 'neutral'}>
                    {inv.kind === 'credit_note' ? 'Credit Note' : inv.status}
                  </Badge>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Active Invoice Actions & A4 Preview */}
      {activeInvoice && (
        <>
          {/* Action Toolbar (hidden when printing) */}
          <Card className="no-print">
            <CardContent className="space-y-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {activeInvoice.status === 'draft' && !isCreditNote && (
                    <>
                      <div className="flex items-center gap-1.5">
                        <Label htmlFor="draft-bill-doctor" className="text-xs text-slate-600">
                          Doctor:
                        </Label>
                        <select
                          id="draft-bill-doctor"
                          value={activeInvoice.doctorId ?? ''}
                          disabled={assignDoctorMutation.isPending}
                          onChange={(e) =>
                            assignDoctorMutation.mutate({
                              invoiceId: activeInvoice.id,
                              doctorId: e.target.value || null,
                            })
                          }
                          className="min-h-11 sm:h-8 rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                        >
                          <option value="">No specific doctor</option>
                          {doctors.map((doc) => (
                            <option key={doc.id} value={doc.id}>
                              {doc.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setConfirmFinalize((prev) => !prev);
                          setConfirmDelete(false);
                        }}
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>{t('billing.bills.finalizeBtn')}</span>
                      </Button>

                      {isAdmin &&
                        activeInvoice.paidPaise === 0 &&
                        !activeInvoice.hasInstallmentPlan && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-700"
                            onClick={() => {
                              setConfirmDelete((prev) => !prev);
                              setConfirmFinalize(false);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{t('billing.bills.deleteDraft')}</span>
                          </Button>
                        )}
                    </>
                  )}

                  {isFinalized && (
                    <>
                      <a
                        href={`/api/invoices/${activeInvoice.id}/pdf`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          window.setTimeout(() => {
                            void qc.invalidateQueries({ queryKey: ['invoices'] });
                          }, 400);
                        }}
                        className="inline-flex min-h-11 sm:h-8 items-center gap-1.5 rounded-md bg-teal-700 px-3 text-xs font-medium text-white hover:bg-teal-800"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>{t('billing.bills.downloadPdf')}</span>
                      </a>

                      <a
                        href={`/api/invoices/${activeInvoice.id}/pdf?duplicate=true`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          window.setTimeout(() => {
                            void qc.invalidateQueries({ queryKey: ['invoices'] });
                          }, 400);
                        }}
                        className="inline-flex min-h-11 sm:h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>{t('billing.bills.reprintDuplicatePdf')}</span>
                      </a>

                      <Button size="sm" variant="outline" onClick={() => window.print()}>
                        <Printer className="h-3.5 w-3.5" />
                        <span>{t('billing.bills.printPreview')}</span>
                      </Button>

                      {fullVerificationUrl && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            void navigator.clipboard?.writeText(fullVerificationUrl);
                            toast.success(t('billing.bills.verifyLinkCopied'));
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>{t('billing.bills.copyVerifyLink')}</span>
                        </Button>
                      )}

                      <a
                        href={buildWhatsAppLink(activeInvoice.patient.mobile, whatsappBillMessage)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 sm:h-8 items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        <span>{t('billing.bills.shareWhatsapp')}</span>
                      </a>

                      {!isCreditNote && !activeInvoice.hasCreditNote && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-amber-900"
                          onClick={() => {
                            setShowCreditNoteForm((prev) => !prev);
                            setCnError(null);
                            setRepLines(
                              activeInvoice.items.map((item) => ({
                                serviceId: item.serviceId ?? '',
                                description: item.description,
                                quantity: String(item.quantity),
                                rateRupees: String(item.ratePaise / 100),
                                discountRupees: String(item.discountPaise / 100),
                                taxPct: String(item.taxPct),
                              })),
                            );
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{t('billing.bills.issueCreditNote')}</span>
                        </Button>
                      )}
                    </>
                  )}
                </div>

                {isFinalized && (
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={previewDuplicate}
                      onChange={(e) => setPreviewDuplicate(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                    />
                    <span>Duplicate copy watermark</span>
                  </label>
                )}
              </div>

              {/* Finalize confirmation */}
              {confirmFinalize && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-teal-200 bg-teal-50 p-3 text-xs">
                  <div>
                    <p className="font-semibold text-teal-950">
                      {t('billing.bills.finalizeConfirmTitle')}
                    </p>
                    <p className="text-teal-900">{t('billing.bills.finalizeConfirmBody')}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setConfirmFinalize(false)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={finalizeMutation.isPending}
                      onClick={() => finalizeMutation.mutate(activeInvoice.id)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t('billing.bills.confirmFinalize')}</span>
                    </Button>
                  </div>
                </div>
              )}

              {/* Soft-delete draft confirmation */}
              {confirmDelete && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-xs">
                  <p className="font-medium text-red-900">
                    Soft-delete draft invoice {activeInvoice.invoiceRef}?
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={deleteDraftMutation.isPending}
                      onClick={() => deleteDraftMutation.mutate(activeInvoice.id)}
                    >
                      Confirm Delete
                    </Button>
                  </div>
                </div>
              )}

              {/* Credit Note & Replacement Invoice form */}
              {showCreditNoteForm && (
                <form
                  className="space-y-3 rounded-md border border-amber-200 bg-amber-50/50 p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    creditNoteMutation.mutate(activeInvoice.id);
                  }}
                >
                  <div>
                    <p className="text-xs font-semibold text-amber-950">
                      {t('billing.bills.creditNoteTitle')}
                    </p>
                    <p className="text-[11px] text-amber-900">
                      Issues a gapless CN/YYYY-YY/NNNN credit note against{' '}
                      {activeInvoice.invoiceRef}.
                    </p>
                  </div>

                  {cnError && (
                    <Alert variant="error" role="alert">
                      {cnError}
                    </Alert>
                  )}

                  <div className="space-y-1">
                    <Label htmlFor="cn-reason" className="text-xs">
                      {t('billing.bills.creditNoteReasonLabel')}
                    </Label>
                    <Input
                      id="cn-reason"
                      value={cnReason}
                      onChange={(e) => setCnReason(e.target.value)}
                      placeholder={t('billing.bills.creditNoteReasonPlaceholder')}
                      className="h-9 text-xs"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={createReplacement}
                      onChange={(e) => setCreateReplacement(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    <span>{t('billing.bills.createReplacementLabel')}</span>
                  </label>

                  {createReplacement && (
                    <div className="space-y-2 rounded border border-amber-200 bg-white p-2.5">
                      {repLines.map((line, idx) => (
                        <div key={idx} className="grid gap-2 sm:grid-cols-12">
                          <Input
                            aria-label={`Replacement description ${idx + 1}`}
                            value={line.description}
                            onChange={(e) =>
                              setRepLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, description: e.target.value } : r,
                                ),
                              )
                            }
                            className="h-8 text-xs sm:col-span-4"
                          />
                          <Input
                            aria-label={`Replacement quantity ${idx + 1}`}
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              setRepLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, quantity: e.target.value } : r,
                                ),
                              )
                            }
                            className="h-8 text-xs sm:col-span-2"
                          />
                          <Input
                            aria-label={`Replacement rate ${idx + 1}`}
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.rateRupees}
                            onChange={(e) =>
                              setRepLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, rateRupees: e.target.value } : r,
                                ),
                              )
                            }
                            className="h-8 text-xs sm:col-span-2"
                          />
                          <Input
                            aria-label={`Replacement discount ${idx + 1}`}
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.discountRupees}
                            onChange={(e) =>
                              setRepLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, discountRupees: e.target.value } : r,
                                ),
                              )
                            }
                            className="h-8 text-xs sm:col-span-2"
                          />
                          <Input
                            aria-label={`Replacement tax ${idx + 1}`}
                            type="number"
                            min={0}
                            max={100}
                            step="0.5"
                            value={line.taxPct}
                            onChange={(e) =>
                              setRepLines((prev) =>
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
                            disabled={repLines.length <= 1}
                            onClick={() => setRepLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="h-8 text-red-700 sm:col-span-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setRepLines((prev) => [...prev, emptyLine()])}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t('billing.addCustomLine')}</span>
                      </Button>
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setShowCreditNoteForm(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={cnReason.trim().length < 3 || creditNoteMutation.isPending}
                    >
                      {t('billing.bills.submitCreditNote')}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          {/* A4 Letterhead Bill Preview */}
          <Card className="print-sheet relative overflow-hidden border-slate-300 bg-white shadow-sm">
            {(activeInvoice.status === 'draft' || isDuplicatePreview) && (
              <div
                aria-label="Watermark"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
              >
                <span className="-rotate-30 text-5xl font-extrabold tracking-widest text-slate-400/20 uppercase select-none">
                  {activeInvoice.status === 'draft' ? 'DRAFT' : 'DUPLICATE COPY'}
                </span>
              </div>
            )}

            <CardContent className="relative z-20 space-y-5 p-6">
              {/* Letterhead Header */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-teal-700 pb-4">
                <div className="flex items-start gap-3">
                  {clinicLogoUrl && (
                    <img
                      src={clinicLogoUrl}
                      alt={clinicName}
                      className="h-16 w-16 shrink-0 rounded object-contain"
                    />
                  )}
                  <div>
                    <h3 className="text-xl font-bold text-teal-800">{clinicName}</h3>
                    {clinicAddress && <p className="text-xs text-slate-600">{clinicAddress}</p>}
                    <p className="text-xs text-slate-600">
                      {[
                        clinicPhone ? `Phone: ${clinicPhone}` : '',
                        clinicRegNo ? `Reg: ${clinicRegNo}` : '',
                        clinicGstin ? `GSTIN: ${clinicGstin}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="text-sm font-extrabold tracking-wider text-slate-900 uppercase">
                    {isCreditNote
                      ? 'CREDIT NOTE'
                      : activeInvoice.status === 'draft'
                        ? 'PROFORMA INVOICE (DRAFT)'
                        : 'INVOICE'}
                  </p>
                  <p className="font-mono text-sm font-bold text-teal-800">
                    {activeInvoice.invoiceRef}
                  </p>
                  <p className="text-xs text-slate-600">
                    Date: {formatDateIST(activeInvoice.finalizedAt ?? activeInvoice.createdAt)}
                  </p>
                  <div className="mt-1.5 flex justify-end gap-1.5">
                    {!isCreditNote && !activeInvoice.hasCreditNote && (
                      <Badge variant={paymentStatusVariant(activeInvoice.paymentStatus)}>
                        {activeInvoice.paymentStatus}
                      </Badge>
                    )}
                    {!isCreditNote && activeInvoice.hasCreditNote && (
                      <Badge variant="amber">CREDITED</Badge>
                    )}
                    {isDuplicatePreview && <Badge variant="neutral">DUPLICATE COPY</Badge>}
                  </div>
                </div>
              </div>

              {/* Credit note / replacement notice */}
              {isCreditNote && (
                <Alert variant="warning">
                  <strong>Credit Note against {activeInvoice.creditNoteForInvoiceNo}</strong>
                  {activeInvoice.creditNoteReason ? ` — ${activeInvoice.creditNoteReason}` : ''}
                </Alert>
              )}
              {activeInvoice.hasCreditNote && (
                <Alert variant="warning">
                  This invoice has been voided by Credit Note{' '}
                  <strong className="font-mono">{activeInvoice.creditNoteNo}</strong>.
                </Alert>
              )}

              {/* Patient & Doctor Metadata */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-600 uppercase">
                    Patient Details
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                    {snapshot?.patient.name ?? activeInvoice.patient.name}
                  </p>
                  <p className="text-slate-600">
                    Patient ID: {snapshot?.patient.uhid ?? activeInvoice.patient.uhid}
                    {(snapshot?.patient.ageYears ?? activeInvoice.patient.ageYears) !== undefined &&
                    (snapshot?.patient.ageYears ?? activeInvoice.patient.ageYears) !== null
                      ? ` · ${snapshot?.patient.ageYears ?? activeInvoice.patient.ageYears} yrs`
                      : ''}
                    {(snapshot?.patient.gender ?? activeInvoice.patient.gender)
                      ? ` / ${snapshot?.patient.gender ?? activeInvoice.patient.gender}`
                      : ''}
                  </p>
                  <p className="text-slate-600">
                    Mobile: {snapshot?.patient.mobile ?? activeInvoice.patient.mobile}
                  </p>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-600 uppercase">
                    Consulting Doctor
                  </p>
                  {doctorName ? (
                    <>
                      <p className="mt-0.5 text-sm font-bold text-slate-900">{doctorName}</p>
                      {doctorSpeciality && <p className="text-slate-600">{doctorSpeciality}</p>}
                      {doctorRegNo && <p className="text-slate-600">Reg. No: {doctorRegNo}</p>}
                    </>
                  ) : (
                    <p className="mt-0.5 text-slate-600">Outpatient Clinic Billing</p>
                  )}
                </div>
              </div>

              {/* Line Items Table */}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border border-slate-200 bg-slate-100 text-slate-700">
                      <th className="border border-slate-200 px-2.5 py-2">#</th>
                      <th className="border border-slate-200 px-2.5 py-2">Description</th>
                      <th className="border border-slate-200 px-2.5 py-2 text-right">Qty</th>
                      <th className="border border-slate-200 px-2.5 py-2 text-right">Rate</th>
                      <th className="border border-slate-200 px-2.5 py-2 text-right">Discount</th>
                      <th className="border border-slate-200 px-2.5 py-2 text-right">Tax</th>
                      <th className="border border-slate-200 px-2.5 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeInvoice.items.map((item, idx) => (
                      <tr key={idx} className="text-slate-900">
                        <td className="border border-slate-200 px-2.5 py-1.5">{idx + 1}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {item.description}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right">
                          {item.quantity}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right">
                          {formatINR(item.ratePaise)}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right">
                          {item.discountPaise > 0 ? formatINR(item.discountPaise) : '—'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right">
                          {item.taxPaise > 0
                            ? `${formatINR(item.taxPaise)} (${item.taxPct}%)`
                            : '—'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-semibold">
                          {formatINR(item.amountPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Totals & Words */}
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="flex-1 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-xs">
                  <p>
                    <strong>Amount in words:</strong>{' '}
                    {activeInvoice.totalInWords ?? paiseToIndianWords(activeInvoice.totalPaise)}
                  </p>
                  {activeInvoice.notes && (
                    <p className="mt-1.5 text-slate-600">Note: {activeInvoice.notes}</p>
                  )}
                </div>

                <table className="w-full border-collapse text-xs sm:w-64">
                  <tbody>
                    <tr>
                      <td className="border border-slate-200 px-3 py-1.5 text-slate-600">
                        Subtotal
                      </td>
                      <td className="border border-slate-200 px-3 py-1.5 text-right">
                        {formatINR(activeInvoice.subtotalPaise)}
                      </td>
                    </tr>
                    {activeInvoice.discountPaise > 0 && (
                      <tr>
                        <td className="border border-slate-200 px-3 py-1.5 text-slate-600">
                          Discount
                        </td>
                        <td className="border border-slate-200 px-3 py-1.5 text-right">
                          -{formatINR(activeInvoice.discountPaise)}
                        </td>
                      </tr>
                    )}
                    {activeInvoice.taxPaise > 0 && (
                      <tr>
                        <td className="border border-slate-200 px-3 py-1.5 text-slate-600">Tax</td>
                        <td className="border border-slate-200 px-3 py-1.5 text-right">
                          {formatINR(activeInvoice.taxPaise)}
                        </td>
                      </tr>
                    )}
                    <tr className="bg-teal-50 font-bold text-teal-900">
                      <td className="border border-slate-200 px-3 py-1.5">
                        {isCreditNote ? 'Credit Total' : 'Invoice Total'}
                      </td>
                      <td className="border border-slate-200 px-3 py-1.5 text-right">
                        {formatINR(activeInvoice.totalPaise)}
                      </td>
                    </tr>
                    {!isCreditNote && (
                      <>
                        <tr>
                          <td className="border border-slate-200 px-3 py-1.5 text-slate-600">
                            Paid to Date
                          </td>
                          <td className="border border-slate-200 px-3 py-1.5 text-right text-emerald-800">
                            {formatINR(activeInvoice.paidPaise)}
                          </td>
                        </tr>
                        <tr className="font-semibold">
                          <td className="border border-slate-200 px-3 py-1.5">Balance Due</td>
                          <td className="border border-slate-200 px-3 py-1.5 text-right">
                            {formatINR(activeInvoice.balancePaise)}
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Payments List */}
              {!isCreditNote && activePayments.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold tracking-wider text-slate-600 uppercase">
                    Payments Recorded
                  </p>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-600">
                        <th className="border border-slate-200 px-2.5 py-1.5">Receipt No.</th>
                        <th className="border border-slate-200 px-2.5 py-1.5">Date</th>
                        <th className="border border-slate-200 px-2.5 py-1.5">Mode</th>
                        <th className="border border-slate-200 px-2.5 py-1.5">Reference</th>
                        <th className="border border-slate-200 px-2.5 py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activePayments.map((pay) => (
                        <tr key={pay.id}>
                          <td className="border border-slate-200 px-2.5 py-1 font-mono">
                            {pay.receiptNo}
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1">
                            {formatDateIST(pay.paidAt)}
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1">
                            {t(`billing.modes.${pay.mode}`)}
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1">
                            {pay.reference || '—'}
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1 text-right font-medium">
                            {formatINR(pay.amountPaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Footer: QR Verification (Left) + Overlapping Stamp & Doctor Signature (Right) */}
              <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 pt-4">
                <div>
                  {isFinalized && verificationPath ? (
                    <div className="flex items-center gap-3">
                      {detail?.qrDataUrl && (
                        <img
                          src={detail.qrDataUrl}
                          alt="Invoice verification QR code"
                          className="h-20 w-20 rounded border border-slate-200 bg-white p-1"
                        />
                      )}
                      <div className="text-xs">
                        <p className="font-semibold text-slate-900">Verify Invoice</p>
                        <p className="text-[11px] text-slate-600">
                          Scan QR or open link (no medical data shown):
                        </p>
                        <Link
                          to={verificationPath}
                          className="no-print mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-teal-700 hover:underline"
                        >
                          <span>{verificationPath}</span>
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600">
                      Draft preview — finalize to issue invoice number and verification QR.
                    </p>
                  )}
                </div>

                <div className="ml-auto text-right">
                  <div
                    data-testid="bill-stamp-signature-area"
                    className="relative ml-auto h-24 w-56"
                  >
                    {doctorSignatureUrl && (
                      <img
                        src={doctorSignatureUrl}
                        alt="Doctor signature"
                        className="absolute bottom-1 left-2 z-10 max-h-14 max-w-36 object-contain"
                      />
                    )}
                    {clinicStampUrl && (
                      <img
                        src={clinicStampUrl}
                        alt="Clinic stamp"
                        className="absolute top-0 right-1 z-20 max-h-20 max-w-24 object-contain opacity-90"
                      />
                    )}
                  </div>
                  <div className="border-t border-slate-300 pt-1 text-xs">
                    {doctorName ? (
                      <>
                        <p className="font-semibold text-slate-900">{doctorName}</p>
                        {doctorRegNo && <p className="text-slate-600">Reg. No: {doctorRegNo}</p>}
                      </>
                    ) : (
                      <>
                        <p className="font-semibold text-slate-900">{clinicName}</p>
                        <p className="text-slate-600">Authorized Signatory</p>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
