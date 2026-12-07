import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${seconds}s`;
}

export function WaitTimer({
  waitingAccumulatedMs,
  waitingSince,
  active,
}: {
  waitingAccumulatedMs: number;
  waitingSince: string | null;
  active: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!active || !waitingSince) return;
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [active, waitingSince]);

  const liveDelta =
    active && waitingSince ? Math.max(0, nowMs - new Date(waitingSince).getTime()) : 0;
  const totalMs = Math.max(0, waitingAccumulatedMs + liveDelta);

  return (
    <span
      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700"
      title="Time spent in Arrived & Waiting"
    >
      <Clock className="h-3 w-3 text-slate-500" aria-hidden="true" />
      <span>{formatDuration(totalMs)}</span>
    </span>
  );
}
