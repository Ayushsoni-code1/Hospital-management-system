import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, FileWarning, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { apiFetch } from '../../lib/api';
import { formatINR } from '../../lib/format';
import type { InvoiceVerificationResponse } from '../../types/billing';

export function VerifyInvoicePage() {
  const { t } = useTranslation();
  const { token = '' } = useParams<{ token: string }>();

  const verifyQuery = useQuery({
    queryKey: ['invoices', 'verify', token],
    queryFn: () =>
      apiFetch<InvoiceVerificationResponse>(`/api/invoices/verify/${encodeURIComponent(token)}`),
    enabled: Boolean(token),
    retry: false,
  });

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <Card className="w-full max-w-md border-slate-200 shadow-sm">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2 text-teal-800">
            <ShieldCheck className="h-5 w-5" />
            <CardTitle className="text-lg">{t('billing.bills.verifyTitle')}</CardTitle>
          </div>
          <CardDescription className="text-xs">{t('billing.bills.verifySubtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="pt-5">
          {verifyQuery.isLoading ? (
            <div className="space-y-3" aria-label={t('app.loading')}>
              <div className="h-6 w-2/3 animate-pulse rounded bg-slate-100" />
              <div className="h-24 animate-pulse rounded bg-slate-100" />
            </div>
          ) : verifyQuery.isError || !verifyQuery.data ? (
            <Alert variant="error" role="alert" className="flex items-start gap-2">
              <FileWarning className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('billing.bills.verifyNotFound')}</span>
            </Alert>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Badge variant="green" className="gap-1.5 px-2.5 py-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{t('billing.bills.verifiedBadge')}</span>
                </Badge>
                <Badge variant="neutral">
                  {verifyQuery.data.kind === 'credit_note' ? 'Credit Note' : 'Invoice'}
                </Badge>
              </div>

              <dl className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/60 px-4 py-1 text-sm">
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-xs font-medium text-slate-500">Clinic Name</dt>
                  <dd className="text-right font-semibold text-slate-900">
                    {verifyQuery.data.clinicName}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-xs font-medium text-slate-500">Invoice Number</dt>
                  <dd className="font-mono font-semibold text-teal-800">
                    {verifyQuery.data.invoiceNo}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-xs font-medium text-slate-500">Date</dt>
                  <dd className="font-medium text-slate-900">{verifyQuery.data.dateIST}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-xs font-medium text-slate-500">Amount</dt>
                  <dd className="text-base font-bold text-slate-900">
                    {formatINR(verifyQuery.data.totalPaise)}
                  </dd>
                </div>
              </dl>

              <p className="text-center text-[11px] text-slate-500">
                Verified directly from clinic billing ledger. Patient and clinical details are
                private.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
