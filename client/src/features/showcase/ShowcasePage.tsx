import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  EyeOff,
  FileCheck2,
  ImagePlus,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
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
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateIST } from '../../lib/format';
import type {
  PublicShowcaseCase,
  ShowcaseImageKind,
  ShowcaseStatus,
  StaffShowcaseCase,
} from '../../types/showcase';
import { useAuth } from '../auth/authContextStore';
import { ShowcaseCaseGalleryView } from './InConsultationShowcaseModal';

const STATUS_BADGE_VARIANT: Record<ShowcaseStatus, 'neutral' | 'amber' | 'green' | 'red'> = {
  Draft: 'neutral',
  'Pending approval': 'amber',
  Published: 'green',
  Unpublished: 'red',
};

interface CaseFormState {
  id: string | null;
  title: string;
  tagsText: string;
  durationText: string;
  ageBand: string;
  gender: '' | 'male' | 'female' | 'other';
  problem: string;
  treatment: string;
  outcome: string;
  identifiersRemoved: boolean;
  consentObtained: boolean;
  consentDate: string;
  consentRecordedBy: string;
}

function emptyForm(defaultRecorderName: string): CaseFormState {
  return {
    id: null,
    title: '',
    tagsText: '',
    durationText: '',
    ageBand: '',
    gender: '',
    problem: '',
    treatment: '',
    outcome: '',
    identifiersRemoved: false,
    consentObtained: false,
    consentDate: '',
    consentRecordedBy: defaultRecorderName,
  };
}

function caseToForm(c: StaffShowcaseCase): CaseFormState {
  return {
    id: c.id,
    title: c.title,
    tagsText: c.tags.join(', '),
    durationText: c.durationText,
    ageBand: c.ageBand ?? '',
    gender: c.gender ?? '',
    problem: c.story.problem,
    treatment: c.story.treatment,
    outcome: c.story.outcome,
    identifiersRemoved: c.identifiersRemoved,
    consentObtained: c.consent.obtained,
    consentDate: c.consent.date ? c.consent.date.slice(0, 10) : '',
    consentRecordedBy: c.consent.recordedBy,
  };
}

export function ShowcasePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user, hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(['admin']);

  const [activeTab, setActiveTab] = useState<'consult' | 'manage'>('manage');
  const [consultTag, setConsultTag] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<CaseFormState>(() => emptyForm(user?.name ?? ''));
  const [formError, setFormError] = useState<string | null>(null);

  // Image upload state for the currently edited case
  const [imgKind, setImgKind] = useState<ShowcaseImageKind>('before');
  const [imgAlt, setImgAlt] = useState('');
  const [imgCaption, setImgCaption] = useState('');
  const [imgFile, setImgFile] = useState<File | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  // Scanned consent file upload
  const [consentFile, setConsentFile] = useState<File | null>(null);
  const consentInputRef = useRef<HTMLInputElement | null>(null);

  // Withdraw consent confirmation dialog
  const [withdrawTarget, setWithdrawTarget] = useState<StaffShowcaseCase | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  // Soft delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<StaffShowcaseCase | null>(null);

  const publishedQuery = useQuery({
    queryKey: ['showcase', 'published', consultTag],
    queryFn: () =>
      apiFetch<{ cases: PublicShowcaseCase[]; availableTags: string[] }>(
        `/api/showcase${consultTag ? `?tag=${encodeURIComponent(consultTag)}` : ''}`,
      ),
    enabled: activeTab === 'consult',
  });

  const draftsQuery = useQuery({
    queryKey: ['showcase', 'drafts', statusFilter],
    queryFn: () =>
      apiFetch<{ cases: StaffShowcaseCase[] }>(
        `/api/showcase/drafts${statusFilter !== 'all' ? `?status=${encodeURIComponent(statusFilter)}` : ''}`,
      ),
    enabled: activeTab === 'manage',
  });

  const invalidateShowcase = () => {
    void qc.invalidateQueries({ queryKey: ['showcase'] });
  };

  const saveCaseMutation = useMutation({
    mutationFn: async () => {
      const tags = form.tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const payload = {
        title: form.title.trim(),
        tags,
        durationText: form.durationText.trim(),
        ...(form.ageBand.trim() ? { ageBand: form.ageBand.trim() } : { ageBand: null }),
        ...(form.gender ? { gender: form.gender } : { gender: null }),
        story: {
          problem: form.problem.trim(),
          treatment: form.treatment.trim(),
          outcome: form.outcome.trim(),
        },
        identifiersRemoved: form.identifiersRemoved,
        consent: {
          obtained: form.consentObtained,
          date: form.consentDate || null,
          recordedBy: form.consentRecordedBy.trim() || null,
        },
      };

      if (!form.id) {
        return apiFetch<{ caseItem: StaffShowcaseCase }>('/api/showcase', {
          method: 'POST',
          body: JSON.stringify({
            title: payload.title,
            tags: payload.tags,
            durationText: payload.durationText,
            ...(form.ageBand.trim() ? { ageBand: form.ageBand.trim() } : {}),
            ...(form.gender ? { gender: form.gender } : {}),
            story: payload.story,
            identifiersRemoved: payload.identifiersRemoved,
            consent: {
              obtained: form.consentObtained,
              ...(form.consentDate ? { date: form.consentDate } : {}),
              ...(form.consentRecordedBy.trim()
                ? { recordedBy: form.consentRecordedBy.trim() }
                : {}),
            },
          }),
        });
      }

      return apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${form.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (data) => {
      setFormError(null);
      setForm(caseToForm(data.caseItem));
      invalidateShowcase();
      toast.success(t('showcase.caseSaved'));
    },
    onError: (err: Error) => {
      setFormError(err.message);
      toast.error(err.message);
    },
  });

  const uploadImageMutation = useMutation({
    mutationFn: async () => {
      if (!form.id) throw new Error('Save the draft first before uploading images');
      if (!imgFile) throw new Error('Select an image file (JPG, PNG, WebP)');
      if (!imgAlt.trim()) throw new Error('Descriptive alt text is required');
      const fd = new FormData();
      fd.append('file', imgFile);
      fd.append('kind', imgKind);
      fd.append('alt', imgAlt.trim());
      if (imgCaption.trim()) fd.append('caption', imgCaption.trim());
      return apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${form.id}/images`, {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: () => {
      setImgAlt('');
      setImgCaption('');
      setImgFile(null);
      setImgError(null);
      if (imgInputRef.current) imgInputRef.current.value = '';
      invalidateShowcase();
      toast.success(t('showcase.imageUploaded'));
    },
    onError: (err: Error) => {
      setImgError(err.message);
      toast.error(err.message);
    },
  });

  const removeImageMutation = useMutation({
    mutationFn: (input: { caseId: string; imageId: string }) =>
      apiFetch<{ caseItem: StaffShowcaseCase }>(
        `/api/showcase/${input.caseId}/images/${input.imageId}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      invalidateShowcase();
      toast.success(t('showcase.imageRemoved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const uploadConsentFileMutation = useMutation({
    mutationFn: async () => {
      if (!form.id) throw new Error('Save the draft first before uploading a consent form');
      if (!consentFile) throw new Error('Select a consent form file first');
      const fd = new FormData();
      fd.append('file', consentFile);
      return apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${form.id}/consent-file`, {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: () => {
      setConsentFile(null);
      if (consentInputRef.current) consentInputRef.current.value = '';
      invalidateShowcase();
      toast.success(t('showcase.consentFileUploaded'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitApprovalMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${id}/submit`, {
        method: 'POST',
      }),
    onSuccess: (data) => {
      if (form.id === data.caseItem.id) setForm(caseToForm(data.caseItem));
      invalidateShowcase();
      toast.success(t('showcase.caseSubmitted'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${id}/approve`, {
        method: 'POST',
      }),
    onSuccess: (data) => {
      if (form.id === data.caseItem.id) setForm(caseToForm(data.caseItem));
      invalidateShowcase();
      toast.success(t('showcase.caseApproved'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const unpublishMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${id}/unpublish`, {
        method: 'POST',
      }),
    onSuccess: (data) => {
      if (form.id === data.caseItem.id) setForm(caseToForm(data.caseItem));
      invalidateShowcase();
      toast.success(t('showcase.caseUnpublished'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const withdrawConsentMutation = useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      apiFetch<{ caseItem: StaffShowcaseCase }>(`/api/showcase/${input.id}/withdraw-consent`, {
        method: 'POST',
        body: JSON.stringify({ reason: input.reason.trim() }),
      }),
    onSuccess: (data) => {
      if (form.id === data.caseItem.id) setForm(caseToForm(data.caseItem));
      setWithdrawTarget(null);
      setWithdrawReason('');
      invalidateShowcase();
      toast.success(t('showcase.consentWithdrawn'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteCaseMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean }>(`/api/showcase/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      if (deleteTarget && form.id === deleteTarget.id) {
        setEditorOpen(false);
        setForm(emptyForm(user?.name ?? ''));
      }
      setDeleteTarget(null);
      invalidateShowcase();
      toast.success(t('showcase.caseDeleted'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const drafts = draftsQuery.data?.cases ?? [];
  const editingCase = form.id ? (drafts.find((c) => c.id === form.id) ?? null) : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>{t('showcase.title')}</CardTitle>
              <CardDescription>{t('showcase.subtitle')}</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('manage')}
                  className={cn(
                    'rounded px-3 py-1.5 font-medium',
                    activeTab === 'manage'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-700 hover:text-slate-900',
                  )}
                >
                  {t('showcase.tabs.manage')}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('consult')}
                  className={cn(
                    'rounded px-3 py-1.5 font-medium',
                    activeTab === 'consult'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-700 hover:text-slate-900',
                  )}
                >
                  {t('showcase.tabs.consultView')}
                </button>
              </div>
              {activeTab === 'manage' && (
                <Button
                  size="sm"
                  onClick={() => {
                    setForm(emptyForm(user?.name ?? ''));
                    setFormError(null);
                    setImgError(null);
                    setEditorOpen(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  <span>{t('showcase.newCaseBtn')}</span>
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
      </Card>

      {activeTab === 'consult' ? (
        <Card>
          <CardContent className="pt-6">
            <ShowcaseCaseGalleryView
              cases={publishedQuery.data?.cases ?? []}
              availableTags={publishedQuery.data?.availableTags ?? []}
              selectedTag={consultTag}
              onSelectTag={setConsultTag}
              isLoading={publishedQuery.isLoading}
              errorMessage={publishedQuery.isError ? publishedQuery.error.message : undefined}
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {editorOpen && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>
                    {form.id ? t('showcase.editCaseTitle') : t('showcase.createCaseTitle')}
                  </CardTitle>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditorOpen(false)}
                  >
                    Close
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                {formError && (
                  <Alert variant="error" role="alert">
                    {formError}
                  </Alert>
                )}

                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveCaseMutation.mutate();
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="sc-title">{t('showcase.caseTitleLabel')}</Label>
                      <Input
                        id="sc-title"
                        value={form.title}
                        onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                        placeholder="e.g. Melasma Brightening Protocol"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-tags">{t('showcase.tagsLabel')}</Label>
                      <Input
                        id="sc-tags"
                        value={form.tagsText}
                        onChange={(e) => setForm((f) => ({ ...f, tagsText: e.target.value }))}
                        placeholder="Dermatology, Pigmentation"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-duration">{t('showcase.durationLabel')}</Label>
                      <Input
                        id="sc-duration"
                        value={form.durationText}
                        onChange={(e) => setForm((f) => ({ ...f, durationText: e.target.value }))}
                        placeholder="e.g. 6 weeks"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-ageband">{t('showcase.ageBandLabel')}</Label>
                      <Input
                        id="sc-ageband"
                        value={form.ageBand}
                        onChange={(e) => setForm((f) => ({ ...f, ageBand: e.target.value }))}
                        placeholder="e.g. 30-40"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-gender">{t('showcase.genderLabel')}</Label>
                      <select
                        id="sc-gender"
                        value={form.gender}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            gender: e.target.value as CaseFormState['gender'],
                          }))
                        }
                        className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                      >
                        <option value="">Omit gender</option>
                        <option value="female">Female</option>
                        <option value="male">Male</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-problem">{t('showcase.problemLabel')}</Label>
                      <textarea
                        id="sc-problem"
                        rows={3}
                        value={form.problem}
                        onChange={(e) => setForm((f) => ({ ...f, problem: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-treatment">{t('showcase.treatmentLabel')}</Label>
                      <textarea
                        id="sc-treatment"
                        rows={3}
                        value={form.treatment}
                        onChange={(e) => setForm((f) => ({ ...f, treatment: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sc-outcome">{t('showcase.outcomeLabel')}</Label>
                      <textarea
                        id="sc-outcome"
                        rows={3}
                        value={form.outcome}
                        onChange={(e) => setForm((f) => ({ ...f, outcome: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
                    <h4 className="text-sm font-semibold text-slate-900">
                      {t('showcase.consentHeading')}
                    </h4>
                    <label className="flex items-start gap-2.5 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={form.identifiersRemoved}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, identifiersRemoved: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>{t('showcase.identifiersRemovedLabel')}</span>
                    </label>
                    <label className="flex items-start gap-2.5 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={form.consentObtained}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, consentObtained: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>{t('showcase.consentObtainedLabel')}</span>
                    </label>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sc-consent-date">{t('showcase.consentDateLabel')}</Label>
                        <Input
                          id="sc-consent-date"
                          type="date"
                          value={form.consentDate}
                          onChange={(e) => setForm((f) => ({ ...f, consentDate: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sc-consent-by">
                          {t('showcase.consentRecordedByLabel')}
                        </Label>
                        <Input
                          id="sc-consent-by"
                          value={form.consentRecordedBy}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, consentRecordedBy: e.target.value }))
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="submit" disabled={saveCaseMutation.isPending}>
                      {t('showcase.saveDraftBtn')}
                    </Button>
                    {form.id &&
                      editingCase &&
                      (editingCase.status === 'Draft' || editingCase.status === 'Unpublished') && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={submitApprovalMutation.isPending}
                          onClick={() => submitApprovalMutation.mutate(form.id!)}
                        >
                          <Send className="h-4 w-4" />
                          <span>{t('showcase.submitApprovalBtn')}</span>
                        </Button>
                      )}
                  </div>
                </form>

                {form.id && editingCase && (
                  <div className="space-y-5 border-t border-slate-200 pt-5">
                    {/* Optional scanned consent form */}
                    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor="sc-consent-file" className="flex items-center gap-1.5">
                          <FileCheck2 className="h-4 w-4 text-teal-700" />
                          <span>{t('showcase.consentFileLabel')}</span>
                        </Label>
                        {editingCase.consent.fileUrl && (
                          <a
                            href={editingCase.consent.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium text-teal-700 underline"
                          >
                            {t('showcase.viewConsentFile')}
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          ref={consentInputRef}
                          id="sc-consent-file"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(e) => setConsentFile(e.target.files?.[0] ?? null)}
                          className="max-w-xs text-xs"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!consentFile || uploadConsentFileMutation.isPending}
                          onClick={() => uploadConsentFileMutation.mutate()}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>{t('showcase.uploadConsentFile')}</span>
                        </Button>
                      </div>
                    </div>

                    {/* Before & After Images (max 6) */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-slate-900">
                          {t('showcase.imagesHeading')}
                        </h4>
                        <Badge variant="neutral">{editingCase.images.length} / 6</Badge>
                      </div>

                      {imgError && (
                        <Alert variant="error" role="alert">
                          {imgError}
                        </Alert>
                      )}

                      {editingCase.images.length < 6 && (
                        <div className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-12">
                          <div className="space-y-1 sm:col-span-2">
                            <Label htmlFor="sc-img-kind" className="text-xs">
                              {t('showcase.imageKindLabel')}
                            </Label>
                            <select
                              id="sc-img-kind"
                              value={imgKind}
                              onChange={(e) => setImgKind(e.target.value as ShowcaseImageKind)}
                              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                            >
                              <option value="before">Before</option>
                              <option value="after">After</option>
                            </select>
                          </div>
                          <div className="space-y-1 sm:col-span-4">
                            <Label htmlFor="sc-img-alt" className="text-xs">
                              {t('showcase.imageAltLabel')}
                            </Label>
                            <Input
                              id="sc-img-alt"
                              value={imgAlt}
                              onChange={(e) => setImgAlt(e.target.value)}
                              placeholder="Describe image for screen readers"
                              className="h-9 text-xs"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-3">
                            <Label htmlFor="sc-img-caption" className="text-xs">
                              {t('showcase.imageCaptionLabel')}
                            </Label>
                            <Input
                              id="sc-img-caption"
                              value={imgCaption}
                              onChange={(e) => setImgCaption(e.target.value)}
                              placeholder="e.g. Week 8"
                              className="h-9 text-xs"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-3">
                            <Label htmlFor="sc-img-file" className="text-xs">
                              Image file
                            </Label>
                            <div className="flex gap-1.5">
                              <Input
                                ref={imgInputRef}
                                id="sc-img-file"
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(e) => {
                                  setImgFile(e.target.files?.[0] ?? null);
                                  setImgError(null);
                                }}
                                className="h-9 text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                className="h-9 shrink-0 px-2.5 text-xs"
                                disabled={
                                  !imgFile || !imgAlt.trim() || uploadImageMutation.isPending
                                }
                                onClick={() => uploadImageMutation.mutate()}
                              >
                                <ImagePlus className="h-3.5 w-3.5" />
                                <span>{t('showcase.uploadImageBtn')}</span>
                              </Button>
                            </div>
                          </div>
                        </div>
                      )}

                      {editingCase.images.length > 0 && (
                        <div className="grid gap-3 sm:grid-cols-3">
                          {editingCase.images.map((img) => (
                            <div
                              key={img.id}
                              className="overflow-hidden rounded-md border border-slate-200 bg-white"
                            >
                              <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-1.5">
                                <Badge variant={img.kind === 'before' ? 'amber' : 'green'}>
                                  {img.kind === 'before' ? 'Before' : 'After'}
                                </Badge>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Remove image ${img.alt}`}
                                  className="h-6 px-1.5 text-red-700"
                                  onClick={() =>
                                    removeImageMutation.mutate({
                                      caseId: editingCase.id,
                                      imageId: img.id,
                                    })
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                              <img
                                src={img.url}
                                alt={img.alt}
                                loading="lazy"
                                className="h-36 w-full bg-slate-100 object-contain"
                              />
                              <div className="p-2 text-xs">
                                <p className="font-medium text-slate-800">{img.alt}</p>
                                {img.caption && <p className="text-slate-500">{img.caption}</p>}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Cases & Approval List */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">
                  {isAdmin ? 'All Clinic Showcase Cases & Approvals' : 'My Showcase Cases'}
                </CardTitle>
                <select
                  aria-label="Filter cases by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="all">All statuses</option>
                  <option value="Draft">Draft</option>
                  <option value="Pending approval">Pending approval</option>
                  <option value="Published">Published</option>
                  <option value="Unpublished">Unpublished</option>
                </select>
              </div>
            </CardHeader>
            <CardContent>
              {draftsQuery.isLoading ? (
                <div className="h-24 animate-pulse rounded bg-slate-100" />
              ) : draftsQuery.isError ? (
                <Alert variant="error" role="alert">
                  {draftsQuery.error.message}
                </Alert>
              ) : drafts.length === 0 ? (
                <p className="text-sm text-slate-500">{t('showcase.noDraftCases')}</p>
              ) : (
                <ul className="space-y-3">
                  {drafts.map((c) => (
                    <li
                      key={c.id}
                      className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-semibold text-slate-900">{c.title}</h4>
                            <Badge variant={STATUS_BADGE_VARIANT[c.status]}>
                              {t(`showcase.statuses.${c.status}`)}
                            </Badge>
                            {c.consent.obtained ? (
                              <Badge variant="teal">Consent recorded</Badge>
                            ) : (
                              <Badge variant="red">No active consent</Badge>
                            )}
                          </div>
                          <p className="text-xs text-slate-600">
                            {c.doctorName}
                            {c.durationText ? ` · ${c.durationText}` : ''}
                            {c.ageBand ? ` · Age ${c.ageBand}` : ''}
                            {c.gender ? ` · ${c.gender}` : ''} · {c.images.length} image(s)
                            {c.consent.date ? ` · Consent ${formatDateIST(c.consent.date)}` : ''}
                          </p>
                          {c.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {c.tags.map((tag) => (
                                <Badge key={tag} variant="neutral" className="text-[10px]">
                                  {tag}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setForm(caseToForm(c));
                              setFormError(null);
                              setImgError(null);
                              setEditorOpen(true);
                            }}
                          >
                            Edit
                          </Button>

                          {(c.status === 'Draft' || c.status === 'Unpublished') && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={submitApprovalMutation.isPending}
                              onClick={() => submitApprovalMutation.mutate(c.id)}
                            >
                              <Send className="h-3.5 w-3.5" />
                              <span>{t('showcase.submitApprovalBtn')}</span>
                            </Button>
                          )}

                          {isAdmin && c.status !== 'Published' && (
                            <Button
                              size="sm"
                              disabled={approveMutation.isPending}
                              onClick={() => approveMutation.mutate(c.id)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>{t('showcase.approvePublishBtn')}</span>
                            </Button>
                          )}

                          {c.status === 'Published' && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={unpublishMutation.isPending}
                              onClick={() => unpublishMutation.mutate(c.id)}
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                              <span>{t('showcase.unpublishBtn')}</span>
                            </Button>
                          )}

                          {isAdmin && (c.consent.obtained || c.status === 'Published') && (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => {
                                setWithdrawTarget(c);
                                setWithdrawReason('');
                              }}
                            >
                              <ShieldAlert className="h-3.5 w-3.5" />
                              <span>{t('showcase.withdrawConsentBtn')}</span>
                            </Button>
                          )}

                          {isAdmin && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete ${c.title}`}
                              className="text-red-700"
                              onClick={() => setDeleteTarget(c)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Withdraw Consent Confirmation Modal */}
      {withdrawTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="withdraw-consent-title"
            className="w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-xl"
          >
            <h3 id="withdraw-consent-title" className="text-base font-semibold text-slate-900">
              {t('showcase.withdrawConfirmTitle')}
            </h3>
            <p className="text-sm text-slate-600">{t('showcase.withdrawConfirmBody')}</p>
            <div className="space-y-1">
              <Label htmlFor="withdraw-reason">{t('showcase.withdrawReasonLabel')}</Label>
              <Input
                id="withdraw-reason"
                value={withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value)}
                placeholder="e.g. Patient withdrew consent on follow-up"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setWithdrawTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={withdrawConsentMutation.isPending}
                onClick={() =>
                  withdrawConsentMutation.mutate({
                    id: withdrawTarget.id,
                    reason: withdrawReason,
                  })
                }
              >
                {t('showcase.confirmWithdrawBtn')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Soft Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-case-title"
            className="w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-xl"
          >
            <h3 id="delete-case-title" className="text-base font-semibold text-slate-900">
              Soft-delete showcase case?
            </h3>
            <p className="text-sm text-slate-600">
              &ldquo;{deleteTarget.title}&rdquo; will be hidden from active lists (soft delete
              only).
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={deleteCaseMutation.isPending}
                onClick={() => deleteCaseMutation.mutate(deleteTarget.id)}
              >
                Confirm Delete
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
