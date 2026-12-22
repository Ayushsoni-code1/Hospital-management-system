import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Images,
  PauseCircle,
  Play,
  Radio,
  Stethoscope,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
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
import { applyVisitUpdateToQueueData, useVisitQueue } from '../../hooks/useVisitQueueSocket';
import { apiFetch } from '../../lib/api';
import { playArrivalChime } from '../../lib/chime';
import { cn } from '../../lib/cn';
import { formatINR, formatISTDateKeyFromDate } from '../../lib/format';
import type { AuthUser, DoctorSummary } from '../../types/auth';
import type { ClinicalNoteRecord } from '../../types/clinical';
import {
  HOLD_REASON_QUICK_PICKS,
  type VisitQueueResponse,
  type VisitRecord,
  type VisitStatus,
} from '../../types/visit';
import { useAuth } from '../auth/authContextStore';
import { NextAppointmentsPanel } from '../appointments/NextAppointmentsPanel';
import { VisitStatusBadge } from '../visits/VisitStatusBadge';
import { WaitTimer } from '../visits/WaitTimer';
import { InConsultationShowcaseModal } from '../showcase/InConsultationShowcaseModal';
import { PatientDetailSlideOver, type SlideOverTab } from './PatientDetailSlideOver';

const CHIME_MUTED_STORAGE_KEY = 'clinic_doctor_chime_muted';
const FINISHED_STATUSES = new Set<VisitStatus>(['Completed', 'Cancelled', 'No-show']);

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

function ConsultDuration({ startedAt }: { startedAt: string | null }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!startedAt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  if (!startedAt) return null;
  const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(startedAt).getTime()) / 1000));
  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  return (
    <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-900">
      <Clock className="h-3 w-3" />
      <span>
        {mins}m {String(secs).padStart(2, '0')}s
      </span>
    </span>
  );
}

function CompleteConsultationDialog({
  visit,
  existingNote,
  isPending,
  onCancel,
  onConfirm,
}: {
  visit: VisitRecord;
  existingNote: ClinicalNoteRecord | null;
  isPending: boolean;
  onCancel: () => void;
  onConfirm: (input: { diagnosis: string; followUpDate: string }) => void;
}) {
  const { t } = useTranslation();
  const [diagnosisDraft, setDiagnosisDraft] = useState<string | null>(null);
  const [followUpDraft, setFollowUpDraft] = useState<string | null>(null);
  const diagnosis = diagnosisDraft ?? existingNote?.diagnosis ?? '';
  const followUpDate =
    followUpDraft ??
    (existingNote?.followUpDate
      ? formatISTDateKeyFromDate(new Date(existingNote.followUpDate))
      : '');

  return (
    <ModalDialog onClose={onCancel} labelledBy="complete-consult-title" panelClassName="p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="complete-consult-title" className="text-base font-semibold text-slate-900">
            {t('doctor.completeDialog.title')}
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            {visit.patient.name} · {t('doctor.completeDialog.subtitle')}
          </p>
        </div>
        <button
          type="button"
          aria-label={t('doctor.completeDialog.cancel')}
          onClick={onCancel}
          className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm({ diagnosis: diagnosis.trim(), followUpDate });
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="complete-diagnosis">{t('doctor.completeDialog.diagnosisLabel')}</Label>
          <Input
            id="complete-diagnosis"
            data-autofocus
            value={diagnosis}
            onChange={(e) => setDiagnosisDraft(e.target.value)}
            placeholder={t('doctor.completeDialog.diagnosisPlaceholder')}
            autoFocus
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="complete-followup">{t('doctor.completeDialog.followUpLabel')}</Label>
          <Input
            id="complete-followup"
            type="date"
            value={followUpDate}
            onChange={(e) => setFollowUpDraft(e.target.value)}
          />
          <p className="text-[11px] text-slate-600">{t('doctor.completeDialog.followUpHint')}</p>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            {t('doctor.completeDialog.cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={isPending}>
            <CheckCircle2 className="h-4 w-4" />
            <span>{t('doctor.completeDialog.confirm')}</span>
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}

function HoldReasonPicker({
  visitId,
  isPending,
  showOtherInput,
  otherText,
  onOtherTextChange,
  onOpenOther,
  onPickReason,
  onClose,
}: {
  visitId: string;
  isPending: boolean;
  showOtherInput: boolean;
  otherText: string;
  onOtherTextChange: (value: string) => void;
  onOpenOther: () => void;
  onPickReason: (visitId: string, reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 rounded-md border border-red-200 bg-red-50/70 p-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-red-950">{t('visits.selectHoldReason')}</span>
        <button
          type="button"
          aria-label="Close hold reasons"
          onClick={onClose}
          className="text-red-800 hover:text-red-950"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {HOLD_REASON_QUICK_PICKS.map((reason) => (
          <button
            key={reason}
            type="button"
            disabled={isPending}
            onClick={() => {
              if (reason === 'other') {
                onOpenOther();
              } else {
                onPickReason(visitId, reason);
              }
            }}
            className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-900 hover:bg-red-100 disabled:opacity-50"
          >
            {t(`visits.holdReasons.${reason}`)}
          </button>
        ))}
      </div>
      {showOtherInput && (
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = otherText.trim();
            if (!trimmed || isPending) return;
            onPickReason(visitId, trimmed);
          }}
        >
          <Input
            value={otherText}
            onChange={(e) => onOtherTextChange(e.target.value)}
            placeholder={t('visits.otherReasonPlaceholder')}
            className="h-8 text-xs"
            autoFocus
          />
          <Button
            type="submit"
            size="sm"
            className="h-8 px-2.5 text-xs"
            disabled={!otherText.trim() || isPending}
          >
            {t('visits.actions.confirmHold')}
          </Button>
        </form>
      )}
    </div>
  );
}

export function DoctorPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const isDoctor = Boolean(user?.roles.includes('doctor'));
  const isAdmin = Boolean(user?.roles.includes('admin'));

  const [doctorFilter, setDoctorFilter] = useState<string>(() =>
    isAdmin && !isDoctor ? 'all' : (user?.id ?? 'all'),
  );
  const [chimeMuted, setChimeMuted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(CHIME_MUTED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [allowSigDraft, setAllowSigDraft] = useState<boolean | null>(null);
  const allowSig = allowSigDraft ?? Boolean(user?.doctorProfile?.allowSignatureOnBills);
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [uploadedSigUrl, setUploadedSigUrl] = useState<string | null>(null);
  const [signatureError, setSignatureError] = useState<string | null>(null);
  const signatureInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedVisitId, setSelectedVisitId] = useState<string | null>(null);
  const [holdingTarget, setHoldingTarget] = useState<{
    visitId: string;
    location: 'now-seeing' | 'row';
  } | null>(null);
  const [otherHoldVisitId, setOtherHoldVisitId] = useState<string | null>(null);
  const [otherHoldText, setOtherHoldText] = useState('');
  const [completingVisitId, setCompletingVisitId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [showcaseModalOpen, setShowcaseModalOpen] = useState(false);
  const [slideOverState, setSlideOverState] = useState<{
    visitId: string;
    initialTab: SlideOverTab;
  } | null>(null);

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
    enabled: Boolean(user) && isAdmin,
  });
  const doctors = doctorsQuery.data?.doctors ?? [];

  const effectiveDoctorFilter = isAdmin ? doctorFilter : (user?.id ?? 'all');
  const queueQuery = useVisitQueue(effectiveDoctorFilter, Boolean(user));
  const visits = useMemo(() => queueQuery.data?.visits ?? [], [queueQuery.data?.visits]);

  // Open slide-over if clicked from queue or navigated from global top-bar search (?patientId=...)
  const searchParamPatientId = searchParams.get('patientId');
  const matchedParamVisit = searchParamPatientId
    ? visits.find((v) => v.patientId === searchParamPatientId)
    : undefined;

  const activeSlideOverVisit = slideOverState
    ? (visits.find((v) => v.id === slideOverState.visitId) ?? null)
    : (matchedParamVisit ?? null);
  const activeSlideOverPatientId =
    activeSlideOverVisit?.patientId ??
    (searchParamPatientId && !queueQuery.isLoading ? searchParamPatientId : null);
  const activeSlideOverInitialTab: SlideOverTab =
    slideOverState?.initialTab ?? (searchParams.get('tab') === 'today' ? 'today' : 'overview');

  const closeSlideOver = useCallback(() => {
    setSlideOverState(null);
    if (searchParams.has('patientId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('patientId');
      next.delete('tab');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Group visits into 4 required live groups + completed
  const inConsultationVisits = useMemo(
    () => visits.filter((v) => v.status === 'In Consultation'),
    [visits],
  );
  const atClinicVisits = useMemo(
    () => visits.filter((v) => v.status === 'Arrived' || v.status === 'Waiting'),
    [visits],
  );
  const onHoldVisits = useMemo(() => visits.filter((v) => v.status === 'On Hold'), [visits]);
  const arrivingVisits = useMemo(() => visits.filter((v) => v.status === 'Expected'), [visits]);
  const flaggedVisits = useMemo(
    () => queueQuery.data?.flaggedVisits ?? [],
    [queueQuery.data?.flaggedVisits],
  );
  const finishedVisits = useMemo(
    () => visits.filter((v) => FINISHED_STATUSES.has(v.status)),
    [visits],
  );

  const orderedActiveVisits = useMemo(
    () => [...inConsultationVisits, ...atClinicVisits, ...onHoldVisits, ...arrivingVisits],
    [inConsultationVisits, atClinicVisits, onHoldVisits, arrivingVisits],
  );

  // Arrival chime + toast on new Arrived/Waiting visits after initial load for active filter
  const seenStatusRef = useRef<Map<string, VisitStatus> | null>(null);
  const seenFilterRef = useRef<string>(effectiveDoctorFilter);
  useEffect(() => {
    if (seenFilterRef.current !== effectiveDoctorFilter) {
      seenFilterRef.current = effectiveDoctorFilter;
      seenStatusRef.current = null;
    }
    if (!queueQuery.data) return;
    const prevMap = seenStatusRef.current;
    const nextMap = new Map<string, VisitStatus>();
    for (const v of visits) {
      nextMap.set(v.id, v.status);
    }

    if (prevMap !== null) {
      let shouldChime = false;
      for (const v of visits) {
        const prevStatus = prevMap.get(v.id);
        const isAtClinicNow = v.status === 'Arrived' || v.status === 'Waiting';
        const wasAtClinic = prevStatus === 'Arrived' || prevStatus === 'Waiting';
        if (
          isAtClinicNow &&
          !wasAtClinic &&
          (prevStatus === undefined || prevStatus === 'Expected')
        ) {
          toast.info(t('doctor.arrivalToast', { name: v.patient.name }));
          shouldChime = true;
        }
      }
      if (shouldChime && !chimeMuted) {
        playArrivalChime();
      }
    }

    seenStatusRef.current = nextMap;
  }, [queueQuery.data, visits, chimeMuted, effectiveDoctorFilter, t]);

  const toggleChimeMuted = () => {
    setChimeMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(CHIME_MUTED_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Prefetch patient detail & visit clinical note on hover/focus for <300ms slide-over open
  const prefetchPatientRecord = useCallback(
    (visit: VisitRecord) => {
      void qc.prefetchQuery({
        queryKey: ['patients', 'detail', visit.patientId],
        queryFn: () => apiFetch(`/api/patients/${visit.patientId}`),
        staleTime: 30_000,
      });
      void qc.prefetchQuery({
        queryKey: ['clinical-notes', 'visit', visit.id],
        queryFn: () => apiFetch(`/api/clinical-notes/visit/${visit.id}`),
        staleTime: 30_000,
      });
    },
    [qc],
  );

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
        const target = data.visits.find((v) => v.id === variables.visitId);
        if (!target) continue;

        const optimisticVisit: VisitRecord = {
          ...target,
          status: variables.status,
          holdReason: variables.status === 'On Hold' ? (variables.reason ?? '') : '',
          startedAt:
            variables.status === 'In Consultation'
              ? (target.startedAt ?? nowIso)
              : target.startedAt,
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
              byName: user?.name ?? 'Doctor',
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
      setHoldingTarget(null);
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

  const completingVisit = completingVisitId
    ? (visits.find((v) => v.id === completingVisitId) ?? null)
    : null;

  const completingVisitNoteQuery = useQuery({
    queryKey: ['clinical-notes', 'visit', completingVisitId],
    queryFn: () =>
      apiFetch<{ note: ClinicalNoteRecord | null }>(
        `/api/clinical-notes/visit/${completingVisitId}`,
      ),
    enabled: Boolean(completingVisitId),
    staleTime: 30_000,
  });

  const completeConsultMutation = useMutation({
    mutationFn: async (input: { visit: VisitRecord; diagnosis: string; followUpDate: string }) => {
      const noteRes = await qc.ensureQueryData({
        queryKey: ['clinical-notes', 'visit', input.visit.id],
        queryFn: () =>
          apiFetch<{ note: ClinicalNoteRecord | null }>(
            `/api/clinical-notes/visit/${input.visit.id}`,
          ),
      });
      const existingNote = noteRes?.note ?? null;
      if (existingNote?.id) {
        const shouldPatch =
          input.diagnosis !== (existingNote.diagnosis ?? '') ||
          input.followUpDate !==
            (existingNote.followUpDate
              ? formatISTDateKeyFromDate(new Date(existingNote.followUpDate))
              : '');
        if (shouldPatch) {
          await apiFetch<{ note: ClinicalNoteRecord }>(`/api/clinical-notes/${existingNote.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              diagnosis: input.diagnosis || null,
              followUpDate: input.followUpDate || null,
            }),
          });
        }
      } else if (input.diagnosis || input.followUpDate) {
        await apiFetch<{ note: ClinicalNoteRecord }>('/api/clinical-notes', {
          method: 'POST',
          body: JSON.stringify({
            visitId: input.visit.id,
            ...(input.diagnosis ? { diagnosis: input.diagnosis } : {}),
            ...(input.followUpDate ? { followUpDate: input.followUpDate } : {}),
          }),
        });
      }

      return apiFetch<{ visit: VisitRecord }>(`/api/visits/${input.visit.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Completed' }),
      });
    },
    onSuccess: (data) => {
      const completedId = data.visit.id;
      const patientId = data.visit.patientId;
      setCompletingVisitId(null);
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey] of queries) {
        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
          applyVisitUpdateToQueueData(old, data.visit, filterDoc),
        );
      }
      void qc.invalidateQueries({ queryKey: ['clinical-notes', 'visit', completedId] });
      void qc.invalidateQueries({ queryKey: ['clinical-notes', 'patient', patientId] });
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      toast.success(t('visits.statusUpdated', { status: t('visits.statuses.Completed') }));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  // Keyboard shortcuts: ArrowUp, ArrowDown, Enter (Send inside), H (Hold), Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeSlideOverPatientId || completingVisitId || showcaseModalOpen) return;
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingElement(e.target)) return;

      if (e.key === 'Escape') {
        setHoldingTarget(null);
        setOtherHoldVisitId(null);
        return;
      }

      if (orderedActiveVisits.length === 0) return;

      const currentIdx = selectedVisitId
        ? orderedActiveVisits.findIndex((v) => v.id === selectedVisitId)
        : -1;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = currentIdx < orderedActiveVisits.length - 1 ? currentIdx + 1 : 0;
        const nextVisit = orderedActiveVisits[nextIdx];
        if (nextVisit) {
          setSelectedVisitId(nextVisit.id);
          prefetchPatientRecord(nextVisit);
          document
            .querySelector(`[data-testid="doctor-queue-row-${nextVisit.id}"]`)
            ?.scrollIntoView?.({ block: 'nearest' });
        }
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = currentIdx > 0 ? currentIdx - 1 : orderedActiveVisits.length - 1;
        const prevVisit = orderedActiveVisits[prevIdx];
        if (prevVisit) {
          setSelectedVisitId(prevVisit.id);
          prefetchPatientRecord(prevVisit);
          document
            .querySelector(`[data-testid="doctor-queue-row-${prevVisit.id}"]`)
            ?.scrollIntoView?.({ block: 'nearest' });
        }
        return;
      }

      const selectedVisit = currentIdx >= 0 ? orderedActiveVisits[currentIdx] : undefined;
      if (!selectedVisit) return;

      if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag === 'button' || tag === 'a') return;
        if (
          isDoctor &&
          (selectedVisit.status === 'Arrived' || selectedVisit.status === 'Waiting') &&
          !transitionMutation.isPending
        ) {
          e.preventDefault();
          transitionMutation.mutate({
            visitId: selectedVisit.id,
            status: 'In Consultation',
          });
        }
        return;
      }

      if (e.key.toLowerCase() === 'h') {
        const canHold =
          selectedVisit.status === 'Arrived' ||
          selectedVisit.status === 'Waiting' ||
          (isDoctor && selectedVisit.status === 'In Consultation');
        if (canHold) {
          e.preventDefault();
          setHoldingTarget((prev) =>
            prev?.visitId === selectedVisit.id && prev.location === 'row'
              ? null
              : { visitId: selectedVisit.id, location: 'row' },
          );
          setOtherHoldVisitId(null);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSlideOverPatientId,
    completingVisitId,
    showcaseModalOpen,
    orderedActiveVisits,
    selectedVisitId,
    isDoctor,
    transitionMutation,
    prefetchPatientRecord,
  ]);

  const signaturePrefMutation = useMutation({
    mutationFn: (allowSignatureOnBills: boolean) =>
      apiFetch<{ user: AuthUser }>('/api/users/me/signature', {
        method: 'PATCH',
        body: JSON.stringify({ allowSignatureOnBills }),
      }),
    onSuccess: (data) => {
      setAllowSigDraft(null);
      qc.setQueryData(['auth', 'me'], data.user);
      toast.success(t('doctor.signatureSaved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const uploadSignatureMutation = useMutation({
    mutationFn: async () => {
      if (!signatureFile) {
        throw new Error('Select a JPG, PNG, or WebP signature image first');
      }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(signatureFile.type)) {
        throw new Error('Only JPG, PNG, and WebP images are allowed');
      }
      if (signatureFile.size > 10 * 1024 * 1024) {
        throw new Error('Signature image exceeds 10 MB limit');
      }
      const fd = new FormData();
      fd.append('file', signatureFile);
      return apiFetch<{ user: AuthUser }>('/api/users/me/signature', {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (data) => {
      setSignatureFile(null);
      if (signatureInputRef.current) signatureInputRef.current.value = '';
      setSignatureError(null);
      setUploadedSigUrl(data.user.doctorProfile?.signatureUrl ?? null);
      qc.setQueryData(['auth', 'me'], data.user);
      toast.success(t('doctor.signatureUploaded'));
    },
    onError: (err: Error) => {
      setSignatureError(err.message);
      toast.error(err.message);
    },
  });

  const openHoldPicker = (visitId: string, location: 'now-seeing' | 'row') => {
    setHoldingTarget((prev) =>
      prev?.visitId === visitId && prev.location === location ? null : { visitId, location },
    );
    setOtherHoldVisitId(null);
  };

  const renderVisitRow = (visit: VisitRecord) => {
    const isSelected = selectedVisitId === visit.id;
    const isHoldingThis = holdingTarget?.visitId === visit.id && holdingTarget.location === 'row';
    const isOtherHoldThis = otherHoldVisitId === visit.id;
    const isWaitingTimerActive = visit.status === 'Arrived' || visit.status === 'Waiting';
    const canSendInside = isDoctor && (visit.status === 'Arrived' || visit.status === 'Waiting');
    const canHold =
      visit.status === 'Arrived' ||
      visit.status === 'Waiting' ||
      (isDoctor && visit.status === 'In Consultation');
    const canRelease = visit.status === 'On Hold';
    const canComplete = isDoctor && visit.status === 'In Consultation';

    return (
      <li
        key={visit.id}
        data-testid={`doctor-queue-row-${visit.id}`}
        data-selected={isSelected ? 'true' : 'false'}
        onMouseEnter={() => prefetchPatientRecord(visit)}
        onFocus={() => prefetchPatientRecord(visit)}
        className={cn(
          'space-y-2 rounded-md border bg-white p-3 text-sm transition-shadow',
          isSelected ? 'border-teal-600 ring-2 ring-teal-600/30' : 'border-slate-200',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {visit.token !== null ? (
                <Badge variant="teal" className="font-mono font-semibold">
                  #{visit.token}
                </Badge>
              ) : (
                <Badge variant="neutral">{t('visits.noToken')}</Badge>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedVisitId(visit.id);
                  setSlideOverState({ visitId: visit.id, initialTab: 'overview' });
                }}
                className="truncate text-left font-semibold text-slate-900 hover:text-teal-700 hover:underline"
              >
                {visit.patient.name}
              </button>
              <span className="text-xs text-slate-600">
                {visit.patient.displayAgeYears !== null ? `${visit.patient.displayAgeYears}y` : '—'}{' '}
                {visit.patient.gender[0]?.toUpperCase()}
              </span>
              <Badge variant={visit.patient.statusBadge === 'RETURNING' ? 'blue' : 'green'}>
                {t(`patients.badges.${visit.patient.statusBadge}`)}
              </Badge>
              {visit.patient.allergies.length > 0 && (
                <Badge variant="red" className="gap-1">
                  <AlertCircle className="h-3 w-3" />
                  <span>Allergy</span>
                </Badge>
              )}
              {visit.duesPendingPaise > 0 && (
                <Badge variant="amber">
                  {t('doctor.duesPendingFlag')} ({formatINR(visit.duesPendingPaise)})
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
              {isAdmin && <span>{visit.doctor.name} ·</span>}
              {visit.chiefComplaint && (
                <span className="font-medium text-slate-700">{visit.chiefComplaint}</span>
              )}
              {visit.status === 'On Hold' && visit.holdReason && (
                <span className="font-medium text-red-700">({visit.holdReason})</span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <WaitTimer
              waitingAccumulatedMs={visit.waitingAccumulatedMs}
              waitingSince={visit.waitingSince}
              active={isWaitingTimerActive}
            />
            <VisitStatusBadge status={visit.status} />
          </div>
        </div>

        {/* Row actions */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
          {canSendInside && (
            <Button
              size="sm"
              variant="primary"
              className="min-h-9 px-2.5 text-xs"
              disabled={transitionMutation.isPending}
              onClick={() => {
                setSelectedVisitId(visit.id);
                transitionMutation.mutate({
                  visitId: visit.id,
                  status: 'In Consultation',
                });
              }}
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>{t('doctor.actions.sendInside')}</span>
            </Button>
          )}
          {canComplete && (
            <Button
              size="sm"
              variant="primary"
              className="min-h-9 px-2.5 text-xs"
              onClick={() => {
                setSelectedVisitId(visit.id);
                setCompletingVisitId(visit.id);
              }}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{t('doctor.actions.complete')}</span>
            </Button>
          )}
          {canHold && (
            <Button
              size="sm"
              variant="outline"
              className="min-h-9 px-2.5 text-xs"
              disabled={transitionMutation.isPending}
              onClick={() => {
                setSelectedVisitId(visit.id);
                openHoldPicker(visit.id, 'row');
              }}
            >
              <PauseCircle className="h-3.5 w-3.5" />
              <span>{t('doctor.actions.hold')}</span>
            </Button>
          )}
          {canRelease && (
            <Button
              size="sm"
              variant="primary"
              className="min-h-9 px-2.5 text-xs"
              disabled={transitionMutation.isPending}
              onClick={() => {
                setSelectedVisitId(visit.id);
                transitionMutation.mutate({
                  visitId: visit.id,
                  status: 'Waiting',
                });
              }}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{t('doctor.actions.release')}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto min-h-9 px-2.5 text-xs text-teal-700"
            onClick={() => {
              setSelectedVisitId(visit.id);
              setSlideOverState({ visitId: visit.id, initialTab: 'today' });
            }}
          >
            <Stethoscope className="h-3.5 w-3.5" />
            <span>{t('doctor.openRecord')}</span>
          </Button>
        </div>

        {/* Hold reason quick-picks */}
        {isHoldingThis && (
          <HoldReasonPicker
            visitId={visit.id}
            isPending={transitionMutation.isPending}
            showOtherInput={isOtherHoldThis}
            otherText={otherHoldText}
            onOtherTextChange={setOtherHoldText}
            onOpenOther={() => {
              setOtherHoldVisitId(visit.id);
              setOtherHoldText('');
            }}
            onPickReason={(id, reason) =>
              transitionMutation.mutate({
                visitId: id,
                status: 'On Hold',
                reason,
              })
            }
            onClose={() => {
              setHoldingTarget(null);
              setOtherHoldVisitId(null);
            }}
          />
        )}
      </li>
    );
  };

  const renderGroup = (title: string, items: VisitRecord[], testId: string) => (
    <section data-testid={testId} className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">{title}</h3>
        <Badge variant="neutral">{items.length}</Badge>
      </div>
      {items.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-600">
          None
        </p>
      ) : (
        <ul className="space-y-2">{items.map(renderVisitRow)}</ul>
      )}
    </section>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>{t('doctor.title')}</CardTitle>
              <CardDescription>{t('doctor.subtitle')}</CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && isDoctor && (
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDoctorFilter(user?.id ?? 'all')}
                    className={cn(
                      'rounded px-2.5 py-1 font-medium',
                      effectiveDoctorFilter === user?.id
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 hover:text-slate-900',
                    )}
                  >
                    {t('doctor.myPatients')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDoctorFilter('all')}
                    className={cn(
                      'rounded px-2.5 py-1 font-medium',
                      effectiveDoctorFilter === 'all'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 hover:text-slate-900',
                    )}
                  >
                    {t('doctor.allDoctors')}
                  </button>
                </div>
              )}

              {isAdmin && (
                <select
                  aria-label={t('visits.filterDoctor')}
                  value={effectiveDoctorFilter}
                  onChange={(e) => setDoctorFilter(e.target.value)}
                  className="min-h-11 sm:h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                >
                  <option value="all">{t('doctor.allDoctors')}</option>
                  {doctors.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.name}
                    </option>
                  ))}
                </select>
              )}

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowcaseModalOpen(true)}
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                <Images className="h-3.5 w-3.5 text-teal-700" />
                <span>{t('showcase.openConsultViewer')}</span>
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={toggleChimeMuted}
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                {chimeMuted ? (
                  <VolumeX className="h-3.5 w-3.5 text-slate-600" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-teal-700" />
                )}
                <span>{chimeMuted ? t('doctor.chimeMuted') : t('doctor.chimeOn')}</span>
              </Button>

              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium',
                  queueQuery.connectionState === 'connected'
                    ? 'bg-emerald-50 text-emerald-800'
                    : 'bg-amber-50 text-amber-900',
                )}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>
                  {queueQuery.connectionState === 'connected'
                    ? t('visits.liveConnected')
                    : t('visits.liveReconnecting')}
                </span>
              </span>
            </div>
          </div>
        </CardHeader>
        <CardContent className="py-3">
          <p className="text-xs text-slate-600">{t('doctor.billingNotice')}</p>
        </CardContent>
      </Card>

      {/* Now Seeing Bar */}
      <Card
        data-testid="now-seeing-bar"
        className={cn(
          inConsultationVisits.length > 0
            ? 'border-emerald-300 bg-emerald-50/50'
            : 'border-slate-200 bg-white',
        )}
      >
        <CardContent className="py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Stethoscope className="h-4 w-4 text-emerald-800" />
              <span className="text-xs font-semibold tracking-wide text-emerald-900 uppercase">
                {t('doctor.nowSeeingTitle')}
              </span>
            </div>
            {inConsultationVisits.length === 0 && (
              <span className="text-xs text-slate-600">{t('doctor.nowSeeingEmpty')}</span>
            )}
          </div>

          {inConsultationVisits.length > 0 && (
            <div className="mt-2.5 space-y-2">
              {inConsultationVisits.map((visit) => {
                const isHoldingNowSeeing =
                  holdingTarget?.visitId === visit.id && holdingTarget.location === 'now-seeing';
                return (
                  <div
                    key={visit.id}
                    className="space-y-2 rounded-md border border-emerald-200 bg-white px-3.5 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {visit.token !== null && (
                          <Badge variant="teal" className="font-mono font-semibold">
                            #{visit.token}
                          </Badge>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setSlideOverState({ visitId: visit.id, initialTab: 'today' })
                          }
                          className="text-sm font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                        >
                          {visit.patient.name}
                        </button>
                        <ConsultDuration startedAt={visit.startedAt} />
                        {isAdmin && (
                          <span className="text-xs text-slate-600">· {visit.doctor.name}</span>
                        )}
                        {visit.chiefComplaint && (
                          <span className="text-xs text-slate-600">· {visit.chiefComplaint}</span>
                        )}
                        {visit.patient.allergies.length > 0 && (
                          <Badge variant="red" className="gap-1">
                            <AlertCircle className="h-3 w-3" />
                            <span>Allergy</span>
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-9 text-xs"
                          onClick={() =>
                            setSlideOverState({ visitId: visit.id, initialTab: 'today' })
                          }
                        >
                          {t('doctor.openRecord')}
                        </Button>
                        {isDoctor && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="min-h-9 text-xs"
                              onClick={() => openHoldPicker(visit.id, 'now-seeing')}
                            >
                              {t('doctor.actions.hold')}
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              className="min-h-9 text-xs"
                              onClick={() => setCompletingVisitId(visit.id)}
                            >
                              {t('doctor.actions.complete')}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    {isHoldingNowSeeing && (
                      <HoldReasonPicker
                        visitId={visit.id}
                        isPending={transitionMutation.isPending}
                        showOtherInput={otherHoldVisitId === visit.id}
                        otherText={otherHoldText}
                        onOtherTextChange={setOtherHoldText}
                        onOpenOther={() => {
                          setOtherHoldVisitId(visit.id);
                          setOtherHoldText('');
                        }}
                        onPickReason={(id, reason) =>
                          transitionMutation.mutate({
                            visitId: id,
                            status: 'On Hold',
                            reason,
                          })
                        }
                        onClose={() => {
                          setHoldingTarget(null);
                          setOtherHoldVisitId(null);
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4-Group Live Queue */}
      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-base">{t('doctor.liveQueueHeading')}</CardTitle>
          <CardDescription className="text-xs">{t('doctor.liveQueueSubheading')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {queueQuery.isLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-16 animate-pulse rounded border border-slate-100 bg-slate-100"
                />
              ))}
            </div>
          ) : queueQuery.isError ? (
            <Alert variant="error" role="alert">
              {queueQuery.error.message}
            </Alert>
          ) : visits.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-600">{t('visits.emptyQueue')}</p>
          ) : (
            <>
              <div className="grid gap-5">
                {renderGroup(
                  t('doctor.groups.inConsultation'),
                  inConsultationVisits,
                  'group-in-consultation',
                )}
                {renderGroup(t('doctor.groups.atClinic'), atClinicVisits, 'group-at-clinic')}
                {renderGroup(t('doctor.groups.onHold'), onHoldVisits, 'group-on-hold')}
                {renderGroup(t('doctor.groups.arriving'), arrivingVisits, 'group-arriving')}
              </div>

              {finishedVisits.length > 0 && (
                <div className="border-t border-slate-200 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowCompleted((prev) => !prev)}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    {showCompleted
                      ? t('visits.hideFinished', { count: finishedVisits.length })
                      : t('visits.showFinished', { count: finishedVisits.length })}
                  </button>
                  {showCompleted && (
                    <ul className="mt-2 space-y-2">{finishedVisits.map(renderVisitRow)}</ul>
                  )}
                </div>
              )}

              {flaggedVisits.length > 0 && (
                <div
                  data-testid="doctor-flagged-visits"
                  className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3"
                >
                  <p className="text-xs font-semibold text-amber-950">
                    {t('visits.needsReviewHeading', { count: flaggedVisits.length })}
                  </p>
                  <ul className="space-y-2">
                    {flaggedVisits.map((fv) => (
                      <li
                        key={fv.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-white px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900">{fv.patient.name}</span>{' '}
                          <span className="font-mono text-slate-600">({fv.patient.uhid})</span> ·{' '}
                          <span className="text-slate-600">
                            {fv.date} · {fv.status}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isDoctor && fv.status === 'In Consultation' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setCompletingVisitId(fv.id)}
                            >
                              {t('doctor.actions.complete')}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setSlideOverState({ visitId: fv.id, initialTab: 'today' })
                            }
                          >
                            {t('doctor.openRecord')}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <NextAppointmentsPanel
        showDoctorFilter={false}
        lockedDoctorId={effectiveDoctorFilter}
        canSelectDoctor={isAdmin}
        onSelectPatient={(patientId) => setSearchParams({ patientId, tab: 'overview' })}
      />

      {isDoctor && (
        <Card>
          <CardHeader>
            <CardTitle>{t('doctor.signatureTitle')}</CardTitle>
            <CardDescription>{t('doctor.signatureDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {signatureError && (
              <Alert variant="error" role="alert">
                {signatureError}
              </Alert>
            )}

            <div className="flex flex-col gap-4 rounded-md border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-2">
                <Label htmlFor="doctor-signature-file" className="text-xs">
                  {t('doctor.signatureUploadLabel')}
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    ref={signatureInputRef}
                    id="doctor-signature-file"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      setSignatureFile(e.target.files?.[0] ?? null);
                      setSignatureError(null);
                    }}
                    className="max-w-xs text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!signatureFile || uploadSignatureMutation.isPending}
                    onClick={() => uploadSignatureMutation.mutate()}
                  >
                    {t('doctor.signatureUploadBtn')}
                  </Button>
                </div>
              </div>

              <div className="shrink-0">
                {uploadedSigUrl || user?.doctorProfile?.signatureUrl ? (
                  <img
                    src={(uploadedSigUrl || user?.doctorProfile?.signatureUrl)!}
                    alt="Doctor signature preview"
                    className="h-14 max-w-[180px] rounded border border-slate-200 bg-white object-contain p-1.5"
                  />
                ) : (
                  <span className="text-xs text-slate-600">{t('doctor.signatureNone')}</span>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex items-center gap-3 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={allowSig}
                  onChange={(e) => setAllowSigDraft(e.target.checked)}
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
            </div>
          </CardContent>
        </Card>
      )}

      {/* Right-hand Patient Detail Slide-over */}
      {activeSlideOverPatientId && (
        <PatientDetailSlideOver
          key={`${activeSlideOverVisit?.id ?? activeSlideOverPatientId}:${activeSlideOverInitialTab}`}
          visit={activeSlideOverVisit}
          patientId={activeSlideOverPatientId}
          isDoctor={isDoctor}
          isAdmin={isAdmin}
          initialTab={activeSlideOverInitialTab}
          onClose={closeSlideOver}
        />
      )}

      {/* Complete Consultation Prompt */}
      {completingVisit && (
        <CompleteConsultationDialog
          key={completingVisit.id}
          visit={completingVisit}
          existingNote={completingVisitNoteQuery.data?.note ?? null}
          isPending={completeConsultMutation.isPending}
          onCancel={() => setCompletingVisitId(null)}
          onConfirm={({ diagnosis, followUpDate }) => {
            completeConsultMutation.mutate({
              visit: completingVisit,
              diagnosis,
              followUpDate,
            });
          }}
        />
      )}
      {showcaseModalOpen && (
        <InConsultationShowcaseModal onClose={() => setShowcaseModalOpen(false)} />
      )}
    </div>
  );
}
