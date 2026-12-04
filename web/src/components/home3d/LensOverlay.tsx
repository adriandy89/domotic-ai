import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { lensText, type Lens, type LensView } from '../../lib/home3d/lenses';

/** The legend of the active lens, over the canvas. */
export function LensLegend({ lens, view }: { lens: Lens; view: LensView }) {
  const { t } = useTranslation();
  const legend = view.legend;
  if (lens === 'off' || !legend) return null;
  // No source: nothing on this floor reports it. Sources but no mark: all
  // calm (the security and presence lenses only mark what needs a look).
  const marked = view.rooms.size > 0 || view.devices.size > 0;
  const note =
    view.sources === 0
      ? t('home3d.lens.noData')
      : !marked && (lens === 'security' || lens === 'presence')
        ? t(`home3d.lens.calm.${lens}`)
        : null;
  return (
    <div
      role="note"
      aria-label={t('home3d.lens.legend', {
        lens: t(`home3d.lens.options.${lens}`),
      })}
      className="pointer-events-none absolute bottom-2 left-2 z-20 max-w-[16rem] rounded-lg border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-sm"
    >
      <p className="mb-1 font-medium">{t(`home3d.lens.options.${lens}`)}</p>
      {legend.kind === 'scale' ? (
        <div>
          <div
            className="h-2 w-40 rounded-full"
            style={{
              background: `linear-gradient(to right, ${legend.stops
                .map((s) => s.color)
                .join(', ')})`,
            }}
          />
          <div className="mt-0.5 flex w-40 justify-between text-muted-foreground">
            {legend.stops.map((s) => (
              <span key={s.value}>
                {s.value.toLocaleString()} {legend.unit}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <ul className="flex flex-wrap gap-x-2.5 gap-y-1">
          {legend.items.map((item) => (
            <li key={item.reason} className="flex items-center gap-1">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: item.color }}
                aria-hidden="true"
              />
              {t(`home3d.lens.reasons.${item.reason}`)}
            </li>
          ))}
        </ul>
      )}
      {note && <p className="mt-1 text-muted-foreground">{note}</p>}
    </div>
  );
}

/**
 * The lens value of each room, as a label over its floor (placed by a
 * `ChipProjector` like the device chips).
 */
export function LensRoomLabels({
  view,
  labelRefs,
}: {
  view: LensView;
  labelRefs: RefObject<Map<string, HTMLElement>>;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {[...view.rooms].map(([roomId, mark]) => {
        const text = lensText(t, mark, i18n.resolvedLanguage);
        if (!text) return null;
        return (
          <div
            key={roomId}
            ref={(el) => {
              if (el) labelRefs.current?.set(roomId, el);
              else labelRefs.current?.delete(roomId);
            }}
            className="absolute left-0 top-0"
            style={{ visibility: 'hidden', zIndex: 20 }}
          >
            <span
              className="block -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold text-white shadow-sm"
              style={{ background: mark.color }}
            >
              {text}
            </span>
          </div>
        );
      })}
    </div>
  );
}
