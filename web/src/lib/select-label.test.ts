import { createElement, Fragment, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { findItemLabel } from './select-label';

function Item(props: { value: string; children?: ReactNode }) {
  return props.children ?? null;
}
function Content(props: { children?: ReactNode }) {
  return props.children ?? null;
}
const isItem = (type: unknown) => type === Item;

const tree = createElement(
  Fragment,
  null,
  createElement('button', null, 'trigger'),
  createElement(
    Content,
    null,
    createElement(Item, { value: 'en' }, 'English'),
    createElement(Item, { value: 'es' }, 'Español'),
    createElement(
      'div',
      null,
      createElement(Item, { value: 'fr' }, 'Français'),
    ),
    [createElement(Item, { key: 'x', value: 'x' }, 'Mapped item')],
  ),
);

describe('findItemLabel', () => {
  it('returns the children of the item with that value', () => {
    expect(findItemLabel(tree, 'es', isItem)).toBe('Español');
  });

  it('searches nested elements and arrays', () => {
    expect(findItemLabel(tree, 'fr', isItem)).toBe('Français');
    expect(findItemLabel(tree, 'x', isItem)).toBe('Mapped item');
  });

  it('returns undefined when no item matches', () => {
    expect(findItemLabel(tree, 'de', isItem)).toBeUndefined();
    expect(findItemLabel(null, 'es', isItem)).toBeUndefined();
  });

  it('ignores non-item elements carrying a value prop', () => {
    const t = createElement('option', { value: 'es' }, 'not an item');
    expect(findItemLabel(t, 'es', isItem)).toBeUndefined();
  });
});

describe('findItemLabel (defensive)', () => {
  it('returns undefined instead of throwing on non-node children', () => {
    // e.g. <Trans>{{ name }}</Trans> interpolation objects inside a Select.
    const odd = createElement(Content, null, {
      name: 'x',
    } as unknown as ReactNode);
    expect(findItemLabel(odd, 'es', isItem)).toBeUndefined();
  });
});
