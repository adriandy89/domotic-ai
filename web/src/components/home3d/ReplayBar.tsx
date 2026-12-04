import { Loader2, Pause, Play, X } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  REPLAY_SPEEDS,
  useReplayStore,
  type ReplaySpeed,
} from '../../store/useReplayStore';
import { Button } from '../ui/button';
import { SegmentedControl } from '../ui/segmented-control';
import { Slider } from '../ui/slider';

/** How often the moment shown moves on while playing (ms). */
const TICK_MS = 200;
/** The slider moves a minute at a time. */
const STEP_MS = 60_000;

/**
 * The replay of the last day, under the view's toolbar: play/pause, the
 * moment shown, the speed. While open, the scene shows that moment and its
 * devices cannot be controlled.
 */
export function ReplayBar({ homeId }: { homeId: string }) {
  const { t, i18n } = useTranslation();
  const status = useReplayStore((s) => s.status);
  const replay = useReplayStore((s) => s.replay);
  const time = useReplayStore((s) => s.time);
  const playing = useReplayStore((s) => s.playing);
  const speed = useReplayStore((s) => s.speed);
  const truncated = useReplayStore((s) => s.truncated);
  const store = useReplayStore.getState;

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      store().advance(now - last);
      last = now;
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playing, store]);

  const moment = new Date(time).toLocaleString(i18n.language, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <section
      aria-label={t('home3d.replay.label')}
      className="space-y-1.5 rounded-xl border border-border bg-card/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        {status === 'ready' && replay ? (
          <>
            <Button
              size="icon"
              variant="secondary"
              className="h-9 w-9 shrink-0"
              aria-label={t(
                playing ? 'home3d.replay.pause' : 'home3d.replay.play',
              )}
              title={t(playing ? 'home3d.replay.pause' : 'home3d.replay.play')}
              onClick={() => (playing ? store().pause() : store().play())}
            >
              {playing ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Slider
              className="min-w-[8rem] flex-1"
              min={replay.from}
              max={replay.to}
              step={STEP_MS}
              value={[time]}
              thumbLabel={t('home3d.replay.time')}
              aria-valuetext={moment}
              onValueChange={([v]) => store().seek(v)}
            />
            <span
              className="min-w-[6.5rem] text-sm tabular-nums text-foreground"
              aria-live="off"
            >
              {moment}
            </span>
            <SegmentedControl<`${ReplaySpeed}`>
              size="sm"
              aria-label={t('home3d.replay.speed')}
              value={`${speed}`}
              onValueChange={(v) => store().setSpeed(Number(v) as ReplaySpeed)}
              options={REPLAY_SPEEDS.map((s) => ({
                value: `${s}` as const,
                label: t('home3d.replay.times', { n: s }),
              }))}
            />
          </>
        ) : status === 'error' ? (
          <>
            <p role="alert" className="text-sm text-destructive">
              {t('home3d.replay.error')}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void store().open(homeId)}
            >
              {t('home3d.replay.retry')}
            </Button>
          </>
        ) : (
          <p
            role="status"
            className="flex items-center gap-1.5 text-sm text-muted-foreground"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('home3d.replay.loading')}
          </p>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="ml-auto h-9 w-9 shrink-0"
          aria-label={t('home3d.replay.close')}
          title={t('home3d.replay.close')}
          onClick={() => store().close()}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {status === 'ready' && replay && (
        <p className="text-xs text-muted-foreground">
          {replay.deviceIds.length === 0
            ? t('home3d.replay.empty')
            : truncated
              ? t('home3d.replay.truncated')
              : t('home3d.replay.hint')}
        </p>
      )}
    </section>
  );
}
