import {
  Check,
  ImagePlus,
  Loader2,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  assistantHints,
  assistantLocale,
  deviceKindsOf,
  selectionIds,
} from '../../../lib/home3d/assistant-context';
import { deviceKind } from '../../../lib/home3d/device-kind';
import {
  IMAGE_TYPES,
  prepareImage,
  type AttachError,
  type AttachedImage,
} from '../../../lib/home3d/image-attach';
import { cn } from '../../../lib/utils';
import { useAssistantStore } from '../../../store/useAssistantStore';
import type { Device } from '../../../store/useDevicesStore';
import {
  useLayoutEditorStore,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import type { Level } from '../../../vendor/home-layout';
import { Button } from '../../ui/button';
import { SegmentedControl } from '../../ui/segmented-control';

/**
 * The design assistant's side panel: what it can do (suggestion chips and
 * hints about this home), the conversation, the changes it makes as they
 * stream in, and the review of its suggestion (tick what to keep, compare
 * before and after, accept as one undo step or discard).
 */
export function AssistantPanel({
  homeId,
  session,
  level,
  devices,
}: {
  homeId: string;
  session: EditorSession;
  level: Level;
  devices: readonly Device[];
}) {
  const { t, i18n } = useTranslation();
  const turn = useAssistantStore((s) => s.sessions[homeId]);
  const assistant = useAssistantStore.getState;
  const [text, setText] = useState('');
  const inputId = useId();
  const stepsId = useId();
  // A photo or sketch of a plan for the next message.
  const fileId = useId();
  const [image, setImage] = useState<AttachedImage | null>(null);
  const [attachError, setAttachError] = useState<AttachError | null>(null);
  const [reading, setReading] = useState(false);

  const phase = turn?.phase ?? 'idle';
  const running = phase === 'running';
  const reviewing = phase === 'review';
  const messages = turn?.messages ?? [];
  const steps = turn?.steps ?? [];
  const excluded = new Set(turn?.excluded ?? []);
  const blocked = new Map(
    (turn?.blocked ?? []).map((b) => [b.stepId, b.needs]),
  );
  const accepting = steps.filter(
    (s) => !excluded.has(s.id) && !blocked.has(s.id),
  ).length;

  const { doc, selection } = session;
  const hints = useMemo(
    () => assistantHints(doc, devices, deviceKind),
    [doc, devices],
  );
  // While there is a suggestion, "this" may be one of its rooms or pieces.
  const shown = phase !== 'idle' && turn?.preview ? turn.preview : doc;
  const selectedRoom =
    selection?.kind === 'room'
      ? shown.rooms.find((r) => r.id === selection.id)
      : undefined;

  const contextName = (() => {
    if (!selection) return null;
    switch (selection.kind) {
      case 'room':
        return selectedRoom?.name ?? null;
      case 'item': {
        const item = shown.items.find((i) => i.id === selection.id);
        return item
          ? t(`home3d.catalog.${item.catalogId}`, {
              defaultValue: item.catalogId,
            })
          : null;
      }
      case 'wall':
        return t('home3d.assistant.contextWall');
      case 'opening':
        return t('home3d.assistant.contextOpening');
      case 'device':
        return (
          devices.find((d) => d.id === selection.id)?.name ??
          t('home3d.assistant.contextDevice')
        );
      default:
        return null;
    }
  })();

  const send = (message: string) => {
    // An image alone asks for the home it shows.
    const trimmed =
      message.trim() || (image ? t('home3d.assistant.prompts.fromImage') : '');
    if (!trimmed || running || reading) return;
    setText('');
    setImage(null);
    setAttachError(null);
    void assistant().send(
      homeId,
      trimmed,
      {
        selection: selectionIds(selection),
        levelId: level.id,
        locale: assistantLocale(i18n.language),
        deviceKinds: deviceKindsOf(devices, deviceKind),
      },
      image ?? undefined,
    );
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setAttachError(null);
    const result = await prepareImage(file);
    setReading(false);
    if (typeof result === 'string') {
      setAttachError(result);
      setImage(null);
    } else setImage(result);
  };
  const pickImage = () => document.getElementById(fileId)?.click();

  const accept = () => {
    if (assistant().accept(homeId))
      toast.success(t('home3d.assistant.accepted'));
  };

  const empty = doc.rooms.length === 0;
  const chips: { key: string; label: string; onClick: () => void }[] = [];
  if (!reviewing) {
    if (empty) {
      chips.push({
        key: 'describe',
        label: t('home3d.assistant.chips.describe'),
        onClick: () => document.getElementById(inputId)?.focus(),
      });
      chips.push({
        key: 'image',
        label: t('home3d.assistant.chips.fromImage'),
        onClick: pickImage,
      });
    } else {
      chips.push(
        selectedRoom
          ? {
              key: 'furnish',
              label: t('home3d.assistant.chips.furnish', {
                name: selectedRoom.name,
              }),
              onClick: () =>
                send(
                  t('home3d.assistant.prompts.furnish', {
                    name: selectedRoom.name,
                  }),
                ),
            }
          : {
              key: 'furnishAll',
              label: t('home3d.assistant.chips.furnishAll'),
              onClick: () => send(t('home3d.assistant.prompts.furnishAll')),
            },
      );
      if (hints.unplaced > 0) {
        chips.push({
          key: 'place',
          label: t('home3d.assistant.chips.place', { count: hints.unplaced }),
          onClick: () => send(t('home3d.assistant.prompts.place')),
        });
      }
      chips.push(
        {
          key: 'coverage',
          label: t('home3d.assistant.chips.coverage'),
          onClick: () => send(t('home3d.assistant.prompts.coverage')),
        },
        {
          key: 'cosier',
          label: t('home3d.assistant.chips.cosier'),
          onClick: () => send(t('home3d.assistant.prompts.cosier')),
        },
      );
    }
  }

  const showHints = !empty && phase === 'idle' && messages.length === 0;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-foreground">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          {t('home3d.assistant.title')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t('home3d.assistant.intro')}
        </p>
      </div>

      {showHints && (hints.unplaced > 0 || hints.smokeGaps > 0) && (
        <ul className="space-y-1.5">
          {hints.unplaced > 0 && (
            <li className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs">
              <span>
                {t('home3d.assistant.hints.unplaced', {
                  count: hints.unplaced,
                })}
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => send(t('home3d.assistant.prompts.place'))}
              >
                {t('home3d.assistant.hints.placeAction')}
              </Button>
            </li>
          )}
          {hints.smokeGaps > 0 && (
            <li className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs">
              <span>
                {t('home3d.assistant.hints.smoke', {
                  count: hints.smokeGaps,
                })}
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => send(t('home3d.assistant.prompts.coverage'))}
              >
                {t('home3d.assistant.hints.smokeAction')}
              </Button>
            </li>
          )}
        </ul>
      )}

      {messages.length > 0 && (
        <ol
          className="max-h-64 space-y-2 overflow-y-auto"
          aria-live="polite"
          aria-label={t('home3d.assistant.title')}
        >
          {messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-sm',
                m.role === 'user'
                  ? 'ml-6 bg-primary/10 text-foreground'
                  : 'mr-6 bg-muted text-foreground',
              )}
            >
              <span className="sr-only">
                {m.role === 'user'
                  ? t('home3d.assistant.you')
                  : t('home3d.assistant.name')}
                :{' '}
              </span>
              {m.image && (
                <img
                  src={m.image}
                  alt={t('home3d.assistant.image.sent')}
                  className="mb-1 max-h-24 rounded-md border border-border object-contain"
                />
              )}
              <span className="whitespace-pre-wrap">{m.text}</span>
            </li>
          ))}
        </ol>
      )}

      {(steps.length > 0 || running) && (
        <section aria-labelledby={stepsId} className="space-y-1.5">
          <h4
            id={stepsId}
            className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
          >
            {t('home3d.assistant.steps')}
          </h4>
          <ul className="space-y-1">
            {steps.map((step) => {
              const needs = blocked.get(step.id);
              const needLabel = needs?.length
                ? steps.find((s) => s.id === needs[0])?.label
                : undefined;
              return (
                <li key={step.id} className="text-sm">
                  {reviewing ? (
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-primary"
                        checked={!excluded.has(step.id)}
                        onChange={() => assistant().toggleStep(homeId, step.id)}
                      />
                      <span
                        className={cn(
                          (excluded.has(step.id) || needs) &&
                            'text-muted-foreground line-through',
                        )}
                      >
                        {step.label}
                      </span>
                    </label>
                  ) : (
                    <span
                      className={cn(
                        'flex items-start gap-2',
                        step.id === turn?.lastStepId && 'font-medium',
                      )}
                    >
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      {step.label}
                    </span>
                  )}
                  {needs && (
                    <p className="ml-6 text-xs text-destructive">
                      {needLabel
                        ? t('home3d.assistant.blocked', { step: needLabel })
                        : t('home3d.assistant.errors.invalid')}
                    </p>
                  )}
                </li>
              );
            })}
            {running && (
              <li className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t('home3d.assistant.working')}
              </li>
            )}
          </ul>
        </section>
      )}

      {turn?.error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-sm text-destructive"
        >
          {t(`home3d.assistant.errors.${turn.error}`, {
            defaultValue: t('home3d.assistant.errors.failed'),
          })}
        </p>
      )}

      {reviewing && (
        <div className="space-y-2 rounded-lg border border-border bg-card/60 p-2.5">
          <p className="text-xs text-muted-foreground">
            {t('home3d.assistant.review.hint')}
          </p>
          <SegmentedControl
            aria-label={t('home3d.assistant.review.compare')}
            value={turn?.compare ?? 'after'}
            onValueChange={(v) => assistant().setCompare(homeId, v)}
            options={[
              { value: 'before', label: t('home3d.assistant.review.before') },
              { value: 'after', label: t('home3d.assistant.review.after') },
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={accepting === 0} onClick={accept}>
              {t('home3d.assistant.review.accept', { count: accepting })}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => assistant().discard(homeId)}
            >
              {t('home3d.assistant.review.discard')}
            </Button>
          </div>
        </div>
      )}

      {chips.length > 0 && !running && (
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label={t('home3d.assistant.chips.label')}
        >
          {chips.map((c) => (
            <Button
              key={c.key}
              size="sm"
              variant="outline"
              className="h-auto min-h-7 whitespace-normal rounded-full py-1 text-xs"
              onClick={c.onClick}
            >
              {c.label}
            </Button>
          ))}
        </div>
      )}

      {contextName && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          {t('home3d.assistant.context', { name: contextName })}
          <button
            type="button"
            className="rounded p-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('home3d.assistant.clearContext')}
            title={t('home3d.assistant.clearContext')}
            onClick={() => useLayoutEditorStore.getState().select(homeId, null)}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </p>
      )}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <input
          id={fileId}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // The same file can be picked again after removing it.
            e.target.value = '';
            void attach(file);
          }}
        />
        {(image || reading) && (
          <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-1.5">
            {image ? (
              <img
                src={`data:${image.mediaType};base64,${image.data}`}
                alt={t('home3d.assistant.image.alt')}
                className="h-14 w-14 shrink-0 rounded object-cover"
              />
            ) : (
              <Loader2
                className="m-4 h-6 w-6 shrink-0 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            )}
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {reading
                ? t('home3d.assistant.image.reading')
                : t('home3d.assistant.image.hint')}
            </p>
            {image && (
              <button
                type="button"
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t('home3d.assistant.image.remove')}
                title={t('home3d.assistant.image.remove')}
                onClick={() => setImage(null)}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {attachError && (
          <p role="alert" className="text-xs text-destructive">
            {t(`home3d.assistant.image.errors.${attachError}`)}
          </p>
        )}
        <label htmlFor={inputId} className="sr-only">
          {t('home3d.assistant.message')}
        </label>
        <textarea
          id={inputId}
          value={text}
          maxLength={2000}
          rows={3}
          disabled={running}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              send(text);
            }
          }}
          placeholder={
            reviewing
              ? t('home3d.assistant.placeholderAdjust')
              : empty
                ? t('home3d.assistant.placeholderEmpty')
                : t('home3d.assistant.placeholder')
          }
          className="w-full resize-y rounded-md border border-input bg-background/50 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mr-auto gap-1.5"
            disabled={running || reading}
            onClick={pickImage}
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            {t('home3d.assistant.image.attach')}
          </Button>
          {running ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => assistant().cancel(homeId)}
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              {t('home3d.assistant.stop')}
            </Button>
          ) : (
            <Button
              type="submit"
              size="sm"
              className="gap-1.5"
              disabled={(!text.trim() && !image) || reading}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {t('home3d.assistant.send')}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
