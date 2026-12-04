import { useDevicesStore } from '../store/useDevicesStore';
import { useHomesStore } from '../store/useHomesStore';
import { api } from './api';
import { createValueStore } from './value-store';

// SSE Message types matching backend
export interface SSEMessage<T = unknown> {
  topic: string;
  payload: T;
}

export interface SensorDataPayload {
  homeId: string;
  deviceId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

export interface HomeStatusPayload {
  homeId: string;
  connected: boolean;
}

export interface DeviceAvailabilityPayload {
  homeId: string;
  deviceId: string;
  online: boolean;
}

export interface UserSensorNotificationPayload {
  homeId: string;
  deviceId: string;
  attributeKey: string;
  sensorKey: string;
  sensorValue: string | number | boolean;
}

export interface UserAttributesUpdatedPayload {
  userId: string;
}

/** A home's 3D layout was saved; the view reloads it if it holds an older one. */
export interface HomeLayoutUpdatedPayload {
  homeId: string;
  version: number;
}

export interface PingPayload {
  timestamp: number;
}

type SSEEventHandler = {
  'sensor.data': (payload: SensorDataPayload) => void;
  'home.status': (payload: HomeStatusPayload) => void;
  'device.availability': (payload: DeviceAvailabilityPayload) => void;
  'user.sensor-notification': (payload: UserSensorNotificationPayload) => void;
  'user.attributes.updated': (payload: UserAttributesUpdatedPayload) => void;
  'home.layout.updated': (payload: HomeLayoutUpdatedPayload) => void;
  ping: (payload: PingPayload) => void;
};

class SSEService {
  private eventSource: EventSource | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 8;
  private reconnectDelay = 1000; // Start with 1 second
  private isConnecting = false;
  private shouldReconnect = true;
  private customHandlers: Partial<SSEEventHandler> = {};
  // Set by the auth store, so this file does not import it (it imports us).
  private attributesListener: ((attributes: unknown) => void) | null = null;
  /** Open/closed state, observable so the UI can react to drops/reconnects. */
  private readonly connection = createValueStore(false);

  private get baseUrl(): string {
    return import.meta.env.VITE_API_URL || 'http://localhost:3017/api/v1';
  }

  connect(): void {
    if (this.eventSource || this.isConnecting) {
      console.log('[SSE] Already connected or connecting');
      return;
    }

    this.shouldReconnect = true;
    this.isConnecting = true;

    try {
      const url = `${this.baseUrl}/sse/stream`;
      console.log('[SSE] Connecting to:', url);

      this.eventSource = new EventSource(url, {
        withCredentials: true,
      });

      this.eventSource.onopen = () => {
        console.log('[SSE] Connected successfully');
        this.reconnectAttempts = 0;
        this.reconnectDelay = 1000;
        this.isConnecting = false;
        this.connection.set(true);
      };

      this.eventSource.onmessage = (event) => {
        this.handleMessage(event);
      };

      this.eventSource.onerror = (error) => {
        console.error('[SSE] Connection error:', error);
        this.isConnecting = false;
        this.handleError();
      };
    } catch (error: any) {
      console.error('[SSE] Failed to create EventSource:', error);
      this.isConnecting = false;
      this.handleError();
    }
  }

  private handleMessage(event: MessageEvent): void {
    try {
      const message: SSEMessage = JSON.parse(event.data);

      console.log('[SSE] Received:', message.topic, message.payload);

      switch (message.topic) {
        case 'sensor.data':
          this.handleSensorData(message.payload as SensorDataPayload);
          break;

        case 'home.status':
          this.handleHomeStatus(message.payload as HomeStatusPayload);
          break;

        case 'device.availability':
          this.handleDeviceAvailability(
            message.payload as DeviceAvailabilityPayload,
          );
          break;

        case 'user.sensor-notification':
          this.handleUserNotification(
            message.payload as UserSensorNotificationPayload,
          );
          break;

        case 'home.layout.updated':
          // Handled by the 3D view while it is open (lazy chunk), through
          // `sseService.on`; nothing to do otherwise.
          break;

        case 'user.attributes.updated':
          this.handleUserAttributesUpdated(
            message.payload as UserAttributesUpdatedPayload,
          );
          break;

        case 'user.session.revoked':
          this.handleUserSessionRevoked();
          break;

        case 'ping':
          // Ping received, connection is alive
          console.log('[SSE] Ping received');
          break;

        default:
          console.warn('[SSE] Unknown topic:', message.topic);
      }

      // Call custom handlers if registered
      const handler =
        this.customHandlers[message.topic as keyof SSEEventHandler];
      if (handler) {
        (handler as (payload: unknown) => void)(message.payload);
      }
    } catch (error: any) {
      console.error('[SSE] Failed to parse message:', error, event.data);
    }
  }

  private handleSensorData(payload: SensorDataPayload): void {
    // Update device data in the store
    useDevicesStore
      .getState()
      .updateDeviceData(payload.deviceId, payload.data, payload.timestamp);
  }

  private handleHomeStatus(payload: HomeStatusPayload): void {
    // Update home connection status in the store
    useHomesStore.getState().updateHome(payload.homeId, {
      connected: payload.connected,
    });
  }

  private handleDeviceAvailability(payload: DeviceAvailabilityPayload): void {
    // Update per-device online/offline status in the store
    useDevicesStore
      .getState()
      .updateDeviceOnline(payload.deviceId, payload.online);
  }

  private handleUserNotification(payload: UserSensorNotificationPayload): void {
    // For now, just log - can be extended for toast notifications, etc.
    console.log('[SSE] User notification:', payload);
    // TODO: Integrate with a notification system
  }

  /** Who receives the user's attributes when the server says they changed. */
  onUserAttributesUpdated(listener: (attributes: unknown) => void): void {
    this.attributesListener = listener;
  }

  private async handleUserAttributesUpdated(
    payload: UserAttributesUpdatedPayload,
  ): Promise<void> {
    console.log('[SSE] User attributes updated:', payload);
    try {
      const response = await api.get('/users/me/attributes');
      if (response.data) {
        this.attributesListener?.(response.data);
      }
    } catch (error: any) {
      console.error('[SSE] Failed to update user attributes:', error);
    }
  }

  private handleUserSessionRevoked(): void {
    console.warn('[SSE] Session revoked by another device. Reloading...');
    // Force reload to clear state and redirect to login
    window.location.reload();
  }

  private handleError(): void {
    this.disconnect(false); // Disconnect without preventing reconnect

    if (!this.shouldReconnect) {
      console.log('[SSE] Reconnection disabled');
      return;
    }

    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++;
      const delay =
        this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);

      console.log(
        `[SSE] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`,
      );

      setTimeout(() => {
        this.connect();
      }, delay);
    } else {
      console.error('[SSE] Max reconnection attempts reached');
    }
  }

  disconnect(preventReconnect = true): void {
    if (preventReconnect) {
      this.shouldReconnect = false;
    }

    if (this.eventSource) {
      console.log('[SSE] Disconnecting');
      this.eventSource.close();
      this.eventSource = null;
    }

    this.isConnecting = false;
    this.connection.set(false);
  }

  /** Stable reference: usable directly as a `useSyncExternalStore` snapshot. */
  isConnected = (): boolean => this.connection.get();

  /** Stable reference: usable directly as a `useSyncExternalStore` subscribe. */
  subscribeConnection = (listener: () => void): (() => void) =>
    this.connection.subscribe(listener);

  // Register custom event handlers
  on<T extends keyof SSEEventHandler>(
    topic: T,
    handler: SSEEventHandler[T],
  ): () => void {
    this.customHandlers[topic] = handler as SSEEventHandler[T];

    // Return unsubscribe function
    return () => {
      delete this.customHandlers[topic];
    };
  }

  // Reset reconnection state (useful after manual disconnect)
  resetReconnection(): void {
    this.reconnectAttempts = 0;
    this.reconnectDelay = 1000;
    this.shouldReconnect = true;
  }
}

// Singleton instance
export const sseService = new SSEService();
