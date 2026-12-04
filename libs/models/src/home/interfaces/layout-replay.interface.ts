/**
 * What the 3D view replays (`GET /homes/:id/layout/replay`): the state
 * changes of the devices placed in the layout over the last hours, and the
 * hourly averages of their readings. The browser folds them into the device
 * data of any moment (web `replayData`).
 */
export interface LayoutReplay {
  from: string;
  to: string;
  /** The devices replayed: placed in the layout, visible to the user. */
  deviceIds: string[];
  /** State changes (device_state_events), oldest first. */
  events: LayoutReplayEvent[];
  /** Hourly averages of the replayed readings, oldest first. */
  hourly: LayoutReplayReading[];
  /**
   * More than the caps: the events stop short of `to`, or the oldest hourly
   * readings were left out.
   */
  truncated: boolean;
}

export interface LayoutReplayEvent {
  deviceId: string;
  property: string;
  /** As logged: "true"/"false" for booleans, the string otherwise. */
  value: string;
  /** The value before: the state at `from` for the first change. */
  prev: string | null;
  at: string;
}

export interface LayoutReplayReading {
  deviceId: string;
  field: string;
  /** The start of the hour. */
  at: string;
  value: number;
}
