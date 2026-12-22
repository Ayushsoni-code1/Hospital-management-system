import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Pencil, Plus, RotateCcw, Trash2, XCircle } from 'lucide-react';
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
import { formatDateTimeIST, formatINR, rupeesToPaise } from '../../lib/format';
import type { PaymentRecord, ServiceRecord } from '../../types/billing';
import { MedicineInventorySection } from '../pharmacy/MedicineInventorySection';

export function ServicesAndBillingPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [priceRupees, setPriceRupees] = useState('');
  const [taxPct, setTaxPct] = useState('0');
  const [formError, setFormError] = useState<string | null>(null);

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [editSvcName, setEditSvcName] = useState('');
  const [editSvcCategory, setEditSvcCategory] = useState('');
  const [editSvcPrice, setEditSvcPrice] = useState('');
  const [editSvcTax, setEditSvcTax] = useState('0');
  const [editSvcError, setEditSvcError] = useState<string | null>(null);

  const servicesQuery = useQuery({
    queryKey: ['services', 'all'],
    queryFn: () => apiFetch<{ services: ServiceRecord[] }>('/api/services'),
  });

  const pendingReversalsQuery = useQuery({
    queryKey: ['payments', 'reversals', 'pending'],
    queryFn: () =>
      apiFetch<{ payments: PaymentRecord[] }>('/api/payments?reversalStatus=pending&limit=50'),
  });

  const createServiceMutation = useMutation({
    mutationFn: () => {
      const paise = rupeesToPaise(priceRupees);
      const parsedTax = Number(taxPct || '0');
      if (!name.trim()) throw new Error('Service name is required');
      if (paise === null) throw new Error('Enter a valid price in ₹');
      if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > 100) {
        throw new Error('Tax % must be between 0 and 100');
      }
      return apiFetch<{ service: ServiceRecord }>('/api/services', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          ...(category.trim() ? { category: category.trim() } : {}),
          defaultPricePaise: paise,
          taxPct: parsedTax,
          isActive: true,
        }),
      });
    },
    onSuccess: () => {
      setName('');
      setCategory('');
      setPriceRupees('');
      setTaxPct('0');
      setFormError(null);
      void qc.invalidateQueries({ queryKey: ['services'] });
      toast.success(t('admin.serviceSaved'));
    },
    onError: (err: Error) => {
      setFormError(err.message);
      toast.error(err.message);
    },
  });

  const toggleServiceMutation = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      apiFetch<{ service: ServiceRecord }>(`/api/services/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: input.isActive }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['services'] });
      toast.success(t('admin.serviceSaved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateServiceMutation = useMutation({
    mutationFn: (id: string) => {
      const paise = rupeesToPaise(editSvcPrice);
      const parsedTax = Number(editSvcTax || '0');
      if (!editSvcName.trim()) throw new Error('Service name is required');
      if (paise === null) throw new Error('Enter a valid price in ₹');
      if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > 100) {
        throw new Error('Tax % must be between 0 and 100');
      }
      return apiFetch<{ service: ServiceRecord }>(`/api/services/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editSvcName.trim(),
          category: editSvcCategory.trim(),
          defaultPricePaise: paise,
          taxPct: parsedTax,
        }),
      });
    },
    onSuccess: () => {
      setEditingServiceId(null);
      setEditSvcError(null);
      void qc.invalidateQueries({ queryKey: ['services'] });
      toast.success(t('admin.serviceSaved'));
    },
    onError: (err: Error) => {
      setEditSvcError(err.message);
      toast.error(err.message);
    },
  });

  const deleteServiceMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean }>(`/api/services/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['services'] });
      toast.success(t('admin.serviceDeleted'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const approveReversalMutation = useMutation({
    mutationFn: (payment: PaymentRecord) =>
      apiFetch<{ reversalPayment: PaymentRecord }>(`/api/payments/${payment.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({
          reason: payment.reversalRequestReason || 'Approved by admin',
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['payments'] });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      void qc.invalidateQueries({ queryKey: ['installments'] });
      void qc.invalidateQueries({ queryKey: ['patients'] });
      void qc.invalidateQueries({ queryKey: ['visits'] });
      toast.success(t('admin.reversalApproved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rejectReversalMutation = useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      apiFetch<{ payment: PaymentRecord }>(`/api/payments/${input.id}/reject-reversal`, {
        method: 'POST',
        body: JSON.stringify({ reason: input.reason.trim() }),
      }),
    onSuccess: () => {
      setRejectingId(null);
      setRejectReason('');
      void qc.invalidateQueries({ queryKey: ['payments'] });
      toast.success(t('admin.reversalRejected'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const services = servicesQuery.data?.services ?? [];
  const pendingReversals = pendingReversalsQuery.data?.payments ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Pending Reversal Approvals */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-amber-700" />
                <span>{t('admin.reversalsTitle')}</span>
              </CardTitle>
              <CardDescription>{t('admin.reversalsSubtitle')}</CardDescription>
            </div>
            <Badge variant={pendingReversals.length > 0 ? 'amber' : 'neutral'}>
              {pendingReversals.length}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {pendingReversalsQuery.isLoading ? (
            <div className="h-16 animate-pulse rounded bg-slate-100" />
          ) : pendingReversals.length === 0 ? (
            <p className="text-sm text-slate-600">{t('admin.reversalsEmpty')}</p>
          ) : (
            <ul className="space-y-2.5">
              {pendingReversals.map((pay) => (
                <li
                  key={pay.id}
                  className="space-y-2 rounded-md border border-amber-200 bg-amber-50/40 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {pay.receiptNo} · {pay.patient.name} ({pay.patient.uhid}) ·{' '}
                        {formatINR(pay.amountPaise)}
                      </p>
                      <p className="text-xs text-slate-600">
                        Requested by {pay.reversalRequestedByName ?? 'Reception'} on{' '}
                        {pay.reversalRequestedAt ? formatDateTimeIST(pay.reversalRequestedAt) : '—'}
                        {' · '}Reason: <strong>{pay.reversalRequestReason}</strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={approveReversalMutation.isPending}
                        onClick={() => approveReversalMutation.mutate(pay)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{t('admin.approveReversal')}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setRejectingId(rejectingId === pay.id ? null : pay.id);
                          setRejectReason('');
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>{t('admin.rejectReversal')}</span>
                      </Button>
                    </div>
                  </div>
                  {rejectingId === pay.id && (
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (rejectReason.trim().length < 3) return;
                        rejectReversalMutation.mutate({ id: pay.id, reason: rejectReason });
                      }}
                    >
                      <Input
                        placeholder="Rejection reason (min 3 chars)"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        className="h-8 text-xs"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={
                          rejectReason.trim().length < 3 || rejectReversalMutation.isPending
                        }
                      >
                        Confirm Reject
                      </Button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Service Price List */}
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.servicesTitle')}</CardTitle>
          <CardDescription>{t('admin.servicesSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {formError && (
            <Alert variant="error" role="alert">
              {formError}
            </Alert>
          )}

          <form
            className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-12"
            onSubmit={(e) => {
              e.preventDefault();
              createServiceMutation.mutate();
            }}
          >
            <div className="space-y-1 sm:col-span-4">
              <Label htmlFor="svc-name" className="text-xs">
                {t('admin.serviceName')}
              </Label>
              <Input
                id="svc-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Specialist Consultation"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1 sm:col-span-3">
              <Label htmlFor="svc-category" className="text-xs">
                {t('admin.serviceCategory')}
              </Label>
              <Input
                id="svc-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Consultation / Procedure"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="svc-price" className="text-xs">
                {t('admin.servicePrice')}
              </Label>
              <Input
                id="svc-price"
                type="number"
                min="0"
                step="0.01"
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                placeholder="500"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1 sm:col-span-1">
              <Label htmlFor="svc-tax" className="text-xs">
                {t('admin.serviceTax')}
              </Label>
              <Input
                id="svc-tax"
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={taxPct}
                onChange={(e) => setTaxPct(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <Button
                type="submit"
                size="sm"
                className="h-9 w-full text-xs"
                disabled={createServiceMutation.isPending}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('admin.serviceAdd')}</span>
              </Button>
            </div>
          </form>

          {editSvcError && (
            <Alert variant="error" role="alert">
              {editSvcError}
            </Alert>
          )}

          {servicesQuery.isLoading ? (
            <div className="h-24 animate-pulse rounded bg-slate-100" />
          ) : services.length === 0 ? (
            <p className="text-sm text-slate-600">No services configured yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-600">
                    <th className="py-2 pr-3">Service</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2 text-right">Default Price</th>
                    <th className="px-3 py-2 text-right">Tax %</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="py-2 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((svc) => {
                    const isEditing = editingServiceId === svc.id;
                    return (
                      <tr key={svc.id} className="border-b border-slate-100">
                        <td className="py-2 pr-3 font-medium text-slate-900">
                          {isEditing ? (
                            <Input
                              aria-label={`Edit name for ${svc.name}`}
                              value={editSvcName}
                              onChange={(e) => setEditSvcName(e.target.value)}
                              className="h-8 text-xs"
                            />
                          ) : (
                            svc.name
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {isEditing ? (
                            <Input
                              aria-label={`Edit category for ${svc.name}`}
                              value={editSvcCategory}
                              onChange={(e) => setEditSvcCategory(e.target.value)}
                              className="h-8 text-xs"
                            />
                          ) : (
                            svc.category || '—'
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">
                          {isEditing ? (
                            <Input
                              aria-label={`Edit price for ${svc.name}`}
                              type="number"
                              min="0"
                              step="0.01"
                              value={editSvcPrice}
                              onChange={(e) => setEditSvcPrice(e.target.value)}
                              className="h-8 w-24 text-right text-xs"
                            />
                          ) : (
                            formatINR(svc.defaultPricePaise)
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">
                          {isEditing ? (
                            <Input
                              aria-label={`Edit tax for ${svc.name}`}
                              type="number"
                              min="0"
                              max="100"
                              step="0.5"
                              value={editSvcTax}
                              onChange={(e) => setEditSvcTax(e.target.value)}
                              className="h-8 w-16 text-right text-xs"
                            />
                          ) : (
                            `${svc.taxPct}%`
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Badge variant={svc.isActive ? 'green' : 'neutral'}>
                            {svc.isActive ? t('admin.statusActive') : t('admin.statusInactive')}
                          </Badge>
                        </td>
                        <td className="py-2 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {isEditing ? (
                              <>
                                <Button
                                  size="sm"
                                  className="px-2 text-xs"
                                  disabled={updateServiceMutation.isPending}
                                  onClick={() => updateServiceMutation.mutate(svc.id)}
                                >
                                  Save
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="px-2 text-xs"
                                  onClick={() => {
                                    setEditingServiceId(null);
                                    setEditSvcError(null);
                                  }}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Edit ${svc.name}`}
                                  className="px-2 text-xs text-slate-700"
                                  onClick={() => {
                                    setEditingServiceId(svc.id);
                                    setEditSvcName(svc.name);
                                    setEditSvcCategory(svc.category);
                                    setEditSvcPrice(String(svc.defaultPricePaise / 100));
                                    setEditSvcTax(String(svc.taxPct));
                                    setEditSvcError(null);
                                  }}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="px-2 text-xs"
                                  onClick={() =>
                                    toggleServiceMutation.mutate({
                                      id: svc.id,
                                      isActive: !svc.isActive,
                                    })
                                  }
                                >
                                  {svc.isActive ? t('admin.deactivate') : t('admin.activate')}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Delete ${svc.name}`}
                                  className="px-2.5 text-red-700"
                                  onClick={() => deleteServiceMutation.mutate(svc.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <MedicineInventorySection />
    </div>
  );
}
