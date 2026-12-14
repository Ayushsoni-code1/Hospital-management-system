import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CalendarClock,
  CalendarPlus,
  Check,
  MessageCircle,
  Phone,
  UserCheck,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { applyVisitUpdateToQueueData } from '../../hooks/useVisitQueueSocket';
import { apiFetch } from '../../lib/api';
import {
  addDaysToISTDateKey,
  buildWhatsAppLink,
  formatDateIST,
  formatISTDateKeyFromDate,
} from '../../lib/format';
import type { AppointmentRecord } from '../../types/appointment';
import type { VisitQueueResponse, VisitRecord } from '../../types/visit';
import { useAuth } from '../auth/authContextStore';

function buildAppointmentReminderText(appt: AppointmentRecord): string {
  const dateStr = formatDateIST(appt.scheduledDateIST);
  const reasonPart = appt.reason ? ` (${appt.reason})` : '';
  return `Namaste ${appt.patient.name}, gentle reminder from clinic regarding your follow-up appointment with ${appt.doctor.name} on ${dateStr}${reasonPart}.`;
}

export function AppointmentRowItem({
  appt,
  compact = false,
  onSelectPatient,
}: {
  appt: AppointmentRecord;
  compact?: boolean;
  onSelectPatient?: (patientId: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();

  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState(appt.scheduledDateIST);
  const [rescheduleReason, setRescheduleReason] = useState(appt.reason);

  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const canModifyAppointment =
    !user ||
    user.roles.includes('receptionist') ||
    user.roles.includes('admin') ||
    appt.doctorId === user.id;
  const isActionable =
    canModifyAppointment && (appt.status === 'Scheduled' || appt.status === 'Missed');
  const canReopen = canModifyAppointment && appt.status === 'Cancelled';
  const todayIST = formatISTDateKeyFromDate(new Date());

  const invalidateRelated = (patientId: string) => {
    void qc.invalidateQueries({ queryKey: ['appointments'] });
    void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
    void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
  };

  const checkInMutation = useMutation({
    mutationFn: (queueStatus: 'Expected' | 'Arrived' | 'Waiting') =>
      apiFetch<{ appointment: AppointmentRecord; visit: VisitRecord }>(
        `/api/appointments/${appt.id}/check-in`,
        {
          method: 'POST',
          body: JSON.stringify({ queueStatus }),
        },
      ),
    onSuccess: (data) => {
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey] of queries) {
        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
          applyVisitUpdateToQueueData(old, data.visit, filterDoc),
        );
      }
      invalidateRelated(appt.patientId);
      toast.success(
        t('appointments.checkedInSuccess', {
          name: appt.patient.name,
          status: t(`visits.statuses.${data.visit.status}`),
        }),
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ appointment: AppointmentRecord }>(`/api/appointments/${appt.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setRescheduling(false);
      setCancelling(false);
      setCancelReason('');
      invalidateRelated(appt.patientId);
      toast.success(t('appointments.updatedSuccess'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const bucketBadge = (() => {
    if (appt.bucket === 'overdue') {
      return (
        <Badge variant="red">
          {appt.daysOverdue > 0
            ? t('appointments.daysOverdue', { count: appt.daysOverdue })
            : t('appointments.statuses.Missed')}
        </Badge>
      );
    }
    if (appt.bucket === 'today') {
      return <Badge variant="amber">{t('appointments.buckets.today')}</Badge>;
    }
    if (appt.bucket === 'upcoming') {
      return <Badge variant="blue">{t('appointments.buckets.upcoming')}</Badge>;
    }
    return (
      <Badge
        variant={appt.status === 'Completed' || appt.status === 'Checked In' ? 'green' : 'neutral'}
      >
        {t(`appointments.statuses.${appt.status}`)}
      </Badge>
    );
  })();

  return (
    <li
      data-testid={`appointment-row-${appt.id}`}
      className={`space-y-2 rounded-md border p-3 text-xs ${
        appt.bucket === 'overdue'
          ? 'border-red-200 bg-red-50/40'
          : appt.bucket === 'today'
            ? 'border-amber-200 bg-amber-50/30'
            : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {!compact && (
              <>
                {onSelectPatient ? (
                  <button
                    type="button"
                    onClick={() => onSelectPatient(appt.patientId)}
                    className="text-sm font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                  >
                    {appt.patient.name}
                  </button>
                ) : (
                  <span className="text-sm font-semibold text-slate-900">{appt.patient.name}</span>
                )}
                <span className="text-slate-500">{appt.patient.uhid}</span>
                {appt.patient.allergies.length > 0 && (
                  <Badge variant="red" className="gap-1">
                    <AlertCircle className="h-3 w-3" />
                    <span>Allergy</span>
                  </Badge>
                )}
              </>
            )}
            <Badge variant="teal" className="font-mono">
              {formatDateIST(appt.scheduledDateIST)}
            </Badge>
            {bucketBadge}
            {appt.status === 'Missed' && appt.daysOverdue > 0 && (
              <Badge variant="red">{t('appointments.statuses.Missed')}</Badge>
            )}
            <Badge variant="neutral">
              {appt.visitType === 'follow-up'
                ? t('patients.profile.checkInFollowUp')
                : t('patients.profile.checkInNewComplaint')}
            </Badge>
          </div>

          <p className="text-slate-700">
            <span className="font-medium">{appt.doctor.name}</span>
            {appt.reason ? ` · ${appt.reason}` : ''}
          </p>
          {appt.notes && <p className="text-slate-500">{appt.notes}</p>}
          {appt.status === 'Cancelled' && appt.cancelledReason && (
            <p className="text-slate-500">Cancelled: {appt.cancelledReason}</p>
          )}
        </div>

        {/* Manual reminder links (tel: & wa.me) */}
        {appt.patient.mobile && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <a
              href={`tel:${appt.patient.mobile}`}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
            >
              <Phone className="h-3 w-3 text-teal-700" />
              <span>{t('appointments.actions.call')}</span>
            </a>
            <a
              href={buildWhatsAppLink(appt.patient.mobile, buildAppointmentReminderText(appt))}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
            >
              <MessageCircle className="h-3 w-3" />
              <span>{t('appointments.actions.whatsapp')}</span>
            </a>
          </div>
        )}
      </div>

      {/* Action buttons */}
      {(isActionable || canReopen) && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
          {isActionable && (
            <>
              <Button
                type="button"
                size="sm"
                variant="primary"
                className="h-7 px-2.5 text-xs"
                disabled={checkInMutation.isPending}
                onClick={() => checkInMutation.mutate('Waiting')}
              >
                <UserCheck className="h-3.5 w-3.5" />
                <span>{t('appointments.actions.checkInWaiting')}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={checkInMutation.isPending}
                onClick={() => checkInMutation.mutate('Arrived')}
              >
                <span>{t('appointments.actions.markArrived')}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={checkInMutation.isPending}
                onClick={() => checkInMutation.mutate('Expected')}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                <span>{t('appointments.actions.expectToday')}</span>
              </Button>
            </>
          )}

          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-slate-700"
            disabled={updateMutation.isPending}
            onClick={() => {
              setRescheduleDate(
                appt.scheduledDateIST < todayIST
                  ? addDaysToISTDateKey(todayIST, 3)
                  : appt.scheduledDateIST,
              );
              setRescheduleReason(appt.reason);
              setRescheduling((prev) => !prev);
              setCancelling(false);
            }}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            <span>{t('appointments.actions.reschedule')}</span>
          </Button>

          {appt.status === 'Scheduled' && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-amber-800 hover:bg-amber-50"
              disabled={updateMutation.isPending}
              onClick={() => updateMutation.mutate({ status: 'Missed' })}
            >
              <span>{t('appointments.actions.markMissed')}</span>
            </Button>
          )}

          {isActionable && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-red-700 hover:bg-red-50"
              disabled={updateMutation.isPending}
              onClick={() => {
                setCancelling((prev) => !prev);
                setRescheduling(false);
              }}
            >
              <X className="h-3.5 w-3.5" />
              <span>{t('appointments.actions.cancel')}</span>
            </Button>
          )}
        </div>
      )}

      {/* Inline Reschedule form */}
      {rescheduling && (
        <form
          className="flex flex-wrap items-center gap-2 rounded border border-teal-200 bg-white p-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!rescheduleDate) return;
            updateMutation.mutate({
              scheduledDateIST: rescheduleDate,
              reason: rescheduleReason.trim(),
              status: 'Scheduled',
            });
          }}
        >
          <Input
            type="date"
            aria-label="Reschedule date"
            value={rescheduleDate}
            onChange={(e) => setRescheduleDate(e.target.value)}
            className="h-8 w-36 text-xs"
            required
          />
          <Input
            aria-label="Reschedule reason"
            value={rescheduleReason}
            onChange={(e) => setRescheduleReason(e.target.value)}
            placeholder={t('appointments.reasonPlaceholder')}
            className="h-8 min-w-[160px] flex-1 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            className="h-8 px-2.5 text-xs"
            disabled={updateMutation.isPending}
          >
            <Check className="h-3.5 w-3.5" />
            <span>{t('appointments.actions.saveReschedule')}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 px-2 text-xs"
            onClick={() => setRescheduling(false)}
          >
            {t('patients.profile.cancelEdit')}
          </Button>
        </form>
      )}

      {/* Inline Cancel form */}
      {cancelling && (
        <form
          className="flex flex-wrap items-center gap-2 rounded border border-red-200 bg-white p-2"
          onSubmit={(e) => {
            e.preventDefault();
            updateMutation.mutate({
              status: 'Cancelled',
              ...(cancelReason.trim() ? { cancelledReason: cancelReason.trim() } : {}),
            });
          }}
        >
          <Input
            aria-label={t('appointments.cancelReasonPlaceholder')}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder={t('appointments.cancelReasonPlaceholder')}
            className="h-8 min-w-[180px] flex-1 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="destructive"
            className="h-8 px-2.5 text-xs"
            disabled={updateMutation.isPending}
          >
            {t('appointments.actions.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 px-2 text-xs"
            onClick={() => setCancelling(false)}
          >
            {t('patients.profile.cancelEdit')}
          </Button>
        </form>
      )}
    </li>
  );
}
