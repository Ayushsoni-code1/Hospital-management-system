import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../../components/ui/Alert';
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
import type { AuditLogEntry } from '../../types/settings';

const ENTITY_OPTIONS = [
  '',
  'Patient',
  'Visit',
  'Appointment',
  'ClinicalNote',
  'Invoice',
  'Payment',
  'InstallmentPlan',
  'Service',
  'Medicine',
  'MedicineDispense',
  'ShowcaseCase',
  'ClinicSettings',
  'User',
  'Attachment',
];

export function AuditLogsPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [entityFilter, setEntityFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs', page, entityFilter, actionFilter],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '25',
      });
      if (entityFilter.trim()) params.set('entity', entityFilter.trim());
      if (actionFilter.trim()) params.set('action', actionFilter.trim());
      return apiFetch<{ items: AuditLogEntry[]; total: number; page: number; limit: number }>(
        `/api/audit-logs?${params.toString()}`,
      );
    },
  });

  const items = auditQuery.data?.items ?? [];
  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="mx-auto max-w-6xl">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <CardTitle>{t('admin.auditTitle')}</CardTitle>
              <CardDescription>{t('admin.auditSubtitle')}</CardDescription>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="audit-entity-filter" className="text-xs">
                  Entity
                </Label>
                <select
                  id="audit-entity-filter"
                  value={entityFilter}
                  onChange={(e) => {
                    setEntityFilter(e.target.value);
                    setPage(1);
                  }}
                  className="min-h-11 sm:min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/20"
                >
                  <option value="">All entities</option>
                  {ENTITY_OPTIONS.filter(Boolean).map((ent) => (
                    <option key={ent} value={ent}>
                      {ent}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="audit-action-filter" className="text-xs">
                  Action
                </Label>
                <Input
                  id="audit-action-filter"
                  value={actionFilter}
                  onChange={(e) => {
                    setActionFilter(e.target.value);
                    setPage(1);
                  }}
                  placeholder="e.g. showcase.approve"
                  className="h-9 w-44 text-xs"
                />
              </div>
              {(entityFilter || actionFilter) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 text-xs"
                  onClick={() => {
                    setEntityFilter('');
                    setActionFilter('');
                    setPage(1);
                  }}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {auditQuery.isError && (
            <Alert variant="error" role="alert" className="mb-4">
              {auditQuery.error.message}
            </Alert>
          )}

          {items.length === 0 && !auditQuery.isLoading ? (
            <p className="text-sm text-slate-600">{t('admin.auditEmpty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="py-2 pr-4">{t('admin.auditColumns.when')}</th>
                    <th className="py-2 pr-4">{t('admin.auditColumns.actor')}</th>
                    <th className="py-2 pr-4">{t('admin.auditColumns.action')}</th>
                    <th className="py-2 pr-4">{t('admin.auditColumns.entity')}</th>
                    <th className="py-2 pr-4">Details</th>
                    <th className="py-2">{t('admin.auditColumns.ip')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((entry) => (
                    <tr key={entry._id}>
                      <td className="py-2.5 pr-4 whitespace-nowrap text-slate-600">
                        {formatDateTimeIST(entry.at)}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-800">
                        {entry.actorId?.name ?? 'System / Anonymous'}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-800">
                        {entry.action}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-700">{entry.entity}</td>
                      <td className="max-w-xs truncate py-2.5 pr-4 font-mono text-xs text-slate-600">
                        {entry.diff ? JSON.stringify(entry.diff) : '—'}
                      </td>
                      <td className="py-2.5 font-mono text-xs text-slate-600">{entry.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {page} of {totalPages} ({total} events)
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
