import { useQuery } from '@tanstack/react-query';
import { BarChart3, IndianRupee, Phone, Users } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { formatINR } from '../../lib/format';
import type { DailyCollectionReport, DuesReport, PatientCountsReport } from '../../types/showcase';

function getISTTodayInput(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function shiftDateString(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function formatISTKeyDDMMYYYY(dateKey: string): string {
  const [y, m, d] = dateKey.split('-');
  return y && m && d ? `${d}/${m}/${y}` : dateKey;
}

function buildWhatsAppHref(mobile: string, message: string): string {
  const digits = mobile.replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function ReportsPage() {
  const { t } = useTranslation();
  const todayIST = getISTTodayInput();
  const [fromIST, setFromIST] = useState(() => shiftDateString(todayIST, -6));
  const [toIST, setToIST] = useState(() => todayIST);

  const collectionQuery = useQuery({
    queryKey: ['reports', 'daily-collection', fromIST, toIST],
    queryFn: () =>
      apiFetch<DailyCollectionReport>(
        `/api/reports/daily-collection?from=${encodeURIComponent(fromIST)}&to=${encodeURIComponent(toIST)}`,
      ),
  });

  const duesQuery = useQuery({
    queryKey: ['reports', 'dues'],
    queryFn: () => apiFetch<DuesReport>('/api/reports/dues'),
  });

  const patientCountsQuery = useQuery({
    queryKey: ['reports', 'patient-counts', fromIST, toIST],
    queryFn: () =>
      apiFetch<PatientCountsReport>(
        `/api/reports/patient-counts?from=${encodeURIComponent(fromIST)}&to=${encodeURIComponent(toIST)}`,
      ),
  });

  const collection = collectionQuery.data;
  const dues = duesQuery.data;
  const counts = patientCountsQuery.data;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-teal-700" />
                <span>{t('admin.reportsTitle')}</span>
              </CardTitle>
              <CardDescription>{t('admin.reportsSubtitle')}</CardDescription>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="report-from" className="text-xs">
                  From (IST)
                </Label>
                <Input
                  id="report-from"
                  type="date"
                  value={fromIST}
                  onChange={(e) => setFromIST(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="report-to" className="text-xs">
                  To (IST)
                </Label>
                <Input
                  id="report-to"
                  type="date"
                  value={toIST}
                  onChange={(e) => setToIST(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                onClick={() => {
                  setFromIST(todayIST);
                  setToIST(todayIST);
                }}
              >
                Today
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                onClick={() => {
                  setFromIST(shiftDateString(todayIST, -6));
                  setToIST(todayIST);
                }}
              >
                Last 7d
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                onClick={() => {
                  setFromIST(shiftDateString(todayIST, -29));
                  setToIST(todayIST);
                }}
              >
                Last 30d
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* Daily Collection by Mode */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <IndianRupee className="h-4 w-4 text-teal-700" />
            <span>{t('admin.reportsCollectionTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {collectionQuery.isError && (
            <Alert variant="error" role="alert">
              {collectionQuery.error.message}
            </Alert>
          )}
          {collectionQuery.isLoading ? (
            <div className="h-24 animate-pulse rounded bg-slate-100" />
          ) : collection?.summary ? (
            <>
              <div className="grid gap-3 sm:grid-cols-6">
                <div className="rounded-md border border-teal-200 bg-teal-50/70 p-3">
                  <p className="text-xs text-teal-900">Net Collected</p>
                  <p className="mt-1 text-lg font-bold text-teal-950">
                    {formatINR(collection.summary.totalPaise)}
                  </p>
                  <p className="text-[11px] text-teal-800">
                    {collection.summary.paymentCount} payment(s) ·{' '}
                    {collection.summary.reversalCount} reversal(s)
                  </p>
                </div>
                {(['cash', 'upi', 'card', 'bank_transfer', 'cheque'] as const).map((mode) => (
                  <div key={mode} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs text-slate-600">{t(`billing.modes.${mode}`)}</p>
                    <p className="mt-1 text-base font-semibold text-slate-900">
                      {formatINR(collection.summary.byMode[mode] ?? 0)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-600 uppercase">
                    <tr>
                      <th className="py-2 pr-3">Date</th>
                      <th className="px-2 py-2 text-right">Cash</th>
                      <th className="px-2 py-2 text-right">UPI</th>
                      <th className="px-2 py-2 text-right">Card</th>
                      <th className="px-2 py-2 text-right">Bank</th>
                      <th className="px-2 py-2 text-right">Cheque</th>
                      <th className="px-2 py-2 text-right">Payments</th>
                      <th className="py-2 pl-3 text-right">Net Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {collection.days.map((day) => (
                      <tr key={day.dateIST}>
                        <td className="py-2 pr-3 font-medium text-slate-800">
                          {formatISTKeyDDMMYYYY(day.dateIST)}
                        </td>
                        <td className="px-2 py-2 text-right">{formatINR(day.byMode.cash)}</td>
                        <td className="px-2 py-2 text-right">{formatINR(day.byMode.upi)}</td>
                        <td className="px-2 py-2 text-right">{formatINR(day.byMode.card)}</td>
                        <td className="px-2 py-2 text-right">
                          {formatINR(day.byMode.bank_transfer)}
                        </td>
                        <td className="px-2 py-2 text-right">{formatINR(day.byMode.cheque)}</td>
                        <td className="px-2 py-2 text-right">{day.paymentCount}</td>
                        <td className="py-2 pl-3 text-right font-semibold text-slate-900">
                          {formatINR(day.totalPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* Outstanding Dues & Overdue Installments */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('admin.reportsDuesTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {duesQuery.isError && (
            <Alert variant="error" role="alert">
              {duesQuery.error.message}
            </Alert>
          )}
          {duesQuery.isLoading ? (
            <div className="h-24 animate-pulse rounded bg-slate-100" />
          ) : dues?.patientsWithDues ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-md border border-amber-200 bg-amber-50/60 p-3">
                  <p className="text-xs text-amber-900">Total Outstanding Dues</p>
                  <p className="mt-1 text-lg font-bold text-amber-950">
                    {formatINR(dues.totalOutstandingPaise)}
                  </p>
                  <p className="text-[11px] text-amber-800">
                    {dues.unpaidInvoiceCount} unpaid invoice(s)
                  </p>
                </div>
                <div className="rounded-md border border-red-200 bg-red-50/60 p-3">
                  <p className="text-xs text-red-900">Overdue Installments</p>
                  <p className="mt-1 text-lg font-bold text-red-950">
                    {formatINR(dues.overdueTotalPaise)}
                  </p>
                  <p className="text-[11px] text-red-800">
                    {dues.overdueInstallmentCount} overdue installment(s)
                  </p>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-600">Patients with Open Balances</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {dues.patientsWithDues.length}
                  </p>
                </div>
              </div>

              {dues.patientsWithDues.length === 0 ? (
                <p className="text-sm text-slate-600">No outstanding patient balances.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-600 uppercase">
                      <tr>
                        <th className="py-2 pr-3">Patient</th>
                        <th className="px-2 py-2">Mobile</th>
                        <th className="px-2 py-2 text-right">Invoices</th>
                        <th className="px-2 py-2 text-right">Billed</th>
                        <th className="px-2 py-2 text-right">Paid</th>
                        <th className="py-2 pl-3 text-right">Balance Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dues.patientsWithDues.map((p) => (
                        <tr key={p.patientId}>
                          <td className="py-2 pr-3 font-medium text-slate-900">
                            {p.name} <span className="text-slate-600">({p.uhid})</span>
                          </td>
                          <td className="px-2 py-2 text-slate-600">{p.mobile}</td>
                          <td className="px-2 py-2 text-right">{p.invoiceCount}</td>
                          <td className="px-2 py-2 text-right">{formatINR(p.totalBilledPaise)}</td>
                          <td className="px-2 py-2 text-right">{formatINR(p.totalPaidPaise)}</td>
                          <td className="py-2 pl-3 text-right font-semibold text-red-700">
                            {formatINR(p.balancePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {dues.overdueInstallments.length > 0 && (
                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <h4 className="text-xs font-semibold tracking-wide text-red-900 uppercase">
                    Overdue Installment Reminders
                  </h4>
                  <ul className="space-y-2">
                    {dues.overdueInstallments.map((item) => (
                      <li
                        key={item.scheduleItemId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50/40 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">
                            {item.patientName} ({item.patientUhid})
                          </span>{' '}
                          · {item.invoiceRef} · Installment #{item.sequence} due{' '}
                          {formatISTKeyDDMMYYYY(item.dueDateIST)} ({item.daysOverdue}d overdue) ·{' '}
                          <strong>{formatINR(item.remainingPaise)}</strong>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={`tel:${item.patientMobile}`}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Phone className="h-3 w-3" />
                            <span>Call</span>
                          </a>
                          <a
                            href={buildWhatsAppHref(
                              item.patientMobile,
                              `Hello ${item.patientName}, reminder that installment #${item.sequence} (${formatINR(item.remainingPaise)}) for ${item.invoiceRef} was due on ${formatISTKeyDDMMYYYY(item.dueDateIST)}.`,
                            )}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
                          >
                            WhatsApp
                          </a>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* Patient & Visit Counts */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-teal-700" />
            <span>{t('admin.reportsPatientsTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {patientCountsQuery.isError && (
            <Alert variant="error" role="alert">
              {patientCountsQuery.error.message}
            </Alert>
          )}
          {patientCountsQuery.isLoading ? (
            <div className="h-24 animate-pulse rounded bg-slate-100" />
          ) : counts?.byType ? (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-600">Total Registered Patients</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">{counts.totalPatients}</p>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-600">New Registrations (Range)</p>
                  <p className="mt-1 text-lg font-bold text-teal-800">
                    {counts.newRegistrationsInRange}
                  </p>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-600">Total Visits (Range)</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {counts.totalVisitsInRange}
                  </p>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-600">New vs Follow-up Visits</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">
                    {counts.byType.new} New · {counts.byType['follow-up']} Follow-up
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {Object.entries(counts.byStatus).map(([status, count]) => (
                  <Badge key={status} variant="neutral">
                    {status}: {count}
                  </Badge>
                ))}
              </div>

              {counts.byDoctor.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-600 uppercase">
                      <tr>
                        <th className="py-2 pr-3">Doctor</th>
                        <th className="px-2 py-2 text-right">Total Visits</th>
                        <th className="py-2 pl-3 text-right">Completed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {counts.byDoctor.map((row) => (
                        <tr key={row.doctorId}>
                          <td className="py-2 pr-3 font-medium text-slate-900">{row.doctorName}</td>
                          <td className="px-2 py-2 text-right">{row.totalVisits}</td>
                          <td className="py-2 pl-3 text-right font-semibold text-emerald-800">
                            {row.completedVisits}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
