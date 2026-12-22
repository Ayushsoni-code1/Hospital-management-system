import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Pill, Plus, Search, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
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
import { formatDateIST, formatINR, rupeesToPaise } from '../../lib/format';
import { MEDICINE_UNITS, type MedicineRecord, type MedicineUnit } from '../../types/pharmacy';

interface MedicineFormState {
  id: string | null;
  name: string;
  genericName: string;
  batchNo: string;
  expiryDate: string;
  unit: MedicineUnit;
  stockQty: string;
  reorderLevel: string;
  mrpRupees: string;
  taxPct: string;
  isActive: boolean;
}

const emptyForm = (): MedicineFormState => ({
  id: null,
  name: '',
  genericName: '',
  batchNo: '',
  expiryDate: '',
  unit: 'tablet',
  stockQty: '50',
  reorderLevel: '10',
  mrpRupees: '',
  taxPct: '5',
  isActive: true,
});

export function MedicineInventorySection() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const [searchText, setSearchText] = useState('');
  const debouncedSearch = useDebouncedValue(searchText, 200);
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<MedicineFormState>(emptyForm());
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MedicineRecord | null>(null);

  const medicinesQuery = useQuery({
    queryKey: ['pharmacy', 'medicines', 'admin', lowStockOnly, debouncedSearch],
    queryFn: () => {
      const params = new URLSearchParams();
      if (lowStockOnly) params.set('lowStockOnly', 'true');
      if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
      return apiFetch<{ medicines: MedicineRecord[] }>(
        `/api/pharmacy/medicines?${params.toString()}`,
      );
    },
  });

  const invalidateCatalog = () => {
    void qc.invalidateQueries({ queryKey: ['pharmacy'] });
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const name = form.name.trim();
      const stockQty = Number(form.stockQty);
      const reorderLevel = Number(form.reorderLevel);
      const mrpPaise = rupeesToPaise(form.mrpRupees);
      const taxPct = Number(form.taxPct || '0');

      if (!name) throw new Error('Medicine name is required');
      if (!Number.isInteger(stockQty) || stockQty < 0) {
        throw new Error('Stock quantity must be a whole number >= 0');
      }
      if (!Number.isInteger(reorderLevel) || reorderLevel < 0) {
        throw new Error('Reorder level must be a whole number >= 0');
      }
      if (mrpPaise === null) {
        throw new Error('Enter a valid MRP in ₹');
      }
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
        throw new Error('Tax % must be between 0 and 100');
      }

      const payload = {
        name,
        ...(form.genericName.trim()
          ? { genericName: form.genericName.trim() }
          : { genericName: form.id ? null : undefined }),
        ...(form.batchNo.trim()
          ? { batchNo: form.batchNo.trim() }
          : { batchNo: form.id ? null : undefined }),
        ...(form.expiryDate
          ? { expiryDate: form.expiryDate }
          : { expiryDate: form.id ? null : undefined }),
        unit: form.unit,
        stockQty,
        reorderLevel,
        mrpPaise,
        taxPct,
        isActive: form.isActive,
      };

      if (form.id) {
        return apiFetch<{ medicine: MedicineRecord }>(`/api/pharmacy/medicines/${form.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<{ medicine: MedicineRecord }>('/api/pharmacy/medicines', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (data) => {
      setShowForm(false);
      setForm(emptyForm());
      setFormError(null);
      invalidateCatalog();
      toast.success(t('pharmacy.inventory.savedSuccess', { name: data.medicine.name }));
    },
    onError: (err: Error) => {
      setFormError(err.message);
      toast.error(err.message);
    },
  });

  const adjustStockMutation = useMutation({
    mutationFn: (input: { id: string; adjustStockDelta: number }) =>
      apiFetch<{ medicine: MedicineRecord }>(`/api/pharmacy/medicines/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ adjustStockDelta: input.adjustStockDelta }),
      }),
    onSuccess: () => {
      invalidateCatalog();
      toast.success(t('pharmacy.inventory.stockUpdated'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean }>(`/api/pharmacy/medicines/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setDeleteTarget(null);
      invalidateCatalog();
      toast.success(t('pharmacy.inventory.deletedSuccess'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const startEdit = (med: MedicineRecord) => {
    setFormError(null);
    setForm({
      id: med.id,
      name: med.name,
      genericName: med.genericName,
      batchNo: med.batchNo,
      expiryDate: med.expiryDateIST ?? '',
      unit: med.unit,
      stockQty: String(med.stockQty),
      reorderLevel: String(med.reorderLevel),
      mrpRupees: (med.mrpPaise / 100).toFixed(med.mrpPaise % 100 === 0 ? 0 : 2),
      taxPct: String(med.taxPct),
      isActive: med.isActive,
    });
    setShowForm(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    saveMutation.mutate();
  };

  const medicines = medicinesQuery.data?.medicines ?? [];

  return (
    <Card data-testid="medicine-inventory-section">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Pill className="h-4 w-4 text-teal-700" />
              <span>{t('pharmacy.inventory.title')}</span>
            </CardTitle>
            <CardDescription>{t('pharmacy.inventory.subtitle')}</CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setForm(emptyForm());
              setFormError(null);
              setShowForm((prev) => !prev);
            }}
          >
            <Plus className="h-4 w-4" />
            <span>{showForm && !form.id ? 'Close Form' : t('pharmacy.inventory.addBtn')}</span>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {showForm && (
          <form
            onSubmit={handleSubmit}
            className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {form.id ? t('pharmacy.inventory.editHeading') : t('pharmacy.inventory.newHeading')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setForm(emptyForm());
                }}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
            </div>

            {formError && (
              <Alert variant="error" role="alert">
                {formError}
              </Alert>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="med-name">{t('pharmacy.inventory.nameLabel')} *</Label>
                <Input
                  id="med-name"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Paracetamol 650mg Tablet"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-generic">{t('pharmacy.inventory.genericLabel')}</Label>
                <Input
                  id="med-generic"
                  value={form.genericName}
                  onChange={(e) => setForm((p) => ({ ...p, genericName: e.target.value }))}
                  placeholder="e.g. Paracetamol"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-unit">{t('pharmacy.inventory.unitLabel')}</Label>
                <select
                  id="med-unit"
                  value={form.unit}
                  onChange={(e) => setForm((p) => ({ ...p, unit: e.target.value as MedicineUnit }))}
                  className="min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                >
                  {MEDICINE_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-batch">{t('pharmacy.inventory.batchLabel')}</Label>
                <Input
                  id="med-batch"
                  value={form.batchNo}
                  onChange={(e) => setForm((p) => ({ ...p, batchNo: e.target.value }))}
                  placeholder="e.g. PCM-26A"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-expiry">{t('pharmacy.inventory.expiryLabel')}</Label>
                <Input
                  id="med-expiry"
                  type="date"
                  value={form.expiryDate}
                  onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-mrp">{t('pharmacy.inventory.mrpLabel')} *</Label>
                <Input
                  id="med-mrp"
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.mrpRupees}
                  onChange={(e) => setForm((p) => ({ ...p, mrpRupees: e.target.value }))}
                  placeholder="e.g. 24"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-tax">{t('pharmacy.inventory.taxLabel')}</Label>
                <Input
                  id="med-tax"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={form.taxPct}
                  onChange={(e) => setForm((p) => ({ ...p, taxPct: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-stock">{t('pharmacy.inventory.stockLabel')}</Label>
                <Input
                  id="med-stock"
                  type="number"
                  min={0}
                  value={form.stockQty}
                  onChange={(e) => setForm((p) => ({ ...p, stockQty: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="med-reorder">{t('pharmacy.inventory.reorderLabel')}</Label>
                <Input
                  id="med-reorder"
                  type="number"
                  min={0}
                  value={form.reorderLevel}
                  onChange={(e) => setForm((p) => ({ ...p, reorderLevel: e.target.value }))}
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  <span>{t('pharmacy.inventory.activeLabel')}</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="submit" size="sm" disabled={saveMutation.isPending}>
                {form.id
                  ? t('pharmacy.inventory.updateSubmit')
                  : t('pharmacy.inventory.createSubmit')}
              </Button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-600" />
            <Input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t('pharmacy.counter.medSearchPlaceholder')}
              className="pl-9"
              aria-label={t('pharmacy.counter.medSearchPlaceholder')}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => setLowStockOnly(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
            <span>{t('pharmacy.filters.lowStock')}</span>
          </label>
        </div>

        {medicinesQuery.isLoading ? (
          <div className="h-24 animate-pulse rounded bg-slate-100" />
        ) : medicinesQuery.isError ? (
          <Alert variant="error" role="alert">
            {medicinesQuery.error.message}
          </Alert>
        ) : medicines.length === 0 ? (
          <p className="text-sm text-slate-600">{t('pharmacy.counter.noCatalogMatch')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-600">
                <tr>
                  <th className="py-2 pr-3">Medicine</th>
                  <th className="px-2 py-2">Batch &amp; Expiry</th>
                  <th className="px-2 py-2 text-right">MRP</th>
                  <th className="px-2 py-2 text-right">GST</th>
                  <th className="px-2 py-2 text-right">Stock</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="py-2 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {medicines.map((med) => (
                  <tr key={med.id} data-testid={`medicine-row-${med.id}`}>
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-slate-900">{med.name}</p>
                      <p className="text-xs text-slate-600">
                        {med.genericName || '—'} · {med.unit}
                      </p>
                    </td>
                    <td className="px-2 py-2.5 text-xs text-slate-700">
                      <p>{med.batchNo || '—'}</p>
                      <p>{med.expiryDateIST ? formatDateIST(med.expiryDateIST) : 'No expiry'}</p>
                    </td>
                    <td className="px-2 py-2.5 text-right font-medium tabular-nums text-slate-900">
                      {formatINR(med.mrpPaise)}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                      {med.taxPct}%
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <span className="font-semibold tabular-nums text-slate-900">
                          {med.stockQty}
                        </span>
                        <span className="text-xs tabular-nums text-slate-600">
                          / min {med.reorderLevel}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={adjustStockMutation.isPending}
                          onClick={() =>
                            adjustStockMutation.mutate({ id: med.id, adjustStockDelta: 10 })
                          }
                          aria-label={`Add 10 stock for ${med.name}`}
                          className="px-2 text-xs tabular-nums"
                        >
                          +10
                        </Button>
                      </div>
                    </td>
                    <td className="px-2 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={med.isActive ? 'green' : 'neutral'}>
                          {med.isActive ? t('admin.statusActive') : t('admin.statusInactive')}
                        </Badge>
                        {med.isExpired && (
                          <Badge variant="red">{t('pharmacy.badges.expired')}</Badge>
                        )}
                        {!med.isExpired && med.isLowStock && (
                          <Badge variant="amber">{t('pharmacy.badges.lowStock')}</Badge>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`Edit ${med.name}`}
                          onClick={() => startEdit(med)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="text-red-700"
                          aria-label={`Delete ${med.name}`}
                          onClick={() => setDeleteTarget(med)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      {deleteTarget && (
        <ModalDialog
          onClose={() => setDeleteTarget(null)}
          labelledBy="delete-medicine-title"
          testId="delete-medicine-modal"
        >
          <div className="space-y-4">
            <h3 id="delete-medicine-title" className="text-base font-semibold text-slate-900">
              {t('pharmacy.inventory.deleteModalTitle')}
            </h3>
            <p className="text-sm text-slate-600">
              {t('pharmacy.inventory.deleteModalDesc', { name: deleteTarget.name })}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deleteTarget.id)}
              >
                Confirm Delete
              </Button>
            </div>
          </div>
        </ModalDialog>
      )}
    </Card>
  );
}
