import type { TFunction } from 'i18next';
import type { TemplateLabels } from '../../vendor/home-layout';
import type { LayoutSaveError } from './save-error';

/** Room and level names of a template, in the user's language. */
export function templateLabels(t: TFunction): TemplateLabels {
  return {
    room: (kind, n) => {
      const name = t(`home3d.rooms.${kind}`);
      return n > 1 ? `${name} ${n}` : name;
    },
    level: (i) =>
      i === 0 ? t('home3d.levels.ground') : t('home3d.levels.upper', { n: i }),
  };
}

/** The notice for a failed save; null when one was already shown. */
export function saveErrorMessage(
  t: TFunction,
  error: LayoutSaveError,
): string | null {
  switch (error.kind) {
    case 'conflict':
      return t('home3d.errors.conflict');
    case 'invalid':
    case 'foreignDevices':
      return t('home3d.errors.invalid');
    case 'forbidden':
      return t('home3d.errors.forbidden');
    case 'rateLimited':
      return null;
    default:
      return t('home3d.errors.saveFailed');
  }
}
