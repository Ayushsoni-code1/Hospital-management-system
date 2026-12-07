import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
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
import type { ClinicSettings } from '../../types/settings';

const settingsSchema = z.object({
  name: z.string().trim().min(2, 'Clinic name is required').max(160),
  address: z.string().trim().max(400),
  phone: z.string().trim().max(20),
  registrationNo: z.string().trim().max(80),
  gstin: z.string().trim().max(20),
  invoicePrefix: z
    .string()
    .trim()
    .min(1, 'Invoice prefix is required')
    .max(16)
    .regex(/^[A-Za-z0-9-]+$/, 'Letters, numbers, and hyphens only'),
  receiptPrefix: z
    .string()
    .trim()
    .min(1, 'Receipt prefix is required')
    .max(16)
    .regex(/^[A-Za-z0-9-]+$/, 'Letters, numbers, and hyphens only'),
  singleConsultationPerDoctor: z.boolean(),
  showcasePublic: z.boolean(),
});

type SettingsFormValues = z.infer<typeof settingsSchema>;

export function AdminSettingsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ['settings', 'clinic'],
    queryFn: async () => {
      const res = await apiFetch<{ settings: ClinicSettings }>('/api/settings');
      return res.settings;
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      name: '',
      address: '',
      phone: '',
      registrationNo: '',
      gstin: '',
      invoicePrefix: 'INV',
      receiptPrefix: 'REC',
      singleConsultationPerDoctor: true,
      showcasePublic: false,
    },
  });

  useEffect(() => {
    if (settingsQuery.data) {
      reset({
        name: settingsQuery.data.name,
        address: settingsQuery.data.address,
        phone: settingsQuery.data.phone,
        registrationNo: settingsQuery.data.registrationNo,
        gstin: settingsQuery.data.gstin ?? '',
        invoicePrefix: settingsQuery.data.invoicePrefix,
        receiptPrefix: settingsQuery.data.receiptPrefix,
        singleConsultationPerDoctor: settingsQuery.data.singleConsultationPerDoctor,
        showcasePublic: settingsQuery.data.showcasePublic,
      });
    }
  }, [settingsQuery.data, reset]);

  const updateMutation = useMutation({
    mutationFn: (values: SettingsFormValues) =>
      apiFetch<{ settings: ClinicSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(values),
      }),
    onSuccess: (data) => {
      qc.setQueryData(['settings', 'clinic'], data.settings);
      void qc.invalidateQueries({ queryKey: ['settings', 'public'] });
      toast.success(t('admin.settingsSaved'));
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.settingsTitle')}</CardTitle>
          <CardDescription>{t('admin.settingsSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          {settingsQuery.isError && (
            <Alert variant="error" role="alert" className="mb-4">
              {settingsQuery.error.message}
            </Alert>
          )}

          <form
            onSubmit={handleSubmit((values) => updateMutation.mutate(values))}
            className="space-y-4"
            noValidate
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="clinic-name">{t('admin.clinicName')}</Label>
                <Input id="clinic-name" {...register('name')} />
                {errors.name && <p className="text-xs text-red-700">{errors.name.message}</p>}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="clinic-address">{t('admin.address')}</Label>
                <Input id="clinic-address" {...register('address')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="clinic-phone">{t('admin.phone')}</Label>
                <Input id="clinic-phone" {...register('phone')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="clinic-reg">{t('admin.registrationNo')}</Label>
                <Input id="clinic-reg" {...register('registrationNo')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="clinic-gstin">{t('admin.gstin')}</Label>
                <Input id="clinic-gstin" {...register('gstin')} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="clinic-inv-prefix">{t('admin.invoicePrefix')}</Label>
                  <Input id="clinic-inv-prefix" {...register('invoicePrefix')} />
                  {errors.invoicePrefix && (
                    <p className="text-xs text-red-700">{errors.invoicePrefix.message}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="clinic-rec-prefix">{t('admin.receiptPrefix')}</Label>
                  <Input id="clinic-rec-prefix" {...register('receiptPrefix')} />
                  {errors.receiptPrefix && (
                    <p className="text-xs text-red-700">{errors.receiptPrefix.message}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
              <label className="flex items-center gap-3 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  {...register('singleConsultationPerDoctor')}
                />
                <span>{t('admin.singleConsultation')}</span>
              </label>

              <label className="flex items-center gap-3 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  {...register('showcasePublic')}
                />
                <span>{t('admin.showcasePublic')}</span>
              </label>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={!isDirty || updateMutation.isPending}>
                {t('admin.saveSettings')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
