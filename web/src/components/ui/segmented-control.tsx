import * as React from 'react';
import { rovingIndex } from '../../lib/roving';
import { cn } from '../../lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  'aria-label'?: string;
  'aria-labelledby'?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  /**
   * `automatic` (default): arrow keys move and select. `manual`: arrow keys
   * only move focus and Enter/Space selects, for options that act right away
   * (a device command per arrow press would drive a cover through every
   * state on the way).
   */
  activation?: 'automatic' | 'manual';
}

/**
 * A small set of mutually exclusive options shown side by side (radio group
 * semantics: one tab stop, arrow keys move and, by default, select).
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  size = 'md',
  disabled,
  className,
  activation = 'automatic',
  ...aria
}: SegmentedControlProps<T>) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const selected = options.findIndex((o) => o.value === value);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const focused = refs.current.findIndex((el) => el === e.target);
    const from = activation === 'manual' && focused >= 0 ? focused : selected;
    const next = rovingIndex(from, e.key, options.length);
    if (next === null) return;
    e.preventDefault();
    if (activation === 'automatic') onValueChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={aria['aria-label']}
      aria-labelledby={aria['aria-labelledby']}
      aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown}
      className={cn(
        'inline-flex items-center gap-1 rounded-lg border border-border bg-muted/50 p-1',
        className,
      )}
    >
      {options.map((option, i) => {
        const checked = i === selected;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked || (selected < 0 && i === 0) ? 0 : -1}
            disabled={disabled}
            onClick={() => onValueChange(option.value)}
            className={cn(
              'inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm',
              checked
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
