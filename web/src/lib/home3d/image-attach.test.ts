import { describe, expect, it } from 'vitest';
import {
  IMAGE_MAX_BASE64,
  IMAGE_MAX_SIDE,
  fitWithin,
  imageFromDataUrl,
  isAttachable,
} from './image-attach';

describe('fitWithin', () => {
  it('scales the longest side down to the limit, keeping the shape', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(1000, 5000)).toEqual({ width: 320, height: 1600 });
    expect(fitWithin(3000, 3000, 1200)).toEqual({ width: 1200, height: 1200 });
  });

  it('never makes an image bigger, nor smaller than a pixel', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(IMAGE_MAX_SIDE, 1)).toEqual({
      width: IMAGE_MAX_SIDE,
      height: 1,
    });
    expect(fitWithin(100_000, 10)).toEqual({ width: 1600, height: 1 });
  });
});

describe('imageFromDataUrl', () => {
  it('splits a base64 data URL of a known type', () => {
    expect(imageFromDataUrl('data:image/jpeg;base64,/9j/4AAQ')).toEqual({
      mediaType: 'image/jpeg',
      data: '/9j/4AAQ',
    });
    expect(imageFromDataUrl('data:image/webp;base64,UklGRg==')).toEqual({
      mediaType: 'image/webp',
      data: 'UklGRg==',
    });
  });

  it('refuses other types, other encodings and non-URLs', () => {
    expect(imageFromDataUrl('data:image/gif;base64,R0lG')).toBeNull();
    expect(imageFromDataUrl('data:image/png,rawbytes')).toBeNull();
    expect(imageFromDataUrl('https://x/plan.png')).toBeNull();
    expect(imageFromDataUrl('data:image/png;base64,')).toBeNull();
  });
});

describe('isAttachable', () => {
  it('takes images up to 1 MB of base64', () => {
    const ok = { mediaType: 'image/jpeg' as const, data: 'A'.repeat(1000) };
    expect(isAttachable(ok)).toBe(true);
    expect(isAttachable({ ...ok, data: 'A'.repeat(IMAGE_MAX_BASE64) })).toBe(
      true,
    );
    expect(
      isAttachable({ ...ok, data: 'A'.repeat(IMAGE_MAX_BASE64 + 4) }),
    ).toBe(false);
  });
});
