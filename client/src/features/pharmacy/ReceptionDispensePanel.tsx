import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileText,
  Pill,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { ModalDialog } from '../../components/ui/ModalDialog';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateIST, formatDateTimeIST, formatINR, rupeesToPaise } from '../../lib/format';
import type { PaymentMode } from '../../types/billing';
import type { PatientRecord, PatientSearchItem, PatientSummary } from '../../types/patient';
import type {
  CreateDispensePayload,
  CreateDispenseResponse,
  DispensePrescriptionSuggestion,
  DispenseSummaryResponse,
  MedicineDispenseRecord,
  MedicineRecord,
} from '../../types/pharmacy';

const PAYMENT_MODES: PaymentMode[] = ['cash', 'upi', 'card', 'bank_transfer', 'cheque'];

interface CartLineDraft {
  key: string;
  medicineId?: string;
  name: string;
  batchNo?: string;
  unit?: string;
  maxStock?: number;
  quantity: number;
  rateRupees: string;
  discountRupees: string;
  taxPct: string;
}

function computeLinePreviewPaise(line: CartLineDraft) {
  const ratePaise = rupeesToPaise(line.rateRupees) ?? 0;
  const rawDiscountPaise = rupeesToPaise(line.discountRupees || '0') ?? 0;
  const taxPct = Number(line.taxPct || '0');
  const safeTaxPct = Number.isFinite(taxPct) && taxPct >= 0 && taxPct <= 100 ? taxPct : 0;
  const grossPaise = line.quantity * ratePaise;
  const effectiveDiscount = Math.min(grossPaise, rawDiscountPaise);
  const netBeforeTax = grossPaise - effectiveDiscount;
  const taxPaise = Math.round((netBeforeTax * safeTaxPct) / 100);
  return {
    ratePaise,
    rawDiscountPaise,
    discountPaise: effectiveDiscount,
    hasOverDiscount: rawDiscountPaise > grossPaise,
    taxPct: safeTaxPct,
    grossPaise,
    taxPaise,
    amountPaise: netBeforeTax + taxPaise,
  };
}

export interface ReceptionDispensePanelProps {
  selectedPatient: PatientRecord | null;
  selectedPatientSummary: PatientSummary | null;
  doctors?: Array<{ id: string; name: string; speciality?: string }>;
  onSelectPatient?: (patientId: string) => void;
  onOpenBill?: (invoiceId: string, patientId?: string) => void;
  onOpenPayments?: () => void;
}

export function ReceptionDispensePanel({
  selectedPatient,
  selectedPatientSummary,
  doctors: doctorsProp,
  onSelectPatient,
  onOpenBill,
  onOpenPayments,
}: ReceptionDispensePanelProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const [patientQuickQuery, setPatientQuickQuery] = useState('');
  const debouncedPatientQuery = useDebouncedValue(patientQuickQuery, 250);

  const [medSearch, setMedSearch] = useState('');
  const debouncedMedSearch = useDebouncedValue(medSearch, 200);
  const [stockFilter, setStockFilter] = useState<'in_stock' | 'all' | 'low_stock'>('in_stock');

  const [cart, setCart] = useState<CartLineDraft[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [selectedVisitId, setSelectedVisitId] = useState('');
  const [invoiceDiscountRupees, setInvoiceDiscountRupees] = useState('0');
  const [dispenseNotes, setDispenseNotes] = useState('');
  const [finalizeInvoice, setFinalizeInvoice] = useState(true);
  const [collectPaymentNow, setCollectPaymentNow] = useState(true);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [customPayAmountRupees, setCustomPayAmountRupees] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [showCustomItemForm, setShowCustomItemForm] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemQty, setCustomItemQty] = useState('1');
  const [customItemRateRupees, setCustomItemRateRupees] = useState('');
  const [customItemTaxPct, setCustomItemTaxPct] = useState('0');

  const [lastResult, setLastResult] = useState<CreateDispenseResponse | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MedicineDispenseRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const summaryQuery = useQuery({
    queryKey: ['pharmacy', 'summary'],
    queryFn: () => apiFetch<DispenseSummaryResponse>('/api/pharmacy/summary'),
  });

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () =>
      apiFetch<{ doctors: Array<{ id: string; name: string; speciality?: string }> }>(
        '/api/users/doctors',
      ),
    enabled: !doctorsProp,
  });

  const doctors = doctorsProp ?? doctorsQuery.data?.doctors ?? [];

  const medicinesQuery = useQuery({
    queryKey: ['pharmacy', 'medicines', stockFilter, debouncedMedSearch],
    queryFn: () => {
      const params = new URLSearchParams({ activeOnly: 'true' });
      if (stockFilter === 'in_stock') params.set('inStockOnly', 'true');
      if (stockFilter === 'low_stock') params.set('lowStockOnly', 'true');
      if (debouncedMedSearch.trim()) params.set('q', debouncedMedSearch.trim());
      return apiFetch<{ medicines: MedicineRecord[] }>(
        `/api/pharmacy/medicines?${params.toString()}`,
      );
    },
  });

  const quickPatientSearchQuery = useQuery({
    queryKey: ['patients', 'dispense-quick-search', debouncedPatientQuery],
    queryFn: () =>
      apiFetch<{ items: PatientSearchItem[] }>(
        `/api/patients?q=${encodeURIComponent(debouncedPatientQuery.trim())}`,
      ),
    enabled: !selectedPatient && debouncedPatientQuery.trim().length >= 2,
  });

  const prescriptionsQuery = useQuery({
    queryKey: ['pharmacy', 'prescriptions', selectedPatient?.id ?? null],
    queryFn: () =>
      apiFetch<{ prescriptions: DispensePrescriptionSuggestion[] }>(
        `/api/pharmacy/patients/${selectedPatient!.id}/prescriptions`,
      ),
    enabled: Boolean(selectedPatient?.id),
  });

  const dispensesQuery = useQuery({
    queryKey: ['pharmacy', 'dispenses', selectedPatient?.id ?? 'all'],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '15' });
      if (selectedPatient?.id) {
        params.set('patientId', selectedPatient.id);
      }
      return apiFetch<{
        dispenses: MedicineDispenseRecord[];
        total: number;
      }>(`/api/pharmacy/dispenses?${params.toString()}`);
    },
  });

  const totals = useMemo(() => {
    let subtotalPaise = 0;
    let lineDiscountPaise = 0;
    let taxPaise = 0;
    let hasOverLineDiscount = false;

    for (const line of cart) {
      const p = computeLinePreviewPaise(line);
      subtotalPaise += p.grossPaise;
      lineDiscountPaise += p.discountPaise;
      taxPaise += p.taxPaise;
      if (p.hasOverDiscount) {
        hasOverLineDiscount = true;
      }
    }

    const netAfterLineDiscountsPaise = Math.max(0, subtotalPaise - lineDiscountPaise);
    const extraDiscPaise = rupeesToPaise(invoiceDiscountRupees || '0') ?? 0;
    const clampedExtra = Math.min(netAfterLineDiscountsPaise, extraDiscPaise);
    const hasOverInvoiceDiscount = extraDiscPaise > netAfterLineDiscountsPaise;
    const grandTotalPaise = Math.max(0, netAfterLineDiscountsPaise - clampedExtra + taxPaise);

    return {
      subtotalPaise,
      netAfterLineDiscountsPaise,
      discountPaise: lineDiscountPaise + clampedExtra,
      taxPaise,
      grandTotalPaise,
      hasOverLineDiscount,
      hasOverInvoiceDiscount,
    };
  }, [cart, invoiceDiscountRupees]);

  const canCollectPayment = finalizeInvoice && totals.grandTotalPaise > 0;
  const effectiveCollectPayment = canCollectPayment && collectPaymentNow;
  const effectivePayRupees =
    customPayAmountRupees !== null
      ? customPayAmountRupees
      : (totals.grandTotalPaise / 100).toFixed(totals.grandTotalPaise % 100 === 0 ? 0 : 2);
  const parsedPayPaise = rupeesToPaise(effectivePayRupees || '0');
  const effectivePayPaise = parsedPayPaise ?? 0;
  const isOverpaying = effectiveCollectPayment && effectivePayPaise > totals.grandTotalPaise;

  const invalidatePharmacy = (patientId?: string) => {
    void qc.invalidateQueries({ queryKey: ['pharmacy'] });
    void qc.invalidateQueries({ queryKey: ['invoices'] });
    void qc.invalidateQueries({ queryKey: ['payments'] });
    void qc.invalidateQueries({ queryKey: ['reports'] });
    if (patientId) {
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
    }
  };

  const dispenseMutation = useMutation({
    mutationFn: (payload: CreateDispensePayload) =>
      apiFetch<CreateDispenseResponse>('/api/pharmacy/dispenses', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      setLastResult(data);
      setCart([]);
      setInvoiceDiscountRupees('0');
      setDispenseNotes('');
      setCustomPayAmountRupees(null);
      setPaymentReference('');
      setPaymentNote('');
      setSelectedVisitId('');
      setFormError(null);
      invalidatePharmacy(data.dispense.patientId);
      toast.success(
        t('pharmacy.counter.dispenseSuccess', {
          dispenseNo: data.dispense.dispenseNo,
          invoiceRef: data.invoice.invoiceRef,
        }),
      );
    },
    onError: (err: Error) => {
      setFormError(err.message);
      toast.error(err.message);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      apiFetch<{ dispense: MedicineDispenseRecord }>(`/api/pharmacy/dispenses/${input.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: input.reason }),
      }),
    onSuccess: (data) => {
      setCancelTarget(null);
      setCancelReason('');
      invalidatePharmacy(data.dispense.patientId);
      toast.success(t('pharmacy.counter.cancelSuccess', { dispenseNo: data.dispense.dispenseNo }));
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const addCatalogMedicine = (med: MedicineRecord) => {
    setFormError(null);
    if (!med.isActive || med.isExpired || med.stockQty <= 0) return;

    setCart((prev) => {
      const existing = prev.find((line) => line.medicineId === med.id);
      if (existing) {
        if (existing.quantity >= med.stockQty) {
          toast.error(
            t('pharmacy.counter.maxStockReached', { name: med.name, count: med.stockQty }),
          );
          return prev;
        }
        return prev.map((line) =>
          line.key === existing.key ? { ...line, quantity: line.quantity + 1 } : line,
        );
      }
      return [
        ...prev,
        {
          key: `med:${med.id}`,
          medicineId: med.id,
          name: med.name,
          batchNo: med.batchNo || undefined,
          unit: med.unit,
          maxStock: med.stockQty,
          quantity: 1,
          rateRupees: (med.mrpPaise / 100).toFixed(med.mrpPaise % 100 === 0 ? 0 : 2),
          discountRupees: '0',
          taxPct: String(med.taxPct),
        },
      ];
    });
  };

  const addCustomLine = () => {
    setFormError(null);
    const trimmed = customItemName.trim();
    const qty = Number(customItemQty);
    const ratePaise = rupeesToPaise(customItemRateRupees);
    const tax = Number(customItemTaxPct || '0');
    if (!trimmed) {
      setFormError('Enter custom medicine name');
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
      setFormError('Quantity must be an integer between 1 and 1000');
      return;
    }
    if (ratePaise === null) {
      setFormError('Enter a valid rate in ₹');
      return;
    }
    if (!Number.isFinite(tax) || tax < 0 || tax > 100) {
      setFormError('Tax % must be between 0 and 100');
      return;
    }

    setCart((prev) => [
      ...prev,
      {
        key: `custom:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed,
        quantity: qty,
        rateRupees: customItemRateRupees.trim(),
        discountRupees: '0',
        taxPct: String(tax),
      },
    ]);
    setCustomItemName('');
    setCustomItemQty('1');
    setCustomItemRateRupees('');
    setCustomItemTaxPct('0');
    setShowCustomItemForm(false);
  };

  const loadPrescriptionSuggestion = (rx: DispensePrescriptionSuggestion) => {
    setFormError(null);
    setSelectedDoctorId(rx.doctorId);
    setSelectedVisitId(rx.visitId);

    let added = 0;
    let skippedOutOfStock = 0;
    let unmatched = 0;

    setCart((prev) => {
      const next = [...prev];
      for (const line of rx.lines) {
        const med = line.matchedMedicine;
        if (!med) {
          unmatched += 1;
          continue;
        }
        if (med.isExpired || !med.isActive || med.stockQty <= 0) {
          skippedOutOfStock += 1;
          continue;
        }
        const existingIdx = next.findIndex((c) => c.medicineId === med.id);
        if (existingIdx >= 0) {
          const cur = next[existingIdx]!;
          if (cur.quantity < med.stockQty) {
            next[existingIdx] = { ...cur, quantity: cur.quantity + 1 };
            added += 1;
          }
        } else {
          next.push({
            key: `med:${med.id}`,
            medicineId: med.id,
            name: med.name,
            batchNo: med.batchNo || undefined,
            unit: med.unit,
            maxStock: med.stockQty,
            quantity: 1,
            rateRupees: (med.mrpPaise / 100).toFixed(med.mrpPaise % 100 === 0 ? 0 : 2),
            discountRupees: '0',
            taxPct: String(med.taxPct),
          });
          added += 1;
        }
      }
      return next;
    });

    if (added > 0) {
      toast.success(
        t('pharmacy.counter.loadedFromRx', {
          added,
          skipped: unmatched + skippedOutOfStock,
        }),
      );
    } else {
      toast.info(t('pharmacy.counter.noneMatchedInRx'));
    }
  };

  const handleCheckout = () => {
    setFormError(null);
    if (!selectedPatient) {
      setFormError(t('pharmacy.counter.selectPatientFirst'));
      return;
    }
    if (cart.length === 0) {
      setFormError(t('pharmacy.counter.emptyCartError'));
      return;
    }

    const payloadItems: CreateDispensePayload['items'] = [];
    for (let i = 0; i < cart.length; i += 1) {
      const line = cart[i]!;
      if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000) {
        setFormError(`Item #${i + 1}: Quantity must be between 1 and 1000`);
        return;
      }
      if (line.maxStock !== undefined && line.quantity > line.maxStock) {
        setFormError(`Item #${i + 1} (${line.name}): Exceeds available stock (${line.maxStock})`);
        return;
      }
      const ratePaise = rupeesToPaise(line.rateRupees);
      if (ratePaise === null) {
        setFormError(`Item #${i + 1} (${line.name}): Enter valid unit rate in ₹`);
        return;
      }
      const grossPaise = line.quantity * ratePaise;
      const discPaise = rupeesToPaise(line.discountRupees || '0');
      if (discPaise === null) {
        setFormError(`Item #${i + 1} (${line.name}): Enter valid discount in ₹`);
        return;
      }
      if (discPaise > grossPaise) {
        setFormError(`Item #${i + 1} (${line.name}): Discount cannot exceed line amount`);
        return;
      }
      const taxPct = Number(line.taxPct || '0');
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
        setFormError(`Item #${i + 1} (${line.name}): Tax % must be 0–100`);
        return;
      }

      payloadItems.push({
        ...(line.medicineId ? { medicineId: line.medicineId } : { name: line.name }),
        quantity: line.quantity,
        ratePaise,
        discountPaise: discPaise,
        taxPct,
      });
    }

    const invoiceDiscPaise = rupeesToPaise(invoiceDiscountRupees || '0');
    if (invoiceDiscPaise === null) {
      setFormError('Overall discount must be a valid amount in ₹');
      return;
    }
    if (invoiceDiscPaise > totals.netAfterLineDiscountsPaise) {
      setFormError('Overall discount cannot exceed pre-tax subtotal after line discounts');
      return;
    }

    let paymentPayload: CreateDispensePayload['payment'];
    if (effectiveCollectPayment) {
      const payPaise = rupeesToPaise(effectivePayRupees);
      if (payPaise === null || payPaise <= 0) {
        setFormError('Collected payment amount must be greater than ₹0 (or uncheck Collect Now)');
        return;
      }
      if (payPaise > totals.grandTotalPaise) {
        setFormError('Collected payment cannot exceed dispense total');
        return;
      }
      paymentPayload = {
        amountPaise: payPaise,
        mode: paymentMode,
        ...(paymentReference.trim() ? { reference: paymentReference.trim() } : {}),
        ...(paymentNote.trim() ? { note: paymentNote.trim() } : {}),
      };
    }

    dispenseMutation.mutate({
      patientId: selectedPatient.id,
      ...(selectedVisitId ? { visitId: selectedVisitId } : {}),
      ...(selectedDoctorId ? { doctorId: selectedDoctorId } : {}),
      items: payloadItems,
      invoiceDiscountPaise: invoiceDiscPaise,
      ...(dispenseNotes.trim() ? { notes: dispenseNotes.trim().slice(0, 500) } : {}),
      finalizeInvoice,
      ...(paymentPayload ? { payment: paymentPayload } : {}),
    });
  };

  const medicines = medicinesQuery.data?.medicines ?? [];
  const summary = summaryQuery.data;

  return (
    <div className="space-y-4" data-testid="reception-dispense-panel">
      {/* Top Pharmacy Counter Summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="py-3.5">
            <p className="text-xs font-medium text-slate-600">{t('pharmacy.summary.todaySales')}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
              {formatINR(summary?.todaySalesPaise ?? 0)}
            </p>
            <p className="mt-0.5 text-xs tabular-nums text-slate-600">
              {t('pharmacy.summary.dispenseCount', { count: summary?.todayDispenseCount ?? 0 })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3.5">
            <p className="text-xs font-medium text-slate-600">
              {t('pharmacy.summary.activeCatalog')}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
              {summary?.activeMedicineCount ?? 0}
            </p>
            <p className="mt-0.5 text-xs tabular-nums text-slate-600">
              {t('pharmacy.summary.expiringSoonCount', { count: summary?.expiringSoonCount ?? 0 })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3.5">
            <p className="text-xs font-medium text-slate-600">
              {t('pharmacy.summary.stockAlerts')}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Badge variant={(summary?.lowStockCount ?? 0) > 0 ? 'amber' : 'green'}>
                <span className="tabular-nums">
                  {summary?.lowStockCount ?? 0} {t('pharmacy.summary.lowStock')}
                </span>
              </Badge>
              {(summary?.expiredCount ?? 0) > 0 && (
                <Badge variant="red">
                  <span className="tabular-nums">
                    {summary?.expiredCount} {t('pharmacy.summary.expired')}
                  </span>
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-600">{t('pharmacy.summary.adminManagedNote')}</p>
          </CardContent>
        </Card>
      </div>

      {/* Patient Selection or Banner */}
      {!selectedPatient ? (
        <Card>
          <CardHeader className="py-3.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <Pill className="h-4 w-4 text-teal-700" />
              <span>{t('pharmacy.counter.selectPatientTitle')}</span>
            </CardTitle>
            <CardDescription>{t('pharmacy.counter.selectPatientSubtitle')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 py-4">
            <div className="relative max-w-md">
              <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-600" />
              <Input
                value={patientQuickQuery}
                onChange={(e) => setPatientQuickQuery(e.target.value)}
                placeholder={t('pharmacy.counter.patientSearchPlaceholder')}
                className="pl-9"
                aria-label={t('pharmacy.counter.patientSearchPlaceholder')}
              />
            </div>
            {debouncedPatientQuery.trim().length >= 2 && (
              <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
                {(quickPatientSearchQuery.data?.items ?? []).length === 0 ? (
                  <li className="px-3 py-2 text-xs text-slate-600">
                    {quickPatientSearchQuery.isLoading ? t('app.loading') : t('search.noResults')}
                  </li>
                ) : (
                  (quickPatientSearchQuery.data?.items ?? []).slice(0, 6).map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-slate-900">{item.name}</span>{' '}
                        <span className="font-mono text-xs text-slate-600">{item.uhid}</span> ·{' '}
                        <span className="text-xs text-slate-600">{item.mobile}</span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onSelectPatient?.(item.id)}
                      >
                        {t('pharmacy.counter.selectPatientBtn')}
                      </Button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {selectedPatient.allergies.length > 0 && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-md border border-red-300 bg-red-600 px-4 py-2.5 text-sm font-semibold text-white"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {t('patients.profile.allergyBanner', {
                  allergies: selectedPatient.allergies.join(', '),
                })}
              </span>
            </div>
          )}

          {/* Selected Patient Bar & Doctor Prescriptions */}
          <Card>
            <CardContent className="space-y-3 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-slate-900">
                      {selectedPatient.name}
                    </h2>
                    <Badge variant="neutral" className="font-mono">
                      {selectedPatient.uhid}
                    </Badge>
                    {selectedPatientSummary && (
                      <Badge
                        variant={
                          selectedPatientSummary.statusBadge === 'RETURNING' ? 'blue' : 'green'
                        }
                      >
                        {t(`patients.badges.${selectedPatientSummary.statusBadge}`)}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-slate-600">
                    {selectedPatient.mobile}
                    {selectedPatientSummary?.outstandingBalancePaise
                      ? ` · Previous clinic dues: ${formatINR(selectedPatientSummary.outstandingBalancePaise)}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="dispense-doctor" className="text-xs font-medium text-slate-700">
                    {t('pharmacy.counter.prescribingDoctor')}:
                  </label>
                  <select
                    id="dispense-doctor"
                    value={selectedDoctorId}
                    onChange={(e) => setSelectedDoctorId(e.target.value)}
                    className="min-h-11 sm:min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                  >
                    <option value="">{t('pharmacy.counter.walkInOtc')}</option>
                    {doctors.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Recent Doctor Prescriptions Autofill */}
              {(prescriptionsQuery.data?.prescriptions.length ?? 0) > 0 && (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <ClipboardList className="h-3.5 w-3.5 text-teal-700" />
                    <span>{t('pharmacy.counter.rxAutofillTitle')}</span>
                  </div>
                  <div className="space-y-2">
                    {prescriptionsQuery.data!.prescriptions.slice(0, 3).map((rx) => (
                      <div
                        key={rx.visitId}
                        className="flex flex-col gap-2 rounded border border-slate-200 bg-white p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="font-medium text-slate-900">
                            {formatDateIST(rx.visitDate)} · {rx.doctorName}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {rx.lines.map((line, i) => (
                              <span
                                key={`${rx.visitId}-${i}`}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]',
                                  line.matchedMedicine &&
                                    line.matchedMedicine.stockQty > 0 &&
                                    !line.matchedMedicine.isExpired
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                    : 'border-slate-200 bg-slate-50 text-slate-700',
                                )}
                              >
                                <span className="font-medium">{line.drug}</span>
                                <span>
                                  {line.dose} {line.frequency} {line.duration}
                                </span>
                                {line.matchedMedicine ? (
                                  <span className="font-semibold tabular-nums">
                                    (Stock: {line.matchedMedicine.stockQty})
                                  </span>
                                ) : (
                                  <span className="text-slate-600">(Not in catalog)</span>
                                )}
                              </span>
                            ))}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="shrink-0"
                          onClick={() => loadPrescriptionSuggestion(rx)}
                        >
                          {t('pharmacy.counter.loadRxBtn')}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Two-column Workspace: Left = Catalog Picker, Right = Cart & Cashier Checkout */}
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Catalog Picker */}
            <Card className="min-w-0 lg:col-span-5">
              <CardHeader className="py-3.5">
                <CardTitle className="text-base">{t('pharmacy.counter.catalogTitle')}</CardTitle>
                <CardDescription>{t('pharmacy.counter.catalogSubtitle')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 py-4">
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-600" />
                    <Input
                      value={medSearch}
                      onChange={(e) => setMedSearch(e.target.value)}
                      placeholder={t('pharmacy.counter.medSearchPlaceholder')}
                      className="pl-9"
                      aria-label={t('pharmacy.counter.medSearchPlaceholder')}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'in_stock', label: t('pharmacy.filters.inStock') },
                        { id: 'all', label: t('pharmacy.filters.allActive') },
                        { id: 'low_stock', label: t('pharmacy.filters.lowStock') },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setStockFilter(f.id)}
                        className={cn(
                          'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                          stockFilter === f.id
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {medicinesQuery.isLoading ? (
                  <div className="space-y-2">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-14 animate-pulse rounded bg-slate-100" />
                    ))}
                  </div>
                ) : medicines.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-600">
                    {t('pharmacy.counter.noCatalogMatch')}
                  </p>
                ) : (
                  <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
                    {medicines.map((med) => {
                      const unavailable = !med.isActive || med.isExpired || med.stockQty <= 0;
                      return (
                        <li
                          key={med.id}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{med.name}</span>
                              {med.isExpired ? (
                                <Badge variant="red">{t('pharmacy.badges.expired')}</Badge>
                              ) : med.stockQty <= 0 ? (
                                <Badge variant="red">{t('pharmacy.badges.outOfStock')}</Badge>
                              ) : med.isLowStock ? (
                                <Badge variant="amber">{t('pharmacy.badges.lowStock')}</Badge>
                              ) : null}
                            </div>
                            <p className="mt-0.5 text-slate-600">
                              <span className="tabular-nums font-medium text-slate-800">
                                {formatINR(med.mrpPaise)}
                              </span>{' '}
                              / {med.unit}
                              {med.taxPct > 0 ? ` · GST ${med.taxPct}%` : ''}
                              {med.batchNo ? ` · Batch ${med.batchNo}` : ''}
                              {med.expiryDateIST
                                ? ` · Exp ${formatDateIST(med.expiryDateIST)}`
                                : ''}
                            </p>
                            <p className="text-[11px] tabular-nums text-slate-600">
                              {t('pharmacy.counter.availableQty', { qty: med.stockQty })}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={unavailable}
                            onClick={() => addCatalogMedicine(med)}
                            aria-label={`Add ${med.name} to dispense cart`}
                            className="shrink-0"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{t('pharmacy.counter.addBtn')}</span>
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {/* Custom / Non-Catalog OTC Line */}
                <div className="border-t border-slate-100 pt-2">
                  {!showCustomItemForm ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowCustomItemForm(true)}
                      className="text-teal-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('pharmacy.counter.addCustomLineToggle')}</span>
                    </Button>
                  ) : (
                    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
                      <p className="text-xs font-semibold text-slate-800">
                        {t('pharmacy.counter.customLineTitle')}
                      </p>
                      <Input
                        value={customItemName}
                        onChange={(e) => setCustomItemName(e.target.value)}
                        placeholder={t('pharmacy.counter.customNamePlaceholder')}
                        className="h-9 text-xs"
                      />
                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          type="number"
                          min={1}
                          max={1000}
                          value={customItemQty}
                          onChange={(e) => setCustomItemQty(e.target.value)}
                          placeholder="Qty"
                          aria-label="Custom medicine quantity"
                          className="h-9 text-xs"
                        />
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={customItemRateRupees}
                          onChange={(e) => setCustomItemRateRupees(e.target.value)}
                          placeholder="Rate (₹)"
                          aria-label="Custom medicine rate in rupees"
                          className="h-9 text-xs"
                        />
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step="0.5"
                          value={customItemTaxPct}
                          onChange={(e) => setCustomItemTaxPct(e.target.value)}
                          placeholder="GST %"
                          aria-label="Custom medicine tax percentage"
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setShowCustomItemForm(false)}
                        >
                          Cancel
                        </Button>
                        <Button type="button" size="sm" onClick={addCustomLine}>
                          {t('pharmacy.counter.addCustomSubmit')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Cashier Cart & Checkout */}
            <Card className="min-w-0 lg:col-span-7">
              <CardHeader className="py-3.5">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShoppingBag className="h-4 w-4 text-teal-700" />
                  <span>{t('pharmacy.counter.cartTitle')}</span>
                  {cart.length > 0 && <Badge variant="teal">{cart.length}</Badge>}
                </CardTitle>
                <CardDescription>{t('pharmacy.counter.cartSubtitle')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 py-4">
                {formError && (
                  <Alert variant="error" role="alert">
                    {formError}
                  </Alert>
                )}

                {cart.length === 0 ? (
                  <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
                    {t('pharmacy.counter.emptyCartHint')}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {cart.map((line) => {
                      const preview = computeLinePreviewPaise(line);
                      return (
                        <div
                          key={line.key}
                          className="space-y-2 rounded-md border border-slate-200 bg-white p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900">{line.name}</p>
                              <p className="text-slate-600">
                                {line.batchNo ? `Batch ${line.batchNo} · ` : ''}
                                {line.unit ? `${line.unit} · ` : ''}
                                {line.maxStock !== undefined
                                  ? `Stock: ${line.maxStock}`
                                  : 'Custom item'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold tabular-nums text-slate-900">
                                {formatINR(preview.amountPaise)}
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                aria-label={`Remove ${line.name}`}
                                onClick={() =>
                                  setCart((prev) => prev.filter((item) => item.key !== line.key))
                                }
                                className="text-red-700"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <div>
                              <Label htmlFor={`qty-${line.key}`} className="text-[11px]">
                                Qty
                              </Label>
                              <Input
                                id={`qty-${line.key}`}
                                type="number"
                                min={1}
                                max={
                                  line.maxStock !== undefined ? Math.min(1000, line.maxStock) : 1000
                                }
                                value={line.quantity}
                                onChange={(e) => {
                                  const maxAllowed =
                                    line.maxStock !== undefined
                                      ? Math.min(1000, line.maxStock)
                                      : 1000;
                                  const nextQty = Math.min(
                                    maxAllowed,
                                    Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                                  );
                                  setCart((prev) =>
                                    prev.map((item) =>
                                      item.key === line.key ? { ...item, quantity: nextQty } : item,
                                    ),
                                  );
                                }}
                                className="h-8 text-xs tabular-nums"
                              />
                            </div>
                            <div>
                              <Label htmlFor={`rate-${line.key}`} className="text-[11px]">
                                Rate (₹)
                              </Label>
                              <Input
                                id={`rate-${line.key}`}
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.rateRupees}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((item) =>
                                      item.key === line.key
                                        ? { ...item, rateRupees: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                className="h-8 text-xs tabular-nums"
                              />
                            </div>
                            <div>
                              <Label htmlFor={`disc-${line.key}`} className="text-[11px]">
                                Disc (₹)
                              </Label>
                              <Input
                                id={`disc-${line.key}`}
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.discountRupees}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((item) =>
                                      item.key === line.key
                                        ? { ...item, discountRupees: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                className="h-8 text-xs tabular-nums"
                              />
                            </div>
                            <div>
                              <Label htmlFor={`tax-${line.key}`} className="text-[11px]">
                                GST %
                              </Label>
                              <Input
                                id={`tax-${line.key}`}
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                value={line.taxPct}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((item) =>
                                      item.key === line.key
                                        ? { ...item, taxPct: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                className="h-8 text-xs tabular-nums"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Totals & Payment Controls */}
                <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-sm">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="dispense-inv-disc" className="text-xs">
                        {t('pharmacy.counter.billDiscountLabel')}
                      </Label>
                      <Input
                        id="dispense-inv-disc"
                        type="number"
                        min={0}
                        step="0.01"
                        value={invoiceDiscountRupees}
                        onChange={(e) => setInvoiceDiscountRupees(e.target.value)}
                        className="h-9 bg-white text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="dispense-notes" className="text-xs">
                        {t('pharmacy.counter.notesLabel')}
                      </Label>
                      <Input
                        id="dispense-notes"
                        maxLength={500}
                        value={dispenseNotes}
                        onChange={(e) => setDispenseNotes(e.target.value)}
                        placeholder={t('pharmacy.counter.notesPlaceholder')}
                        className="h-9 bg-white text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1 border-t border-slate-200 pt-2.5 text-xs text-slate-700">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="tabular-nums">{formatINR(totals.subtotalPaise)}</span>
                    </div>
                    {totals.discountPaise > 0 && (
                      <div className="flex justify-between">
                        <span>Discounts</span>
                        <span className="tabular-nums">−{formatINR(totals.discountPaise)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Tax (GST)</span>
                      <span className="tabular-nums">{formatINR(totals.taxPaise)}</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-200 pt-1.5 text-base font-bold text-slate-900">
                      <span>{t('pharmacy.counter.grandTotalLabel')}</span>
                      <span className="tabular-nums">{formatINR(totals.grandTotalPaise)}</span>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-slate-200 pt-2.5 text-xs">
                    <label className="flex items-center gap-2 text-slate-800">
                      <input
                        type="checkbox"
                        checked={finalizeInvoice}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setFinalizeInvoice(next);
                          if (!next) {
                            setCollectPaymentNow(false);
                          }
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      />
                      <span>{t('pharmacy.counter.finalizeNowLabel')}</span>
                    </label>

                    <label
                      className={cn(
                        'flex items-center gap-2 font-medium',
                        canCollectPayment ? 'text-slate-900' : 'text-slate-600',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={effectiveCollectPayment}
                        disabled={!canCollectPayment}
                        onChange={(e) => setCollectPaymentNow(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      <span>{t('pharmacy.counter.collectNowLabel')}</span>
                    </label>

                    {!finalizeInvoice && (
                      <p className="text-[11px] text-slate-600">
                        Draft dispense invoices cannot collect payment immediately; finalize at
                        billing before collecting payment.
                      </p>
                    )}

                    {effectiveCollectPayment && (
                      <div className="grid gap-2 pt-1 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="dispense-pay-mode" className="text-[11px]">
                            {t('billing.mode')}
                          </Label>
                          <select
                            id="dispense-pay-mode"
                            value={paymentMode}
                            onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                            className="min-h-11 sm:min-h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                          >
                            {PAYMENT_MODES.map((m) => (
                              <option key={m} value={m}>
                                {t(`billing.modes.${m}`)}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <Label htmlFor="dispense-pay-amount" className="text-[11px]">
                              {t('billing.amountRupees')}
                            </Label>
                            {customPayAmountRupees !== null && (
                              <button
                                type="button"
                                onClick={() => setCustomPayAmountRupees(null)}
                                className="text-[11px] font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                              >
                                Reset to full
                              </button>
                            )}
                          </div>
                          <Input
                            id="dispense-pay-amount"
                            type="number"
                            min={0}
                            step="0.01"
                            value={effectivePayRupees}
                            onChange={(e) => setCustomPayAmountRupees(e.target.value)}
                            className="h-9 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="dispense-pay-ref" className="text-[11px]">
                            {t('billing.reference')}
                          </Label>
                          <Input
                            id="dispense-pay-ref"
                            maxLength={120}
                            value={paymentReference}
                            onChange={(e) => setPaymentReference(e.target.value)}
                            placeholder="UPI / Card / TXN Ref"
                            className="h-9 bg-white text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="dispense-pay-note" className="text-[11px]">
                            {t('billing.note')}
                          </Label>
                          <Input
                            id="dispense-pay-note"
                            maxLength={240}
                            value={paymentNote}
                            onChange={(e) => setPaymentNote(e.target.value)}
                            placeholder="Counter note (optional)"
                            className="h-9 bg-white text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {totals.hasOverLineDiscount && (
                      <Alert variant="error" role="alert">
                        Line discount cannot exceed line item total.
                      </Alert>
                    )}

                    {totals.hasOverInvoiceDiscount && (
                      <Alert variant="error" role="alert">
                        Overall discount (
                        {formatINR(rupeesToPaise(invoiceDiscountRupees || '0') ?? 0)}) exceeds
                        pre-tax subtotal ({formatINR(totals.netAfterLineDiscountsPaise)}).
                      </Alert>
                    )}

                    {isOverpaying && (
                      <Alert variant="error" role="alert">
                        Collected payment ({formatINR(effectivePayPaise)}) exceeds dispense total (
                        {formatINR(totals.grandTotalPaise)}).
                      </Alert>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {onOpenPayments && (
                      <Button type="button" size="sm" variant="outline" onClick={onOpenPayments}>
                        {t('pharmacy.counter.openPaymentsTab')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      data-testid="dispense-submit-btn"
                      disabled={
                        cart.length === 0 ||
                        totals.hasOverLineDiscount ||
                        totals.hasOverInvoiceDiscount ||
                        isOverpaying ||
                        dispenseMutation.isPending
                      }
                      onClick={handleCheckout}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {effectiveCollectPayment
                          ? t('pharmacy.counter.checkoutCollectBtn', {
                              amount: formatINR(effectivePayPaise),
                            })
                          : t('pharmacy.counter.checkoutSaveBtn')}
                      </span>
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Last Completed Dispense Receipt Banner */}
      {lastResult && (
        <Card className="border-emerald-300 bg-emerald-50/40" data-testid="dispense-success-card">
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="green">{lastResult.dispense.dispenseNo}</Badge>
                <span className="font-semibold text-slate-900">
                  {lastResult.dispense.patient.name} ({lastResult.dispense.patient.uhid})
                </span>
                <span className="font-semibold tabular-nums text-slate-900">
                  {formatINR(lastResult.dispense.totalPaise)}
                </span>
              </div>
              <p className="text-xs text-slate-700">
                Bill: <span className="font-mono font-medium">{lastResult.invoice.invoiceRef}</span>{' '}
                ({lastResult.invoice.paymentStatus})
                {lastResult.payment
                  ? ` · Receipt ${lastResult.payment.receiptNo} (${formatINR(lastResult.payment.amountPaise)})`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {lastResult.payment && (
                <a
                  href={`/api/payments/${lastResult.payment.id}/receipt`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 sm:h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Receipt className="h-3.5 w-3.5 text-teal-700" />
                  <span>{t('pharmacy.counter.receiptPdfBtn')}</span>
                </a>
              )}
              <a
                href={`/api/invoices/${lastResult.invoice.id}/pdf`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 sm:h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5 text-teal-700" />
                <span>{t('pharmacy.counter.invoicePdfBtn')}</span>
              </a>
              {lastResult.verificationPath && (
                <a
                  href={lastResult.verificationPath}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 sm:h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-teal-700" />
                  <span>Verify QR</span>
                </a>
              )}
              {onOpenBill && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onOpenBill(lastResult.invoice.id, lastResult.dispense.patientId)}
                >
                  {t('pharmacy.counter.openBillBtn')}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Recent Dispense History */}
      <Card>
        <CardHeader className="py-3.5">
          <CardTitle className="text-base">{t('pharmacy.counter.recentTitle')}</CardTitle>
          <CardDescription>
            {selectedPatient
              ? t('pharmacy.counter.recentPatientSubtitle', { name: selectedPatient.name })
              : t('pharmacy.counter.recentAllSubtitle')}
          </CardDescription>
        </CardHeader>
        <CardContent className="py-4">
          {dispensesQuery.isLoading ? (
            <div className="h-20 animate-pulse rounded bg-slate-100" />
          ) : (dispensesQuery.data?.dispenses ?? []).length === 0 ? (
            <p className="text-sm text-slate-600">{t('pharmacy.counter.recentEmpty')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {(dispensesQuery.data?.dispenses ?? []).map((d) => (
                <li
                  key={d.id}
                  data-testid={`dispense-row-${d.id}`}
                  className="flex flex-col gap-2 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{d.dispenseNo}</span>
                      <Badge variant={d.status === 'dispensed' ? 'green' : 'neutral'}>
                        {d.status === 'dispensed'
                          ? t('pharmacy.status.dispensed')
                          : t('pharmacy.status.cancelled')}
                      </Badge>
                      <span className="font-mono text-slate-700">{d.invoiceRef}</span>
                      <Badge
                        variant={
                          d.paymentStatus === 'PAID'
                            ? 'green'
                            : d.paymentStatus === 'PARTLY PAID'
                              ? 'amber'
                              : 'red'
                        }
                      >
                        {d.paymentStatus}
                      </Badge>
                      <span className="font-semibold tabular-nums text-slate-900">
                        {formatINR(d.totalPaise)}
                      </span>
                    </div>
                    <p className="text-slate-700">
                      <span className="font-medium">{d.patient.name}</span> ({d.patient.uhid}) ·{' '}
                      {formatDateTimeIST(d.dispensedAt)} · {d.items.length} item(s):{' '}
                      {d.items
                        .slice(0, 3)
                        .map((i) => `${i.name} ×${i.quantity}`)
                        .join(', ')}
                      {d.items.length > 3 ? ` +${d.items.length - 3} more` : ''}
                    </p>
                    {d.status === 'cancelled' && d.cancelReason && (
                      <p className="text-slate-600">Cancelled: {d.cancelReason}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {onOpenBill && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenBill(d.invoiceId, d.patientId)}
                      >
                        {t('pharmacy.counter.openBillBtn')}
                      </Button>
                    )}
                    {d.status === 'dispensed' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="text-red-700"
                        onClick={() => {
                          setCancelTarget(d);
                          setCancelReason('');
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{t('pharmacy.counter.cancelRestockBtn')}</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Cancel & Restock Confirmation Modal */}
      {cancelTarget && (
        <ModalDialog
          onClose={() => setCancelTarget(null)}
          labelledBy="cancel-dispense-title"
          testId="cancel-dispense-modal"
        >
          <div className="space-y-4">
            <h3 id="cancel-dispense-title" className="text-base font-semibold text-slate-900">
              {t('pharmacy.counter.cancelModalTitle', { dispenseNo: cancelTarget.dispenseNo })}
            </h3>
            <p className="text-sm text-slate-600">
              {t('pharmacy.counter.cancelModalDesc', { invoiceRef: cancelTarget.invoiceRef })}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="cancel-dispense-reason">
                {t('pharmacy.counter.cancelReasonLabel')}
              </Label>
              <Input
                id="cancel-dispense-reason"
                data-autofocus
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Patient returned unopened strip / Credit note issued"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCancelTarget(null)}
              >
                Close
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={cancelReason.trim().length < 3 || cancelMutation.isPending}
                onClick={() =>
                  cancelMutation.mutate({ id: cancelTarget.id, reason: cancelReason.trim() })
                }
              >
                {t('pharmacy.counter.confirmCancelBtn')}
              </Button>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
