import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Search, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatINR } from '../../lib/format';
import type {
  AttachmentItem,
  PatientRecord,
  PatientSearchItem,
  PatientSummary,
} from '../../types/patient';
import { PatientAttachmentsPanel } from '../patients/PatientAttachmentsPanel';
import { PatientProfilePanel } from '../patients/PatientProfilePanel';
import { PatientRegistrationForm } from '../patients/PatientRegistrationForm';
import { ReceptionBillsPanel } from '../billing/ReceptionBillsPanel';
import { ReceptionPaymentsPanel } from '../billing/ReceptionPaymentsPanel';
import { ReceptionDispensePanel } from '../pharmacy/ReceptionDispensePanel';
import { NextAppointmentsPanel } from '../appointments/NextAppointmentsPanel';
import { ReceptionQueueBoard } from '../visits/ReceptionQueueBoard';
import type { AppointmentListResponse } from '../../types/appointment';

type ReceptionTab =
  'register' | 'profile' | 'files' | 'appointments' | 'payments' | 'dispense' | 'bill';

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

const VALID_TABS = new Set<ReceptionTab>([
  'register',
  'profile',
  'files',
  'appointments',
  'payments',
  'dispense',
  'bill',
]);

export function ReceptionPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedPatientId = searchParams.get('patientId');
  const rawTab = searchParams.get('tab') as ReceptionTab | null;
  const activeTab: ReceptionTab =
    rawTab && VALID_TABS.has(rawTab) ? rawTab : selectedPatientId ? 'profile' : 'register';

  const setActiveTab = (nextTab: ReceptionTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', nextTab);
      return next;
    });
  };

  const [searchText, setSearchText] = useState('');
  const debouncedSearch = useDebouncedValue(searchText.trim(), 250);
  const [focusRegisterCount, setFocusRegisterCount] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Keyboard shortcuts: / search, N new patient, P payment, B bill
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingElement(e.target)) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'register');
          return next;
        });
        setFocusRegisterCount((c) => c + 1);
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'appointments');
          return next;
        });
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'payments');
          return next;
        });
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'dispense');
          return next;
        });
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'bill');
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setSearchParams]);

  const searchQuery = useQuery({
    queryKey: ['patients', 'search', debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ page: '1', limit: '20' });
      if (debouncedSearch) {
        params.set('q', debouncedSearch);
      }
      return apiFetch<{
        items: PatientSearchItem[];
        total: number;
      }>(`/api/patients?${params.toString()}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['patients', 'detail', selectedPatientId],
    queryFn: () =>
      apiFetch<{
        patient: PatientRecord;
        summary: PatientSummary;
        attachments: AttachmentItem[];
      }>(`/api/patients/${selectedPatientId}`),
    enabled: Boolean(selectedPatientId),
  });

  const appointmentBadgeQuery = useQuery({
    queryKey: ['appointments', 'badge-counts'],
    queryFn: () => apiFetch<AppointmentListResponse>('/api/appointments?bucket=today'),
    staleTime: 30_000,
  });
  const dueAppointmentCount =
    (appointmentBadgeQuery.data?.counts?.overdue ?? 0) +
    (appointmentBadgeQuery.data?.counts?.today ?? 0);

  const selectPatient = (
    patientId: string,
    nextTab: ReceptionTab = 'profile',
    invoiceId?: string,
  ) => {
    const params: Record<string, string> = { patientId, tab: nextTab };
    if (invoiceId) params.invoiceId = invoiceId;
    setSearchParams(params);
  };

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t('reception.title')}</h1>
          <p className="text-xs text-slate-600">{t('reception.subtitle')}</p>
        </div>
        <p className="text-xs text-slate-600">{t('reception.privacyNotice')}</p>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* Left pane: Search + Live Queue */}
        <div className="no-print w-full shrink-0 space-y-4 lg:w-96">
          <Card>
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-teal-700" />
                <span>{t('reception.searchHeading')}</span>
              </CardTitle>
              <CardDescription className="text-xs">{t('reception.searchHint')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 pt-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-600" />
                <Input
                  ref={searchInputRef}
                  type="search"
                  aria-label={t('reception.searchPlaceholder')}
                  placeholder={t('reception.searchPlaceholder')}
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  className="pl-9"
                />
              </div>

              {searchQuery.isLoading ? (
                <div className="space-y-2" aria-label="Loading patients">
                  {[1, 2, 3].map((row) => (
                    <div
                      key={row}
                      className="h-16 animate-pulse rounded-md border border-slate-100 bg-slate-100"
                    />
                  ))}
                </div>
              ) : searchQuery.isError ? (
                <Alert variant="error" role="alert">
                  {searchQuery.error.message}
                </Alert>
              ) : (searchQuery.data?.items.length ?? 0) === 0 ? (
                <p className="py-4 text-center text-sm text-slate-600">
                  {t('app.noSearchMatches')}
                </p>
              ) : (
                <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {searchQuery.data!.items.map((item) => {
                    const isSelected = item.id === selectedPatientId;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => selectPatient(item.id, 'profile')}
                          className={cn(
                            'w-full rounded-md border p-2.5 text-left transition-colors',
                            isSelected
                              ? 'border-teal-600 bg-teal-50/60'
                              : 'border-slate-200 bg-white hover:bg-slate-50',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-slate-900">
                              {item.name}
                            </span>
                            <Badge variant={item.statusBadge === 'RETURNING' ? 'blue' : 'green'}>
                              {t(`patients.badges.${item.statusBadge}`)}
                            </Badge>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                            <span>{item.uhid}</span>
                            <span>·</span>
                            <span>{item.mobile}</span>
                            {item.displayAgeYears !== null && (
                              <>
                                <span>·</span>
                                <span>
                                  {item.displayAgeYears}y {item.gender?.[0]?.toUpperCase() ?? ''}
                                </span>
                              </>
                            )}
                          </div>
                          {(item.allergies.length > 0 || item.outstandingBalancePaise > 0) && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {item.allergies.length > 0 && (
                                <Badge variant="red" className="gap-1">
                                  <AlertCircle className="h-3 w-3" />
                                  <span>Allergy</span>
                                </Badge>
                              )}
                              {item.outstandingBalancePaise > 0 && (
                                <Badge variant="amber">
                                  Due {formatINR(item.outstandingBalancePaise)}
                                </Badge>
                              )}
                            </div>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <ReceptionQueueBoard
            selectedPatient={detailQuery.data?.patient ?? null}
            onSelectPatient={(id) => selectPatient(id, 'profile')}
          />
        </div>

        {/* Right pane: Patient Work Panel tabs */}
        <div className="min-w-0 flex-1 space-y-4">
          <div
            role="tablist"
            aria-label="Patient workspace tabs"
            onKeyDown={(e) => {
              const allTabs: ReceptionTab[] = [
                'register',
                'profile',
                'files',
                'appointments',
                'payments',
                'dispense',
                'bill',
              ];
              const enabledTabs = allTabs.filter(
                (tabId) => selectedPatientId || (tabId !== 'profile' && tabId !== 'files'),
              );
              const idx = enabledTabs.indexOf(activeTab);
              if (idx < 0) return;
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                setActiveTab(enabledTabs[(idx + 1) % enabledTabs.length]!);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setActiveTab(enabledTabs[(idx - 1 + enabledTabs.length) % enabledTabs.length]!);
              } else if (e.key === 'Home') {
                e.preventDefault();
                setActiveTab(enabledTabs[0]!);
              } else if (e.key === 'End') {
                e.preventDefault();
                setActiveTab(enabledTabs[enabledTabs.length - 1]!);
              }
            }}
            className="no-print flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1"
          >
            {(
              [
                { id: 'register', label: t('reception.tabs.register') },
                {
                  id: 'profile',
                  label: t('reception.tabs.profile'),
                  disabled: !selectedPatientId,
                },
                { id: 'files', label: t('reception.tabs.files'), disabled: !selectedPatientId },
                {
                  id: 'appointments',
                  label: t('reception.tabs.appointments'),
                  badgeCount: dueAppointmentCount,
                },
                { id: 'payments', label: t('reception.tabs.payments') },
                { id: 'dispense', label: t('reception.tabs.dispense') },
                { id: 'bill', label: t('reception.tabs.bill') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={activeTab === tab.id}
                disabled={'disabled' in tab ? tab.disabled : false}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  activeTab === tab.id
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-600',
                )}
              >
                <span>{tab.label}</span>
                {'badgeCount' in tab && tab.badgeCount > 0 && (
                  <Badge
                    variant={activeTab === tab.id ? 'neutral' : 'amber'}
                    className={activeTab === tab.id ? 'bg-white/20 text-white' : ''}
                  >
                    {tab.badgeCount}
                  </Badge>
                )}
              </button>
            ))}
          </div>

          {activeTab === 'register' && (
            <PatientRegistrationForm
              focusTrigger={focusRegisterCount}
              onRegistered={(patient) => selectPatient(patient.id, 'profile')}
              onOpenExisting={(id) => selectPatient(id, 'profile')}
            />
          )}

          {activeTab === 'profile' && (
            <>
              {!selectedPatientId ? (
                <Alert variant="info">{t('reception.selectPatientPrompt')}</Alert>
              ) : detailQuery.isLoading ? (
                <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-slate-100" />
              ) : detailQuery.isError ? (
                <Alert variant="error" role="alert">
                  {detailQuery.error.message}
                </Alert>
              ) : detailQuery.data?.patient ? (
                <PatientProfilePanel
                  key={detailQuery.data.patient.id}
                  patient={detailQuery.data.patient}
                  summary={detailQuery.data.summary}
                />
              ) : null}
            </>
          )}

          {activeTab === 'files' && (
            <>
              {!selectedPatientId ? (
                <Alert variant="info">{t('reception.selectPatientPrompt')}</Alert>
              ) : detailQuery.isLoading ? (
                <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-slate-100" />
              ) : detailQuery.isError ? (
                <Alert variant="error" role="alert">
                  {detailQuery.error.message}
                </Alert>
              ) : detailQuery.data?.patient ? (
                <PatientAttachmentsPanel
                  key={detailQuery.data.patient.id}
                  patientId={detailQuery.data.patient.id}
                  attachments={detailQuery.data.attachments}
                />
              ) : null}
            </>
          )}

          {activeTab === 'appointments' && (
            <NextAppointmentsPanel
              selectedPatient={detailQuery.data?.patient ?? null}
              onSelectPatient={(id) => selectPatient(id, 'profile')}
            />
          )}

          {activeTab === 'payments' && (
            <ReceptionPaymentsPanel
              selectedPatient={detailQuery.data?.patient ?? null}
              onSelectPatient={(id) => selectPatient(id, 'payments')}
              onOpenBillTab={(invoiceId) => {
                if (selectedPatientId) {
                  selectPatient(selectedPatientId, 'bill', invoiceId);
                }
              }}
            />
          )}

          {activeTab === 'dispense' && (
            <ReceptionDispensePanel
              key={selectedPatientId ?? 'none'}
              selectedPatient={detailQuery.data?.patient ?? null}
              selectedPatientSummary={detailQuery.data?.summary ?? null}
              onSelectPatient={(id) => selectPatient(id, 'dispense')}
              onOpenPayments={() => {
                if (selectedPatientId) {
                  selectPatient(selectedPatientId, 'payments');
                }
              }}
              onOpenBill={(invoiceId, patientId) => {
                const targetId = patientId ?? selectedPatientId;
                if (targetId) {
                  selectPatient(targetId, 'bill', invoiceId);
                }
              }}
            />
          )}

          {activeTab === 'bill' && (
            <ReceptionBillsPanel
              key={selectedPatientId ?? 'none'}
              selectedPatient={detailQuery.data?.patient ?? null}
              initialInvoiceId={searchParams.get('invoiceId')}
              onSelectPatient={(id, invoiceId) => selectPatient(id, 'bill', invoiceId)}
              onSelectInvoice={(invoiceId) => {
                if (selectedPatientId) {
                  setSearchParams({
                    patientId: selectedPatientId,
                    tab: 'bill',
                    invoiceId,
                  });
                }
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
