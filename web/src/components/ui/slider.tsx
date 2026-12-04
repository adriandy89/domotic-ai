import * as SliderPrimitive from '@radix-ui/react-slider';
import * as React from 'react';
import { cn } from '../../lib/utils';

/** Single-thumb slider on Radix (keyboard: arrows, PageUp/Down, Home/End). */
const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
    /** Accessible name of the thumb (the root is not focusable). */
    thumbLabel?: string;
  }
>(({ className, thumbLabel, onPointerDown, ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    className={cn(
      'relative flex w-full touch-pan-y select-none items-center py-1.5 data-[disabled]:opacity-50',
      className,
    )}
    onPointerDown={(event) => {
      onPointerDown?.(event);
      // Touch: only the thumb drags. A finger landing on the track is usually
      // scrolling the page; Radix would jump the value there and commit it.
      if (
        event.pointerType === 'touch' &&
        !(event.target as Element).closest('[role="slider"]')
      )
        event.preventDefault();
    }}
    {...props}
  >
    <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted">
      <SliderPrimitive.Range className="absolute h-full bg-primary" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb
      aria-label={thumbLabel}
      // touch-none: dragging the thumb never scrolls; the ::after pad makes
      // a 32px touch target around the 16px knob.
      className="relative block h-4 w-4 touch-none rounded-full border-2 border-primary bg-background shadow transition-colors after:absolute after:-inset-2 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none"
    />
  </SliderPrimitive.Root>
));
Slider.displayName = 'Slider';

export { Slider };
