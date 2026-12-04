import { useSyncExternalStore } from 'react';
import { sseService } from '../lib/sse';

/** Whether the live (SSE) stream is open; re-renders on drop and reconnect. */
export function useSseConnected(): boolean {
  return useSyncExternalStore(
    sseService.subscribeConnection,
    sseService.isConnected,
  );
}
