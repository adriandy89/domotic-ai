const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Why saving a home's 3D layout failed, as the UI tells it. */
export type LayoutSaveError =
  | { kind: 'conflict'; currentVersion: number | null }
  | { kind: 'invalid' }
  /** Placed devices that no longer belong to the home (deleted, moved). */
  | { kind: 'foreignDevices'; deviceIds: string[] }
  | { kind: 'forbidden' }
  /** 429: the API layer has already shown its own notice. */
  | { kind: 'rateLimited' }
  | { kind: 'network' };

/**
 * Reads a failed `PUT /homes/:id/layout` (an axios error, or anything):
 * 409 → someone saved first (with their version when the API says it),
 * 400 → the document was refused, 403 → not a manager, 429 → rate
 * limited, else → network.
 */
export function saveErrorKind(error: unknown): LayoutSaveError {
  const response =
    typeof error === 'object' && error !== null && 'response' in error
      ? (error as { response?: { status?: unknown; data?: unknown } }).response
      : undefined;
  switch (response?.status) {
    case 409: {
      const v = (response.data as { currentVersion?: unknown } | undefined)
        ?.currentVersion;
      return {
        kind: 'conflict',
        currentVersion:
          typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null,
      };
    }
    case 400: {
      const data = response.data as
        { code?: unknown; deviceIds?: unknown } | undefined;
      const ids = Array.isArray(data?.deviceIds)
        ? data.deviceIds.filter(
            (id): id is string => typeof id === 'string' && UUID.test(id),
          )
        : [];
      return data?.code === 'FOREIGN_DEVICE' && ids.length > 0
        ? { kind: 'foreignDevices', deviceIds: ids }
        : { kind: 'invalid' };
    }
    case 403:
      return { kind: 'forbidden' };
    case 429:
      return { kind: 'rateLimited' };
    default:
      return { kind: 'network' };
  }
}
