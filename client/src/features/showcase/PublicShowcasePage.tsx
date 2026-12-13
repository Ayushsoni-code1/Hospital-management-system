import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { apiFetch } from '../../lib/api';
import type { PublicShowcaseCase } from '../../types/showcase';
import { ShowcaseCaseGalleryView } from './InConsultationShowcaseModal';

export function PublicShowcaseDisabledPage() {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t('showcase.title')}</CardTitle>
          <CardDescription>{t('showcase.publicDisabled')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/login"
            className="text-sm font-medium text-teal-700 underline hover:text-teal-800"
          >
            Staff Sign In
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

export function PublicShowcasePage() {
  const { t } = useTranslation();
  const [selectedTag, setSelectedTag] = useState('');

  const query = useQuery({
    queryKey: ['showcase', 'public', selectedTag],
    queryFn: () =>
      apiFetch<{
        cases: PublicShowcaseCase[];
        availableTags: string[];
        clinic: { name: string; logoUrl: string | null };
      }>(`/api/showcase/public${selectedTag ? `?tag=${encodeURIComponent(selectedTag)}` : ''}`),
  });

  const clinicName = query.data?.clinic.name ?? t('app.defaultClinicName');
  const logoUrl = query.data?.clinic.logoUrl ?? null;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white px-4 py-4 sm:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {logoUrl && (
              <img src={logoUrl} alt={clinicName} className="h-10 w-10 rounded object-contain" />
            )}
            <div>
              <h1 className="text-lg font-semibold text-slate-900">{clinicName}</h1>
              <p className="text-xs text-slate-600">{t('showcase.subtitle')}</p>
            </div>
          </div>
          <Link
            to="/login"
            className="text-xs font-medium text-teal-700 underline hover:text-teal-800"
          >
            Staff Sign In
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl p-4 sm:p-8">
        <ShowcaseCaseGalleryView
          cases={query.data?.cases ?? []}
          availableTags={query.data?.availableTags ?? []}
          selectedTag={selectedTag}
          onSelectTag={setSelectedTag}
          isLoading={query.isLoading}
          errorMessage={query.isError ? query.error.message : undefined}
        />
      </main>
    </div>
  );
}
