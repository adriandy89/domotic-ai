import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import mqtt, { MqttClient } from 'mqtt';
import { EDGE_CONFIG, EdgeConfig } from '../config';
import { HUB_OFFLINE, HubTopics } from '../display-hub/topics';

/** `retained`: the broker kept it (a subscription replays it on every resubscribe). */
export type MqttMessageHandler = (
  topic: string,
  payload: Buffer,
  retained: boolean,
) => void;

/**
 * Connection to the LOCAL mosquitto broker. Publishes device commands and the
 * engine subscribes to home telemetry + the retained rules bundle through it.
 * All traffic stays local; the mosquitto bridge relays to/from TBMQ separately.
 */
@Injectable()
export class MqttService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private client!: MqttClient;
  private readonly handlers: MqttMessageHandler[] = [];
  private readonly connectHandlers: (() => void)[] = [];

  constructor(@Inject(EDGE_CONFIG) private readonly config: EdgeConfig) {}

  onModuleInit(): void {
    this.client = mqtt.connect(this.config.mqttUrl, {
      clientId: this.config.mqttClientId,
      username: this.config.mqttUsername,
      password: this.config.mqttPassword,
      reconnectPeriod: 4000,
      clean: false,
      // Display hub: the broker gives up on a frozen engine within ~15 s (the
      // default 60 s keepalive is ~90 s of displays sending into the void).
      ...(this.config.displayHubEnabled && { keepalive: 10 }),
      // Display hub: the broker marks the hub offline if this engine dies,
      // so displays stop sending commands nobody would run.
      ...(this.config.displayHubEnabled && {
        will: {
          topic: new HubTopics(this.config.homeUniqueId).status,
          payload: Buffer.from(HUB_OFFLINE),
          qos: 1 as const,
          retain: true,
        },
      }),
    });

    this.client.on('connect', () => {
      this.logger.log(`Connected to local broker ${this.config.mqttUrl}`);
      for (const h of this.connectHandlers) {
        try {
          h();
        } catch (e: any) {
          this.logger.error(`Connect handler failed: ${e?.message}`);
        }
      }
    });
    this.client.on('reconnect', () =>
      this.logger.warn('Reconnecting to local broker...'),
    );
    this.client.on('error', (err) =>
      this.logger.error(`MQTT error: ${err.message}`),
    );
    this.client.on('message', (topic, payload, packet) => {
      for (const h of this.handlers) {
        try {
          h(topic, payload, packet.retain === true);
        } catch (e: any) {
          this.logger.error(`Message handler failed: ${e?.message}`);
        }
      }
    });
  }

  onModuleDestroy(): void {
    this.client?.end(true);
  }

  subscribe(topic: string): void {
    this.client.subscribe(topic, { qos: 1 }, (err) => {
      if (err) this.logger.error(`Subscribe ${topic} failed: ${err.message}`);
      else this.logger.log(`Subscribed ${topic}`);
    });
  }

  onMessage(handler: MqttMessageHandler): void {
    this.handlers.push(handler);
  }

  /** Runs on every (re)connect, and now if already connected. */
  onConnect(handler: () => void): void {
    this.connectHandlers.push(handler);
    if (this.client?.connected) handler();
  }

  get connected(): boolean {
    return this.client?.connected === true;
  }

  /**
   * Resolves once the local broker has the message (QoS 1 PUBACK); rejects
   * after `timeoutMs` if given (the message may still go out later).
   */
  async publishAsync(
    topic: string,
    payload: string,
    opts?: { retain?: boolean; timeoutMs?: number },
  ): Promise<void> {
    const sent = this.client.publishAsync(topic, payload, {
      qos: 1,
      retain: opts?.retain ?? false,
    });
    if (!opts?.timeoutMs) {
      await sent;
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no PUBACK within ${opts.timeoutMs} ms`)),
        opts.timeoutMs,
      );
    });
    try {
      await Promise.race([sent, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  publish(topic: string, payload: string, opts?: { retain?: boolean }): void {
    this.client.publish(
      topic,
      payload,
      { qos: 1, retain: opts?.retain ?? false },
      (err) => {
        if (err) this.logger.error(`Publish ${topic} failed: ${err.message}`);
      },
    );
  }
}
