import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, ImagePlus, MonitorPlay, Stamp, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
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
import { apiFetch } from '../../lib/api';
import { formatDateTimeIST } from '../../lib/format';
import type { ClinicSettings } from '../../types/settings';
import type { KioskTokenRecord } from '../../types/showcase';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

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

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [stampFile, setStampFile] = useState<File | null>(null);
  const [brandingError, setBrandingError] = useState<string | null>(null);
  const [revokeKioskTarget, setRevokeKioskTarget] = useState<KioskTokenRecord | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const stampInputRef = useRef<HTMLInputElement | null>(null);

  const [kioskLabel, setKioskLabel] = useState('');
  const [createdKioskLink, setCreatedKioskLink] = useState<string | null>(null);

  const kioskTokensQuery = useQuery({
    queryKey: ['settings', 'kiosk-tokens'],
    queryFn: () => apiFetch<{ kioskTokens: KioskTokenRecord[] }>('/api/settings/kiosk-tokens'),
  });

  const createKioskMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ token: string; kioskToken: KioskTokenRecord; displayPath: string }>(
        '/api/settings/kiosk-tokens',
        {
          method: 'POST',
          body: JSON.stringify({ label: kioskLabel.trim() }),
        },
      ),
    onSuccess: (data) => {
      setKioskLabel('');
      setCreatedKioskLink(`${window.location.origin}${data.displayPath}`);
      void qc.invalidateQueries({ queryKey: ['settings', 'kiosk-tokens'] });
      toast.success(t('admin.kioskCreated'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeKioskMutation = useMutation({
    mutationFn: (tokenId: string) =>
      apiFetch<{ kioskToken: KioskTokenRecord }>(`/api/settings/kiosk-tokens/${tokenId}/revoke`, {
        method: 'POST',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['settings', 'kiosk-tokens'] });
      toast.success(t('admin.kioskRevoked'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const validateBrandingFile = (file: File | null): File => {
    if (!file) {
      throw new Error('Select a JPG, PNG, or WebP image file first');
    }
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      throw new Error('Only JPG, PNG, and WebP images are allowed');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error('Image exceeds 10 MB limit');
    }
    return file;
  };

  const uploadLogoMutation = useMutation({
    mutationFn: async () => {
      const file = validateBrandingFile(logoFile);
      const fd = new FormData();
      fd.append('file', file);
      return apiFetch<{ settings: ClinicSettings }>('/api/settings/logo', {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (data) => {
      setLogoFile(null);
      if (logoInputRef.current) logoInputRef.current.value = '';
      setBrandingError(null);
      qc.setQueryData(['settings', 'clinic'], data.settings);
      void qc.invalidateQueries({ queryKey: ['settings', 'public'] });
      toast.success(t('admin.logoUploaded'));
    },
    onError: (err: Error) => {
      setBrandingError(err.message);
      toast.error(err.message);
    },
  });

  const uploadStampMutation = useMutation({
    mutationFn: async () => {
      const file = validateBrandingFile(stampFile);
      const fd = new FormData();
      fd.append('file', file);
      return apiFetch<{ settings: ClinicSettings }>('/api/settings/stamp', {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (data) => {
      setStampFile(null);
      if (stampInputRef.current) stampInputRef.current.value = '';
      setBrandingError(null);
      qc.setQueryData(['settings', 'clinic'], data.settings);
      toast.success(t('admin.stampUploaded'));
    },
    onError: (err: Error) => {
      setBrandingError(err.message);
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

      <Card>
        <CardHeader>
          <CardTitle>{t('admin.brandingTitle')}</CardTitle>
          <CardDescription>{t('admin.brandingSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {brandingError && (
            <Alert variant="error" role="alert">
              {brandingError}
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Clinic Logo */}
            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="clinic-logo-file" className="flex items-center gap-1.5">
                  <ImagePlus className="h-4 w-4 text-teal-700" />
                  <span>{t('admin.logoLabel')}</span>
                </Label>
                {settingsQuery.data?.logoUrl ? (
                  <img
                    src={settingsQuery.data.logoUrl}
                    alt="Current clinic logo"
                    className="h-12 w-12 rounded border border-slate-200 bg-white object-contain p-1"
                  />
                ) : (
                  <span className="text-xs text-slate-600">Not uploaded</span>
                )}
              </div>
              <Input
                ref={logoInputRef}
                id="clinic-logo-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  setLogoFile(e.target.files?.[0] ?? null);
                  setBrandingError(null);
                }}
                className="text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!logoFile || uploadLogoMutation.isPending}
                onClick={() => uploadLogoMutation.mutate()}
              >
                {t('admin.uploadLogo')}
              </Button>
            </div>

            {/* Clinic Stamp */}
            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="clinic-stamp-file" className="flex items-center gap-1.5">
                  <Stamp className="h-4 w-4 text-teal-700" />
                  <span>{t('admin.stampLabel')}</span>
                </Label>
                {settingsQuery.data?.stampUrl ? (
                  <img
                    src={settingsQuery.data.stampUrl}
                    alt="Current clinic stamp"
                    className="h-12 w-12 rounded border border-slate-200 bg-white object-contain p-1"
                  />
                ) : (
                  <span className="text-xs text-slate-600">Not uploaded</span>
                )}
              </div>
              <Input
                ref={stampInputRef}
                id="clinic-stamp-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  setStampFile(e.target.files?.[0] ?? null);
                  setBrandingError(null);
                }}
                className="text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!stampFile || uploadStampMutation.isPending}
                onClick={() => uploadStampMutation.mutate()}
              >
                {t('admin.uploadStamp')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorPlay className="h-4 w-4 text-teal-700" />
            <span>{t('admin.kioskTitle')}</span>
          </CardTitle>
          <CardDescription>{t('admin.kioskSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (kioskLabel.trim().length < 2) return;
              createKioskMutation.mutate();
            }}
          >
            <Input
              aria-label="Kiosk screen label"
              value={kioskLabel}
              onChange={(e) => setKioskLabel(e.target.value)}
              placeholder={t('admin.kioskLabelPlaceholder')}
              className="max-w-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={kioskLabel.trim().length < 2 || createKioskMutation.isPending}
            >
              {t('admin.kioskCreateBtn')}
            </Button>
          </form>

          {createdKioskLink && (
            <Alert variant="info" className="space-y-2">
              <p className="text-xs font-semibold">New kiosk display link (shown once):</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-white px-2 py-1 text-xs break-all text-slate-900">
                  {createdKioskLink}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(createdKioskLink);
                    toast.success('Kiosk link copied.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </Button>
                <a
                  href={createdKioskLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-teal-700 bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Display</span>
                </a>
              </div>
            </Alert>
          )}

          {(kioskTokensQuery.data?.kioskTokens?.length ?? 0) === 0 ? (
            <p className="text-sm text-slate-600">{t('admin.kioskEmpty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600 uppercase">
                  <tr>
                    <th className="py-2 pr-3">Screen Label</th>
                    <th className="px-2 py-2">Created By</th>
                    <th className="px-2 py-2">Created</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="py-2 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(kioskTokensQuery.data?.kioskTokens ?? []).map((kt) => (
                    <tr key={kt.id}>
                      <td className="py-2 pr-3 font-medium text-slate-900">{kt.label}</td>
                      <td className="px-2 py-2 text-slate-600">{kt.createdBy.name}</td>
                      <td className="px-2 py-2 text-slate-600">
                        {formatDateTimeIST(kt.createdAt)}
                      </td>
                      <td className="px-2 py-2">
                        <Badge variant={kt.isActive ? 'green' : 'red'}>
                          {kt.isActive ? 'Active' : 'Revoked'}
                        </Badge>
                      </td>
                      <td className="py-2 pl-3 text-right">
                        {kt.isActive && (
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={revokeKioskMutation.isPending}
                            onClick={() => setRevokeKioskTarget(kt)}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Revoke</span>
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {revokeKioskTarget && (
        <ModalDialog
          onClose={() => setRevokeKioskTarget(null)}
          labelledBy="revoke-kiosk-title"
          panelClassName="space-y-4"
        >
          <h3 id="revoke-kiosk-title" className="text-base font-semibold text-slate-900">
            Revoke waiting-room kiosk link?
          </h3>
          <p className="text-sm text-slate-600">
            &ldquo;{revokeKioskTarget.label}&rdquo; will immediately stop loading waiting-room
            showcase slides.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRevokeKioskTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={revokeKioskMutation.isPending}
              onClick={() => {
                revokeKioskMutation.mutate(revokeKioskTarget.id);
                setRevokeKioskTarget(null);
              }}
            >
              Confirm Revoke
            </Button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
