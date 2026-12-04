import { describe, expect, it } from 'vitest';
import { isCustomPlanUrl } from './plan-image';

describe('isCustomPlanUrl', () => {
  it.each([
    'https://example.com/plan.jpg',
    'https://cdn.example.com/a/plan.png?v=2',
  ])('accepts %s', (value) => {
    expect(isCustomPlanUrl(value)).toBe(true);
  });

  it.each([
    ['plain http (blocked on the https site)', 'http://example.com/plan.jpg'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:image/png;base64,AAAA'],
    ['credentials', 'https://user:pass@example.com/plan.jpg'],
    ['a quote', 'https://example.com/a"b.jpg'],
    ['whitespace', 'https://example.com/a b.jpg'],
    ['too long', `https://example.com/${'a'.repeat(490)}.jpg`],
    ['not a URL', 'plan.jpg'],
  ])('refuses %s', (_, value) => {
    expect(isCustomPlanUrl(value)).toBe(false);
  });
});
