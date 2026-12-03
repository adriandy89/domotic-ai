import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { takeReturnTarget } from '../../lib/focus-return';
import { cn } from '../../lib/utils';
import { Button } from './button';

/*
 * Modal dialog on Radix (focus trap, Escape, scroll lock, aria-modal,
 * labelled by DialogTitle) behind the original API:
 * <Dialog open onOpenChange><DialogContent onClose>…</DialogContent></Dialog>.
 */

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

/**
 * The element focused before the dialog opened. Dialogs here are controlled
 * (no Radix Trigger), so Radix has nothing to return focus to on close.
 */
const ReturnFocusContext =
  React.createContext<React.RefObject<HTMLElement | null> | null>(null);

function Dialog({ open, onOpenChange, children }: DialogProps) {
  const returnFocus = React.useRef<HTMLElement | null>(null);
  // Layout effect: runs before Radix moves focus into the dialog.
  React.useLayoutEffect(() => {
    if (open) returnFocus.current = takeReturnTarget(document.activeElement);
  }, [open]);
  return (
    <ReturnFocusContext.Provider value={returnFocus}>
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        {children}
      </DialogPrimitive.Root>
    </ReturnFocusContext.Provider>
  );
}

/**
 * What closes the dialog besides its own buttons. `escape` (default): the
 * Escape key, but not a click outside, which loses typed data too easily.
 * `none`: only its buttons, for dialogs that show a secret once.
 */
type DialogDismiss = 'escape' | 'none';

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** Shows a close (X) button that calls this. */
    onClose?: () => void;
    dismiss?: DialogDismiss;
  }
>(
  (
    {
      className,
      children,
      onClose,
      onCloseAutoFocus,
      onEscapeKeyDown,
      onInteractOutside,
      dismiss = 'escape',
      ...props
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const returnFocus = React.useContext(ReturnFocusContext);
    return (
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center p-4">
          <DialogPrimitive.Content
            ref={ref}
            className={cn(
              'pointer-events-auto relative grid w-full max-w-lg gap-4 border border-border bg-card p-6 shadow-lg sm:rounded-lg max-h-[90vh] overflow-y-auto',
              'focus:outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
              className,
            )}
            onCloseAutoFocus={(event) => {
              onCloseAutoFocus?.(event);
              const target = returnFocus?.current;
              if (event.defaultPrevented || !target?.isConnected) return;
              event.preventDefault();
              target.focus();
            }}
            onEscapeKeyDown={(event) => {
              onEscapeKeyDown?.(event);
              if (dismiss === 'none') event.preventDefault();
            }}
            onInteractOutside={(event) => {
              onInteractOutside?.(event);
              event.preventDefault();
            }}
            {...props}
          >
            {children}
            {onClose && (
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100"
                onClick={onClose}
                aria-label={t('common.close')}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    );
  },
);
DialogContent.displayName = 'DialogContent';

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex flex-col space-y-1.5 text-center sm:text-left',
      className,
    )}
    {...props}
  />
);
DialogHeader.displayName = 'DialogHeader';

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2',
      className,
    )}
    {...props}
  />
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      'text-lg font-semibold leading-none tracking-tight text-foreground',
      className,
    )}
    {...props}
  />
));
DialogTitle.displayName = 'DialogTitle';

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-muted-foreground', className)}
    {...props}
  />
));
DialogDescription.displayName = 'DialogDescription';

export {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
};
