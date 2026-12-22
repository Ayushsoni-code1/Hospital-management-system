import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  Camera,
  Check,
  Edit3,
  Plus,
  ShieldAlert,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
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
import { applyVisitUpdateToQueueData } from '../../hooks/useVisitQueueSocket';
import { apiFetch } from '../../lib/api';
import { formatDateIST, formatDateTimeIST, formatINR } from '../../lib/format';
import type { DoctorSummary } from '../../types/auth';
import type {
  OtherMedicationItem,
  OtherTreatmentItem,
  PatientGender,
  PatientRecord,
  PatientSummary,
  PrescribedBy,
} from '../../types/patient';
import type { VisitQueueResponse, VisitRecord } from '../../types/visit';
import { PatientNextAppointmentsSection } from '../appointments/PatientNextAppointmentsSection';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MOBILE_REGEX = /^\+91\d{10}$/;

export function PatientProfilePanel({
  patient,
  summary,
}: {
  patient: PatientRecord;
  summary: PatientSummary;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Edit demographics state
  const [editingDetails, setEditingDetails] = useState(false);
  const [editName, setEditName] = useState(patient.name);
  const [editGender, setEditGender] = useState<PatientGender>(patient.gender);
  const [editMobile, setEditMobile] = useState(patient.mobile);
  const [editAltMobile, setEditAltMobile] = useState(patient.altMobile);
  const [editEmail, setEditEmail] = useState(patient.email);
  const [editBloodGroup, setEditBloodGroup] = useState(patient.bloodGroup);
  const [editAddressLine, setEditAddressLine] = useState(patient.address.line);
  const [editCity, setEditCity] = useState(patient.address.city);
  const [editPin, setEditPin] = useState(patient.address.pin);
  const [editEmName, setEditEmName] = useState(patient.emergencyContact.name);
  const [editEmRelation, setEditEmRelation] = useState(patient.emergencyContact.relation);
  const [editEmMobile, setEditEmMobile] = useState(patient.emergencyContact.mobile);
  const [editAllergies, setEditAllergies] = useState(patient.allergies.join(', '));
  const [editChronic, setEditChronic] = useState(patient.chronicConditions.join(', '));
  const [editReferredBy, setEditReferredBy] = useState(patient.referredBy);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // Add/Edit medication state
  const [newMedName, setNewMedName] = useState('');
  const [newMedDose, setNewMedDose] = useState('');
  const [newMedPrescribedBy, setNewMedPrescribedBy] = useState<PrescribedBy>('other_doctor');
  const [newMedSince, setNewMedSince] = useState('');
  const [editingMedId, setEditingMedId] = useState<string | null>(null);
  const [editMedDraft, setEditMedDraft] = useState<{
    name: string;
    dose: string;
    prescribedBy: PrescribedBy;
    since: string;
    active: boolean;
  }>({
    name: '',
    dose: '',
    prescribedBy: 'other_doctor',
    since: '',
    active: true,
  });

  // Add/Edit treatment state
  const [newTrDesc, setNewTrDesc] = useState('');
  const [newTrProvider, setNewTrProvider] = useState('');
  const [newTrPrescribedBy, setNewTrPrescribedBy] = useState<PrescribedBy>('other_doctor');
  const [newTrSince, setNewTrSince] = useState('');
  const [editingTrId, setEditingTrId] = useState<string | null>(null);
  const [editTrDraft, setEditTrDraft] = useState<{
    description: string;
    provider: string;
    prescribedBy: PrescribedBy;
    since: string;
    active: boolean;
  }>({
    description: '',
    provider: '',
    prescribedBy: 'other_doctor',
    since: '',
    active: true,
  });

  // Patient check-in state
  const [visitType, setVisitType] = useState<'follow-up' | 'new'>(
    summary.visitCount > 0 ? 'follow-up' : 'new',
  );
  const [checkInDoctorId, setCheckInDoctorId] = useState<string>(summary.lastDoctor?.id ?? '');
  const [checkInComplaint, setCheckInComplaint] = useState('');

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
  });
  const doctors = doctorsQuery.data?.doctors ?? [];
  const effectiveDoctorId =
    (checkInDoctorId && doctors.some((d) => d.id === checkInDoctorId)
      ? checkInDoctorId
      : summary.lastDoctor?.id && doctors.some((d) => d.id === summary.lastDoctor?.id)
        ? summary.lastDoctor.id
        : doctors[0]?.id) ?? '';

  const checkInMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ visit: VisitRecord }>('/api/visits', {
        method: 'POST',
        body: JSON.stringify({
          patientId: patient.id,
          doctorId: effectiveDoctorId,
          type: visitType,
          ...(checkInComplaint.trim() ? { chiefComplaint: checkInComplaint.trim() } : {}),
          status: 'Waiting',
        }),
      }),
    onSuccess: (data) => {
      setCheckInComplaint('');
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey] of queries) {
        const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
          applyVisitUpdateToQueueData(old, data.visit, filterDoc),
        );
      }
      void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
      invalidateDetail();
      toast.success(
        t('visits.checkedInSuccess', {
          name: patient.name,
          token: data.visit.token ?? '',
        }),
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const invalidateDetail = () => {
    void qc.invalidateQueries({ queryKey: ['patients', 'detail', patient.id] });
    void qc.invalidateQueries({ queryKey: ['patients', 'search'] });
  };

  const updateDetailsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ patient: PatientRecord }>(`/api/patients/${patient.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          gender: editGender,
          mobile: editMobile.trim(),
          altMobile: editAltMobile.trim(),
          email: editEmail.trim(),
          bloodGroup: editBloodGroup,
          address: {
            line: editAddressLine.trim(),
            city: editCity.trim(),
            pin: editPin.trim(),
          },
          emergencyContact: {
            name: editEmName.trim(),
            relation: editEmRelation.trim(),
            mobile: editEmMobile.trim(),
          },
          referredBy: editReferredBy.trim(),
          allergies: editAllergies
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          chronicConditions: editChronic
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      }),
    onSuccess: () => {
      setEditingDetails(false);
      setEditErrors({});
      invalidateDetail();
      toast.success(t('patients.profile.updatedSuccess'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const photoMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return apiFetch<{ photoUrl: string }>(`/api/patients/${patient.id}/photo`, {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: () => {
      invalidateDetail();
      toast.success(t('patients.profile.photoUpdated'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const otherTreatmentsMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ patient: PatientRecord }>(`/api/patients/${patient.id}/other-treatments`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (_data, variables) => {
      invalidateDetail();
      const action = String(variables.action ?? '');
      if (action.includes('medication')) {
        toast.success(t('patients.profile.medSaved'));
      } else {
        toast.success(t('patients.profile.treatmentSaved'));
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const startEditDetails = () => {
    setEditName(patient.name);
    setEditGender(patient.gender);
    setEditMobile(patient.mobile);
    setEditAltMobile(patient.altMobile);
    setEditEmail(patient.email);
    setEditBloodGroup(patient.bloodGroup);
    setEditAddressLine(patient.address.line);
    setEditCity(patient.address.city);
    setEditPin(patient.address.pin);
    setEditEmName(patient.emergencyContact.name);
    setEditEmRelation(patient.emergencyContact.relation);
    setEditEmMobile(patient.emergencyContact.mobile);
    setEditAllergies(patient.allergies.join(', '));
    setEditChronic(patient.chronicConditions.join(', '));
    setEditReferredBy(patient.referredBy);
    setEditErrors({});
    setEditingDetails(true);
  };

  const handleSaveDetails = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (editName.trim().length < 2) {
      errs.name = 'Full name must be at least 2 characters';
    }
    if (!MOBILE_REGEX.test(editMobile.trim())) {
      errs.mobile = 'Use +91 followed by 10 digits';
    }
    if (editAltMobile.trim() && !MOBILE_REGEX.test(editAltMobile.trim())) {
      errs.altMobile = 'Use +91 followed by 10 digits';
    }
    if (editEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editEmail.trim())) {
      errs.email = 'Enter a valid email address';
    }
    if (editPin.trim() && !/^\d{6}$/.test(editPin.trim())) {
      errs.pin = 'PIN must be 6 digits';
    }
    if (editEmMobile.trim() && !MOBILE_REGEX.test(editEmMobile.trim())) {
      errs.emMobile = 'Use +91 followed by 10 digits';
    }
    setEditErrors(errs);
    if (Object.keys(errs).length > 0) return;
    updateDetailsMutation.mutate();
  };

  const startEditMed = (med: OtherMedicationItem) => {
    setEditingMedId(med.id);
    setEditMedDraft({
      name: med.name,
      dose: med.dose,
      prescribedBy: med.prescribedBy,
      since: med.since,
      active: med.active,
    });
  };

  const startEditTr = (tr: OtherTreatmentItem) => {
    setEditingTrId(tr.id);
    setEditTrDraft({
      description: tr.description,
      provider: tr.provider,
      prescribedBy: tr.prescribedBy,
      since: tr.since,
      active: tr.active,
    });
  };

  return (
    <div className="space-y-4">
      {/* Red Allergy Banner */}
      {patient.allergies.length > 0 && (
        <Alert
          variant="error"
          role="alert"
          className="flex items-center gap-2.5 border-red-400 bg-red-600 font-semibold text-white"
        >
          <AlertOctagon className="h-5 w-5 shrink-0" />
          <span>
            {t('patients.profile.allergyBanner', { allergies: patient.allergies.join(', ') })}
          </span>
        </Alert>
      )}

      {/* Header & Demographics */}
      <Card>
        <CardContent className="pt-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              {patient.photoUrl ? (
                <img
                  src={patient.photoUrl}
                  alt={patient.name}
                  className="h-16 w-16 shrink-0 rounded-full border border-slate-200 object-cover"
                />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-teal-50 text-lg font-semibold text-teal-800">
                  {patient.name.slice(0, 2).toUpperCase()}
                </div>
              )}

              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold text-slate-900">{patient.name}</h2>
                  <Badge variant="neutral">{patient.uhid}</Badge>
                  <Badge variant={summary.statusBadge === 'RETURNING' ? 'blue' : 'green'}>
                    {t(`patients.badges.${summary.statusBadge}`)}
                  </Badge>
                  {patient.bloodGroup && <Badge variant="teal">{patient.bloodGroup}</Badge>}
                </div>

                <p className="text-sm text-slate-700">
                  {patient.displayAgeYears !== null ? `${patient.displayAgeYears} yrs` : 'Age —'} ·{' '}
                  {t(`patients.gender.${patient.gender}`)} · {patient.mobile}
                  {patient.altMobile ? ` / ${patient.altMobile}` : ''}
                </p>

                <p className="text-xs text-slate-600">
                  {t('patients.profile.consentMeta', {
                    staff: patient.consent.recordedBy,
                    date: formatDateTimeIST(patient.consent.givenAt),
                  })}
                  {patient.referredBy ? ` · Referred by ${patient.referredBy}` : ''}
                </p>

                {(patient.email ||
                  patient.address.line ||
                  patient.address.city ||
                  patient.address.pin ||
                  patient.emergencyContact.name ||
                  patient.idProof ||
                  patient.initialChiefComplaint) && (
                  <div className="space-y-0.5 pt-1 text-xs text-slate-600">
                    {patient.email && <p>Email: {patient.email}</p>}
                    {(patient.address.line || patient.address.city || patient.address.pin) && (
                      <p>
                        Address:{' '}
                        {[patient.address.line, patient.address.city, patient.address.pin]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                    )}
                    {(patient.emergencyContact.name || patient.emergencyContact.mobile) && (
                      <p>
                        Emergency:{' '}
                        {[
                          patient.emergencyContact.name,
                          patient.emergencyContact.relation
                            ? `(${patient.emergencyContact.relation})`
                            : '',
                          patient.emergencyContact.mobile,
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      </p>
                    )}
                    {patient.idProof && (
                      <p>
                        ID Proof: {t(`patients.idProofTypes.${patient.idProof.type}`)} · ****
                        {patient.idProof.last4}
                      </p>
                    )}
                    {patient.initialChiefComplaint && (
                      <p>Initial complaint: {patient.initialChiefComplaint}</p>
                    )}
                  </div>
                )}

                {patient.chronicConditions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs font-medium text-slate-600">Conditions:</span>
                    {patient.chronicConditions.map((cond) => (
                      <Badge key={cond} variant="amber">
                        {cond}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (!ALLOWED_PHOTO_MIMES.has(file.type)) {
                    toast.error('Allowed photo formats: JPG, PNG, WebP');
                    return;
                  }
                  if (file.size > MAX_PHOTO_BYTES) {
                    toast.error('Photo exceeds 10 MB limit');
                    return;
                  }
                  photoMutation.mutate(file);
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => photoInputRef.current?.click()}
                disabled={photoMutation.isPending}
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{t('patients.profile.uploadPhoto')}</span>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={startEditDetails}>
                <Edit3 className="h-3.5 w-3.5" />
                <span>{t('patients.profile.editDetails')}</span>
              </Button>
            </div>
          </div>

          {editingDetails && (
            <form
              onSubmit={handleSaveDetails}
              className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3"
              noValidate
            >
              <div className="space-y-1">
                <Label htmlFor="edit-pat-name">{t('patients.form.fullName')}</Label>
                <Input
                  id="edit-pat-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
                {editErrors.name && <p className="text-xs text-red-700">{editErrors.name}</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-gender">{t('patients.form.gender')}</Label>
                <select
                  id="edit-pat-gender"
                  value={editGender}
                  onChange={(e) => setEditGender(e.target.value as PatientGender)}
                  className="flex min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                >
                  <option value="male">{t('patients.gender.male')}</option>
                  <option value="female">{t('patients.gender.female')}</option>
                  <option value="other">{t('patients.gender.other')}</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-mobile">{t('patients.form.mobile')}</Label>
                <Input
                  id="edit-pat-mobile"
                  value={editMobile}
                  onChange={(e) => setEditMobile(e.target.value)}
                />
                {editErrors.mobile && <p className="text-xs text-red-700">{editErrors.mobile}</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-alt-mobile">{t('patients.form.altMobile')}</Label>
                <Input
                  id="edit-pat-alt-mobile"
                  value={editAltMobile}
                  onChange={(e) => setEditAltMobile(e.target.value)}
                />
                {editErrors.altMobile && (
                  <p className="text-xs text-red-700">{editErrors.altMobile}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-email">{t('patients.form.email')}</Label>
                <Input
                  id="edit-pat-email"
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                />
                {editErrors.email && <p className="text-xs text-red-700">{editErrors.email}</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-blood">{t('patients.form.bloodGroup')}</Label>
                <select
                  id="edit-pat-blood"
                  value={editBloodGroup}
                  onChange={(e) => setEditBloodGroup(e.target.value)}
                  className="flex min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                >
                  <option value="">—</option>
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="edit-pat-address">{t('patients.form.addressLine')}</Label>
                <Input
                  id="edit-pat-address"
                  value={editAddressLine}
                  onChange={(e) => setEditAddressLine(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="edit-pat-city">{t('patients.form.city')}</Label>
                  <Input
                    id="edit-pat-city"
                    value={editCity}
                    onChange={(e) => setEditCity(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-pat-pin">{t('patients.form.pin')}</Label>
                  <Input
                    id="edit-pat-pin"
                    maxLength={6}
                    value={editPin}
                    onChange={(e) => setEditPin(e.target.value)}
                  />
                  {editErrors.pin && <p className="text-xs text-red-700">{editErrors.pin}</p>}
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-em-name">{t('patients.form.emergencyName')}</Label>
                <Input
                  id="edit-pat-em-name"
                  value={editEmName}
                  onChange={(e) => setEditEmName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-em-rel">{t('patients.form.emergencyRelation')}</Label>
                <Input
                  id="edit-pat-em-rel"
                  value={editEmRelation}
                  onChange={(e) => setEditEmRelation(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-em-mob">{t('patients.form.emergencyMobile')}</Label>
                <Input
                  id="edit-pat-em-mob"
                  value={editEmMobile}
                  onChange={(e) => setEditEmMobile(e.target.value)}
                />
                {editErrors.emMobile && (
                  <p className="text-xs text-red-700">{editErrors.emMobile}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-allergies">{t('patients.form.allergies')}</Label>
                <Input
                  id="edit-pat-allergies"
                  value={editAllergies}
                  onChange={(e) => setEditAllergies(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-chronic">{t('patients.form.chronicConditions')}</Label>
                <Input
                  id="edit-pat-chronic"
                  value={editChronic}
                  onChange={(e) => setEditChronic(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-pat-ref">{t('patients.form.referredBy')}</Label>
                <Input
                  id="edit-pat-ref"
                  value={editReferredBy}
                  onChange={(e) => setEditReferredBy(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 sm:col-span-3">
                <Button type="button" variant="ghost" onClick={() => setEditingDetails(false)}>
                  {t('patients.profile.cancelEdit')}
                </Button>
                <Button type="submit" disabled={updateDetailsMutation.isPending}>
                  {t('patients.profile.saveChanges')}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Summary metrics */}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-600">{t('patients.profile.visitCount')}</p>
          <p className="mt-1 text-lg font-semibold text-slate-900">{summary.visitCount}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-600">{t('patients.profile.firstVisit')}</p>
          <p className="mt-1 text-sm font-medium text-slate-900">
            {summary.firstVisitDate ? formatDateIST(summary.firstVisitDate) : '—'}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-600">{t('patients.profile.lastVisit')}</p>
          <p className="mt-1 text-sm font-medium text-slate-900">
            {summary.lastVisitDate ? formatDateIST(summary.lastVisitDate) : '—'}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-600">{t('patients.profile.lastDoctor')}</p>
          <p className="mt-1 truncate text-sm font-medium text-slate-900">
            {summary.lastDoctor?.name ?? '—'}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-600">{t('patients.profile.activePlans')}</p>
          <p className="mt-1 text-lg font-semibold text-slate-900">
            {summary.activeTreatmentPlans.length}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-600">{t('patients.profile.outstandingBalance')}</p>
          <p
            className={`mt-1 text-lg font-semibold ${
              summary.outstandingBalancePaise > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {formatINR(summary.outstandingBalancePaise)}
          </p>
        </div>
      </div>

      {/* Patient check-in quick card */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-3">
            <Stethoscope className="h-4 w-4 text-teal-700" />
            <div>
              <p className="text-sm font-medium text-slate-900">
                {t('patients.profile.checkInCardTitle')}
              </p>
              <p className="text-xs text-slate-600">
                {summary.lastDoctor
                  ? t('patients.profile.checkInPreselectedDoctor', {
                      doctor: summary.lastDoctor.name,
                    })
                  : t('patients.profile.checkInSelectDoctorHint')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t('visits.selectDoctor')}
              value={effectiveDoctorId}
              onChange={(e) => setCheckInDoctorId(e.target.value)}
              className="min-h-11 sm:h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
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
              aria-label="Visit type"
              value={visitType}
              onChange={(e) => setVisitType(e.target.value as 'follow-up' | 'new')}
              className="min-h-11 sm:h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
            >
              <option value="follow-up">{t('patients.profile.checkInFollowUp')}</option>
              <option value="new">{t('patients.profile.checkInNewComplaint')}</option>
            </select>
            <Input
              aria-label={t('visits.complaintPlaceholder')}
              placeholder={t('visits.complaintPlaceholder')}
              value={checkInComplaint}
              onChange={(e) => setCheckInComplaint(e.target.value)}
              className="h-9 w-48 text-sm"
            />
            <Button
              size="sm"
              variant="primary"
              disabled={!effectiveDoctorId || checkInMutation.isPending}
              onClick={() => checkInMutation.mutate()}
            >
              {checkInMutation.isPending
                ? t('patients.profile.checkingIn')
                : t('patients.profile.checkInButton')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <PatientNextAppointmentsSection
        patientId={patient.id}
        patientName={patient.name}
        defaultDoctorId={summary.lastDoctor?.id}
        defaultReason={patient.initialChiefComplaint}
        canSelectDoctor={true}
        compact={true}
      />

      {/* Active treatment plans */}
      {summary.activeTreatmentPlans.length > 0 && (
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-base">{t('patients.profile.activePlans')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 py-3">
            {summary.activeTreatmentPlans.map((plan) => (
              <div
                key={plan.id}
                className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 text-sm"
              >
                <div>
                  <span className="font-medium text-slate-900">{plan.title}</span>
                  {plan.doctorName && (
                    <span className="ml-2 text-xs text-slate-600">· {plan.doctorName}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="teal">{plan.status}</Badge>
                  <span className="font-medium text-slate-800">
                    {formatINR(plan.estimatedTotalPaise)}
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Other Medications (Current & Elsewhere) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('patients.profile.otherMedicationsTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            {patient.otherMedications.length === 0 ? (
              <p className="text-sm text-slate-600">{t('patients.profile.noneYet')}</p>
            ) : (
              patient.otherMedications.map((med) =>
                editingMedId === med.id ? (
                  <div
                    key={med.id}
                    className="grid gap-2 rounded-md border border-teal-200 bg-teal-50/40 p-2.5 sm:grid-cols-5"
                  >
                    <Input
                      value={editMedDraft.name}
                      onChange={(e) => setEditMedDraft((d) => ({ ...d, name: e.target.value }))}
                      placeholder={t('patients.profile.medName')}
                    />
                    <Input
                      value={editMedDraft.dose}
                      onChange={(e) => setEditMedDraft((d) => ({ ...d, dose: e.target.value }))}
                      placeholder={t('patients.profile.medDose')}
                    />
                    <select
                      value={editMedDraft.prescribedBy}
                      onChange={(e) =>
                        setEditMedDraft((d) => ({
                          ...d,
                          prescribedBy: e.target.value as PrescribedBy,
                        }))
                      }
                      className="min-h-11 sm:h-10 rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                    >
                      <option value="this_clinic">{t('patients.prescribedBy.this_clinic')}</option>
                      <option value="other_doctor">
                        {t('patients.prescribedBy.other_doctor')}
                      </option>
                      <option value="self">{t('patients.prescribedBy.self')}</option>
                    </select>
                    <Input
                      value={editMedDraft.since}
                      onChange={(e) => setEditMedDraft((d) => ({ ...d, since: e.target.value }))}
                      placeholder={t('patients.profile.sinceLabel')}
                    />
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={!editMedDraft.name.trim() || otherTreatmentsMutation.isPending}
                        onClick={() => {
                          otherTreatmentsMutation.mutate(
                            {
                              action: 'update_medication',
                              itemId: med.id,
                              item: {
                                name: editMedDraft.name.trim(),
                                dose: editMedDraft.dose.trim(),
                                prescribedBy: editMedDraft.prescribedBy,
                                since: editMedDraft.since.trim(),
                                active: editMedDraft.active,
                              },
                            },
                            { onSuccess: () => setEditingMedId(null) },
                          );
                        }}
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{t('patients.profile.save')}</span>
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditingMedId(null)}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div
                    key={med.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900">{med.name}</span>
                        {med.dose && <span className="text-slate-600">· {med.dose}</span>}
                        <Badge variant={med.active ? 'green' : 'neutral'}>
                          {med.active
                            ? t('patients.profile.statusActive')
                            : t('patients.profile.statusStopped')}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-600">
                        {t(`patients.prescribedBy.${med.prescribedBy}`)}
                        {med.since ? ` · Since ${med.since}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => startEditMed(med)}>
                        {t('patients.profile.edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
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
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${t('patients.profile.remove')} ${med.name}`}
                        disabled={otherTreatmentsMutation.isPending}
                        onClick={() =>
                          otherTreatmentsMutation.mutate({
                            action: 'remove_medication',
                            itemId: med.id,
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-700" />
                      </Button>
                    </div>
                  </div>
                ),
              )
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newMedName.trim()) return;
              otherTreatmentsMutation.mutate(
                {
                  action: 'add_medication',
                  item: {
                    name: newMedName.trim(),
                    ...(newMedDose.trim() ? { dose: newMedDose.trim() } : {}),
                    prescribedBy: newMedPrescribedBy,
                    ...(newMedSince.trim() ? { since: newMedSince.trim() } : {}),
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
            className="grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-5"
          >
            <Input
              aria-label={t('patients.profile.medName')}
              placeholder={t('patients.profile.medName')}
              value={newMedName}
              onChange={(e) => setNewMedName(e.target.value)}
            />
            <Input
              aria-label={t('patients.profile.medDose')}
              placeholder={t('patients.profile.medDose')}
              value={newMedDose}
              onChange={(e) => setNewMedDose(e.target.value)}
            />
            <select
              aria-label={t('patients.profile.prescribedByLabel')}
              value={newMedPrescribedBy}
              onChange={(e) => setNewMedPrescribedBy(e.target.value as PrescribedBy)}
              className="min-h-11 sm:h-10 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
            >
              <option value="other_doctor">{t('patients.prescribedBy.other_doctor')}</option>
              <option value="this_clinic">{t('patients.prescribedBy.this_clinic')}</option>
              <option value="self">{t('patients.prescribedBy.self')}</option>
            </select>
            <Input
              aria-label={t('patients.profile.sinceLabel')}
              placeholder={t('patients.profile.sinceLabel')}
              value={newMedSince}
              onChange={(e) => setNewMedSince(e.target.value)}
            />
            <Button
              type="submit"
              disabled={!newMedName.trim() || otherTreatmentsMutation.isPending}
            >
              <Plus className="h-4 w-4" />
              <span>{t('patients.profile.addMedButton')}</span>
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Other Treatments */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('patients.profile.otherTreatmentsTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            {patient.otherTreatments.length === 0 ? (
              <p className="text-sm text-slate-600">{t('patients.profile.noneYet')}</p>
            ) : (
              patient.otherTreatments.map((tr) =>
                editingTrId === tr.id ? (
                  <div
                    key={tr.id}
                    className="grid gap-2 rounded-md border border-teal-200 bg-teal-50/40 p-2.5 sm:grid-cols-5"
                  >
                    <Input
                      value={editTrDraft.description}
                      onChange={(e) =>
                        setEditTrDraft((d) => ({ ...d, description: e.target.value }))
                      }
                      placeholder={t('patients.profile.treatmentDesc')}
                    />
                    <Input
                      value={editTrDraft.provider}
                      onChange={(e) => setEditTrDraft((d) => ({ ...d, provider: e.target.value }))}
                      placeholder={t('patients.profile.treatmentProvider')}
                    />
                    <select
                      value={editTrDraft.prescribedBy}
                      onChange={(e) =>
                        setEditTrDraft((d) => ({
                          ...d,
                          prescribedBy: e.target.value as PrescribedBy,
                        }))
                      }
                      className="min-h-11 sm:h-10 rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                    >
                      <option value="other_doctor">
                        {t('patients.prescribedBy.other_doctor')}
                      </option>
                      <option value="this_clinic">{t('patients.prescribedBy.this_clinic')}</option>
                      <option value="self">{t('patients.prescribedBy.self')}</option>
                    </select>
                    <Input
                      value={editTrDraft.since}
                      onChange={(e) => setEditTrDraft((d) => ({ ...d, since: e.target.value }))}
                      placeholder={t('patients.profile.sinceLabel')}
                    />
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={
                          !editTrDraft.description.trim() || otherTreatmentsMutation.isPending
                        }
                        onClick={() => {
                          otherTreatmentsMutation.mutate(
                            {
                              action: 'update_treatment',
                              itemId: tr.id,
                              item: {
                                description: editTrDraft.description.trim(),
                                provider: editTrDraft.provider.trim(),
                                prescribedBy: editTrDraft.prescribedBy,
                                since: editTrDraft.since.trim(),
                                active: editTrDraft.active,
                              },
                            },
                            { onSuccess: () => setEditingTrId(null) },
                          );
                        }}
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{t('patients.profile.save')}</span>
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditingTrId(null)}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div
                    key={tr.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900">{tr.description}</span>
                        {tr.provider && <span className="text-slate-600">· {tr.provider}</span>}
                        <Badge variant={tr.active ? 'green' : 'neutral'}>
                          {tr.active
                            ? t('patients.profile.statusActive')
                            : t('patients.profile.statusStopped')}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-600">
                        {t(`patients.prescribedBy.${tr.prescribedBy}`)}
                        {tr.since ? ` · Since ${tr.since}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => startEditTr(tr)}>
                        {t('patients.profile.edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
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
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${t('patients.profile.remove')} ${tr.description}`}
                        disabled={otherTreatmentsMutation.isPending}
                        onClick={() =>
                          otherTreatmentsMutation.mutate({
                            action: 'remove_treatment',
                            itemId: tr.id,
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-700" />
                      </Button>
                    </div>
                  </div>
                ),
              )
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTrDesc.trim()) return;
              otherTreatmentsMutation.mutate(
                {
                  action: 'add_treatment',
                  item: {
                    description: newTrDesc.trim(),
                    ...(newTrProvider.trim() ? { provider: newTrProvider.trim() } : {}),
                    prescribedBy: newTrPrescribedBy,
                    ...(newTrSince.trim() ? { since: newTrSince.trim() } : {}),
                    active: true,
                  },
                },
                {
                  onSuccess: () => {
                    setNewTrDesc('');
                    setNewTrProvider('');
                    setNewTrSince('');
                  },
                },
              );
            }}
            className="grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-5"
          >
            <Input
              aria-label={t('patients.profile.treatmentDesc')}
              placeholder={t('patients.profile.treatmentDesc')}
              value={newTrDesc}
              onChange={(e) => setNewTrDesc(e.target.value)}
            />
            <Input
              aria-label={t('patients.profile.treatmentProvider')}
              placeholder={t('patients.profile.treatmentProvider')}
              value={newTrProvider}
              onChange={(e) => setNewTrProvider(e.target.value)}
            />
            <select
              aria-label={t('patients.profile.prescribedByLabel')}
              value={newTrPrescribedBy}
              onChange={(e) => setNewTrPrescribedBy(e.target.value as PrescribedBy)}
              className="min-h-11 sm:h-10 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
            >
              <option value="other_doctor">{t('patients.prescribedBy.other_doctor')}</option>
              <option value="this_clinic">{t('patients.prescribedBy.this_clinic')}</option>
              <option value="self">{t('patients.prescribedBy.self')}</option>
            </select>
            <Input
              aria-label={t('patients.profile.sinceLabel')}
              placeholder={t('patients.profile.sinceLabel')}
              value={newTrSince}
              onChange={(e) => setNewTrSince(e.target.value)}
            />
            <Button type="submit" disabled={!newTrDesc.trim() || otherTreatmentsMutation.isPending}>
              <Plus className="h-4 w-4" />
              <span>{t('patients.profile.addTreatmentButton')}</span>
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Visit & Treatment Summary Timeline */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">{t('patients.profile.historyTitle')}</CardTitle>
              <CardDescription className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-slate-400" />
                <span>{t('patients.profile.historyPrivacyNote')}</span>
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {summary.historyTimeline.length === 0 ? (
            <p className="text-sm text-slate-600">{t('patients.profile.historyEmpty')}</p>
          ) : (
            <div className="space-y-3">
              {summary.historyTimeline.map((entry) => (
                <div
                  key={entry.visitId}
                  className="rounded-md border border-slate-200 bg-slate-50/40 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {formatDateIST(entry.date)} · {entry.doctorName}
                    </span>
                    <Badge variant="neutral">{entry.type}</Badge>
                  </div>
                  {entry.chiefComplaint && (
                    <p className="mt-1 text-xs text-slate-600">Complaint: {entry.chiefComplaint}</p>
                  )}
                  {(entry.diagnosis || entry.treatmentDone) && (
                    <p className="mt-1 text-slate-800">
                      {[entry.diagnosis, entry.treatmentDone].filter(Boolean).join(' — ')}
                    </p>
                  )}
                  {entry.medicines.length > 0 && (
                    <p className="mt-1 text-xs text-slate-700">
                      Medicines: {entry.medicines.join(', ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
