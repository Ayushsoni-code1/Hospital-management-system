import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalDialogProps {
  onClose: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  testId?: string;
  backdropClassName?: string;
  panelClassName?: string;
  closeOnBackdrop?: boolean;
  children: ReactNode;
}

export function ModalDialog({
  onClose,
  labelledBy,
  ariaLabel,
  testId,
  backdropClassName,
  panelClassName,
  closeOnBackdrop = true,
  children,
}: ModalDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;

    if (panel) {
      const autoTarget = panel.querySelector<HTMLElement>('[data-autofocus]');
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      const target = autoTarget ?? firstFocusable ?? panel;
      target.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;

      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);

      if (focusables.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || !panelRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !panelRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <div
      className={cn(
        'modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4',
        backdropClassName,
      )}
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onCloseRef.current();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        data-testid={testId}
        tabIndex={-1}
        className={cn(
          'modal-panel-enter w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl focus:outline-none',
          panelClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
