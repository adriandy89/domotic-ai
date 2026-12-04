/**
 * A device shown from the side list: its marker plays rings for a moment.
 * A new `n` mounts the rings again, so asking twice plays them twice.
 */
export interface MarkerPing {
  id: string;
  n: number;
}

/**
 * How long a ping stays: the CSS `locate-ping` rings (a 0.35 s delay, then
 * two 0.9 s rounds) with a margin.
 */
export const PING_MS = 2400;

export const nextPing = (prev: MarkerPing | null, id: string): MarkerPing => ({
  id,
  n: (prev?.n ?? 0) + 1,
});

/** The ping a device's marker shows, if it is the pinged one. */
export const pingOf = (
  ping: MarkerPing | null,
  id: string,
): number | undefined => (ping?.id === id ? ping.n : undefined);
