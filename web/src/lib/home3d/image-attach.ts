/**
 * A photo or sketch of a floor plan for the design assistant: scaled down
 * in the browser (canvas, JPEG) so it travels small, and refused above what
 * the API takes (1 MB of base64).
 */

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export interface AttachedImage {
  mediaType: ImageType;
  /** Plain base64. */
  data: string;
}

/** Longest side (px) sent to the model: enough to read a plan's labels. */
export const IMAGE_MAX_SIDE = 1600;
/** Base64 characters the API takes (libs/models ASSISTANT_IMAGE_MAX_BASE64). */
export const IMAGE_MAX_BASE64 = 1_048_576;

/** The size that fits `max` on its longest side; never bigger than it was. */
export function fitWithin(
  width: number,
  height: number,
  max = IMAGE_MAX_SIDE,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/;

/** `{ mediaType, data }` of a base64 data URL of a known type, else null. */
export function imageFromDataUrl(url: string): AttachedImage | null {
  const match = DATA_URL.exec(url);
  if (!match) return null;
  return { mediaType: match[1] as ImageType, data: match[2] };
}

/** Whether the API will take it (type and size). */
export function isAttachable(image: AttachedImage): boolean {
  return (
    (IMAGE_TYPES as readonly string[]).includes(image.mediaType) &&
    image.data.length > 0 &&
    image.data.length <= IMAGE_MAX_BASE64
  );
}

/** Why a file could not be attached. */
export type AttachError = 'unsupported' | 'tooBig';

/** JPEG qualities and sides tried in turn until the image fits. */
const ATTEMPTS: [number, number][] = [
  [IMAGE_MAX_SIDE, 0.85],
  [IMAGE_MAX_SIDE, 0.7],
  [1200, 0.7],
];

/**
 * Reads an image file and scales it down to a JPEG the API takes. Browser
 * only (createImageBitmap and a canvas).
 */
export async function prepareImage(
  file: File,
): Promise<AttachedImage | AttachError> {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'unsupported';
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return 'unsupported';
  }
  try {
    for (const [side, quality] of ATTEMPTS) {
      const size = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) return 'unsupported';
      // A transparent PNG turns white, not black, as JPEG.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const image = imageFromDataUrl(canvas.toDataURL('image/jpeg', quality));
      if (image && isAttachable(image)) return image;
    }
    return 'tooBig';
  } finally {
    bitmap.close();
  }
}
