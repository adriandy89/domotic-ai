export interface OptimisticOptions<T> {
  /** Change local state right away. */
  apply: () => void;
  request: () => Promise<T>;
  /** Restore the state from before `apply`. */
  rollback: () => void;
  /** Whether the response means success (default: any response). */
  isOk?: (result: T) => boolean;
  onSuccess?: (result: T) => void;
}

/**
 * Optimistic updates with rollback, keyed (e.g. by device id). Only the
 * newest change to a key may roll back or apply the server's echo, so a
 * slow older request can't undo or overwrite a later move.
 * Resolves to whether the change was kept.
 */
export function createOptimistic() {
  const latest = new Map<string, number>();
  let seq = 0;

  return async function run<T>(
    key: string,
    { apply, request, rollback, isOk, onSuccess }: OptimisticOptions<T>,
  ): Promise<boolean> {
    const mine = ++seq;
    latest.set(key, mine);
    apply();
    const undo = () => {
      if (latest.get(key) === mine) rollback();
    };
    try {
      const result = await request();
      if (isOk && !isOk(result)) {
        undo();
        return false;
      }
      // A newer change owns the state now: don't overwrite it with this
      // (older) server echo.
      if (latest.get(key) === mine) onSuccess?.(result);
      return true;
    } catch {
      undo();
      return false;
    }
  };
}
