import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'destructive' | 'ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-teal-700 text-white hover:bg-teal-800',
  secondary: 'bg-slate-200 text-slate-900 hover:bg-slate-300',
  outline: 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
  destructive: 'bg-red-700 text-white hover:bg-red-800',
  ghost: 'bg-transparent text-slate-700 hover:bg-slate-100',
};

const disabledVariantClasses: Record<ButtonVariant, string> = {
  primary: 'disabled:bg-slate-200 disabled:text-slate-600',
  secondary: 'disabled:bg-slate-100 disabled:text-slate-600',
  outline: 'disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-600',
  destructive: 'disabled:bg-slate-200 disabled:text-slate-600',
  ghost: 'disabled:text-slate-600',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'min-h-11 sm:min-h-9 px-3 py-1.5 text-sm',
  md: 'min-h-11 sm:min-h-10 px-4 py-2 text-sm',
  lg: 'min-h-11 px-5 py-2.5 text-base',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-[color,background-color,border-color,transform] duration-150 ease-out active:scale-[0.97] disabled:active:scale-100',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2',
        'disabled:cursor-not-allowed',
        variantClasses[variant],
        disabledVariantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  ),
);

Button.displayName = 'Button';
