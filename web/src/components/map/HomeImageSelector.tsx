import { Check, ImageOff, Loader2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { useHomesStore } from '../../store/useHomesStore';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';

interface HomeImageSelectorProps {
  homeId: string;
  currentImage: string | null;
  isOpen: boolean;
  onClose: () => void;
  onImageChange: (newImage: string) => void;
}

/** The floor plans bundled in `public/homes/`. */
const PREDEFINED_IMAGES = Array.from(
  { length: 19 },
  (_, i) => `/homes/home-${i + 1}.jpg`,
);

/** The API's limit for `image` (`@Length(1, 500)`). */
const MAX_IMAGE_URL_LENGTH = 500;

/** Own images must be web URLs; anything else is refused. */
const isWebUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

export function HomeImageSelector({
  homeId,
  currentImage,
  isOpen,
  onClose,
  onImageChange,
}: HomeImageSelectorProps) {
  const { t } = useTranslation();
  const { updateHome } = useHomesStore();
  const urlId = useId();
  const [selectedImage, setSelectedImage] = useState(PREDEFINED_IMAGES[0]);
  const [customImageUrl, setCustomImageUrl] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start from the home's current image each time the dialog opens.
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setPreviewFailed(false);
    if (currentImage && !PREDEFINED_IMAGES.includes(currentImage)) {
      setCustomImageUrl(currentImage);
      setSelectedImage('');
    } else {
      setSelectedImage(currentImage ?? PREDEFINED_IMAGES[0]);
      setCustomImageUrl('');
    }
  }, [currentImage, isOpen]);

  const custom = customImageUrl.trim();
  const previewImage = custom || selectedImage;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewImage) {
      setError(t('map.image.required'));
      return;
    }
    if (custom && !isWebUrl(custom)) {
      setError(t('map.image.invalidUrl'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await api.put(`/homes/${homeId}`, {
        image: previewImage,
      });
      if (response.data) {
        updateHome(homeId, { image: previewImage });
        onImageChange(previewImage);
        onClose();
      }
    } catch (err) {
      console.error('Failed to update home image', err);
      setError(t('map.image.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>{t('map.image.title')}</DialogTitle>
          <DialogDescription>{t('map.image.description')}</DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col gap-3 overflow-hidden"
        >
          <div className="relative aspect-[5/3] max-h-48 w-full shrink-0 overflow-hidden rounded-xl border border-border bg-muted/30 sm:max-h-56">
            {previewImage && !previewFailed ? (
              <img
                key={previewImage}
                src={previewImage}
                alt={t('map.image.previewAlt')}
                className="h-full w-full object-cover"
                onError={() => setPreviewFailed(true)}
              />
            ) : (
              <div
                className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground"
                role={previewFailed ? 'alert' : undefined}
              >
                <ImageOff className="h-6 w-6" aria-hidden="true" />
                {previewFailed
                  ? t('map.image.loadFailed')
                  : t('map.image.noImage')}
              </div>
            )}
          </div>

          <fieldset className="min-h-0 flex-1 overflow-y-auto">
            <legend className="mb-2 text-sm font-medium text-foreground">
              {t('map.image.gallery')}
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PREDEFINED_IMAGES.map((url, i) => {
                const selected = !custom && selectedImage === url;
                return (
                  <button
                    key={url}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setSelectedImage(url);
                      setCustomImageUrl('');
                      setPreviewFailed(false);
                    }}
                    className={cn(
                      'relative aspect-[5/3] overflow-hidden rounded-lg border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected
                        ? 'border-primary'
                        : 'border-transparent hover:border-primary/50',
                    )}
                  >
                    <img
                      src={url}
                      alt={t('map.image.option', { n: i + 1 })}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    {selected && (
                      <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="shrink-0 space-y-1">
            <label
              htmlFor={urlId}
              className="text-sm font-medium text-foreground"
            >
              {t('map.image.customUrl')}
            </label>
            <Input
              id={urlId}
              type="url"
              inputMode="url"
              placeholder={t('map.image.customPlaceholder')}
              value={customImageUrl}
              maxLength={MAX_IMAGE_URL_LENGTH}
              onChange={(e) => {
                setCustomImageUrl(e.target.value);
                setPreviewFailed(false);
                if (e.target.value) setSelectedImage('');
              }}
              className="text-sm"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="shrink-0 rounded bg-destructive/10 p-2 text-xs text-destructive"
            >
              {error}
            </p>
          )}

          <DialogFooter className="shrink-0 gap-2 sm:gap-0">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={saving || previewFailed}>
              {saving && (
                <Loader2
                  className="mr-2 h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
