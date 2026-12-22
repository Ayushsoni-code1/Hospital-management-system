import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileText, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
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
import { formatDateTimeIST } from '../../lib/format';
import type { AttachmentItem, AttachmentKind } from '../../types/patient';
import { useAuth } from '../auth/authContextStore';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PatientAttachmentsPanel({
  patientId,
  visitId,
  attachments,
}: {
  patientId: string;
  visitId?: string;
  attachments: AttachmentItem[];
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(['admin']);

  const [kind, setKind] = useState<AttachmentKind>('report');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (selected: File | null) => {
    if (!selected) {
      setFile(null);
      setFileError(null);
      return;
    }
    if (!ALLOWED_ATTACHMENT_MIMES.has(selected.type)) {
      setFile(null);
      setFileError('Unsupported file type; allowed: JPG, PNG, WebP, PDF');
      return;
    }
    if (selected.size > MAX_UPLOAD_BYTES) {
      setFile(null);
      setFileError('File exceeds 10 MB limit');
      return;
    }
    setFileError(null);
    setFile(selected);
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!file) {
        throw new Error('Select a file first');
      }
      const formData = new FormData();
      formData.append('patientId', patientId);
      if (visitId) {
        formData.append('visitId', visitId);
      }
      formData.append('kind', kind);
      if (title.trim()) {
        formData.append('title', title.trim());
      }
      formData.append('file', file);
      return apiFetch<{ attachment: AttachmentItem }>('/api/attachments', {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: () => {
      setTitle('');
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
      toast.success(t('patients.attachments.uploadedSuccess'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean }>(`/api/attachments/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      void qc.invalidateQueries({ queryKey: ['patients', 'detail', patientId] });
      toast.success(t('patients.attachments.deletedSuccess'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Upload className="h-4 w-4 text-teal-700" />
            <span>{t('patients.attachments.title')}</span>
          </CardTitle>
          <CardDescription>{t('patients.attachments.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              uploadMutation.mutate();
            }}
            className="grid gap-3 sm:grid-cols-4"
          >
            <div className="space-y-1">
              <Label htmlFor="att-kind">{t('patients.attachments.kindLabel')}</Label>
              <select
                id="att-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as AttachmentKind)}
                className="flex min-h-11 sm:h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
              >
                <option value="report">{t('patients.attachments.kinds.report')}</option>
                <option value="xray">{t('patients.attachments.kinds.xray')}</option>
                <option value="photo">{t('patients.attachments.kinds.photo')}</option>
                <option value="consent">{t('patients.attachments.kinds.consent')}</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="att-title">{t('patients.attachments.titleLabel')}</Label>
              <Input
                id="att-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="CBC Report / Consent scan"
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="att-file">{t('patients.attachments.fileLabel')}</Label>
              <Input
                ref={fileInputRef}
                id="att-file"
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
              />
              {fileError && <p className="text-xs text-red-700">{fileError}</p>}
            </div>

            <div className="flex items-end">
              <Button type="submit" disabled={!file || uploadMutation.isPending} className="w-full">
                {uploadMutation.isPending
                  ? t('patients.attachments.uploading')
                  : t('patients.attachments.upload')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-5">
          {attachments.length === 0 ? (
            <p className="text-sm text-slate-600">{t('patients.attachments.empty')}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {attachments.map((att) => {
                const isImage = att.mime.startsWith('image/');
                return (
                  <div
                    key={att.id}
                    className="flex flex-col justify-between gap-3 rounded-md border border-slate-200 p-3"
                  >
                    <div className="flex items-start gap-3">
                      {isImage ? (
                        <img
                          src={att.url}
                          alt={att.title || att.originalName || att.kind}
                          className="h-16 w-16 shrink-0 rounded border border-slate-200 object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-600">
                          <FileText className="h-7 w-7" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="teal">
                            {t(`patients.attachments.kinds.${att.kind}`)}
                          </Badge>
                          <span className="text-xs text-slate-600">{formatBytes(att.size)}</span>
                        </div>
                        <p className="truncate text-sm font-medium text-slate-900">
                          {att.title || att.originalName || att.kind}
                        </p>
                        <p className="text-xs text-slate-600">{formatDateTimeIST(att.createdAt)}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                      <a
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>{t('patients.attachments.openSigned')}</span>
                      </a>

                      {isAdmin &&
                        (confirmDeleteId === att.id ? (
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={deleteMutation.isPending}
                              onClick={() => deleteMutation.mutate(att.id)}
                            >
                              Confirm
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete ${att.title || att.kind}`}
                            onClick={() => setConfirmDeleteId(att.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-700" />
                          </Button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
