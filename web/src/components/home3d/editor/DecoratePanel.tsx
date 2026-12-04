import { Copy, RotateCcw, RotateCw, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { catalogFor, catalogKinds } from '../../../lib/home3d/catalog-groups';
import { formatMeters } from '../../../lib/home3d/measure';
import { cn } from '../../../lib/utils';
import {
  useLayoutEditorStore,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import {
  CATALOG,
  duplicateItemOp,
  isCatalogId,
  itemCollisions,
  snapAngle,
} from '../../../vendor/home-layout';
import type {
  HomeLayoutDoc,
  Item,
  RoomKind,
} from '../../../vendor/home-layout';
import { Button } from '../../ui/button';
import { ChoiceField, ColorSwatches, PanelSection } from './fields';
import { useEditorDispatch } from './useEditorShortcuts';

type Filter = RoomKind | 'all';

/**
 * Decorate mode's panel: the selected piece (turn, colour, duplicate,
 * delete, what it overlaps) and the catalog, for the selected room's kind
 * or every room. Picking a piece puts it in hand; a click on the floor
 * puts it down.
 */
export function DecoratePanel({
  homeId,
  session,
}: {
  homeId: string;
  session: EditorSession;
}) {
  const { t, i18n } = useTranslation();
  const editor = useLayoutEditorStore.getState;
  const { doc, selection, placing } = session;
  const fmt = (v: number) => formatMeters(v, i18n.language);

  const kinds = catalogKinds();
  const room =
    selection?.kind === 'room'
      ? doc.rooms.find((r) => r.id === selection.id)
      : undefined;
  const [chosen, setChosen] = useState<Filter | null>(null);
  // A selected room shows its furniture, until another filter is chosen.
  const filter: Filter =
    chosen ?? (room && kinds.includes(room.kind) ? room.kind : 'all');
  const item =
    selection?.kind === 'item'
      ? doc.items.find((i) => i.id === selection.id)
      : undefined;
  const inHand = placing?.kind === 'item' ? placing.catalogId : null;

  return (
    <div className="space-y-3">
      {item && <ItemProps homeId={homeId} doc={doc} item={item} />}
      <PanelSection title={t('home3d.edit.modes.decorate')}>
        {inHand ? (
          <div className="space-y-2" aria-live="polite">
            <p className="text-xs text-muted-foreground">
              {t('home3d.edit.decorate.placing')}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => editor().setPlacing(homeId, null)}
            >
              {t('home3d.edit.decorate.stop')}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t('home3d.edit.hints.decorate')}
          </p>
        )}
        <ChoiceField<Filter>
          label={t('home3d.edit.decorate.filter')}
          value={filter}
          options={[
            { value: 'all', label: t('home3d.edit.decorate.all') },
            ...kinds.map((k) => ({
              value: k,
              label: t(`home3d.rooms.${k}`),
            })),
          ]}
          onChange={setChosen}
        />
        <ul className="grid grid-cols-2 gap-1.5">
          {catalogFor(filter).map((id) => {
            const name = t(`home3d.catalog.${id}`);
            const { w, d } = CATALOG[id];
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={inHand === id}
                  aria-label={t('home3d.edit.decorate.add', { name })}
                  onClick={() =>
                    editor().setPlacing(
                      homeId,
                      inHand === id
                        ? null
                        : { kind: 'item', catalogId: id, rotation: 0 },
                    )
                  }
                  className={cn(
                    'flex w-full flex-col items-start rounded-lg border border-border px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    inHand === id
                      ? 'border-primary bg-primary/10'
                      : 'hover:bg-muted',
                  )}
                >
                  <span className="line-clamp-2">{name}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('home3d.edit.item.size', { w: fmt(w), d: fmt(d) })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </PanelSection>
    </div>
  );
}

function ItemProps({
  homeId,
  doc,
  item,
}: {
  homeId: string;
  doc: HomeLayoutDoc;
  item: Item;
}) {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const editor = useLayoutEditorStore.getState;
  const fmt = (v: number) => formatMeters(v, i18n.language);
  const known = isCatalogId(item.catalogId);
  const name = known ? t(`home3d.catalog.${item.catalogId}`) : item.catalogId;
  const collides = itemCollisions(doc, item).length > 0;
  const turn = (step: number) =>
    dispatch([
      {
        op: 'item.update',
        id: item.id,
        patch: { rotation: snapAngle(item.rotation + step) },
      },
    ]);

  return (
    <PanelSection title={name}>
      {known && (
        <p className="text-xs text-muted-foreground">
          {t('home3d.edit.item.size', {
            w: fmt(CATALOG[item.catalogId as keyof typeof CATALOG].w),
            d: fmt(CATALOG[item.catalogId as keyof typeof CATALOG].d),
          })}
        </p>
      )}
      {collides && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <TriangleAlert
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
          {t('home3d.edit.item.collides')}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8"
          aria-label={t('home3d.edit.item.rotateLeft')}
          title={t('home3d.edit.item.rotateLeft')}
          onClick={() => turn(-15)}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8"
          aria-label={t('home3d.edit.item.rotateRight')}
          title={t('home3d.edit.item.rotateRight')}
          onClick={() => turn(15)}
        >
          <RotateCw className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const op = duplicateItemOp(doc, item.id);
            if (op?.op === 'item.add' && dispatch([op]).ok)
              editor().select(homeId, { kind: 'item', id: op.item.id });
          }}
        >
          <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.item.duplicate')}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          onClick={() => dispatch([{ op: 'item.remove', id: item.id }])}
        >
          <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.delete')}
        </Button>
      </div>
      <ColorSwatches
        label={t('home3d.edit.color')}
        value={item.color}
        onChange={(color) =>
          dispatch([
            {
              op: 'item.update',
              id: item.id,
              patch: { color } as never,
            },
          ])
        }
      />
    </PanelSection>
  );
}
