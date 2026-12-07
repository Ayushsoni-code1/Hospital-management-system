import {
  Clock,
  PauseCircle,
  PlayCircle,
  CheckCircle2,
  XCircle,
  UserCheck,
  CalendarClock,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';
import type { VisitStatus } from '../../types/visit';

const STATUS_STYLES: Record<VisitStatus, string> = {
  Expected: 'border-teal-300 bg-teal-50 text-teal-950',
  Arrived: 'border-blue-300 bg-blue-50 text-blue-950',
  Waiting: 'border-amber-400 bg-amber-50 text-amber-950',
  'On Hold': 'border-red-300 bg-red-50 text-red-950',
  'In Consultation': 'border-emerald-300 bg-emerald-50 text-emerald-950',
  Completed: 'border-slate-300 bg-slate-100 text-slate-800',
  Cancelled: 'border-slate-300 bg-slate-100 text-slate-700',
  'No-show': 'border-slate-300 bg-slate-100 text-slate-700',
};

const STATUS_ICONS: Record<VisitStatus, typeof Clock> = {
  Expected: CalendarClock,
  Arrived: UserCheck,
  Waiting: Clock,
  'On Hold': PauseCircle,
  'In Consultation': PlayCircle,
  Completed: CheckCircle2,
  Cancelled: XCircle,
  'No-show': XCircle,
};

export function VisitStatusBadge({
  status,
  className,
}: {
  status: VisitStatus;
  className?: string;
}) {
  const { t } = useTranslation();
  const Icon = STATUS_ICONS[status];

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
        STATUS_STYLES[status],
        className,
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{t(`visits.statuses.${status}`)}</span>
    </span>
  );
}
