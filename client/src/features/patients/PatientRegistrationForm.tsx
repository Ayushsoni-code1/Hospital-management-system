import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RotateCcw, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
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
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { applyVisitUpdateToQueueData } from '../../hooks/useVisitQueueSocket';
import { ApiError, apiFetch } from '../../lib/api';
import type { DoctorSummary } from '../../types/auth';
import type { DuplicateMatch, PatientRecord, PrescribedBy } from '../../types/patient';
import type { VisitQueueResponse, VisitRecord } from '../../types/visit';

const DRAFT_STORAGE_KEY = 'clinic_patient_reg_draft_v1';
const MOBILE_REGEX = /^\+91\d{10}$/;

const registrationSchema = z
  .object({
    name: z.string().trim().min(2, 'Full name is required').max(160),
    gender: z.enum(['male', 'female', 'other']),
    dob: z.string().trim().optional(),
    ageYears: z.string().trim().optional(),
    mobile: z.string().trim().regex(MOBILE_REGEX, 'Use +91 followed by 10 digits'),
    altMobile: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || MOBILE_REGEX.test(v), 'Use +91 followed by 10 digits'),
    email: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || z.string().email().safeParse(v).success, 'Enter a valid email address'),
    addressLine: z.string().trim().max(240).optional(),
    city: z.string().trim().max(80).optional(),
    pin: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || /^\d{6}$/.test(v), 'PIN must be 6 digits'),
    bloodGroup: z.string().optional(),
    referredBy: z.string().trim().max(160).optional(),
    emergencyName: z.string().trim().max(120).optional(),
    emergencyRelation: z.string().trim().max(60).optional(),
    emergencyMobile: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || MOBILE_REGEX.test(v), 'Use +91 followed by 10 digits'),
    idProofType: z.string().optional(),
    idProofLast4: z
      .string()
      .trim()
      .optional()
      .refine(
        (v) => !v || /^[A-Za-z0-9]{4}$/.test(v),
        'Enter only the last 4 digits/characters (never the full ID)',
      ),
    allergiesText: z.string().trim().max(500).optional(),
    chronicConditionsText: z.string().trim().max(500).optional(),
    initialChiefComplaint: z.string().trim().max(400).optional(),
    consentGiven: z.boolean().refine((v) => v === true, {
      message: 'Patient consent is required before registration',
    }),
  })
  .superRefine((data, ctx) => {
    const hasDob = Boolean(data.dob);
    const hasAge = Boolean(data.ageYears);
    if (!hasDob && !hasAge) {
      ctx.addIssue({
        code: 'custom',
        path: ['dob'],
        message: 'Provide either Date of Birth or Age in years',
      });
    }
    if (data.dob) {
      const parsed = new Date(data.dob);
      const todayIST = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      if (Number.isNaN(parsed.getTime()) || data.dob > todayIST) {
        ctx.addIssue({
          code: 'custom',
          path: ['dob'],
          message: 'Date of birth must be a valid past date',
        });
      }
    }
    if (data.ageYears) {
      const num = Number(data.ageYears);
      if (!Number.isInteger(num) || num < 0 || num > 130) {
        ctx.addIssue({
          code: 'custom',
          path: ['ageYears'],
          message: 'Age must be a whole number between 0 and 130',
        });
      }
    }
    if (data.idProofLast4 && !data.idProofType) {
      ctx.addIssue({
        code: 'custom',
        path: ['idProofType'],
        message: 'Select ID proof type',
      });
    }
    if (data.idProofType && !data.idProofLast4) {
      ctx.addIssue({
        code: 'custom',
        path: ['idProofLast4'],
        message: 'Enter last 4 digits/characters for selected ID proof',
      });
    }
  });

type RegistrationFormValues = z.infer<typeof registrationSchema>;

interface MedicationDraftRow {
  name: string;
  dose: string;
  prescribedBy: PrescribedBy;
  since: string;
}

const EMPTY_DEFAULTS: RegistrationFormValues = {
  name: '',
  gender: 'male',
  dob: '',
  ageYears: '',
  mobile: '+91',
  altMobile: '',
  email: '',
  addressLine: '',
  city: '',
  pin: '',
  bloodGroup: '',
  referredBy: '',
  emergencyName: '',
  emergencyRelation: '',
  emergencyMobile: '',
  idProofType: '',
  idProofLast4: '',
  allergiesText: '',
  chronicConditionsText: '',
  initialChiefComplaint: '',
  consentGiven: false,
};

function loadSavedDraft(): {
  values: RegistrationFormValues;
  medRows: MedicationDraftRow[];
  hadDraft: boolean;
} {
  if (typeof window === 'undefined') {
    return { values: EMPTY_DEFAULTS, medRows: [], hadDraft: false };
  }
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return { values: EMPTY_DEFAULTS, medRows: [], hadDraft: false };
    const parsed = JSON.parse(raw) as Partial<RegistrationFormValues> & {
      medRows?: MedicationDraftRow[];
    };
    const { medRows: savedMedRows, ...fieldValues } = parsed;
    const merged = { ...EMPTY_DEFAULTS, ...fieldValues, consentGiven: false };
    const validMedRows = Array.isArray(savedMedRows) ? savedMedRows : [];
    const hasContent = Boolean(
      merged.name ||
      (merged.mobile && merged.mobile !== '+91') ||
      merged.dob ||
      merged.ageYears ||
      merged.initialChiefComplaint ||
      validMedRows.length > 0,
    );
    return { values: merged, medRows: validMedRows, hadDraft: hasContent };
  } catch {
    return { values: EMPTY_DEFAULTS, medRows: [], hadDraft: false };
  }
}

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function PatientRegistrationForm({
  onRegistered,
  onOpenExisting,
  focusTrigger,
}: {
  onRegistered: (patient: PatientRecord) => void;
  onOpenExisting: (patientId: string) => void;
  focusTrigger?: number;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const initialDraft = useMemo(() => loadSavedDraft(), []);
  const [draftRestored, setDraftRestored] = useState(initialDraft.hadDraft);
  const [submitDupState, setSubmitDupState] = useState<{
    key: string;
    matches: DuplicateMatch[];
  } | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [medRows, setMedRows] = useState<MedicationDraftRow[]>(initialDraft.medRows);
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const doctorsQuery = useQuery({
    queryKey: ['users', 'doctors'],
    queryFn: () => apiFetch<{ doctors: DoctorSummary[] }>('/api/users/doctors'),
  });
  const doctors = doctorsQuery.data?.doctors ?? [];
  const effectiveDoctorId = selectedDoctorId || doctors[0]?.id || '';

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm<RegistrationFormValues>({
    resolver: zodResolver(registrationSchema),
    defaultValues: initialDraft.values,
  });

  const nameRegister = register('name');
  const watchedAll = useWatch({ control });

  useEffect(() => {
    if (focusTrigger && focusTrigger > 0) {
      nameInputRef.current?.focus();
    }
  }, [focusTrigger]);

  // Autosave draft to localStorage
  const draftPayloadJson = useMemo(
    () => JSON.stringify({ ...watchedAll, medRows }),
    [watchedAll, medRows],
  );
  useEffect(() => {
    const hasContent = Boolean(
      watchedAll.name ||
      (watchedAll.mobile && watchedAll.mobile !== '+91') ||
      watchedAll.dob ||
      watchedAll.ageYears ||
      watchedAll.initialChiefComplaint ||
      watchedAll.allergiesText ||
      medRows.length > 0,
    );
    try {
      if (hasContent) {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, draftPayloadJson);
      } else {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [watchedAll, medRows, draftPayloadJson]);

  const watchedName = watchedAll.name ?? '';
  const watchedMobile = watchedAll.mobile ?? '';
  const watchedDob = watchedAll.dob ?? '';
  const currentDupKey = `${watchedName.trim()}|${watchedMobile.trim()}|${watchedDob.trim()}`;
  const debouncedName = useDebouncedValue(watchedName.trim(), 250);
  const debouncedMobile = useDebouncedValue(watchedMobile.trim(), 250);
  const debouncedDob = useDebouncedValue(watchedDob.trim(), 250);

  const canCheckDuplicates = MOBILE_REGEX.test(debouncedMobile) && debouncedName.length >= 2;

  const dupQuery = useQuery({
    queryKey: ['patients', 'duplicate-check', debouncedMobile, debouncedName, debouncedDob],
    queryFn: () =>
      apiFetch<{ matches: DuplicateMatch[] }>('/api/patients/check-duplicates', {
        method: 'POST',
        body: JSON.stringify({
          mobile: debouncedMobile,
          name: debouncedName,
          ...(debouncedDob ? { dob: debouncedDob } : {}),
        }),
      }),
    enabled: canCheckDuplicates,
  });

  const activeSubmitDups =
    submitDupState && submitDupState.key === currentDupKey ? submitDupState.matches : null;
  const duplicateMatches =
    activeSubmitDups ?? (canCheckDuplicates ? (dupQuery.data?.matches ?? []) : []);

  const createMutation = useMutation({
    mutationFn: async (input: {
      values: RegistrationFormValues;
      confirmDuplicate: boolean;
      checkInAfterCreate: boolean;
    }) => {
      const { values, confirmDuplicate, checkInAfterCreate } = input;
      const allergies = (values.allergiesText ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const chronicConditions = (values.chronicConditionsText ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const address =
        values.addressLine || values.city || values.pin
          ? {
              ...(values.addressLine ? { line: values.addressLine } : {}),
              ...(values.city ? { city: values.city } : {}),
              ...(values.pin ? { pin: values.pin } : {}),
            }
          : undefined;

      const emergencyContact =
        values.emergencyName || values.emergencyRelation || values.emergencyMobile
          ? {
              ...(values.emergencyName ? { name: values.emergencyName } : {}),
              ...(values.emergencyRelation ? { relation: values.emergencyRelation } : {}),
              ...(values.emergencyMobile ? { mobile: values.emergencyMobile } : {}),
            }
          : undefined;

      const idProof =
        values.idProofType && values.idProofLast4
          ? { type: values.idProofType, last4: values.idProofLast4 }
          : undefined;

      const otherMedications = medRows
        .filter((m) => m.name.trim().length > 0)
        .map((m) => ({
          name: m.name.trim(),
          ...(m.dose.trim() ? { dose: m.dose.trim() } : {}),
          prescribedBy: m.prescribedBy,
          ...(m.since.trim() ? { since: m.since.trim() } : {}),
          active: true,
        }));

      const res = await apiFetch<{ patient: PatientRecord }>('/api/patients', {
        method: 'POST',
        body: JSON.stringify({
          name: values.name,
          gender: values.gender,
          ...(values.dob ? { dob: values.dob } : {}),
          ...(values.ageYears ? { ageYears: Number(values.ageYears) } : {}),
          mobile: values.mobile,
          ...(values.altMobile ? { altMobile: values.altMobile } : {}),
          ...(values.email ? { email: values.email } : {}),
          ...(address ? { address } : {}),
          ...(values.bloodGroup ? { bloodGroup: values.bloodGroup } : {}),
          ...(emergencyContact ? { emergencyContact } : {}),
          ...(values.referredBy ? { referredBy: values.referredBy } : {}),
          ...(idProof ? { idProof } : {}),
          allergies,
          chronicConditions,
          otherMedications,
          ...(values.initialChiefComplaint
            ? { initialChiefComplaint: values.initialChiefComplaint }
            : {}),
          consentGiven: true,
          confirmDuplicate,
        }),
      });

      let registeredPatient = res.patient;
      let photoWarning: string | null = null;
      if (photoFile) {
        try {
          const formData = new FormData();
          formData.append('file', photoFile);
          const photoRes = await apiFetch<{ patient: PatientRecord }>(
            `/api/patients/${registeredPatient.id}/photo`,
            {
              method: 'POST',
              body: formData,
            },
          );
          registeredPatient = photoRes.patient;
        } catch (photoErr) {
          photoWarning =
            photoErr instanceof Error ? photoErr.message : 'Photo upload failed; retry on profile';
        }
      }

      let checkedInVisit: VisitRecord | null = null;
      let checkInWarning: string | null = null;
      if (checkInAfterCreate && effectiveDoctorId) {
        try {
          const visitRes = await apiFetch<{ visit: VisitRecord }>('/api/visits', {
            method: 'POST',
            body: JSON.stringify({
              patientId: registeredPatient.id,
              doctorId: effectiveDoctorId,
              type: 'new',
              ...(values.initialChiefComplaint?.trim()
                ? { chiefComplaint: values.initialChiefComplaint.trim() }
                : {}),
              status: 'Waiting',
            }),
          });
          checkedInVisit = visitRes.visit;
        } catch (visitErr) {
          checkInWarning =
            visitErr instanceof Error
              ? visitErr.message
              : 'Patient saved, but check-in failed; retry from profile';
        }
      }

      return { patient: registeredPatient, photoWarning, checkedInVisit, checkInWarning };
    },
    onSuccess: ({ patient, photoWarning, checkedInVisit, checkInWarning }) => {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      setDraftRestored(false);
      setSubmitDupState(null);
      setPhotoFile(null);
      setPhotoError(null);
      if (photoInputRef.current) {
        photoInputRef.current.value = '';
      }
      setMedRows([]);
      reset(EMPTY_DEFAULTS);
      void qc.invalidateQueries({ queryKey: ['patients'] });
      if (checkedInVisit) {
        const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
        for (const [queryKey] of queries) {
          const filterDoc = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
          qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
            applyVisitUpdateToQueueData(old, checkedInVisit, filterDoc),
          );
        }
        void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
        toast.success(
          t('patients.form.registeredAndCheckedIn', {
            uhid: patient.uhid,
            token: checkedInVisit.token ?? '',
          }),
        );
      } else {
        toast.success(t('patients.form.registeredSuccess', { uhid: patient.uhid }));
      }
      if (photoWarning) {
        toast.error(photoWarning);
      }
      if (checkInWarning) {
        toast.error(checkInWarning);
      }
      onRegistered(patient);
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.code === 'POTENTIAL_DUPLICATE') {
        const details = err.details as { matches?: DuplicateMatch[] } | undefined;
        if (details?.matches) {
          setSubmitDupState({ key: currentDupKey, matches: details.matches });
        }
        toast.warning(t('patients.form.duplicateTitle'));
        return;
      }
      toast.error(err instanceof Error ? err.message : 'Failed to register patient');
    },
  });

  const handleClearDraft = () => {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    setDraftRestored(false);
    setSubmitDupState(null);
    setPhotoFile(null);
    setPhotoError(null);
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
    setMedRows([]);
    reset(EMPTY_DEFAULTS);
  };

  const handlePhotoChange = (file: File | null) => {
    if (!file) {
      setPhotoFile(null);
      setPhotoError(null);
      return;
    }
    if (!ALLOWED_PHOTO_MIMES.has(file.type)) {
      setPhotoFile(null);
      setPhotoError('Allowed photo formats: JPG, PNG, WebP');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotoFile(null);
      setPhotoError('Photo exceeds 10 MB limit');
      return;
    }
    setPhotoError(null);
    setPhotoFile(file);
  };

  const addMedRow = () => {
    setMedRows((prev) => [
      ...prev,
      { name: '', dose: '', prescribedBy: 'other_doctor', since: '' },
    ]);
  };

  const submitForm = (confirmDuplicate: boolean, checkInAfterCreate = false) =>
    handleSubmit((values) => {
      createMutation.mutate({ values, confirmDuplicate, checkInAfterCreate });
    });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-teal-700" />
            <span>{t('patients.form.title')}</span>
          </CardTitle>
          <CardDescription>{t('patients.form.subtitle')}</CardDescription>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={handleClearDraft}>
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{t('patients.form.clearDraft')}</span>
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {draftRestored && <Alert variant="info">{t('patients.form.draftRestored')}</Alert>}

        {duplicateMatches.length > 0 && (
          <Alert variant="warning" role="alert" className="space-y-2">
            <div className="flex items-start gap-2 font-semibold">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('patients.form.duplicateTitle')}</span>
            </div>
            <p className="text-xs">{t('patients.form.duplicateBody')}</p>
            <div className="space-y-1.5">
              {duplicateMatches.map((match) => (
                <div
                  key={match.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-white px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{match.name}</span>{' '}
                    <Badge variant="neutral">{match.uhid}</Badge>{' '}
                    <span className="text-slate-600">{match.mobile}</span>
                    {match.displayAgeYears !== null && (
                      <span className="text-slate-600"> · {match.displayAgeYears}y</span>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenExisting(match.id)}
                  >
                    {t('patients.form.openExisting')}
                  </Button>
                </div>
              ))}
            </div>
          </Alert>
        )}

        <form onSubmit={submitForm(false)} className="space-y-5" noValidate>
          {/* Core required fields */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
              <Label htmlFor="reg-name">{t('patients.form.fullName')}</Label>
              <Input
                id="reg-name"
                {...nameRegister}
                ref={(el) => {
                  nameRegister.ref(el);
                  nameInputRef.current = el;
                }}
                placeholder="Ramesh Sharma"
              />
              {errors.name && <p className="text-xs text-red-700">{errors.name.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-gender">{t('patients.form.gender')}</Label>
              <select
                id="reg-gender"
                {...register('gender')}
                className="flex min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
              >
                <option value="male">{t('patients.gender.male')}</option>
                <option value="female">{t('patients.gender.female')}</option>
                <option value="other">{t('patients.gender.other')}</option>
              </select>
              {errors.gender && <p className="text-xs text-red-700">{errors.gender.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-mobile">{t('patients.form.mobile')}</Label>
              <Input id="reg-mobile" {...register('mobile')} placeholder="+919876543210" />
              {errors.mobile && <p className="text-xs text-red-700">{errors.mobile.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-dob">{t('patients.form.dob')}</Label>
              <Input id="reg-dob" type="date" {...register('dob')} />
              {errors.dob && <p className="text-xs text-red-700">{errors.dob.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-age">{t('patients.form.ageYears')}</Label>
              <Input
                id="reg-age"
                type="number"
                min={0}
                max={130}
                {...register('ageYears')}
                placeholder="35"
              />
              {errors.ageYears && <p className="text-xs text-red-700">{errors.ageYears.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-complaint">{t('patients.form.initialChiefComplaint')}</Label>
              <Input
                id="reg-complaint"
                {...register('initialChiefComplaint')}
                placeholder="Fever and cough for 3 days"
              />
            </div>
          </div>

          {/* Clinical & ID Proof */}
          <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="reg-allergies">{t('patients.form.allergies')}</Label>
              <Input
                id="reg-allergies"
                {...register('allergiesText')}
                placeholder="Penicillin, Peanuts"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-chronic">{t('patients.form.chronicConditions')}</Label>
              <Input
                id="reg-chronic"
                {...register('chronicConditionsText')}
                placeholder="Hypertension, Diabetes"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-id-type">{t('patients.form.idProofType')}</Label>
              <select
                id="reg-id-type"
                {...register('idProofType')}
                className="flex min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
              >
                <option value="">—</option>
                <option value="aadhaar">{t('patients.idProofTypes.aadhaar')}</option>
                <option value="pan">{t('patients.idProofTypes.pan')}</option>
                <option value="passport">{t('patients.idProofTypes.passport')}</option>
                <option value="voter_id">{t('patients.idProofTypes.voter_id')}</option>
                <option value="driving_license">
                  {t('patients.idProofTypes.driving_license')}
                </option>
                <option value="other">{t('patients.idProofTypes.other')}</option>
              </select>
              {errors.idProofType && (
                <p className="text-xs text-red-700">{errors.idProofType.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-id-last4">{t('patients.form.idProofLast4')}</Label>
              <Input
                id="reg-id-last4"
                maxLength={4}
                {...register('idProofLast4')}
                placeholder="4321"
              />
              <p className="text-xs text-slate-600">{t('patients.form.idProofHelp')}</p>
              {errors.idProofLast4 && (
                <p className="text-xs text-red-700">{errors.idProofLast4.message}</p>
              )}
            </div>
          </div>

          {/* Contact, Address & Emergency */}
          <details className="rounded-md border border-slate-200 bg-slate-50/50 p-3">
            <summary className="cursor-pointer text-sm font-medium text-slate-800">
              Additional Contact, Address, Blood Group & Photo
            </summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="reg-alt-mobile">{t('patients.form.altMobile')}</Label>
                <Input id="reg-alt-mobile" {...register('altMobile')} placeholder="+919800000000" />
                {errors.altMobile && (
                  <p className="text-xs text-red-700">{errors.altMobile.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-email">{t('patients.form.email')}</Label>
                <Input id="reg-email" type="email" {...register('email')} />
                {errors.email && <p className="text-xs text-red-700">{errors.email.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-blood">{t('patients.form.bloodGroup')}</Label>
                <select
                  id="reg-blood"
                  {...register('bloodGroup')}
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

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="reg-address">{t('patients.form.addressLine')}</Label>
                <Input id="reg-address" {...register('addressLine')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-city">{t('patients.form.city')}</Label>
                <Input id="reg-city" {...register('city')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-pin">{t('patients.form.pin')}</Label>
                <Input id="reg-pin" maxLength={6} {...register('pin')} />
                {errors.pin && <p className="text-xs text-red-700">{errors.pin.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-referred">{t('patients.form.referredBy')}</Label>
                <Input id="reg-referred" {...register('referredBy')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-photo">{t('patients.form.photo')}</Label>
                <Input
                  ref={photoInputRef}
                  id="reg-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handlePhotoChange(e.target.files?.[0] ?? null)}
                />
                {photoError && <p className="text-xs text-red-700">{photoError}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-em-name">{t('patients.form.emergencyName')}</Label>
                <Input id="reg-em-name" {...register('emergencyName')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-em-rel">{t('patients.form.emergencyRelation')}</Label>
                <Input id="reg-em-rel" {...register('emergencyRelation')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-em-mob">{t('patients.form.emergencyMobile')}</Label>
                <Input id="reg-em-mob" {...register('emergencyMobile')} placeholder="+91" />
                {errors.emergencyMobile && (
                  <p className="text-xs text-red-700">{errors.emergencyMobile.message}</p>
                )}
              </div>
            </div>

            {/* Current medications */}
            <div className="mt-4 space-y-2 border-t border-slate-200 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-800">
                  {t('patients.form.currentMedications')}
                </span>
                <Button type="button" size="sm" variant="outline" onClick={addMedRow}>
                  {t('patients.form.addMedicationRow')}
                </Button>
              </div>
              {medRows.map((row, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-4">
                  <Input
                    placeholder={t('patients.profile.medName')}
                    value={row.name}
                    onChange={(e) =>
                      setMedRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)),
                      )
                    }
                  />
                  <Input
                    placeholder={t('patients.profile.medDose')}
                    value={row.dose}
                    onChange={(e) =>
                      setMedRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, dose: e.target.value } : r)),
                      )
                    }
                  />
                  <select
                    value={row.prescribedBy}
                    onChange={(e) =>
                      setMedRows((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, prescribedBy: e.target.value as PrescribedBy } : r,
                        ),
                      )
                    }
                    className="flex min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                  >
                    <option value="other_doctor">{t('patients.prescribedBy.other_doctor')}</option>
                    <option value="this_clinic">{t('patients.prescribedBy.this_clinic')}</option>
                    <option value="self">{t('patients.prescribedBy.self')}</option>
                  </select>
                  <Input
                    placeholder={t('patients.profile.sinceLabel')}
                    value={row.since}
                    onChange={(e) =>
                      setMedRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, since: e.target.value } : r)),
                      )
                    }
                  />
                </div>
              ))}
            </div>
          </details>

          {/* Consent checkbox */}
          <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-3">
            <label className="flex items-start gap-2.5 text-sm text-slate-800">
              <input
                type="checkbox"
                {...register('consentGiven')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>{t('patients.form.consentLabel')}</span>
            </label>
            {errors.consentGiven && (
              <p className="text-xs text-red-700">{errors.consentGiven.message}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-2">
              <Label htmlFor="reg-checkin-doctor" className="text-xs text-slate-600">
                {t('patients.form.checkInDoctor')}
              </Label>
              <select
                id="reg-checkin-doctor"
                value={effectiveDoctorId}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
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
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {duplicateMatches.length > 0 && (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={createMutation.isPending}
                    onClick={submitForm(true, false)}
                  >
                    {t('patients.form.registerAsNew')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={createMutation.isPending || !effectiveDoctorId}
                    onClick={submitForm(true, true)}
                  >
                    {t('patients.form.registerAndCheckInAsNew')}
                  </Button>
                </>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={createMutation.isPending || !effectiveDoctorId}
                onClick={submitForm(false, true)}
              >
                {t('patients.form.saveAndCheckIn')}
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending
                  ? t('patients.form.submitting')
                  : t('patients.form.submit')}
              </Button>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
