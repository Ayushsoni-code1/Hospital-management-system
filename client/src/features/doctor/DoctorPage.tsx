import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Radio } from 'lucide-react';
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
import { useVisitQueue } from '../../hooks/useVisitQueueSocket';
import { apiFetch } from '../../lib/api';
import type { AuthUser } from '../../types/auth';
import { useAuth } from '../auth/authContextStore';
import { VisitStatusBadge } from '../visits/VisitStatusBadge';
import { WaitTimer } from '../visits/WaitTimer';

export function DoctorPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isDoctor = Boolean(user?.roles.includes('doctor'));
  const isAdmin = Boolean(user?.roles.includes('admin'));
  const [allowSig, setAllowSig] = useState<boolean>(
    Boolean(user?.doctorProfile?.allowSignatureOnBills),
  );

  const doctorFilter = isAdmin && !isDoctor ? 'all' : (user?.id ?? 'all');
  const queueQuery = useVisitQueue(doctorFilter, Boolean(user));
  const visits = queueQuery.data?.visits ?? [];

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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{t('doctor.title')}</CardTitle>
              <CardDescription>{t('doctor.subtitle')}</CardDescription>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                queueQuery.connectionState === 'connected'
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-amber-50 text-amber-900'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>
                {queueQuery.connectionState === 'connected'
                  ? t('visits.liveConnected')
                  : t('visits.liveReconnecting')}
              </span>
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <Alert variant="info">{t('doctor.phaseNotice')}</Alert>
          <p className="text-xs text-slate-600">{t('doctor.billingNotice')}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-base">{t('doctor.liveQueueHeading')}</CardTitle>
          <CardDescription className="text-xs">{t('doctor.liveQueueSubheading')}</CardDescription>
        </CardHeader>
        <CardContent>
          {queueQuery.isLoading ? (
            <div className="space-y-2">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded border border-slate-100 bg-slate-100"
                />
              ))}
            </div>
          ) : queueQuery.isError ? (
            <Alert variant="error" role="alert">
              {queueQuery.error.message}
            </Alert>
          ) : visits.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">{t('visits.emptyQueue')}</p>
          ) : (
            <ul className="space-y-2">
              {visits.map((visit) => (
                <li
                  key={visit.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {visit.token !== null ? (
                      <Badge variant="teal" className="font-mono font-semibold">
                        #{visit.token}
                      </Badge>
                    ) : (
                      <Badge variant="neutral">{t('visits.noToken')}</Badge>
                    )}
                    <span className="font-semibold text-slate-900">{visit.patient.name}</span>
                    <Badge variant={visit.patient.statusBadge === 'RETURNING' ? 'blue' : 'green'}>
                      {t(`patients.badges.${visit.patient.statusBadge}`)}
                    </Badge>
                    {visit.chiefComplaint && (
                      <span className="text-xs text-slate-600">· {visit.chiefComplaint}</span>
                    )}
                    {visit.status === 'On Hold' && visit.holdReason && (
                      <span className="text-xs font-medium text-red-700">({visit.holdReason})</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <WaitTimer
                      waitingAccumulatedMs={visit.waitingAccumulatedMs}
                      waitingSince={visit.waitingSince}
                      active={visit.status === 'Arrived' || visit.status === 'Waiting'}
                    />
                    <VisitStatusBadge status={visit.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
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
