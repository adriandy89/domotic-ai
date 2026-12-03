import { describe, expect, it } from 'vitest';
import { cn } from './utils';

// The theme utilities are not colours: tailwind-merge must not drop them when
// a colour of the same family follows.
describe('cn with theme utilities', () => {
  it('keeps the themed shadows next to a shadow colour', () => {
    expect(cn('shadow-glow', 'shadow-primary/20')).toBe(
      'shadow-glow shadow-primary/20',
    );
    expect(cn('shadow-card', 'shadow-black/10')).toBe(
      'shadow-card shadow-black/10',
    );
  });

  it('treats shadow-card and shadow-glow as shadow sizes', () => {
    expect(cn('shadow-card', 'shadow-glow')).toBe('shadow-glow');
    expect(cn('shadow-lg', 'shadow-glow')).toBe('shadow-glow');
  });

  it('keeps the brand gradient next to a background colour', () => {
    expect(cn('bg-brand', 'bg-card')).toBe('bg-brand bg-card');
  });

  it('keeps text-brand next to a text colour', () => {
    expect(cn('text-brand', 'text-foreground')).toBe(
      'text-brand text-foreground',
    );
  });
});
