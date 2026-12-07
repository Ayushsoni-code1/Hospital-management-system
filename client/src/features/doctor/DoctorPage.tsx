import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { apiFetch } from '../../lib/api';
import type { AuthUser } from '../../types/auth';
import { useAuth } from '../auth/authContextStore';

export function DoctorPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isDoctor = Boolean(user?.roles.includes('doctor'));
  const [allowSig, setAllowSig] = useState<boolean>(
    Boolean(user?.doctorProfile?.allowSignatureOnBills),
  );

  const signaturePrefMutation = useMutation({
    mutationFn: (allowSignatureOnBills: boolean) =>
      apiFetch<{ user: AuthUser }>('/api/users/me/signature', {
        method: 'PATCH',
        body: JSON.stringify({ allowSignatureOnBills }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(['auth', 'me'], data.user);
      toast.success(t('doctor.signatureSaved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('doctor.title')}</CardTitle>
          <CardDescription>{t('doctor.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Alert variant="info">{t('doctor.phaseNotice')}</Alert>
          <p className="text-xs text-slate-600">{t('doctor.billingNotice')}</p>
        </CardContent>
      </Card>

      {isDoctor && (
        <Card>
          <CardHeader>
            <CardTitle>{t('doctor.signatureTitle')}</CardTitle>
            <CardDescription>{t('doctor.signatureDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex items-center gap-3 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={allowSig}
                onChange={(e) => setAllowSig(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>{t('doctor.allowSignatureLabel')}</span>
            </label>
            <Button
              size="sm"
              disabled={signaturePrefMutation.isPending}
              onClick={() => signaturePrefMutation.mutate(allowSig)}
            >
              {t('doctor.saveSignaturePref')}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
