import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';
import { apiFetch } from '../../lib/api';
import { addDaysToISTDateKey, formatDateIST, formatISTDateKeyFromDate } from '../../lib/format';
import type { AppointmentListResponse, AppointmentRecord } from '../../types/appointment';
import type { DoctorSummary } from '../../types/auth';
import type { VisitType } from '../../types/visit';
import { useAuth } from '../auth/authContextStore';
import { AppointmentRowItem } from './AppointmentRowItem';

export function PatientNextAppointmentsSection({
  patientId,
  patientName,
  defaultDoctorId,
  sourceVisitId,
  defaultReason = '',
  canSelectDoctor = true,
  compact = true,
}: {
  patientId: string;
  patientName: string;
  defaultDoctorId?: string;
  sourceVisitId?: string;
  defaultReason?: string;
  canSelectDoctor?: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();

  const todayIST = formatISTDateKeyFromDate(new Date());
  const [formOpen, setFormOpen] = useState(false);
  const [scheduledDateIST, setScheduledDateIST] = useState(() => addDaysToISTDateKey(todayIST, 7));
  const [doctorId, setDoctorId] = useState(defaultDoctorId ?? '');
  const [visitType, setVisitType] = useState<VisitType>('follow-up');
  const [reason, setReason] = useState(defaultReason);
  const [notes, setNotes] = useState('');

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
    enabled: canSelectDoctor,
  });
  const doctors = doctorsQuery.data?.doctors ?? [];

  const effectiveDoctorId = canSelectDoctor
    ? doctorId && doctors.some((d) => d.id === doctorId)
      ? doctorId
      : defaultDoctorId && doctors.some((d) => d.id === defaultDoctorId)
        ? defaultDoctorId
        : (doctors[0]?.id ?? '')
    : (user?.id ?? defaultDoctorId ?? '');

  const appointmentsQuery = useQuery({
    queryKey: ['appointments', 'patient', patientId],
    queryFn: () =>
      apiFetch<AppointmentListResponse>(
        `/api/appointments?patientId=${encodeURIComponent(patientId)}`,
      ),
    staleTime: 20_000,
  });

  const appointments = appointmentsQuery.data?.appointments ?? [];
  const activeAppointments = appointments.filter((a) => a.bucket !== 'closed');
  const closedAppointments = appointments.filter((a) => a.bucket === 'closed').slice(0, 3);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ appointment: AppointmentRecord }>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patientId,
          ...(effectiveDoctorId ? { doctorId: effectiveDoctorId } : {}),
          scheduledDateIST,
          visitType,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          ...(sourceVisitId ? { sourceVisitId } : {}),
        }),
      }),
    onSuccess: (data) => {
      setFormOpen(false);
      setNotes('');
      setReason(defaultReason);
      setVisitType('follow-up');
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
      toast.success(
        t('appointments.createdSuccess', {
          name: patientName,
          date: formatDateIST(data.appointment.scheduledDateIST),
        }),
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openForm = () => {
    if (!formOpen) {
      setScheduledDateIST(addDaysToISTDateKey(todayIST, 7));
      setVisitType('follow-up');
      setReason(defaultReason.trim());
      setNotes('');
    }
    setFormOpen((prev) => !prev);
  };

  return (
    <Card data-testid="patient-next-appointments-card">
      <CardHeader className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarPlus className="h-4 w-4 text-teal-700" />
            <CardTitle className="text-sm">{t('appointments.patientCardTitle')}</CardTitle>
            {activeAppointments.length > 0 && (
              <Badge variant={activeAppointments.some((a) => a.isOverdue) ? 'red' : 'teal'}>
                {activeAppointments.length}
              </Badge>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={openForm}
          >
            {formOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{t('appointments.scheduleForPatientBtn')}</span>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 py-3 text-xs">
        {formOpen && (
          <form
            className="space-y-2.5 rounded-md border border-teal-200 bg-teal-50/40 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!scheduledDateIST) return;
              createMutation.mutate();
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-teal-950">{t('appointments.formTitle')}</span>
              <div className="flex flex-wrap gap-1">
                {[
                  { labelKey: 'appointments.presets.plus3', days: 3 },
                  { labelKey: 'appointments.presets.plus7', days: 7 },
                  { labelKey: 'appointments.presets.plus14', days: 14 },
                  { labelKey: 'appointments.presets.plus30', days: 30 },
                ].map((preset) => (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() => setScheduledDateIST(addDaysToISTDateKey(todayIST, preset.days))}
                    className="rounded border border-teal-300 bg-white px-2 py-0.5 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
                  >
                    {t(preset.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor={`pat-appt-date-${patientId}`} className="text-xs">
                  {t('appointments.dateLabel')}
                </Label>
                <Input
                  id={`pat-appt-date-${patientId}`}
                  type="date"
                  value={scheduledDateIST}
                  onChange={(e) => setScheduledDateIST(e.target.value)}
                  className="h-8 text-xs"
                  required
                />
              </div>

              {canSelectDoctor && (
                <div className="space-y-1">
                  <Label htmlFor={`pat-appt-doc-${patientId}`} className="text-xs">
                    {t('appointments.doctorLabel')}
                  </Label>
                  <select
                    id={`pat-appt-doc-${patientId}`}
                    value={effectiveDoctorId}
                    onChange={(e) => setDoctorId(e.target.value)}
                    className="min-h-11 sm:h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                  >
                    {doctors.length === 0 ? (
                      <option value="">{t('visits.noDoctorsAvailable')}</option>
                    ) : (
                      doctors.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          {doc.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor={`pat-appt-type-${patientId}`} className="text-xs">
                  {t('appointments.visitTypeLabel')}
                </Label>
                <select
                  id={`pat-appt-type-${patientId}`}
                  value={visitType}
                  onChange={(e) => setVisitType(e.target.value as VisitType)}
                  className="min-h-11 sm:h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                >
                  <option value="follow-up">{t('patients.profile.checkInFollowUp')}</option>
                  <option value="new">{t('patients.profile.checkInNewComplaint')}</option>
                </select>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={`pat-appt-reason-${patientId}`} className="text-xs">
                  {t('appointments.reasonLabel')}
                </Label>
                <Input
                  id={`pat-appt-reason-${patientId}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t('appointments.reasonPlaceholder')}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`pat-appt-notes-${patientId}`} className="text-xs">
                  {t('appointments.notesLabel')}
                </Label>
                <Input
                  id={`pat-appt-notes-${patientId}`}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('appointments.notesPlaceholder')}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                onClick={() => setFormOpen(false)}
              >
                {t('patients.profile.cancelEdit')}
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-8 text-xs"
                disabled={
                  !scheduledDateIST ||
                  (canSelectDoctor && !effectiveDoctorId) ||
                  createMutation.isPending
                }
              >
                {createMutation.isPending
                  ? t('appointments.submittingCreate')
                  : t('appointments.submitCreate')}
              </Button>
            </div>
          </form>
        )}

        {appointmentsQuery.isLoading ? (
          <div className="h-14 animate-pulse rounded bg-slate-100" />
        ) : appointmentsQuery.isError ? (
          <Alert variant="error" role="alert">
            {appointmentsQuery.error.message}
          </Alert>
        ) : activeAppointments.length === 0 && closedAppointments.length === 0 ? (
          <p className="text-slate-600">{t('appointments.emptyPatient')}</p>
        ) : (
          <div className="space-y-2">
            {activeAppointments.length > 0 && (
              <ul className="space-y-2">
                {activeAppointments.map((appt) => (
                  <AppointmentRowItem key={appt.id} appt={appt} compact={compact} />
                ))}
              </ul>
            )}
            {closedAppointments.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-100 pt-2">
                <p className="text-[11px] font-medium text-slate-600">
                  {t('appointments.buckets.closed')}
                </p>
                <ul className="space-y-1.5">
                  {closedAppointments.map((appt) => (
                    <AppointmentRowItem key={appt.id} appt={appt} compact={compact} />
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
