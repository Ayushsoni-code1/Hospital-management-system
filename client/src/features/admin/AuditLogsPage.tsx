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
import { apiFetch } from '../../lib/api';
import { formatDateTimeIST } from '../../lib/format';
import type { AuditLogEntry } from '../../types/settings';

export function AuditLogsPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs', page],
    queryFn: () =>
      apiFetch<{ items: AuditLogEntry[]; total: number; page: number; limit: number }>(
        `/api/audit-logs?page=${page}&limit=25`,
      ),
  });

  const items = auditQuery.data?.items ?? [];
  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="mx-auto max-w-5xl">
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.auditTitle')}</CardTitle>
          <CardDescription>{t('admin.auditSubtitle')}</CardDescription>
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
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">{t('admin.auditColumns.when')}</th>
                    <th className="py-2 pr-4">{t('admin.auditColumns.actor')}</th>
                    <th className="py-2 pr-4">{t('admin.auditColumns.action')}</th>
                    <th className="py-2 pr-4">{t('admin.auditColumns.entity')}</th>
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
                      <td className="py-2.5 font-mono text-xs text-slate-500">{entry.ip}</td>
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
