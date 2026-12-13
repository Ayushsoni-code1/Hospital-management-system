import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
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
import { apiFetch } from '../../lib/api';
import type { PublicShowcaseCase } from '../../types/showcase';

export const KIOSK_ROTATION_MS = 8000;

export function ShowcaseDisplayPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tokenFromUrl = searchParams.get('token')?.trim() ?? '';
  const [manualToken, setManualToken] = useState('');
  const [paused, setPaused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const kioskQuery = useQuery({
    queryKey: ['showcase', 'kiosk', tokenFromUrl],
    queryFn: () =>
      apiFetch<{
        cases: PublicShowcaseCase[];
        clinic: { name: string; logoUrl: string | null };
        kioskLabel: string;
      }>('/api/showcase/kiosk', {
        headers: {
          'X-Kiosk-Token': tokenFromUrl,
        },
      }),
    enabled: tokenFromUrl.length > 0,
    retry: false,
    refetchInterval: 30_000,
  });

  const cases = kioskQuery.data?.cases ?? [];
  const safeIndex = cases.length > 0 ? activeIndex % cases.length : 0;
  const activeCase = cases[safeIndex] ?? null;

  useEffect(() => {
    if (paused || cases.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % cases.length);
    }, KIOSK_ROTATION_MS);
    return () => window.clearInterval(timer);
  }, [paused, cases.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'ArrowRight' && cases.length > 1) {
        setActiveIndex((prev) => (prev + 1) % cases.length);
      } else if (e.key === 'ArrowLeft' && cases.length > 1) {
        setActiveIndex((prev) => (prev - 1 + cases.length) % cases.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cases.length]);

  if (!tokenFromUrl) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900 p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>{t('showcase.display.title')}</CardTitle>
            <CardDescription>{t('showcase.display.enterTokenPrompt')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualToken.trim()) return;
                setSearchParams({ token: manualToken.trim() });
              }}
            >
              <Input
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Paste kiosk display token..."
                aria-label="Kiosk display token"
              />
              <Button type="submit" className="w-full">
                Launch Display
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (kioskQuery.isError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900 p-6">
        <div className="w-full max-w-lg rounded-xl bg-white p-8 shadow-2xl">
          <Alert variant="error" role="alert">
            {t('showcase.display.invalidToken')}
          </Alert>
        </div>
      </div>
    );
  }

  const clinicName = kioskQuery.data?.clinic.name ?? t('app.defaultClinicName');
  const logoUrl = kioskQuery.data?.clinic.logoUrl ?? null;

  return (
    <div
      role="region"
      aria-label={t('showcase.display.title')}
      data-testid="kiosk-slideshow-surface"
      onClick={() => setPaused((p) => !p)}
      className="flex min-h-screen cursor-pointer flex-col justify-between bg-slate-950 p-6 text-white select-none sm:p-10"
    >
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="flex items-center gap-4">
          {logoUrl && (
            <img
              src={logoUrl}
              alt={clinicName}
              className="h-14 w-14 rounded-lg bg-white object-contain p-1.5"
            />
          )}
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {clinicName}
            </h1>
            <p className="text-sm text-slate-300 sm:text-base">{t('showcase.display.title')}</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span
            data-testid="kiosk-playback-status"
            className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200"
          >
            {paused ? (
              <Pause className="h-4 w-4 text-amber-400" />
            ) : (
              <Play className="h-4 w-4 text-teal-400" />
            )}
            <span>{paused ? t('showcase.display.paused') : t('showcase.display.autoPlaying')}</span>
          </span>
        </div>
      </header>

      {/* Main Slide */}
      <main className="my-6 flex flex-1 items-center justify-center">
        {kioskQuery.isLoading ? (
          <div className="h-96 w-full max-w-6xl animate-pulse rounded-2xl bg-slate-900" />
        ) : !activeCase ? (
          <div className="max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center text-xl text-slate-300">
            {t('showcase.display.noCases')}
          </div>
        ) : (
          <article className="grid w-full max-w-6xl gap-8 rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl sm:p-10 lg:grid-cols-12">
            {/* Story column */}
            <div className="flex flex-col justify-between space-y-6 lg:col-span-6">
              <div className="space-y-4">
                {activeCase.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {activeCase.tags.map((tag) => (
                      <Badge key={tag} variant="teal" className="px-3 py-1 text-sm">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}

                <h2 className="text-3xl leading-tight font-bold text-white sm:text-4xl">
                  {activeCase.title}
                </h2>

                <p className="text-lg text-teal-300">
                  {activeCase.doctorName}
                  {activeCase.doctorSpeciality ? ` · ${activeCase.doctorSpeciality}` : ''}
                  {activeCase.durationText ? ` · ${activeCase.durationText}` : ''}
                  {activeCase.ageBand ? ` · Age ${activeCase.ageBand}` : ''}
                  {activeCase.gender ? ` · ${activeCase.gender}` : ''}
                </p>
              </div>

              <div className="space-y-4 text-lg leading-relaxed">
                <div className="rounded-xl bg-slate-800/70 p-4">
                  <p className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                    Condition
                  </p>
                  <p className="mt-1 text-slate-100">{activeCase.story.problem}</p>
                </div>
                <div className="rounded-xl bg-slate-800/70 p-4">
                  <p className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                    Treatment
                  </p>
                  <p className="mt-1 text-slate-100">{activeCase.story.treatment}</p>
                </div>
                <div className="rounded-xl border border-teal-700/50 bg-teal-950/60 p-4">
                  <p className="text-xs font-semibold tracking-wider text-teal-300 uppercase">
                    Outcome
                  </p>
                  <p className="mt-1 font-medium text-white">{activeCase.story.outcome}</p>
                </div>
              </div>
            </div>

            {/* Images column */}
            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-6">
              {activeCase.images.length === 0 ? (
                <div className="col-span-2 flex items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-10 text-lg text-slate-400">
                  Anonymized Clinical Case Summary
                </div>
              ) : (
                activeCase.images.map((img) => (
                  <figure
                    key={img.id}
                    className="flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
                  >
                    <div className="flex items-center justify-between bg-slate-800 px-3 py-1.5">
                      <Badge
                        variant={img.kind === 'before' ? 'amber' : 'green'}
                        className="text-xs"
                      >
                        {img.kind === 'before' ? 'Before' : 'After'}
                      </Badge>
                    </div>
                    <img
                      src={img.url}
                      alt={img.alt}
                      loading="lazy"
                      className="h-56 w-full flex-1 bg-slate-900 object-contain"
                    />
                    {img.caption && (
                      <figcaption className="px-3 py-2 text-sm text-slate-200">
                        {img.caption}
                      </figcaption>
                    )}
                  </figure>
                ))
              )}
            </div>
          </article>
        )}
      </main>

      {/* Bottom Controls */}
      <footer
        className="flex items-center justify-between border-t border-slate-800 pt-4 text-sm text-slate-400"
        onClick={(e) => e.stopPropagation()}
      >
        <span>
          {cases.length > 0 ? `Case ${safeIndex + 1} of ${cases.length}` : 'Waiting room display'}
        </span>

        {cases.length > 1 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Previous slide"
              onClick={() => setActiveIndex((prev) => (prev - 1 + cases.length) % cases.length)}
              className="rounded-md border border-slate-700 bg-slate-900 p-2 text-slate-200 hover:bg-slate-800"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="Next slide"
              onClick={() => setActiveIndex((prev) => (prev + 1) % cases.length)}
              className="rounded-md border border-slate-700 bg-slate-900 p-2 text-slate-200 hover:bg-slate-800"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        )}
      </footer>
    </div>
  );
}
