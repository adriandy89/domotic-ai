import {
  catchError,
  defer,
  filter,
  interval,
  map,
  Observable,
  of,
  switchMap,
  take,
} from 'rxjs';

/**
 * Emits once when the user may no longer keep a session (disabled, deleted,
 * organization deactivated), checking every `periodMs`. A long-lived stream
 * is authenticated once, at connection: without this a disabled user with an
 * open tab would keep receiving their homes' live state. A failed check
 * counts as revoked (fail closed); the browser's EventSource reconnects
 * through the normal session check.
 */
export function sessionRevoked$(
  stillAllowed: () => Promise<unknown>,
  periodMs: number,
): Observable<void> {
  return interval(periodMs).pipe(
    switchMap(() =>
      defer(() => stillAllowed()).pipe(catchError(() => of(null))),
    ),
    filter((access) => !access),
    take(1),
    map(() => undefined),
  );
}
