import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type AlertVariant = 'info' | 'warning' | 'error' | 'success';

const alertVariants: Record<AlertVariant, string> = {
  info: 'border-slate-200 bg-slate-50 text-slate-800',
  warning: 'border-amber-300 bg-amber-50 text-amber-950',
  error: 'border-red-300 bg-red-50 text-red-900',
  success: 'border-emerald-300 bg-emerald-50 text-emerald-950',
};

export function Alert({
  className,
  variant = 'info',
  role = 'status',
  ...props
}: HTMLAttributes<HTMLDivElement> & { variant?: AlertVariant }) {
  return (
    <div
      role={role}
      className={cn('rounded-md border px-4 py-3 text-sm', alertVariants[variant], className)}
      {...props}
    />
  );
}
