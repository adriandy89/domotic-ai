import { create } from 'zustand';
import { api } from '../lib/api';
import {
  prepareReplay,
  type LayoutReplay,
  type PreparedReplay,
} from '../lib/home3d/replay';

/** Replayed seconds per real second. */
export const REPLAY_SPEEDS = [60, 600, 3600] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

const DEFAULT_HOURS = 24;

interface ReplayState {
  /** The home being replayed (one at a time); null: none. */
  homeId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  replay: PreparedReplay | null;
  truncated: boolean;
  /** The moment shown, in ms. */
  time: number;
  playing: boolean;
  speed: ReplaySpeed;
  open: (homeId: string, hours?: number) => Promise<void>;
  close: () => void;
  play: () => void;
  pause: () => void;
  seek: (time: number) => void;
  setSpeed: (speed: ReplaySpeed) => void;
  /** Moves the moment on by `realMs` of playing at the current speed. */
  advance: (realMs: number) => void;
}

const IDLE = {
  homeId: null,
  status: 'idle',
  replay: null,
  truncated: false,
  time: 0,
  playing: false,
} as const;

/** Each open() gets a ticket: only the latest one may land. */
let ticket = 0;

/**
 * The 3D view's replay of the last day: loaded on demand, played in the
 * browser (the viewer folds it into the device data of the moment shown).
 */
export const useReplayStore = create<ReplayState>((set, get) => ({
  ...IDLE,
  speed: 600,

  open: async (homeId, hours = DEFAULT_HOURS) => {
    const mine = ++ticket;
    set({ ...IDLE, homeId, status: 'loading' });
    try {
      const res = await api.get<LayoutReplay>(
        `/homes/${encodeURIComponent(homeId)}/layout/replay`,
        { params: { hours } },
      );
      if (mine !== ticket) return;
      const replay = prepareReplay(res.data);
      set({
        status: 'ready',
        replay,
        truncated: res.data.truncated,
        time: replay.from,
      });
    } catch {
      if (mine === ticket) set({ status: 'error' });
    }
  },

  close: () => {
    ticket++;
    set({ ...IDLE });
  },

  play: () => {
    const { replay, time } = get();
    if (!replay) return;
    // From the end, play starts over.
    set({ playing: true, time: time >= replay.to ? replay.from : time });
  },

  pause: () => set({ playing: false }),

  seek: (time) => {
    const { replay } = get();
    if (!replay || !Number.isFinite(time)) return;
    set({ time: Math.min(replay.to, Math.max(replay.from, time)) });
  },

  setSpeed: (speed) => set({ speed }),

  advance: (realMs) => {
    const { replay, time, speed, playing } = get();
    if (!replay || !playing) return;
    const next = time + realMs * speed;
    if (next >= replay.to) set({ time: replay.to, playing: false });
    else set({ time: next });
  },
}));
