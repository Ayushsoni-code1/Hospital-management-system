import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Images, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { PublicShowcaseCase } from '../../types/showcase';

export function ShowcaseCaseGalleryView({
  cases,
  availableTags,
  selectedTag,
  onSelectTag,
  isLoading,
  errorMessage,
}: {
  cases: PublicShowcaseCase[];
  availableTags: string[];
  selectedTag: string;
  onSelectTag: (tag: string) => void;
  isLoading: boolean;
  errorMessage?: string;
}) {
  const { t } = useTranslation();
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);

  const activeCase = cases.find((c) => c.id === selectedCaseId) ?? cases[0] ?? null;
  const activeIndex = activeCase ? cases.findIndex((c) => c.id === activeCase.id) : -1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onSelectTag('');
            setSelectedCaseId(null);
          }}
          className={cn(
            'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
            selectedTag === ''
              ? 'border-teal-700 bg-teal-700 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
          )}
        >
          {t('showcase.allTags')}
        </button>
        {availableTags.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => {
              onSelectTag(tag);
              setSelectedCaseId(null);
            }}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              selectedTag.toLowerCase() === tag.toLowerCase()
                ? 'border-teal-700 bg-teal-700 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            {tag}
          </button>
        ))}
      </div>

      {errorMessage && (
        <Alert variant="error" role="alert">
          {errorMessage}
        </Alert>
      )}

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-lg bg-slate-100" />
      ) : !activeCase ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">
          {t('showcase.noPublishedCases')}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Case selector list (tablet-friendly tap targets) */}
          <div className="space-y-2 lg:col-span-4">
            {cases.map((c) => {
              const isSelected = c.id === activeCase.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCaseId(c.id)}
                  className={cn(
                    'w-full rounded-lg border p-3 text-left transition-colors',
                    isSelected
                      ? 'border-teal-700 bg-teal-50/60 ring-1 ring-teal-700'
                      : 'border-slate-200 bg-white hover:bg-slate-50',
                  )}
                >
                  <p className="font-semibold text-slate-900">{c.title}</p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {c.doctorName}
                    {c.durationText ? ` · ${c.durationText}` : ''}
                  </p>
                  {c.tags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {c.tags.map((tag) => (
                        <Badge key={tag} variant="neutral" className="text-[10px]">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Selected case presentation view */}
          <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-8">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">{activeCase.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>{activeCase.doctorName}</span>
                  {activeCase.doctorSpeciality && <span>· {activeCase.doctorSpeciality}</span>}
                  {activeCase.durationText && <span>· Duration: {activeCase.durationText}</span>}
                  {activeCase.ageBand && <span>· Age {activeCase.ageBand}</span>}
                  {activeCase.gender && <span className="capitalize">· {activeCase.gender}</span>}
                </div>
              </div>

              {cases.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label="Previous case"
                    onClick={() => {
                      const prevIdx = (activeIndex - 1 + cases.length) % cases.length;
                      setSelectedCaseId(cases[prevIdx]!.id);
                    }}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-1 text-xs text-slate-500">
                    {activeIndex + 1} / {cases.length}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label="Next case"
                    onClick={() => {
                      const nextIdx = (activeIndex + 1) % cases.length;
                      setSelectedCaseId(cases[nextIdx]!.id);
                    }}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>

            {activeCase.images.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {activeCase.images.map((img) => (
                  <figure
                    key={img.id}
                    className="overflow-hidden rounded-md border border-slate-200 bg-slate-50"
                  >
                    <div className="flex items-center justify-between border-b border-slate-200 bg-white px-2.5 py-1">
                      <Badge variant={img.kind === 'before' ? 'amber' : 'green'}>
                        {img.kind === 'before' ? 'Before' : 'After'}
                      </Badge>
                    </div>
                    <img
                      src={img.url}
                      alt={img.alt}
                      loading="lazy"
                      className="h-56 w-full object-contain bg-slate-100"
                    />
                    {img.caption && (
                      <figcaption className="px-3 py-1.5 text-xs text-slate-700">
                        {img.caption}
                      </figcaption>
                    )}
                  </figure>
                ))}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-md bg-slate-50 p-3">
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Presentation
                </p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-slate-800">
                  {activeCase.story.problem}
                </p>
              </div>
              <div className="rounded-md bg-slate-50 p-3">
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Treatment
                </p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-slate-800">
                  {activeCase.story.treatment}
                </p>
              </div>
              <div className="rounded-md bg-teal-50/70 p-3">
                <p className="text-xs font-semibold tracking-wide text-teal-800 uppercase">
                  Outcome
                </p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-slate-900">
                  {activeCase.story.outcome}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function InConsultationShowcaseModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [selectedTag, setSelectedTag] = useState('');

  const query = useQuery({
    queryKey: ['showcase', 'published', selectedTag],
    queryFn: () =>
      apiFetch<{ cases: PublicShowcaseCase[]; availableTags: string[] }>(
        `/api/showcase${selectedTag ? `?tag=${encodeURIComponent(selectedTag)}` : ''}`,
      ),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('showcase.tabs.consultView')}
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Images className="h-5 w-5 text-teal-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {t('showcase.tabs.consultView')}
              </h2>
              <p className="text-xs text-slate-500">{t('showcase.subtitle')}</p>
            </div>
          </div>
          <Button type="button" variant="ghost" size="sm" aria-label="Close" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <ShowcaseCaseGalleryView
            cases={query.data?.cases ?? []}
            availableTags={query.data?.availableTags ?? []}
            selectedTag={selectedTag}
            onSelectTag={setSelectedTag}
            isLoading={query.isLoading}
            errorMessage={query.isError ? query.error.message : undefined}
          />
        </div>
      </div>
    </div>
  );
}
