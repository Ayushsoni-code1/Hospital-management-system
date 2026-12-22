import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  Calendar,
  CreditCard,
  FileText,
  Lock,
  Pill,
  Plus,
  Stethoscope,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';
import { applyVisitUpdateToQueueData } from '../../hooks/useVisitQueueSocket';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/cn';
import {
  formatDateIST,
  formatDateTimeIST,
  formatINR,
  formatISTDateKeyFromDate,
} from '../../lib/format';
import type {
  ClinicalNoteRecord,
  PrescriptionLine,
  TreatmentPlanRecord,
  TreatmentPlanStatus,
} from '../../types/clinical';
import type {
  InstallmentItemStatus,
  InstallmentPlanRecord,
  InvoiceRecord,
  PaymentRecord,
} from '../../types/billing';
import type {
  AttachmentItem,
  PatientRecord,
  PatientSummary,
  PrescribedBy,
} from '../../types/patient';
import type { VisitQueueResponse, VisitRecord, VisitVitals } from '../../types/visit';
import { PatientNextAppointmentsSection } from '../appointments/PatientNextAppointmentsSection';
import { PatientAttachmentsPanel } from '../patients/PatientAttachmentsPanel';
import { VisitStatusBadge } from '../visits/VisitStatusBadge';

export type SlideOverTab = 'overview' | 'history' | 'medications' | 'files' | 'payments' | 'today';

interface PatientDetailResponse {
  patient: PatientRecord;
  summary: PatientSummary;
  attachments: AttachmentItem[];
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatISTDateKeyFromDate(d);
}

function VitalsEditorForm({
  visit,
  onSaved,
}: {
  visit: VisitRecord;
  onSaved: (updatedVisit: VisitRecord) => void;
}) {
  const { t } = useTranslation();
  const v = visit.vitals;
  const [isDirty, setIsDirty] = useState(false);
  const [syncedUpdatedAt, setSyncedUpdatedAt] = useState(visit.updatedAt);
  const [tempC, setTempC] = useState(v?.tempC !== undefined ? String(v.tempC) : '');
  const [bpSystolic, setBpSystolic] = useState(
    v?.bpSystolic !== undefined ? String(v.bpSystolic) : '',
  );
  const [bpDiastolic, setBpDiastolic] = useState(
    v?.bpDiastolic !== undefined ? String(v.bpDiastolic) : '',
  );
  const [pulseBpm, setPulseBpm] = useState(v?.pulseBpm !== undefined ? String(v.pulseBpm) : '');
  const [spo2Pct, setSpo2Pct] = useState(v?.spo2Pct !== undefined ? String(v.spo2Pct) : '');
  const [weightKg, setWeightKg] = useState(v?.weightKg !== undefined ? String(v.weightKg) : '');
  const [heightCm, setHeightCm] = useState(v?.heightCm !== undefined ? String(v.heightCm) : '');

  if (visit.updatedAt !== syncedUpdatedAt) {
    setSyncedUpdatedAt(visit.updatedAt);
    if (!isDirty) {
      setTempC(v?.tempC !== undefined ? String(v.tempC) : '');
      setBpSystolic(v?.bpSystolic !== undefined ? String(v.bpSystolic) : '');
      setBpDiastolic(v?.bpDiastolic !== undefined ? String(v.bpDiastolic) : '');
      setPulseBpm(v?.pulseBpm !== undefined ? String(v.pulseBpm) : '');
      setSpo2Pct(v?.spo2Pct !== undefined ? String(v.spo2Pct) : '');
      setWeightKg(v?.weightKg !== undefined ? String(v.weightKg) : '');
      setHeightCm(v?.heightCm !== undefined ? String(v.heightCm) : '');
    }
  }

  const vitalsMutation = useMutation({
    mutationFn: () => {
      const parseField = (raw: string): number | null => {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
          throw new Error('Vitals must be valid numbers');
        }
        return parsed;
      };
      return apiFetch<{ visit: VisitRecord }>(`/api/visits/${visit.id}/vitals`, {
        method: 'PATCH',
        body: JSON.stringify({
          tempC: parseField(tempC),
          bpSystolic: parseField(bpSystolic),
          bpDiastolic: parseField(bpDiastolic),
          pulseBpm: parseField(pulseBpm),
          spo2Pct: parseField(spo2Pct),
          weightKg: parseField(weightKg),
          heightCm: parseField(heightCm),
        }),
      });
    },
    onSuccess: (data) => {
      setIsDirty(false);
      onSaved(data.visit);
      toast.success(t('doctor.slideOver.today.vitalsSaved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <form
      className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        vitalsMutation.mutate();
      }}
    >
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-slate-900">
          {t('doctor.slideOver.today.vitalsHeading')}
        </h4>
        <Button type="submit" size="sm" variant="outline" disabled={vitalsMutation.isPending}>
          {t('doctor.slideOver.today.saveVitals')}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="vital-temp" className="text-xs">
            Temp (°C)
          </Label>
          <Input
            id="vital-temp"
            type="number"
            step="0.1"
            min={25}
            max={45}
            value={tempC}
            onChange={(e) => {
              setIsDirty(true);
              setTempC(e.target.value);
            }}
            placeholder="37.0"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vital-bp-sys" className="text-xs">
            BP Sys (mmHg)
          </Label>
          <Input
            id="vital-bp-sys"
            type="number"
            min={40}
            max={300}
            value={bpSystolic}
            onChange={(e) => {
              setIsDirty(true);
              setBpSystolic(e.target.value);
            }}
            placeholder="120"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vital-bp-dia" className="text-xs">
            BP Dia (mmHg)
          </Label>
          <Input
            id="vital-bp-dia"
            type="number"
            min={20}
            max={200}
            value={bpDiastolic}
            onChange={(e) => {
              setIsDirty(true);
              setBpDiastolic(e.target.value);
            }}
            placeholder="80"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vital-pulse" className="text-xs">
            Pulse (bpm)
          </Label>
          <Input
            id="vital-pulse"
            type="number"
            min={20}
            max={250}
            value={pulseBpm}
            onChange={(e) => {
              setIsDirty(true);
              setPulseBpm(e.target.value);
            }}
            placeholder="76"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vital-spo2" className="text-xs">
            SpO₂ (%)
          </Label>
          <Input
            id="vital-spo2"
            type="number"
            min={30}
            max={100}
            value={spo2Pct}
            onChange={(e) => {
              setIsDirty(true);
              setSpo2Pct(e.target.value);
            }}
            placeholder="98"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vital-weight" className="text-xs">
            Weight (kg)
          </Label>
          <Input
            id="vital-weight"
            type="number"
            step="0.1"
            min={0.5}
            max={400}
            value={weightKg}
            onChange={(e) => {
              setIsDirty(true);
              setWeightKg(e.target.value);
            }}
            placeholder="68"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vital-height" className="text-xs">
            Height (cm)
          </Label>
          <Input
            id="vital-height"
            type="number"
            step="0.5"
            min={20}
            max={260}
            value={heightCm}
            onChange={(e) => {
              setIsDirty(true);
              setHeightCm(e.target.value);
            }}
            placeholder="170"
            className="h-9 text-xs"
          />
        </div>
      </div>
    </form>
  );
}

function ClinicalNoteEditorForm({
  visit,
  existingNote,
  isDoctor,
}: {
  visit: VisitRecord;
  existingNote: ClinicalNoteRecord | null;
  isDoctor: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const noteSyncKey = existingNote ? `${existingNote.id}:${existingNote.updatedAt ?? ''}` : 'none';
  const [syncedNoteKey, setSyncedNoteKey] = useState(noteSyncKey);
  const [isDirty, setIsDirty] = useState(false);
  const [prescriptionError, setPrescriptionError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState(existingNote?.diagnosis ?? '');
  const [treatmentDone, setTreatmentDone] = useState(existingNote?.treatmentDone ?? '');
  const [sharedNotes, setSharedNotes] = useState(existingNote?.sharedNotes ?? '');
  const [privateNote, setPrivateNote] = useState(existingNote?.privateNote ?? '');
  const [followUpDate, setFollowUpDate] = useState(toDateInputValue(existingNote?.followUpDate));
  const [prescription, setPrescription] = useState<PrescriptionLine[]>(
    existingNote?.prescription && existingNote.prescription.length > 0
      ? existingNote.prescription
      : [],
  );

  if (noteSyncKey !== syncedNoteKey) {
    setSyncedNoteKey(noteSyncKey);
    if (!isDirty) {
      setDiagnosis(existingNote?.diagnosis ?? '');
      setTreatmentDone(existingNote?.treatmentDone ?? '');
      setSharedNotes(existingNote?.sharedNotes ?? '');
      setPrivateNote(existingNote?.privateNote ?? '');
      setFollowUpDate(toDateInputValue(existingNote?.followUpDate));
      setPrescription(
        existingNote?.prescription && existingNote.prescription.length > 0
          ? existingNote.prescription
          : [],
      );
    }
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const hasIncompleteRow = prescription.some(
        (line) =>
          !line.drug.trim() &&
          (line.dose.trim() ||
            line.frequency.trim() ||
            line.duration.trim() ||
            line.instructions?.trim()),
      );
      if (hasIncompleteRow) {
        throw new Error(t('doctor.slideOver.today.prescriptionDrugRequired'));
      }

      const cleanedPrescription = prescription
        .filter((line) => line.drug.trim().length > 0)
        .map((line) => ({
          drug: line.drug.trim(),
          dose: line.dose.trim(),
          frequency: line.frequency.trim(),
          duration: line.duration.trim(),
          ...(line.instructions?.trim() ? { instructions: line.instructions.trim() } : {}),
        }));

      if (existingNote?.id) {
        return apiFetch<{ note: ClinicalNoteRecord }>(`/api/clinical-notes/${existingNote.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            diagnosis: diagnosis.trim() || null,
            treatmentDone: treatmentDone.trim() || null,
            prescription: cleanedPrescription,
            sharedNotes: sharedNotes.trim() || null,
            ...(isDoctor ? { privateNote: privateNote.trim() || null } : {}),
            followUpDate: followUpDate || null,
          }),
        });
      }

      return apiFetch<{ note: ClinicalNoteRecord }>('/api/clinical-notes', {
        method: 'POST',
        body: JSON.stringify({
          visitId: visit.id,
          ...(diagnosis.trim() ? { diagnosis: diagnosis.trim() } : {}),
          ...(treatmentDone.trim() ? { treatmentDone: treatmentDone.trim() } : {}),
          prescription: cleanedPrescription,
          ...(sharedNotes.trim() ? { sharedNotes: sharedNotes.trim() } : {}),
          ...(isDoctor && privateNote.trim() ? { privateNote: privateNote.trim() } : {}),
          ...(followUpDate ? { followUpDate } : {}),
        }),
      });
    },
    onSuccess: (data) => {
      setIsDirty(false);
      setPrescriptionError(null);
      qc.setQueryData(['clinical-notes', 'visit', visit.id], { note: data.note });
      void qc.invalidateQueries({ queryKey: ['clinical-notes', 'patient', visit.patientId] });
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', visit.patientId] });
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      toast.success(t('doctor.slideOver.today.noteSaved'));
    },
    onError: (err: Error) => {
      setPrescriptionError(err.message);
      toast.error(err.message);
    },
  });

  if (!isDoctor) {
    return (
      <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <Alert variant="info">{t('doctor.slideOver.today.readOnlyAdminNotice')}</Alert>
        {existingNote ? (
          <div className="space-y-2 text-sm text-slate-800">
            <p>
              <span className="font-medium">Diagnosis:</span> {existingNote.diagnosis || '—'}
            </p>
            <p>
              <span className="font-medium">Treatment done:</span>{' '}
              {existingNote.treatmentDone || '—'}
            </p>
            <p>
              <span className="font-medium">Clinical notes:</span> {existingNote.sharedNotes || '—'}
            </p>
            <p>
              <span className="font-medium">Follow-up:</span>{' '}
              {existingNote.followUpDate ? formatDateIST(existingNote.followUpDate) : '—'}
            </p>
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            No consultation note recorded for this visit yet.
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-4"
      onSubmit={(e) => {
        e.preventDefault();
        saveMutation.mutate();
      }}
    >
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-slate-900">
          {t('doctor.slideOver.today.noteHeading')}
        </h4>
        <Button type="submit" size="sm" disabled={saveMutation.isPending}>
          {saveMutation.isPending
            ? t('doctor.slideOver.today.savingNote')
            : t('doctor.slideOver.today.saveNote')}
        </Button>
      </div>

      {prescriptionError && (
        <Alert variant="error" role="alert">
          {prescriptionError}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="note-diagnosis">{t('doctor.slideOver.today.diagnosis')}</Label>
          <Input
            id="note-diagnosis"
            value={diagnosis}
            onChange={(e) => {
              setIsDirty(true);
              setDiagnosis(e.target.value);
            }}
            placeholder="Primary diagnosis"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="note-followup">{t('doctor.slideOver.today.followUpDate')}</Label>
          <Input
            id="note-followup"
            type="date"
            value={followUpDate}
            onChange={(e) => {
              setIsDirty(true);
              setFollowUpDate(e.target.value);
            }}
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="note-treatment">{t('doctor.slideOver.today.treatmentDone')}</Label>
        <Input
          id="note-treatment"
          value={treatmentDone}
          onChange={(e) => {
            setIsDirty(true);
            setTreatmentDone(e.target.value);
          }}
          placeholder="Procedure, dressing, counseling, etc."
        />
      </div>

      {/* Prescription builder */}
      <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-800">
            {t('doctor.slideOver.today.prescriptionHeading')}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="px-2 text-xs"
            onClick={() => {
              setIsDirty(true);
              setPrescription((prev) => [
                ...prev,
                { drug: '', dose: '', frequency: '', duration: '', instructions: '' },
              ]);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('doctor.slideOver.today.addMedicine')}</span>
          </Button>
        </div>

        {prescription.length === 0 ? (
          <p className="text-xs text-slate-600">No medicines added yet.</p>
        ) : (
          <div className="space-y-2">
            {prescription.map((line, idx) => (
              <div
                key={idx}
                className="grid gap-1.5 rounded border border-slate-200 bg-white p-2 sm:grid-cols-12"
              >
                <Input
                  aria-label={`${t('doctor.slideOver.today.drug')} ${idx + 1}`}
                  placeholder={t('doctor.slideOver.today.drug')}
                  value={line.drug}
                  onChange={(e) => {
                    setIsDirty(true);
                    setPrescriptionError(null);
                    setPrescription((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, drug: e.target.value } : row)),
                    );
                  }}
                  className="h-8 text-xs sm:col-span-3"
                />
                <Input
                  aria-label={`${t('doctor.slideOver.today.dose')} ${idx + 1}`}
                  placeholder={t('doctor.slideOver.today.dose')}
                  value={line.dose}
                  onChange={(e) => {
                    setIsDirty(true);
                    setPrescription((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, dose: e.target.value } : row)),
                    );
                  }}
                  className="h-8 text-xs sm:col-span-2"
                />
                <Input
                  aria-label={`${t('doctor.slideOver.today.frequency')} ${idx + 1}`}
                  placeholder={t('doctor.slideOver.today.frequency')}
                  value={line.frequency}
                  onChange={(e) => {
                    setIsDirty(true);
                    setPrescription((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, frequency: e.target.value } : row,
                      ),
                    );
                  }}
                  className="h-8 text-xs sm:col-span-2"
                />
                <Input
                  aria-label={`${t('doctor.slideOver.today.duration')} ${idx + 1}`}
                  placeholder={t('doctor.slideOver.today.duration')}
                  value={line.duration}
                  onChange={(e) => {
                    setIsDirty(true);
                    setPrescription((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, duration: e.target.value } : row,
                      ),
                    );
                  }}
                  className="h-8 text-xs sm:col-span-2"
                />
                <Input
                  aria-label={`${t('doctor.slideOver.today.instructions')} ${idx + 1}`}
                  placeholder={t('doctor.slideOver.today.instructions')}
                  value={line.instructions ?? ''}
                  onChange={(e) => {
                    setIsDirty(true);
                    setPrescription((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, instructions: e.target.value } : row,
                      ),
                    );
                  }}
                  className="h-8 text-xs sm:col-span-2"
                />
                <button
                  type="button"
                  aria-label={`Remove medicine ${idx + 1}`}
                  onClick={() => {
                    setIsDirty(true);
                    setPrescriptionError(null);
                    setPrescription((prev) => prev.filter((_, i) => i !== idx));
                  }}
                  className="flex h-8 items-center justify-center rounded text-red-700 hover:bg-red-50 sm:col-span-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <Label htmlFor="note-shared">{t('doctor.slideOver.today.sharedNotes')}</Label>
        <textarea
          id="note-shared"
          rows={3}
          value={sharedNotes}
          onChange={(e) => {
            setIsDirty(true);
            setSharedNotes(e.target.value);
          }}
          placeholder="Examination findings, clinical impression, patient advice..."
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
        />
      </div>

      <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50/50 p-3">
        <Label
          htmlFor="note-private"
          className="flex items-center gap-1.5 text-xs font-semibold text-amber-950"
        >
          <Lock className="h-3.5 w-3.5" />
          <span>{t('doctor.slideOver.today.privateNote')}</span>
        </Label>
        <textarea
          id="note-private"
          rows={2}
          value={privateNote}
          onChange={(e) => {
            setIsDirty(true);
            setPrivateNote(e.target.value);
          }}
          placeholder="Confidential doctor-only observation..."
          className="w-full rounded-md border border-amber-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
        />
        <p className="text-[11px] text-amber-900">{t('doctor.slideOver.today.privateNoteHint')}</p>
      </div>
    </form>
  );
}

function VitalsReadonlySummary({ vitals }: { vitals: VisitVitals | null | undefined }) {
  const { t } = useTranslation();
  if (
    !vitals ||
    (vitals.tempC === undefined &&
      vitals.bpSystolic === undefined &&
      vitals.bpDiastolic === undefined &&
      vitals.pulseBpm === undefined &&
      vitals.spo2Pct === undefined &&
      vitals.weightKg === undefined &&
      vitals.heightCm === undefined)
  ) {
    return <p className="text-xs text-slate-600">{t('doctor.slideOver.overview.noVitals')}</p>;
  }

  return (
    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
      {vitals.tempC !== undefined && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <span className="text-slate-600">Temp:</span>{' '}
          <span className="font-semibold text-slate-900">{vitals.tempC} °C</span>
        </div>
      )}
      {(vitals.bpSystolic !== undefined || vitals.bpDiastolic !== undefined) && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <span className="text-slate-600">BP:</span>{' '}
          <span className="font-semibold text-slate-900">
            {vitals.bpSystolic ?? '—'}/{vitals.bpDiastolic ?? '—'} mmHg
          </span>
        </div>
      )}
      {vitals.pulseBpm !== undefined && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <span className="text-slate-600">Pulse:</span>{' '}
          <span className="font-semibold text-slate-900">{vitals.pulseBpm} bpm</span>
        </div>
      )}
      {vitals.spo2Pct !== undefined && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <span className="text-slate-600">SpO₂:</span>{' '}
          <span className="font-semibold text-slate-900">{vitals.spo2Pct}%</span>
        </div>
      )}
      {vitals.weightKg !== undefined && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <span className="text-slate-600">Weight:</span>{' '}
          <span className="font-semibold text-slate-900">{vitals.weightKg} kg</span>
        </div>
      )}
      {vitals.heightCm !== undefined && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <span className="text-slate-600">Height:</span>{' '}
          <span className="font-semibold text-slate-900">{vitals.heightCm} cm</span>
        </div>
      )}
    </div>
  );
}

export function PatientDetailSlideOver({
  visit,
  patientId,
  isDoctor,
  isAdmin,
  initialTab = 'overview',
  onClose,
}: {
  visit: VisitRecord | null;
  patientId: string;
  isDoctor: boolean;
  isAdmin: boolean;
  initialTab?: SlideOverTab;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<SlideOverTab>(initialTab);

  // Add medication/treatment state for Medications tab
  const [newMedName, setNewMedName] = useState('');
  const [newMedDose, setNewMedDose] = useState('');
  const [newMedBy, setNewMedBy] = useState<PrescribedBy>('other_doctor');
  const [newMedSince, setNewMedSince] = useState('');

  // Add treatment plan state for Payments tab
  const [planTitle, setPlanTitle] = useState('');
  const [planRupees, setPlanRupees] = useState('');
  const [planDesc, setPlanDesc] = useState('');

  const drawerRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = drawerRef.current;
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    if (panel) {
      const firstFocusable = panel.querySelector<HTMLElement>(selector);
      (firstFocusable ?? panel).focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !drawerRef.current) return;
      const focusables = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(selector),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        e.preventDefault();
        drawerRef.current.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !drawerRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !drawerRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  const detailQuery = useQuery({
    queryKey: ['patients', 'detail', patientId],
    queryFn: () => apiFetch<PatientDetailResponse>(`/api/patients/${patientId}`),
    staleTime: 30_000,
  });

  const historyNotesQuery = useQuery({
    queryKey: ['clinical-notes', 'patient', patientId],
    queryFn: () =>
      apiFetch<{ notes: ClinicalNoteRecord[] }>(`/api/clinical-notes/patient/${patientId}`),
    enabled: activeTab === 'history' || activeTab === 'medications',
    staleTime: 30_000,
  });

  const visitNoteQuery = useQuery({
    queryKey: ['clinical-notes', 'visit', visit?.id ?? 'none'],
    queryFn: () =>
      apiFetch<{ note: ClinicalNoteRecord | null }>(`/api/clinical-notes/visit/${visit!.id}`),
    enabled: Boolean(visit?.id) && activeTab === 'today',
    staleTime: 30_000,
  });

  const treatmentPlansQuery = useQuery({
    queryKey: ['treatment-plans', 'patient', patientId],
    queryFn: () =>
      apiFetch<{ treatmentPlans: TreatmentPlanRecord[] }>(
        `/api/treatment-plans/patient/${patientId}`,
      ),
    enabled: activeTab === 'overview' || activeTab === 'payments',
    staleTime: 30_000,
  });

  const patientInvoicesQuery = useQuery({
    queryKey: ['invoices', 'patient', patientId],
    queryFn: () => apiFetch<{ invoices: InvoiceRecord[] }>(`/api/invoices?patientId=${patientId}`),
    enabled: activeTab === 'payments',
    staleTime: 30_000,
  });

  const patientPaymentsQuery = useQuery({
    queryKey: ['payments', 'patient', patientId],
    queryFn: () => apiFetch<{ payments: PaymentRecord[] }>(`/api/payments?patientId=${patientId}`),
    enabled: activeTab === 'payments',
    staleTime: 30_000,
  });

  const patientInstallmentsQuery = useQuery({
    queryKey: ['installments', 'patient', patientId],
    queryFn: () =>
      apiFetch<{ installmentPlans: InstallmentPlanRecord[] }>(
        `/api/installments?patientId=${patientId}`,
      ),
    enabled: activeTab === 'payments',
    staleTime: 30_000,
  });

  const otherTreatmentsMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ patient: PatientRecord }>(`/api/patients/${patientId}/other-treatments`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
      toast.success(t('patients.profile.medSaved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createPlanMutation = useMutation({
    mutationFn: () => {
      const rawRupees = planRupees.trim();
      const rupeesVal = rawRupees === '' ? 0 : Number(rawRupees);
      if (!Number.isFinite(rupeesVal) || rupeesVal < 0) {
        throw new Error(t('doctor.slideOver.payments.invalidEstimate'));
      }
      const estimatedTotalPaise = Math.round(rupeesVal * 100);
      const targetDoctorId = visit?.doctorId ?? detailQuery.data?.summary.lastDoctor?.id;
      if (!isDoctor && !targetDoctorId) {
        throw new Error('Select a visit assigned to a doctor before creating a treatment plan');
      }
      return apiFetch<{ treatmentPlan: TreatmentPlanRecord }>('/api/treatment-plans', {
        method: 'POST',
        body: JSON.stringify({
          patientId,
          ...(!isDoctor && targetDoctorId ? { doctorId: targetDoctorId } : {}),
          title: planTitle.trim(),
          ...(planDesc.trim() ? { description: planDesc.trim() } : {}),
          estimatedTotalPaise,
          status: 'active',
        }),
      });
    },
    onSuccess: () => {
      setPlanTitle('');
      setPlanRupees('');
      setPlanDesc('');
      void qc.invalidateQueries({ queryKey: ['treatment-plans', 'patient', patientId] });
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
      toast.success(t('doctor.slideOver.payments.planSaved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updatePlanStatusMutation = useMutation({
    mutationFn: (input: { id: string; status: TreatmentPlanStatus }) =>
      apiFetch<{ treatmentPlan: TreatmentPlanRecord }>(`/api/treatment-plans/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: input.status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['treatment-plans', 'patient', patientId] });
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const patient = detailQuery.data?.patient;
  const summary = detailQuery.data?.summary;
  const attachments = detailQuery.data?.attachments ?? [];

  const headerName = patient?.name ?? visit?.patient.name ?? t('app.loading');
  const headerUhid = patient?.uhid ?? visit?.patient.uhid ?? '';
  const headerAge = patient?.displayAgeYears ?? visit?.patient.displayAgeYears ?? null;
  const headerGender = patient?.gender ?? visit?.patient.gender ?? '';
  const headerMobile = patient?.mobile ?? visit?.patient.mobile ?? '';
  const headerBadge = summary?.statusBadge ?? visit?.patient.statusBadge ?? null;
  const allergies = patient?.allergies ?? visit?.patient.allergies ?? [];

  const tabs: Array<{ id: SlideOverTab; label: string; icon: typeof UserIcon }> = [
    { id: 'overview', label: t('doctor.slideOver.tabs.overview'), icon: UserIcon },
    { id: 'history', label: t('doctor.slideOver.tabs.history'), icon: Calendar },
    { id: 'medications', label: t('doctor.slideOver.tabs.medications'), icon: Pill },
    { id: 'files', label: t('doctor.slideOver.tabs.files'), icon: FileText },
    { id: 'payments', label: t('doctor.slideOver.tabs.payments'), icon: CreditCard },
    { id: 'today', label: t('doctor.slideOver.tabs.today'), icon: Stethoscope },
  ];

  // Merge timeline entries with rich ClinicalNote records for History tab
  const richNoteByVisit = new Map<string, ClinicalNoteRecord>();
  for (const n of historyNotesQuery.data?.notes ?? []) {
    richNoteByVisit.set(n.visitId, n);
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="modal-backdrop-enter fixed inset-0 bg-slate-900/25"
        aria-hidden="true"
        onClick={onClose}
      />

      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${headerName} record`}
        data-testid="patient-detail-slideover"
        tabIndex={-1}
        className="drawer-panel-enter relative z-50 flex h-full w-full flex-col border-l border-slate-200 bg-white shadow-2xl focus:outline-none sm:w-[540px] lg:w-[680px]"
      >
        {/* Slide-over Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {visit && visit.token !== null && (
                <Badge variant="teal" className="font-mono font-semibold">
                  #{visit.token}
                </Badge>
              )}
              <h3 className="truncate text-lg font-semibold text-slate-900">{headerName}</h3>
              {headerBadge && (
                <Badge variant={headerBadge === 'RETURNING' ? 'blue' : 'green'}>
                  {t(`patients.badges.${headerBadge}`)}
                </Badge>
              )}
              {visit && <VisitStatusBadge status={visit.status} />}
            </div>
            <p className="text-xs text-slate-600">
              {headerUhid ? `${headerUhid} · ` : ''}
              {headerAge !== null ? `${headerAge}y` : 'Age —'}
              {headerGender ? ` ${headerGender}` : ''}
              {headerMobile ? ` · ${headerMobile}` : ''}
            </p>
            {visit?.chiefComplaint && (
              <p className="text-xs font-medium text-slate-700">
                Chief complaint: {visit.chiefComplaint}
              </p>
            )}
          </div>

          <button
            type="button"
            aria-label={t('doctor.slideOver.close')}
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Allergy Banner */}
        {allergies.length > 0 && (
          <div
            role="alert"
            className="flex items-center gap-2 border-b border-red-300 bg-red-600 px-5 py-2 text-xs font-semibold text-white"
          >
            <AlertOctagon className="h-4 w-4 shrink-0" />
            <span>{t('patients.profile.allergyBanner', { allergies: allergies.join(', ') })}</span>
          </div>
        )}

        {/* 6-Tab Navigation */}
        <div
          role="tablist"
          aria-label="Patient record sections"
          onKeyDown={(e) => {
            const currentIndex = tabs.findIndex((tItem) => tItem.id === activeTab);
            if (currentIndex < 0) return;
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              setActiveTab(tabs[(currentIndex + 1) % tabs.length]!.id);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setActiveTab(tabs[(currentIndex - 1 + tabs.length) % tabs.length]!.id);
            } else if (e.key === 'Home') {
              e.preventDefault();
              setActiveTab(tabs[0]!.id);
            } else if (e.key === 'End') {
              e.preventDefault();
              setActiveTab(tabs[tabs.length - 1]!.id);
            }
          }}
          className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-4 py-2"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  selected
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {activeTab === 'overview' && (
            <div className="space-y-4">
              {visit && (
                <Card>
                  <CardHeader className="py-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-sm">
                        {t('doctor.slideOver.overview.vitalsTitle')}
                      </CardTitle>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-11 sm:min-h-9 px-2.5 text-xs text-teal-700"
                        onClick={() => setActiveTab('today')}
                      >
                        {t('doctor.slideOver.overview.editVitals')}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="py-3">
                    <VitalsReadonlySummary vitals={visit.vitals} />
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.overview.demographics')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 py-3 text-sm">
                  {detailQuery.isLoading ? (
                    <div className="h-24 animate-pulse rounded bg-slate-100" />
                  ) : detailQuery.isError ? (
                    <Alert variant="error">{detailQuery.error.message}</Alert>
                  ) : patient ? (
                    <div className="grid gap-2 text-xs text-slate-700 sm:grid-cols-2">
                      <p>
                        <span className="font-medium text-slate-900">Mobile:</span> {patient.mobile}
                        {patient.altMobile ? ` / ${patient.altMobile}` : ''}
                      </p>
                      <p>
                        <span className="font-medium text-slate-900">Blood group:</span>{' '}
                        {patient.bloodGroup || '—'}
                      </p>
                      <p>
                        <span className="font-medium text-slate-900">Email:</span>{' '}
                        {patient.email || '—'}
                      </p>
                      <p>
                        <span className="font-medium text-slate-900">Referred by:</span>{' '}
                        {patient.referredBy || '—'}
                      </p>
                      <p className="sm:col-span-2">
                        <span className="font-medium text-slate-900">Address:</span>{' '}
                        {[patient.address.line, patient.address.city, patient.address.pin]
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </p>
                      <p className="sm:col-span-2">
                        <span className="font-medium text-slate-900">Emergency contact:</span>{' '}
                        {[
                          patient.emergencyContact.name,
                          patient.emergencyContact.relation
                            ? `(${patient.emergencyContact.relation})`
                            : '',
                          patient.emergencyContact.mobile,
                        ]
                          .filter(Boolean)
                          .join(' ') || '—'}
                      </p>
                      {patient.chronicConditions.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
                          <span className="font-medium text-slate-900">Chronic conditions:</span>
                          {patient.chronicConditions.map((c) => (
                            <Badge key={c} variant="amber">
                              {c}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {summary && (
                        <p className="text-slate-600 sm:col-span-2">
                          Visits: {summary.visitCount} · First:{' '}
                          {summary.firstVisitDate ? formatDateIST(summary.firstVisitDate) : '—'} ·
                          Last: {summary.lastVisitDate ? formatDateIST(summary.lastVisitDate) : '—'}
                        </p>
                      )}
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              {treatmentPlansQuery.data && treatmentPlansQuery.data.treatmentPlans.length > 0 && (
                <Card>
                  <CardHeader className="py-3">
                    <CardTitle className="text-sm">
                      {t('doctor.slideOver.overview.activePlansTitle')}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 py-3">
                    {treatmentPlansQuery.data.treatmentPlans
                      .filter((p) => p.status !== 'cancelled' && p.status !== 'completed')
                      .map((plan) => (
                        <div
                          key={plan.id}
                          className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">{plan.title}</p>
                            <p className="text-slate-600">{plan.doctorName}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant="teal">{plan.status}</Badge>
                            <span className="font-semibold text-slate-800">
                              {formatINR(plan.estimatedTotalPaise)}
                            </span>
                          </div>
                        </div>
                      ))}
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          {activeTab === 'history' && (
            <div className="space-y-3">
              {(detailQuery.isLoading || historyNotesQuery.isLoading) && !summary ? (
                <div className="h-32 animate-pulse rounded bg-slate-100" />
              ) : (summary?.historyTimeline.length ?? 0) === 0 &&
                (historyNotesQuery.data?.notes.length ?? 0) === 0 ? (
                <p className="py-6 text-center text-sm text-slate-600">
                  {t('doctor.slideOver.history.empty')}
                </p>
              ) : (summary?.historyTimeline.length ?? 0) > 0 ? (
                summary!.historyTimeline.map((entry) => {
                  const rich = richNoteByVisit.get(entry.visitId);
                  return (
                    <Card key={entry.visitId}>
                      <CardContent className="space-y-2 py-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                          <div>
                            <span className="font-semibold text-slate-900">
                              {formatDateTimeIST(entry.date)}
                            </span>{' '}
                            <span className="text-slate-600">· {entry.doctorName}</span>
                          </div>
                          <Badge variant={entry.type === 'follow-up' ? 'blue' : 'neutral'}>
                            {entry.type}
                          </Badge>
                        </div>

                        {entry.chiefComplaint && (
                          <p className="text-slate-700">
                            <span className="font-medium">Complaint:</span> {entry.chiefComplaint}
                          </p>
                        )}
                        {(rich?.diagnosis || entry.diagnosis) && (
                          <p className="text-slate-800">
                            <span className="font-medium">Diagnosis:</span>{' '}
                            {rich?.diagnosis || entry.diagnosis}
                          </p>
                        )}
                        {(rich?.treatmentDone || entry.treatmentDone) && (
                          <p className="text-slate-700">
                            <span className="font-medium">Treatment:</span>{' '}
                            {rich?.treatmentDone || entry.treatmentDone}
                          </p>
                        )}
                        {rich && rich.prescription.length > 0 ? (
                          <div className="rounded bg-slate-50 p-2">
                            <p className="mb-1 font-medium text-slate-800">
                              {t('doctor.slideOver.history.prescription')}:
                            </p>
                            <ul className="space-y-0.5 text-slate-700">
                              {rich.prescription.map((rx, idx) => (
                                <li key={idx}>
                                  • {rx.drug} {rx.dose} {rx.frequency} {rx.duration}
                                  {rx.instructions ? ` (${rx.instructions})` : ''}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          entry.medicines.length > 0 && (
                            <p className="text-slate-700">
                              <span className="font-medium">Medicines:</span>{' '}
                              {entry.medicines.join(', ')}
                            </p>
                          )
                        )}
                        {rich?.sharedNotes && (
                          <p className="text-slate-700">
                            <span className="font-medium">
                              {t('doctor.slideOver.history.sharedNotes')}:
                            </span>{' '}
                            {rich.sharedNotes}
                          </p>
                        )}
                        {rich?.followUpDate && (
                          <p className="font-medium text-teal-800">
                            {t('doctor.slideOver.history.followUp', {
                              date: formatDateIST(rich.followUpDate),
                            })}
                          </p>
                        )}
                        {rich && 'privateNote' in rich && rich.privateNote && (
                          <div className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-950">
                            <p className="flex items-center gap-1 font-semibold">
                              <Lock className="h-3 w-3" />
                              <span>{t('doctor.slideOver.history.privateNote')}</span>
                            </p>
                            <p className="mt-0.5">{rich.privateNote}</p>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                })
              ) : (
                (historyNotesQuery.data?.notes ?? []).map((rich) => (
                  <Card key={rich.id}>
                    <CardContent className="space-y-2 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                        <div>
                          <span className="font-semibold text-slate-900">
                            {rich.visitDate ? formatDateTimeIST(rich.visitDate) : 'Visit'}
                          </span>{' '}
                          <span className="text-slate-600">
                            · {rich.doctorName ?? 'Clinic Doctor'}
                          </span>
                        </div>
                        {rich.visitType && (
                          <Badge variant={rich.visitType === 'follow-up' ? 'blue' : 'neutral'}>
                            {rich.visitType}
                          </Badge>
                        )}
                      </div>
                      {rich.diagnosis && (
                        <p className="text-slate-800">
                          <span className="font-medium">Diagnosis:</span> {rich.diagnosis}
                        </p>
                      )}
                      {rich.treatmentDone && (
                        <p className="text-slate-700">
                          <span className="font-medium">Treatment:</span> {rich.treatmentDone}
                        </p>
                      )}
                      {rich.prescription.length > 0 && (
                        <div className="rounded bg-slate-50 p-2">
                          <p className="mb-1 font-medium text-slate-800">
                            {t('doctor.slideOver.history.prescription')}:
                          </p>
                          <ul className="space-y-0.5 text-slate-700">
                            {rich.prescription.map((rx, idx) => (
                              <li key={idx}>
                                • {rx.drug} {rx.dose} {rx.frequency} {rx.duration}
                                {rx.instructions ? ` (${rx.instructions})` : ''}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {rich.sharedNotes && (
                        <p className="text-slate-700">
                          <span className="font-medium">
                            {t('doctor.slideOver.history.sharedNotes')}:
                          </span>{' '}
                          {rich.sharedNotes}
                        </p>
                      )}
                      {rich.followUpDate && (
                        <p className="font-medium text-teal-800">
                          {t('doctor.slideOver.history.followUp', {
                            date: formatDateIST(rich.followUpDate),
                          })}
                        </p>
                      )}
                      {'privateNote' in rich && rich.privateNote && (
                        <div className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-950">
                          <p className="flex items-center gap-1 font-semibold">
                            <Lock className="h-3 w-3" />
                            <span>{t('doctor.slideOver.history.privateNote')}</span>
                          </p>
                          <p className="mt-0.5">{rich.privateNote}</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          )}

          {activeTab === 'medications' && (
            <div className="space-y-4">
              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.medications.otherTitle')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 py-3 text-xs">
                  {detailQuery.isLoading && !patient ? (
                    <div className="h-20 animate-pulse rounded bg-slate-100" />
                  ) : patient?.otherMedications.length === 0 &&
                    patient?.otherTreatments.length === 0 ? (
                    <p className="text-slate-600">{t('patients.profile.noneYet')}</p>
                  ) : (
                    <div className="space-y-2">
                      {patient?.otherMedications.map((med) => (
                        <div
                          key={med.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2"
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{med.name}</span>
                              {med.dose && <span className="text-slate-600">· {med.dose}</span>}
                              <Badge variant={med.active ? 'green' : 'neutral'}>
                                {med.active
                                  ? t('patients.profile.statusActive')
                                  : t('patients.profile.statusStopped')}
                              </Badge>
                            </div>
                            <p className="text-slate-600">
                              {t(`patients.prescribedBy.${med.prescribedBy}`)}
                              {med.since ? ` · since ${med.since}` : ''}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-11 sm:min-h-9 px-2.5 text-xs"
                            onClick={() =>
                              otherTreatmentsMutation.mutate({
                                action: 'update_medication',
                                itemId: med.id,
                                item: { active: !med.active },
                              })
                            }
                          >
                            {med.active
                              ? t('patients.profile.markStopped')
                              : t('patients.profile.markActive')}
                          </Button>
                        </div>
                      ))}
                      {patient?.otherTreatments.map((tr) => (
                        <div
                          key={tr.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2"
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{tr.description}</span>
                              <Badge variant={tr.active ? 'green' : 'neutral'}>
                                {tr.active
                                  ? t('patients.profile.statusActive')
                                  : t('patients.profile.statusStopped')}
                              </Badge>
                            </div>
                            <p className="text-slate-600">
                              {t(`patients.prescribedBy.${tr.prescribedBy}`)}
                              {tr.provider ? ` · ${tr.provider}` : ''}
                              {tr.since ? ` · since ${tr.since}` : ''}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-11 sm:min-h-9 px-2.5 text-xs"
                            onClick={() =>
                              otherTreatmentsMutation.mutate({
                                action: 'update_treatment',
                                itemId: tr.id,
                                item: { active: !tr.active },
                              })
                            }
                          >
                            {tr.active
                              ? t('patients.profile.markStopped')
                              : t('patients.profile.markActive')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Quick add medication */}
                  <div className="grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-4">
                    <Input
                      placeholder={t('patients.profile.medName')}
                      value={newMedName}
                      onChange={(e) => setNewMedName(e.target.value)}
                      className="h-8 text-xs"
                    />
                    <Input
                      placeholder={t('patients.profile.medDose')}
                      value={newMedDose}
                      onChange={(e) => setNewMedDose(e.target.value)}
                      className="h-8 text-xs"
                    />
                    <select
                      aria-label={t('patients.profile.prescribedByLabel')}
                      value={newMedBy}
                      onChange={(e) => setNewMedBy(e.target.value as PrescribedBy)}
                      className="min-h-11 sm:h-8 rounded border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                    >
                      <option value="other_doctor">
                        {t('patients.prescribedBy.other_doctor')}
                      </option>
                      <option value="this_clinic">{t('patients.prescribedBy.this_clinic')}</option>
                      <option value="self">{t('patients.prescribedBy.self')}</option>
                    </select>
                    <div className="flex gap-1">
                      <Input
                        placeholder={t('patients.profile.sinceLabel')}
                        value={newMedSince}
                        onChange={(e) => setNewMedSince(e.target.value)}
                        className="h-8 text-xs"
                      />
                      <Button
                        size="sm"
                        className="h-8 shrink-0 px-2.5 text-xs"
                        disabled={!newMedName.trim() || otherTreatmentsMutation.isPending}
                        onClick={() => {
                          otherTreatmentsMutation.mutate(
                            {
                              action: 'add_medication',
                              item: {
                                name: newMedName.trim(),
                                dose: newMedDose.trim() || undefined,
                                prescribedBy: newMedBy,
                                since: newMedSince.trim() || undefined,
                                active: true,
                              },
                            },
                            {
                              onSuccess: () => {
                                setNewMedName('');
                                setNewMedDose('');
                                setNewMedSince('');
                              },
                            },
                          );
                        }}
                      >
                        Add
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.medications.pastPrescriptionsTitle')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 py-3 text-xs">
                  {(historyNotesQuery.data?.notes ?? []).every(
                    (n) => n.prescription.length === 0,
                  ) ? (
                    <p className="text-slate-600">
                      {t('doctor.slideOver.medications.noPastPrescriptions')}
                    </p>
                  ) : (
                    (historyNotesQuery.data?.notes ?? [])
                      .filter((n) => n.prescription.length > 0)
                      .map((n) => (
                        <div key={n.id} className="rounded border border-slate-200 p-2">
                          <p className="font-medium text-slate-800">
                            {n.visitDate ? formatDateIST(n.visitDate) : 'Visit'} · {n.doctorName}
                          </p>
                          <ul className="mt-1 space-y-0.5 text-slate-700">
                            {n.prescription.map((rx, idx) => (
                              <li key={idx}>
                                • {rx.drug} {rx.dose} {rx.frequency} {rx.duration}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === 'files' && (
            <PatientAttachmentsPanel
              patientId={patientId}
              visitId={visit?.id}
              attachments={attachments}
            />
          )}

          {activeTab === 'payments' && (
            <div className="space-y-4">
              <Alert variant="info">{t('doctor.slideOver.payments.readOnlyNotice')}</Alert>

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="text-xs text-slate-600">
                    {t('doctor.slideOver.payments.totalBilled')}
                  </p>
                  <p className="mt-1 text-base font-semibold text-slate-900">
                    {formatINR(summary?.totalBilledPaise ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="text-xs text-slate-600">
                    {t('doctor.slideOver.payments.totalPaid')}
                  </p>
                  <p className="mt-1 text-base font-semibold text-emerald-800">
                    {formatINR(summary?.totalPaidPaise ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="text-xs text-slate-600">
                    {t('doctor.slideOver.payments.balanceDue')}
                  </p>
                  <p
                    className={cn(
                      'mt-1 text-base font-semibold',
                      (summary?.outstandingBalancePaise ?? visit?.duesPendingPaise ?? 0) > 0
                        ? 'text-red-700'
                        : 'text-slate-900',
                    )}
                  >
                    {formatINR(summary?.outstandingBalancePaise ?? visit?.duesPendingPaise ?? 0)}
                  </p>
                </div>
              </div>

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.payments.invoicesTitle')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 py-3 text-xs">
                  {patientInvoicesQuery.isLoading ? (
                    <div className="h-16 animate-pulse rounded bg-slate-100" />
                  ) : (patientInvoicesQuery.data?.invoices ?? []).length === 0 ? (
                    <p className="text-slate-600">{t('doctor.slideOver.payments.noInvoices')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {(patientInvoicesQuery.data?.invoices ?? []).map((inv) => (
                        <li
                          key={inv.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2.5"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-slate-900">
                                {inv.invoiceRef}
                              </span>
                              {inv.kind === 'credit_note' ? (
                                <Badge variant="amber">Credit Note</Badge>
                              ) : inv.hasCreditNote ? (
                                <Badge variant="amber">
                                  Credited{inv.creditNoteNo ? ` (${inv.creditNoteNo})` : ''}
                                </Badge>
                              ) : inv.status === 'cancelled' ? (
                                <Badge variant="neutral">Cancelled</Badge>
                              ) : (
                                <Badge
                                  variant={
                                    inv.paymentStatus === 'PAID'
                                      ? 'green'
                                      : inv.paymentStatus === 'PARTLY PAID'
                                        ? 'amber'
                                        : 'red'
                                  }
                                >
                                  {inv.paymentStatus}
                                </Badge>
                              )}
                            </div>
                            <p className="text-slate-600">
                              {formatDateIST(inv.createdAt)} · Total {formatINR(inv.totalPaise)} ·
                              Paid {formatINR(inv.paidPaise)}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'font-semibold',
                              inv.balancePaise > 0 ? 'text-red-700' : 'text-slate-700',
                            )}
                          >
                            Due {formatINR(inv.balancePaise)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.payments.installmentsTitle')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 py-3 text-xs">
                  {patientInstallmentsQuery.isLoading ? (
                    <div className="h-16 animate-pulse rounded bg-slate-100" />
                  ) : (patientInstallmentsQuery.data?.installmentPlans ?? []).length === 0 ? (
                    <p className="text-slate-600">
                      {t('doctor.slideOver.payments.noInstallments')}
                    </p>
                  ) : (
                    (patientInstallmentsQuery.data?.installmentPlans ?? []).map((plan) => (
                      <div
                        key={plan.id}
                        className="space-y-1.5 rounded border border-slate-200 p-2.5"
                      >
                        <div className="flex items-center justify-between font-medium text-slate-900">
                          <span>
                            {plan.invoiceRef} ({plan.frequency})
                          </span>
                          <span>Down: {formatINR(plan.downPaymentPaise)}</span>
                        </div>
                        <ul className="space-y-1">
                          {plan.schedule.map((row) => {
                            const badgeVariant: Record<
                              InstallmentItemStatus,
                              'green' | 'blue' | 'amber' | 'red'
                            > = {
                              Paid: 'green',
                              Partial: 'blue',
                              Pending: 'amber',
                              Overdue: 'red',
                            };
                            return (
                              <li
                                key={row.id}
                                className="flex items-center justify-between border-t border-slate-100 pt-1 text-slate-700"
                              >
                                <span>
                                  #{row.sequence} · Due {formatDateIST(row.dueDateIST)}
                                </span>
                                <div className="flex items-center gap-2">
                                  <span>
                                    {formatINR(row.paidPaise)} / {formatINR(row.amountPaise)}
                                  </span>
                                  <Badge variant={badgeVariant[row.status]}>{row.status}</Badge>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.payments.receiptsTitle')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 py-3 text-xs">
                  {patientPaymentsQuery.isLoading ? (
                    <div className="h-16 animate-pulse rounded bg-slate-100" />
                  ) : (patientPaymentsQuery.data?.payments ?? []).length === 0 ? (
                    <p className="text-slate-600">{t('doctor.slideOver.payments.noReceipts')}</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {(patientPaymentsQuery.data?.payments ?? []).map((pay) => (
                        <li
                          key={pay.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 px-2.5 py-2"
                        >
                          <div>
                            <p className="font-mono font-semibold text-slate-900">
                              {pay.receiptNo} · {formatINR(pay.amountPaise)}
                            </p>
                            <p className="text-slate-600">
                              {formatDateTimeIST(pay.paidAt)} · {pay.mode}
                              {pay.isReversal ? ' (Reversal)' : ''}
                            </p>
                          </div>
                          <a
                            href={`/api/payments/${pay.id}/receipt`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <FileText className="h-3 w-3" />
                            <span>{t('doctor.slideOver.payments.viewReceipt')}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">
                    {t('doctor.slideOver.payments.treatmentPlansTitle')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 py-3 text-xs">
                  {(treatmentPlansQuery.data?.treatmentPlans ?? []).length === 0 ? (
                    <p className="text-slate-600">{t('patients.profile.noneYet')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {treatmentPlansQuery.data!.treatmentPlans.map((plan) => (
                        <li
                          key={plan.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2.5"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">{plan.title}</p>
                            {plan.description && (
                              <p className="text-slate-600">{plan.description}</p>
                            )}
                            <p className="text-slate-600">
                              {plan.doctorName} · {formatINR(plan.estimatedTotalPaise)}
                            </p>
                          </div>
                          {(isDoctor || isAdmin) && (
                            <select
                              aria-label={`Status for ${plan.title}`}
                              value={plan.status}
                              onChange={(e) =>
                                updatePlanStatusMutation.mutate({
                                  id: plan.id,
                                  status: e.target.value as TreatmentPlanStatus,
                                })
                              }
                              className="min-h-11 sm:h-8 rounded border border-slate-300 bg-white px-2 text-xs focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                            >
                              <option value="planned">planned</option>
                              <option value="active">active</option>
                              <option value="in_progress">in_progress</option>
                              <option value="completed">completed</option>
                              <option value="cancelled">cancelled</option>
                            </select>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {(isDoctor || isAdmin) && (
                    <form
                      className="space-y-2 border-t border-slate-100 pt-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!planTitle.trim()) return;
                        createPlanMutation.mutate();
                      }}
                    >
                      <p className="font-semibold text-slate-800">
                        {t('doctor.slideOver.payments.addPlan')}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <Input
                          placeholder={t('doctor.slideOver.payments.planTitle')}
                          value={planTitle}
                          onChange={(e) => setPlanTitle(e.target.value)}
                          className="h-8 text-xs sm:col-span-2"
                        />
                        <Input
                          type="number"
                          min={0}
                          step="1"
                          placeholder={t('doctor.slideOver.payments.planEstimate')}
                          value={planRupees}
                          onChange={(e) => setPlanRupees(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Input
                          placeholder={t('doctor.slideOver.payments.planDescription')}
                          value={planDesc}
                          onChange={(e) => setPlanDesc(e.target.value)}
                          className="h-8 text-xs"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          className="h-8 shrink-0 text-xs"
                          disabled={!planTitle.trim() || createPlanMutation.isPending}
                        >
                          {t('doctor.slideOver.payments.savePlan')}
                        </Button>
                      </div>
                    </form>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === 'today' && (
            <div className="space-y-4">
              {!visit ? (
                <Alert variant="info">{t('doctor.slideOver.today.noActiveVisitToday')}</Alert>
              ) : (
                <>
                  <VitalsEditorForm
                    key={`vitals-${visit.id}`}
                    visit={visit}
                    onSaved={(updatedVisit) => {
                      const queries = qc.getQueriesData<VisitQueueResponse>({
                        queryKey: ['visits', 'queue'],
                      });
                      for (const [queryKey] of queries) {
                        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
                        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
                          applyVisitUpdateToQueueData(old, updatedVisit, filterDoc),
                        );
                      }
                    }}
                  />

                  {visitNoteQuery.isLoading ? (
                    <div className="h-40 animate-pulse rounded-lg border border-slate-200 bg-slate-100" />
                  ) : (
                    <ClinicalNoteEditorForm
                      key={`note-${visit.id}`}
                      visit={visit}
                      existingNote={visitNoteQuery.data?.note ?? null}
                      isDoctor={isDoctor}
                    />
                  )}
                </>
              )}

              <PatientNextAppointmentsSection
                patientId={patientId}
                patientName={headerName}
                defaultDoctorId={visit?.doctorId ?? summary?.lastDoctor?.id}
                sourceVisitId={visit?.id}
                defaultReason={visitNoteQuery.data?.note?.diagnosis || visit?.chiefComplaint || ''}
                canSelectDoctor={isAdmin}
                compact={true}
              />

              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  {t('doctor.slideOver.today.attachmentsHeading')}
                </h4>
                <PatientAttachmentsPanel
                  patientId={patientId}
                  visitId={visit?.id}
                  attachments={attachments}
                />
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
