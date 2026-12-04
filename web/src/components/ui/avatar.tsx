import * as AvatarPrimitive from '@radix-ui/react-avatar';
import * as React from 'react';
import { initials } from '../../lib/initials';
import { cn } from '../../lib/utils';

interface AvatarProps extends React.ComponentPropsWithoutRef<
  typeof AvatarPrimitive.Root
> {
  name?: string | null;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const SIZES = {
  sm: 'h-7 w-7 text-[11px]',
  md: 'h-9 w-9 text-xs',
  lg: 'h-12 w-12 text-sm',
};

/** User avatar: the photo when it loads, otherwise the initials of `name`. */
const Avatar = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Root>,
  AvatarProps
>(({ name, src, size = 'md', className, ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn(
      'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-brand font-semibold text-primary-foreground',
      SIZES[size],
      className,
    )}
    {...props}
  >
    {src && (
      <AvatarPrimitive.Image
        src={src}
        alt=""
        className="h-full w-full object-cover"
        referrerPolicy="no-referrer"
      />
    )}
    <AvatarPrimitive.Fallback delayMs={src ? 300 : 0} aria-hidden="true">
      {initials(name)}
    </AvatarPrimitive.Fallback>
  </AvatarPrimitive.Root>
));
Avatar.displayName = 'Avatar';

export { Avatar };
