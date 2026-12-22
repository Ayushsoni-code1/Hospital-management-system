import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CalendarPlus,
  History,
  PauseCircle,
  Play,
  Radio,
  UserCheck,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { applyVisitUpdateToQueueData, useVisitQueue } from '../../hooks/useVisitQueueSocket';
import { apiFetch } from '../../lib/api';
import { formatDateIST, formatDateTimeIST } from '../../lib/format';
import type { DoctorSummary } from '../../types/auth';
import type { PatientRecord, PatientSearchItem } from '../../types/patient';
import {
  HOLD_REASON_QUICK_PICKS,
  type VisitQueueResponse,
  type VisitRecord,
  type VisitStatus,
  type VisitType,
} from '../../types/visit';
import { useAuth } from '../auth/authContextStore';
import { VisitStatusBadge } from './VisitStatusBadge';
import { WaitTimer } from './WaitTimer';

const FINISHED_STATUSES = new Set<VisitStatus>(['Completed', 'Cancelled', 'No-show']);

export function ReceptionQueueBoard({
  selectedPatient,
  onSelectPatient,
}: {
  selectedPatient?: PatientRecord | null;
  onSelectPatient: (patientId: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();

  const [doctorFilter, setDoctorFilter] = useState<string>('all');
  const [showFinished, setShowFinished] = useState(false);
  const [holdingVisitId, setHoldingVisitId] = useState<string | null>(null);
  const [otherHoldVisitId, setOtherHoldVisitId] = useState<string | null>(null);
  const [otherHoldText, setOtherHoldText] = useState('');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  // Quick "Expect patient" inline panel state
  const [expectOpen, setExpectOpen] = useState(false);
  const [expectSearchText, setExpectSearchText] = useState('');
  const debouncedExpectSearch = useDebouncedValue(expectSearchText.trim(), 250);
  const [expectPickedPatient, setExpectPickedPatient] = useState<{
    id: string;
    name: string;
    uhid: string;
  } | null>(null);
  const [expectDoctorId, setExpectDoctorId] = useState('');
  const [expectType, setExpectType] = useState<VisitType>('follow-up');
  const [expectComplaint, setExpectComplaint] = useState('');

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
  });
  const doctors = doctorsQuery.data?.doctors ?? [];
  const effectiveExpectDoctorId = expectDoctorId || doctors[0]?.id || '';

  const expectSearchQuery = useQuery({
    queryKey: ['patients', 'expect-search', debouncedExpectSearch],
    queryFn: () =>
      apiFetch<{ items: PatientSearchItem[] }>(
        `/api/patients?q=${encodeURIComponent(debouncedExpectSearch)}&limit=6`,
      ),
    enabled: expectOpen && debouncedExpectSearch.length >= 1,
  });

  const queueQuery = useVisitQueue(doctorFilter, true);
  const allVisits = queueQuery.data?.visits ?? [];
  const flaggedVisits = queueQuery.data?.flaggedVisits ?? [];

  const activeVisits = allVisits.filter((v) => !FINISHED_STATUSES.has(v.status));
  const finishedVisits = allVisits.filter((v) => FINISHED_STATUSES.has(v.status));

  const transitionMutation = useMutation({
    mutationFn: (input: { visitId: string; status: VisitStatus; reason?: string }) =>
      apiFetch<{ visit: VisitRecord }>(`/api/visits/${input.visitId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: input.status,
          ...(input.reason ? { reason: input.reason } : {}),
        }),
      }),
    onMutate: async (variables) => {
      await qc.cancelQueries({ queryKey: ['visits', 'queue'] });
      const snapshots = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      const nowIso = new Date().toISOString();

      for (const [queryKey, data] of snapshots) {
        if (!data) continue;
        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        const target =
          data.visits.find((v) => v.id === variables.visitId) ??
          data.flaggedVisits.find((v) => v.id === variables.visitId);
        if (!target) continue;

        const optimisticVisit: VisitRecord = {
          ...target,
          status: variables.status,
          holdReason: variables.status === 'On Hold' ? (variables.reason ?? '') : '',
          waitingSince:
            variables.status === 'Arrived' || variables.status === 'Waiting'
              ? (target.waitingSince ?? nowIso)
              : null,
          statusHistory: [
            ...target.statusHistory,
            {
              from: target.status,
              to: variables.status,
              by: user?.id ?? null,
              byName: user?.name ?? 'Staff',
              at: nowIso,
              reason: variables.reason ?? '',
            },
          ],
        };

        qc.setQueryData<VisitQueueResponse>(
          queryKey,
          applyVisitUpdateToQueueData(data, optimisticVisit, filterDoc),
        );
      }

      return { snapshots };
    },
    onError: (err: Error, _variables, context) => {
      if (context?.snapshots) {
        for (const [queryKey, prevData] of context.snapshots) {
          qc.setQueryData(queryKey, prevData);
        }
      }
      toast.error(err.message);
    },
    onSuccess: (data) => {
      setHoldingVisitId(null);
      setOtherHoldVisitId(null);
      setOtherHoldText('');
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey] of queries) {
        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
          applyVisitUpdateToQueueData(old, data.visit, filterDoc),
        );
      }
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', data.visit.patientId] });
      toast.success(
        t('visits.statusUpdated', { status: t(`visits.statuses.${data.visit.status}`) }),
      );
    },
  });

  const expectMutation = useMutation({
    mutationFn: (payload: {
      patientId: string;
      doctorId: string;
      type: VisitType;
      chiefComplaint?: string;
    }) =>
      apiFetch<{ visit: VisitRecord }>('/api/visits', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          status: 'Expected',
        }),
      }),
    onSuccess: (data) => {
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey] of queries) {
        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
          applyVisitUpdateToQueueData(old, data.visit, filterDoc),
        );
      }
      void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
      setExpectOpen(false);
      setExpectSearchText('');
      setExpectPickedPatient(null);
      setExpectComplaint('');
      toast.success(t('visits.expectedCreated', { name: data.visit.patient.name }));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openExpectForm = () => {
    if (selectedPatient) {
      setExpectPickedPatient({
        id: selectedPatient.id,
        name: selectedPatient.name,
        uhid: selectedPatient.uhid,
      });
    }
    setExpectOpen((prev) => !prev);
  };

  const renderVisitRow = (visit: VisitRecord) => {
    const isHoldingThis = holdingVisitId === visit.id;
    const isOtherHoldThis = otherHoldVisitId === visit.id;
    const isHistoryOpen = expandedHistoryId === visit.id;
    const isWaitingTimerActive = visit.status === 'Arrived' || visit.status === 'Waiting';

    return (
      <li
        key={visit.id}
        data-testid={`queue-row-${visit.id}`}
        className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 text-sm"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {visit.token !== null ? (
                <Badge variant="teal" className="font-mono font-semibold">
                  #{visit.token}
                </Badge>
              ) : (
                <Badge variant="neutral">{t('visits.noToken')}</Badge>
              )}
              <button
                type="button"
                onClick={() => onSelectPatient(visit.patientId)}
                className="truncate text-left font-semibold text-slate-900 hover:text-teal-700 hover:underline"
              >
                {visit.patient.name}
              </button>
              <Badge variant={visit.patient.statusBadge === 'RETURNING' ? 'blue' : 'green'}>
                {t(`patients.badges.${visit.patient.statusBadge}`)}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
              <span>{visit.doctor.name}</span>
              <span>·</span>
              <WaitTimer
                waitingAccumulatedMs={visit.waitingAccumulatedMs}
                waitingSince={visit.waitingSince}
                active={isWaitingTimerActive}
              />
              {visit.patient.allergies.length > 0 && (
                <Badge variant="red" className="gap-1">
                  <AlertCircle className="h-3 w-3" />
                  <span>Allergy</span>
                </Badge>
              )}
            </div>

            {visit.chiefComplaint && (
              <p className="truncate text-xs text-slate-600">{visit.chiefComplaint}</p>
            )}
            {visit.status === 'On Hold' && visit.holdReason && (
              <p className="text-xs font-medium text-red-800">
                {t('visits.holdReasonLabel')}: {visit.holdReason}
              </p>
            )}
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <VisitStatusBadge status={visit.status} />
            <button
              type="button"
              onClick={() => setExpandedHistoryId(isHistoryOpen ? null : visit.id)}
              aria-label={`Tag history for ${visit.patient.name}`}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-800"
            >
              <History className="h-3 w-3" />
              <span>{t('visits.historyToggle')}</span>
            </button>
          </div>
        </div>

        {/* One-click status actions */}
        {!FINISHED_STATUSES.has(visit.status) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
            {visit.status === 'Expected' && (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  className="min-h-9 px-2.5 text-xs"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Arrived' })
                  }
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>{t('visits.actions.markArrived')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-9 px-2.5 text-xs"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'No-show' })
                  }
                >
                  {t('visits.actions.markNoShow')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-9 px-2.5 text-xs text-red-700 hover:bg-red-50"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Cancelled' })
                  }
                >
                  {t('visits.actions.cancel')}
                </Button>
              </>
            )}

            {visit.status === 'Arrived' && (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  className="min-h-9 px-2.5 text-xs"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Waiting' })
                  }
                >
                  <span>{t('visits.actions.moveToWaiting')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-9 px-2.5 text-xs"
                  disabled={transitionMutation.isPending}
                  onClick={() => {
                    setHoldingVisitId(isHoldingThis ? null : visit.id);
                    setOtherHoldVisitId(null);
                  }}
                >
                  <PauseCircle className="h-3.5 w-3.5" />
                  <span>{t('visits.actions.hold')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-9 px-2.5 text-xs text-red-700 hover:bg-red-50"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Cancelled' })
                  }
                >
                  {t('visits.actions.cancel')}
                </Button>
              </>
            )}

            {visit.status === 'Waiting' && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-9 px-2.5 text-xs"
                  disabled={transitionMutation.isPending}
                  onClick={() => {
                    setHoldingVisitId(isHoldingThis ? null : visit.id);
                    setOtherHoldVisitId(null);
                  }}
                >
                  <PauseCircle className="h-3.5 w-3.5" />
                  <span>{t('visits.actions.hold')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-9 px-2.5 text-xs text-red-700 hover:bg-red-50"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Cancelled' })
                  }
                >
                  {t('visits.actions.cancel')}
                </Button>
              </>
            )}

            {visit.status === 'On Hold' && (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  className="min-h-9 px-2.5 text-xs"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Waiting' })
                  }
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{t('visits.actions.release')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-9 px-2.5 text-xs text-red-700 hover:bg-red-50"
                  disabled={transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({ visitId: visit.id, status: 'Cancelled' })
                  }
                >
                  {t('visits.actions.cancel')}
                </Button>
              </>
            )}
          </div>
        )}

        {/* On Hold quick-pick reasons */}
        {isHoldingThis && (
          <div className="space-y-2 rounded-md border border-red-200 bg-red-50/70 p-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-red-950">
                {t('visits.selectHoldReason')}
              </span>
              <button
                type="button"
                aria-label="Close hold reasons"
                onClick={() => {
                  setHoldingVisitId(null);
                  setOtherHoldVisitId(null);
                }}
                className="text-red-800 hover:text-red-950"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {HOLD_REASON_QUICK_PICKS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  disabled={transitionMutation.isPending}
                  onClick={() => {
                    if (reason === 'other') {
                      setOtherHoldVisitId(visit.id);
                      setOtherHoldText('');
                    } else {
                      transitionMutation.mutate({
                        visitId: visit.id,
                        status: 'On Hold',
                        reason,
                      });
                    }
                  }}
                  className="rounded border border-red-300 bg-white px-2 py-1 text-xs font-medium text-red-900 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t(`visits.holdReasons.${reason}`)}
                </button>
              ))}
            </div>
            {isOtherHoldThis && (
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = otherHoldText.trim();
                  if (!trimmed || transitionMutation.isPending) return;
                  transitionMutation.mutate({
                    visitId: visit.id,
                    status: 'On Hold',
                    reason: trimmed,
                  });
                }}
              >
                <Input
                  value={otherHoldText}
                  onChange={(e) => setOtherHoldText(e.target.value)}
                  placeholder={t('visits.otherReasonPlaceholder')}
                  className="h-8 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  disabled={!otherHoldText.trim() || transitionMutation.isPending}
                >
                  {t('visits.actions.confirmHold')}
                </Button>
              </form>
            )}
          </div>
        )}

        {/* Status change history */}
        {isHistoryOpen && (
          <div className="space-y-1 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
            <p className="font-semibold text-slate-700">{t('visits.historyTitle')}</p>
            <ul className="space-y-1">
              {visit.statusHistory.map((h, idx) => (
                <li key={idx} className="text-slate-600">
                  <span className="font-medium text-slate-800">
                    {h.from ? `${h.from} → ${h.to}` : h.to}
                  </span>{' '}
                  · {h.byName} · {formatDateTimeIST(h.at)}
                  {h.reason ? ` (${h.reason})` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </li>
    );
  };

  return (
    <Card>
      <CardHeader className="space-y-2 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CardTitle className="text-sm">{t('reception.liveQueueTitle')}</CardTitle>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                queueQuery.connectionState === 'connected'
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-amber-50 text-amber-900'
              }`}
            >
              <Radio className="h-3 w-3" />
              <span>
                {queueQuery.connectionState === 'connected'
                  ? t('visits.liveConnected')
                  : t('visits.liveReconnecting')}
              </span>
            </span>
          </div>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={openExpectForm}>
            <CalendarPlus className="h-3.5 w-3.5" />
            <span>{t('visits.expectPatient')}</span>
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label={t('visits.filterDoctor')}
            value={doctorFilter}
            onChange={(e) => setDoctorFilter(e.target.value)}
            className="min-h-11 sm:h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
          >
            <option value="all">{t('visits.allDoctors')}</option>
            {doctors.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name}
              </option>
            ))}
          </select>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 pt-2">
        {expectOpen && (
          <div className="space-y-2.5 rounded-md border border-teal-200 bg-teal-50/40 p-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-teal-950">{t('visits.expectFormTitle')}</span>
              <button
                type="button"
                aria-label="Close expect patient form"
                onClick={() => setExpectOpen(false)}
                className="text-slate-600 hover:text-slate-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {expectPickedPatient ? (
              <div className="flex items-center justify-between rounded border border-teal-300 bg-white px-2.5 py-1.5">
                <div>
                  <span className="font-semibold text-slate-900">{expectPickedPatient.name}</span>{' '}
                  <span className="text-slate-600">({expectPickedPatient.uhid})</span>
                </div>
                <button
                  type="button"
                  onClick={() => setExpectPickedPatient(null)}
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  {t('visits.changePatient')}
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Input
                  value={expectSearchText}
                  onChange={(e) => setExpectSearchText(e.target.value)}
                  placeholder={t('visits.expectSearchPlaceholder')}
                  className="h-8 text-xs"
                />
                {expectSearchQuery.data?.items && expectSearchQuery.data.items.length > 0 && (
                  <ul className="max-h-32 space-y-1 overflow-y-auto rounded border border-slate-200 bg-white p-1">
                    {expectSearchQuery.data.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpectPickedPatient({
                              id: item.id,
                              name: item.name,
                              uhid: item.uhid,
                            })
                          }
                          className="flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-slate-100"
                        >
                          <span className="font-medium text-slate-900">{item.name}</span>
                          <span className="text-slate-600">{item.uhid}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label={t('visits.selectDoctor')}
                value={effectiveExpectDoctorId}
                onChange={(e) => setExpectDoctorId(e.target.value)}
                className="min-h-11 sm:h-8 rounded border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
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

              <select
                aria-label={t('visits.visitType')}
                value={expectType}
                onChange={(e) => setExpectType(e.target.value as VisitType)}
                className="min-h-11 sm:h-8 rounded border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
              >
                <option value="follow-up">{t('patients.profile.checkInFollowUp')}</option>
                <option value="new">{t('patients.profile.checkInNewComplaint')}</option>
              </select>
            </div>

            <Input
              value={expectComplaint}
              onChange={(e) => setExpectComplaint(e.target.value)}
              placeholder={t('visits.complaintPlaceholder')}
              className="h-8 text-xs"
            />

            <Button
              size="sm"
              className="h-8 w-full text-xs"
              disabled={
                !expectPickedPatient || !effectiveExpectDoctorId || expectMutation.isPending
              }
              onClick={() => {
                if (!expectPickedPatient || !effectiveExpectDoctorId) return;
                expectMutation.mutate({
                  patientId: expectPickedPatient.id,
                  doctorId: effectiveExpectDoctorId,
                  type: expectType,
                  ...(expectComplaint.trim() ? { chiefComplaint: expectComplaint.trim() } : {}),
                });
              }}
            >
              {t('visits.submitExpected')}
            </Button>
          </div>
        )}

        {flaggedVisits.length > 0 && (
          <Alert variant="warning" className="space-y-1.5 p-2.5 text-xs">
            <p className="font-semibold">
              {t('visits.needsReviewHeading', { count: flaggedVisits.length })}
            </p>
            <ul className="space-y-1">
              {flaggedVisits.map((fv) => (
                <li
                  key={fv.id}
                  className="flex items-center justify-between gap-2 rounded border border-amber-300 bg-white px-2 py-1"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900">{fv.patient.name}</span>{' '}
                    <span className="text-slate-600">
                      ({formatDateIST(fv.date)} · {fv.status})
                    </span>
                  </div>
                  {fv.status === 'Arrived' || fv.status === 'Waiting' || fv.status === 'On Hold' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11 sm:min-h-9 px-2.5 text-xs text-red-700 hover:bg-red-50"
                      onClick={() =>
                        transitionMutation.mutate({
                          visitId: fv.id,
                          status: 'Cancelled',
                          reason: 'Closed after prior-day review',
                        })
                      }
                    >
                      {t('visits.actions.cancel')}
                    </Button>
                  ) : (
                    <span className="text-[11px] font-medium text-amber-900">
                      Review in Doctor Console
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        )}

        {queueQuery.isLoading ? (
          <div className="space-y-2" aria-label="Loading queue">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-md border border-slate-100 bg-slate-100"
              />
            ))}
          </div>
        ) : queueQuery.isError ? (
          <Alert variant="error" role="alert">
            {queueQuery.error.message}
          </Alert>
        ) : activeVisits.length === 0 && finishedVisits.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-600">{t('visits.emptyQueue')}</p>
        ) : (
          <div className="space-y-2">
            {activeVisits.length === 0 ? (
              <p className="py-2 text-center text-xs text-slate-600">
                {t('visits.noActiveVisits')}
              </p>
            ) : (
              <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {activeVisits.map(renderVisitRow)}
              </ul>
            )}

            {finishedVisits.length > 0 && (
              <div className="border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => setShowFinished((prev) => !prev)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  {showFinished
                    ? t('visits.hideFinished', { count: finishedVisits.length })
                    : t('visits.showFinished', { count: finishedVisits.length })}
                </button>
                {showFinished && (
                  <ul className="mt-2 max-h-60 space-y-2 overflow-y-auto pr-1">
                    {finishedVisits.map(renderVisitRow)}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
