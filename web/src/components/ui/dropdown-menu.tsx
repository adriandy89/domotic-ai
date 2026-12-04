import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import * as React from 'react';
import { rememberOpener } from '../../lib/focus-return';
import { cn } from '../../lib/utils';

/*
 * Dropdown menu on Radix (focus management, arrow keys, typeahead, Escape,
 * collision-aware placement) behind the original controlled API:
 * <DropdownMenu open onOpenChange trigger align>…<DropdownMenuItem onClick>.
 * `trigger` must be a single element that forwards its ref (e.g. <Button>).
 */

interface DropdownMenuProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: 'left' | 'right';
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
  /** Accessible name for the menu (defaults to the trigger's). */
  'aria-label'?: string;
  /** Call `e.preventDefault()` to keep focus where an item moved it. */
  onCloseAutoFocus?: (event: Event) => void;
}

/** The menu's trigger, remembered when an item opens a dialog. */
const TriggerContext =
  React.createContext<React.RefObject<HTMLButtonElement | null> | null>(null);

function useRememberTrigger(onSelect?: (event: Event) => void) {
  const trigger = React.useContext(TriggerContext);
  return (event: Event) => {
    rememberOpener(trigger?.current ?? null);
    onSelect?.(event);
  };
}

export function DropdownMenu({
  open,
  onOpenChange,
  trigger,
  children,
  align = 'right',
  side = 'bottom',
  className,
  'aria-label': ariaLabel,
  onCloseAutoFocus,
}: DropdownMenuProps) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenuPrimitive.Root
      open={open}
      onOpenChange={onOpenChange}
      modal={false}
    >
      <DropdownMenuPrimitive.Trigger asChild ref={triggerRef}>
        {trigger}
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align={align === 'right' ? 'end' : 'start'}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          aria-label={ariaLabel}
          onCloseAutoFocus={onCloseAutoFocus}
          className={cn(
            'z-[100] min-w-[160px] overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
            className,
          )}
        >
          <TriggerContext.Provider value={triggerRef}>
            {children}
          </TriggerContext.Provider>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}

const itemBase =
  'relative flex w-full cursor-pointer select-none items-center gap-2 rounded-md px-3 py-2 text-sm outline-none transition-colors focus:bg-muted data-[highlighted]:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50';

interface DropdownMenuItemProps extends Omit<
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item>,
  'asChild'
> {
  variant?: 'default' | 'destructive';
}

export function DropdownMenuItem({
  className,
  variant = 'default',
  onSelect,
  ...props
}: DropdownMenuItemProps) {
  const handleSelect = useRememberTrigger(onSelect);
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        itemBase,
        variant === 'destructive' && 'text-destructive',
        className,
      )}
      onSelect={handleSelect}
      {...props}
    />
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      className={cn(
        'px-3 py-1.5 text-xs font-medium text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}

export const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

export function DropdownMenuRadioItem({
  className,
  children,
  onSelect,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem>) {
  const handleSelect = useRememberTrigger(onSelect);
  return (
    <DropdownMenuPrimitive.RadioItem
      className={cn(itemBase, 'pr-8', className)}
      onSelect={handleSelect}
      {...props}
    >
      {children}
      <DropdownMenuPrimitive.ItemIndicator className="absolute right-2 flex items-center">
        <Check className="h-4 w-4 text-primary" />
      </DropdownMenuPrimitive.ItemIndicator>
    </DropdownMenuPrimitive.RadioItem>
  );
}
