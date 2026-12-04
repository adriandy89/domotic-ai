import { describe, expect, it } from 'vitest';
import { editorShortcut, type ShortcutEvent } from './shortcuts';

const key = (k: string, extra: Partial<ShortcutEvent> = {}): ShortcutEvent => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  target: null,
  ...extra,
});

describe('editorShortcut', () => {
  it('maps undo and redo with Ctrl or ⌘', () => {
    expect(editorShortcut(key('z', { ctrlKey: true }))).toBe('undo');
    expect(editorShortcut(key('z', { metaKey: true }))).toBe('undo');
    expect(editorShortcut(key('Z', { ctrlKey: true, shiftKey: true }))).toBe(
      'redo',
    );
    expect(editorShortcut(key('y', { ctrlKey: true }))).toBe('redo');
    expect(editorShortcut(key('z'))).toBeNull();
  });

  it('maps delete, rotate, duplicate and cancel', () => {
    expect(editorShortcut(key('Delete'))).toBe('delete');
    expect(editorShortcut(key('Backspace'))).toBe('delete');
    expect(editorShortcut(key('r'))).toBe('rotate');
    expect(editorShortcut(key('R', { shiftKey: true }))).toBe('rotateLarge');
    expect(editorShortcut(key('d', { ctrlKey: true }))).toBe('duplicate');
    expect(editorShortcut(key('Escape'))).toBe('cancel');
    expect(editorShortcut(key('Enter'))).toBe('finish');
  });

  it('leaves keys typed into fields alone', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(
        editorShortcut(key('Backspace', { target: { tagName } })),
      ).toBeNull();
      expect(
        editorShortcut(key('z', { ctrlKey: true, target: { tagName } })),
      ).toBeNull();
    }
    expect(
      editorShortcut(
        key('r', { target: { tagName: 'DIV', isContentEditable: true } }),
      ),
    ).toBeNull();
    // Escape still cancels from a field.
    expect(
      editorShortcut(key('Escape', { target: { tagName: 'INPUT' } })),
    ).toBe('cancel');
  });

  it('ignores Alt chords and other keys', () => {
    expect(editorShortcut(key('r', { altKey: true }))).toBeNull();
    expect(editorShortcut(key('x'))).toBeNull();
    expect(editorShortcut(key('r', { ctrlKey: true }))).toBeNull();
  });
});
