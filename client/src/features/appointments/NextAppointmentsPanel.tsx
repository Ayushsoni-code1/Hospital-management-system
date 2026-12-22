import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarPlus, Search, X } from 'lucide-react';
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
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { apiFetch } from '../../lib/api';
import { addDaysToISTDateKey, formatDateIST, formatISTDateKeyFromDate } from '../../lib/format';
import type {
  AppointmentFilterBucket,
  AppointmentListResponse,
  AppointmentRecord,
} from '../../types/appointment';
import type { DoctorSummary } from '../../types/auth';
import type { PatientRecord, PatientSearchItem } from '../../types/patient';
import type { VisitType } from '../../types/visit';
import { useAuth } from '../auth/authContextStore';
import { AppointmentRowItem } from './AppointmentRowItem';

export function NextAppointmentsPanel({
  selectedPatient,
  onSelectPatient,
  showDoctorFilter = true,
  lockedDoctorId,
  canSelectDoctor = true,
}: {
  selectedPatient?: PatientRecord | null;
  onSelectPatient?: (patientId: string) => void;
  showDoctorFilter?: boolean;
  lockedDoctorId?: string;
  canSelectDoctor?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();

  const todayIST = formatISTDateKeyFromDate(new Date());
  const [bucket, setBucket] = useState<AppointmentFilterBucket>('active');
  const [doctorFilter, setDoctorFilter] = useState<string>('all');
  const [searchText, setSearchText] = useState('');
  const debouncedSearch = useDebouncedValue(searchText.trim(), 200);

  // Schedule form state
  const [formOpen, setFormOpen] = useState(false);
  const [patientSearchText, setPatientSearchText] = useState('');
  const debouncedPatientSearch = useDebouncedValue(patientSearchText.trim(), 250);
  const [pickedPatient, setPickedPatient] = useState<{
    id: string;
    name: string;
    uhid: string;
  } | null>(null);
  const [scheduledDateIST, setScheduledDateIST] = useState(() => addDaysToISTDateKey(todayIST, 7));
  const [formDoctorId, setFormDoctorId] = useState('');
  const [visitType, setVisitType] = useState<VisitType>('follow-up');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
    enabled: showDoctorFilter || canSelectDoctor,
  });
  const doctors = doctorsQuery.data?.doctors ?? [];

  const effectiveFilterDoctorId =
    lockedDoctorId !== undefined
      ? lockedDoctorId
      : showDoctorFilter
        ? doctorFilter
        : (user?.id ?? 'all');

  const effectiveFormDoctorId = canSelectDoctor
    ? formDoctorId && doctors.some((d) => d.id === formDoctorId)
      ? formDoctorId
      : effectiveFilterDoctorId !== 'all' && doctors.some((d) => d.id === effectiveFilterDoctorId)
        ? effectiveFilterDoctorId
        : (doctors[0]?.id ?? '')
    : (user?.id ?? '');

  const patientSearchQuery = useQuery({
    queryKey: ['patients', 'appt-picker', debouncedPatientSearch],
    queryFn: () =>
      apiFetch<{ items: PatientSearchItem[] }>(
        `/api/patients?q=${encodeURIComponent(debouncedPatientSearch)}&limit=6`,
      ),
    enabled: formOpen && debouncedPatientSearch.length >= 1,
  });

  const appointmentsQuery = useQuery({
    queryKey: ['appointments', 'list', bucket, effectiveFilterDoctorId, debouncedSearch],
    queryFn: () => {
      const params = new URLSearchParams({ bucket });
      if (effectiveFilterDoctorId && effectiveFilterDoctorId !== 'all') {
        params.set('doctorId', effectiveFilterDoctorId);
      }
      if (debouncedSearch) {
        params.set('q', debouncedSearch);
      }
      return apiFetch<AppointmentListResponse>(`/api/appointments?${params.toString()}`);
    },
  });

  const appointments = appointmentsQuery.data?.appointments ?? [];
  const counts = appointmentsQuery.data?.counts ?? {
    overdue: 0,
    today: 0,
    upcoming: 0,
    closed: 0,
    activeTotal: 0,
  };

  const createMutation = useMutation({
    mutationFn: () => {
      if (!pickedPatient) {
        throw new Error('Select a patient first');
      }
      return apiFetch<{ appointment: AppointmentRecord }>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patientId: pickedPatient.id,
          ...(effectiveFormDoctorId ? { doctorId: effectiveFormDoctorId } : {}),
          scheduledDateIST,
          visitType,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        }),
      });
    },
    onSuccess: (data) => {
      setFormOpen(false);
      setPickedPatient(null);
      setPatientSearchText('');
      setReason('');
      setNotes('');
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', data.appointment.patientId] });
      toast.success(
        t('appointments.createdSuccess', {
          name: data.appointment.patient.name,
          date: formatDateIST(data.appointment.scheduledDateIST),
        }),
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openScheduleForm = () => {
    if (!formOpen) {
      setPickedPatient(
        selectedPatient
          ? {
              id: selectedPatient.id,
              name: selectedPatient.name,
              uhid: selectedPatient.uhid,
            }
          : null,
      );
      setPatientSearchText('');
      setScheduledDateIST(addDaysToISTDateKey(todayIST, 7));
    }
    setFormOpen((prev) => !prev);
  };

  const bucketOptions: Array<{
    id: AppointmentFilterBucket;
    label: string;
    count?: number;
    badgeVariant?: 'red' | 'amber' | 'blue' | 'neutral';
  }> = [
    {
      id: 'active',
      label: t('appointments.buckets.active'),
      count: counts.activeTotal,
      badgeVariant: 'neutral',
    },
    {
      id: 'overdue',
      label: t('appointments.buckets.overdue'),
      count: counts.overdue,
      badgeVariant: counts.overdue > 0 ? 'red' : 'neutral',
    },
    {
      id: 'today',
      label: t('appointments.buckets.today'),
      count: counts.today,
      badgeVariant: counts.today > 0 ? 'amber' : 'neutral',
    },
    {
      id: 'upcoming',
      label: t('appointments.buckets.upcoming'),
      count: counts.upcoming,
      badgeVariant: 'blue',
    },
    {
      id: 'closed',
      label: t('appointments.buckets.closed'),
      count: counts.closed,
      badgeVariant: 'neutral',
    },
  ];

  return (
    <Card data-testid="next-appointments-panel">
      <CardHeader className="space-y-3 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="h-4 w-4 text-teal-700" />
              <span>{t('appointments.title')}</span>
            </CardTitle>
            <CardDescription className="text-xs">{t('appointments.subtitle')}</CardDescription>
          </div>
          <Button type="button" size="sm" onClick={openScheduleForm}>
            {formOpen ? <X className="h-4 w-4" /> : <CalendarPlus className="h-4 w-4" />}
            <span>{t('appointments.scheduleBtn')}</span>
          </Button>
        </div>

        {/* Bucket tabs + filters */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {bucketOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBucket(opt.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  bucket === opt.id
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{opt.label}</span>
                {opt.count !== undefined && (
                  <Badge
                    variant={bucket === opt.id ? 'neutral' : (opt.badgeVariant ?? 'neutral')}
                    className={bucket === opt.id ? 'bg-white/20 text-white' : ''}
                  >
                    {opt.count}
                  </Badge>
                )}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input
                type="search"
                aria-label={t('appointments.searchFilterPlaceholder')}
                placeholder={t('appointments.searchFilterPlaceholder')}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                className="h-8 w-56 pl-8 text-xs"
              />
            </div>

            {showDoctorFilter && (
              <select
                aria-label="Filter appointments by doctor"
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                className="min-h-11 sm:h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
              >
                <option value="all">{t('appointments.allDoctors')}</option>
                {doctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 pt-1">
        {formOpen && (
          <form
            className="space-y-3 rounded-md border border-teal-200 bg-teal-50/40 p-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pickedPatient || !scheduledDateIST) return;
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

            {pickedPatient ? (
              <div className="flex items-center justify-between rounded border border-teal-300 bg-white px-2.5 py-1.5">
                <div>
                  <span className="font-semibold text-slate-900">{pickedPatient.name}</span>{' '}
                  <span className="text-slate-600">({pickedPatient.uhid})</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPickedPatient(null)}
                  className="font-medium text-teal-700 hover:underline"
                >
                  {t('visits.changePatient')}
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Input
                  value={patientSearchText}
                  onChange={(e) => setPatientSearchText(e.target.value)}
                  placeholder={t('appointments.searchPatientPlaceholder')}
                  className="h-8 text-xs"
                />
                {patientSearchQuery.data?.items && patientSearchQuery.data.items.length > 0 && (
                  <ul className="max-h-36 space-y-1 overflow-y-auto rounded border border-slate-200 bg-white p-1">
                    {patientSearchQuery.data.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setPickedPatient({
                              id: item.id,
                              name: item.name,
                              uhid: item.uhid,
                            })
                          }
                          className="flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-slate-100"
                        >
                          <span className="font-medium text-slate-900">{item.name}</span>
                          <span className="text-slate-600">
                            {item.uhid} · {item.mobile}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="panel-appt-date" className="text-xs">
                  {t('appointments.dateLabel')}
                </Label>
                <Input
                  id="panel-appt-date"
                  type="date"
                  value={scheduledDateIST}
                  onChange={(e) => setScheduledDateIST(e.target.value)}
                  className="h-8 text-xs"
                  required
                />
              </div>

              {canSelectDoctor && (
                <div className="space-y-1">
                  <Label htmlFor="panel-appt-doctor" className="text-xs">
                    {t('appointments.doctorLabel')}
                  </Label>
                  <select
                    id="panel-appt-doctor"
                    value={effectiveFormDoctorId}
                    onChange={(e) => setFormDoctorId(e.target.value)}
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
                <Label htmlFor="panel-appt-type" className="text-xs">
                  {t('appointments.visitTypeLabel')}
                </Label>
                <select
                  id="panel-appt-type"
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
                <Label htmlFor="panel-appt-reason" className="text-xs">
                  {t('appointments.reasonLabel')}
                </Label>
                <Input
                  id="panel-appt-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t('appointments.reasonPlaceholder')}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="panel-appt-notes" className="text-xs">
                  {t('appointments.notesLabel')}
                </Label>
                <Input
                  id="panel-appt-notes"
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
                  !pickedPatient ||
                  !scheduledDateIST ||
                  (canSelectDoctor && !effectiveFormDoctorId) ||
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
          <div className="space-y-2">
            {[1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : appointmentsQuery.isError ? (
          <Alert variant="error" role="alert">
            {appointmentsQuery.error.message}
          </Alert>
        ) : appointments.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-600">{t('appointments.emptyActive')}</p>
        ) : (
          <ul className="space-y-2">
            {appointments.map((appt) => (
              <AppointmentRowItem key={appt.id} appt={appt} onSelectPatient={onSelectPatient} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
