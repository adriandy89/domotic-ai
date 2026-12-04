import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { createClient, RedisClientType } from 'redis';
import type { CacheOptions } from './cache.constants';

@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private client: RedisClientType | null = null;
  private readonly serviceName: string;
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly options: CacheOptions) {
    this.serviceName = options.name || 'default';
  }

  async onModuleInit() {
    this.client = createClient({
      url: this.options.redisUrl,
      password: this.options.password,
      // Add more options here if included in CacheOptions
    });

    this.client.on('error', (err) =>
      console.error(
        `Redis Client Error [${this.serviceName} - ${this.options.redisUrl}]:`,
        err,
      ),
    );

    try {
      await this.client.connect();
      this.logger.verbose(
        `Connected to Redis [${this.serviceName}] at ${this.options.redisUrl}`,
      );
    } catch (err) {
      console.error(
        `Failed to connect to Redis [${this.serviceName} - ${this.options.redisUrl}]:`,
        err,
      );
    }
  }

  async onModuleDestroy() {
    if (this.client?.isOpen) {
      await this.client.quit();
      this.client = null; // Clear the client reference
      this.logger.verbose(
        `Disconnected from Redis [${this.serviceName}] at ${this.options.redisUrl}`,
      );
    }
  }

  async flushAll(): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for FLUSHALL.`,
      );
      return;
    }
    try {
      await this.client.flushAll();
      this.logger.verbose(`FLUSHALL executed on Redis [${this.serviceName}]`);
    } catch (error: any) {
      console.error(`Error in FLUSHALL on Redis [${this.serviceName}]:`, error);
    }
  }

  /**
   * Deletes every key of the current DB EXCEPT those starting with one of
   * `preservePrefixes`. Use it instead of FLUSHALL when the Redis instance is
   * shared with state that is not cache (express sessions, BullMQ queues).
   * Returns the number of deleted keys.
   */
  async flushAllExcept(preservePrefixes: readonly string[]): Promise<number> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for flushAllExcept.`,
      );
      return 0;
    }
    let deleted = 0;
    try {
      // node-redis v5 yields batches (string[]) per SCAN cursor step.
      for await (const batch of this.client.scanIterator({
        MATCH: '*',
        COUNT: 500,
      })) {
        const keys = (Array.isArray(batch) ? batch : [batch])
          .map(String)
          .filter((k) => !preservePrefixes.some((p) => k.startsWith(p)));
        if (keys.length > 0) deleted += await this.client.unlink(keys);
      }
      this.logger.verbose(
        `flushAllExcept(${preservePrefixes.join(',')}) deleted ${deleted} keys on Redis [${this.serviceName}]`,
      );
    } catch (error: any) {
      console.error(
        `Error in flushAllExcept on Redis [${this.serviceName}]:`,
        error,
      );
    }
    return deleted;
  }

  async ttl(key: string): Promise<number> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for TTL.`,
      );
      return await Promise.resolve(-1);
    }
    try {
      return await this.client.ttl(key);
    } catch (error: any) {
      console.error(
        `Error in TTL from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return await Promise.resolve(-1);
    }
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for GET.`,
      );
      return null;
    }
    try {
      const value = await this.client.get(key);
      return value ? (JSON.parse(value) as T) : null;
    } catch (error: any) {
      console.error(
        `Error in GET from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for SET.`,
      );
      return;
    }
    try {
      const stringValue = JSON.stringify(value);
      if (ttlSeconds) {
        await this.client.set(key, stringValue, { EX: ttlSeconds });
      } else {
        await this.client.set(key, stringValue);
      }
    } catch (error: any) {
      console.error(
        `Error in SET to Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
    }
  }

  /**
   * Reads a value and deletes it in one command (GETDEL): whatever is read
   * this way is read once. Null when missing, or when Redis fails.
   */
  async getDel<T>(key: string): Promise<T | null> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for GETDEL.`,
      );
      return null;
    }
    try {
      const value = await this.client.getDel(key);
      return value ? (JSON.parse(value) as T) : null;
    } catch (error: any) {
      console.error(
        `Error in GETDEL from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return null;
    }
  }

  async setnx<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for SETNX.`,
      );
      return false;
    }
    try {
      const stringValue = JSON.stringify(value);
      const result = await this.client.set(key, stringValue, {
        condition: 'NX', // Only set if the key does not already exist
        EX: ttlSeconds, // Set expiration if provided
      });
      return result === 'OK'; // Redis returns 'OK' on success
    } catch (error: any) {
      console.error(
        `Error in SETNX to Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return false;
    }
  }

  async del(key: string | string[]): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for DEL.`,
      );
      return;
    }
    try {
      await this.client.del(key);
    } catch (error: any) {
      console.error(
        `Error in DEL from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
    }
  }

  async exists(key: string): Promise<boolean> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for EXISTS.`,
      );
      return false;
    }
    try {
      const exists = await this.client.exists(key);
      return exists === 1;
    } catch (error: any) {
      console.error(
        `Error in EXISTS from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return false;
    }
  }

  async keys(pattern: string): Promise<string[]> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for KEYS.`,
      );
      return [];
    }
    try {
      // SCAN, not KEYS: KEYS blocks the shared Redis (sessions, BullMQ) for
      // the whole keyspace walk, and user requests call this.
      // A Set: SCAN may return a key twice (e.g. during a rehash).
      const keys = new Set<string>();
      for await (const batch of this.client.scanIterator({
        MATCH: pattern,
        COUNT: 500,
      })) {
        for (const key of Array.isArray(batch) ? batch : [batch]) {
          keys.add(String(key));
        }
      }
      return [...keys];
    } catch (error: any) {
      console.error(
        `Error in KEYS from Redis [${this.serviceName}], pattern: ${pattern}:`,
        error,
      );
      return [];
    }
  }

  async expire(key: string, seconds: number): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for EXPIRE.`,
      );
      return;
    }
    try {
      await this.client.expire(key, seconds);
    } catch (error: any) {
      console.error(
        `Error in EXPIRE from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
    }
  }

  async sAdd(key: string, value: string | string[]): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for SADD.`,
      );
      return;
    }
    try {
      await this.client.sAdd(key, value);
    } catch (error: any) {
      console.error(
        `Error in SADD to Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
    }
  }

  async sMembers(key: string): Promise<string[]> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for SMEMBERS.`,
      );
      return [];
    }
    try {
      const members = await this.client.sMembers(key);
      return members;
    } catch (error: any) {
      this.logger.error(
        `Error in SMEMBERS from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return [];
    }
  }

  async sRem(key: string, value: string | string[]): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for SREM.`,
      );
      return;
    }
    try {
      await this.client.sRem(key, value);
    } catch (error: any) {
      console.error(
        `Error in SREM from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
    }
  }

  async lRange(key: string, start: number, stop: number): Promise<string[]> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for LRANGE.`,
      );
      return [];
    }
    try {
      const members = await this.client.lRange(key, start, stop);
      return members;
    } catch (error: any) {
      this.logger.error(
        `Error in LRANGE from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return [];
    }
  }

  async sIsMember(key: string, value: string): Promise<boolean> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for SISMEMBER.`,
      );
      return false;
    }
    try {
      const isMember = await this.client.sIsMember(key, value);
      return isMember === 1; // Redis returns 1 for true, 0 for false
    } catch (error: any) {
      console.error(
        `Error in SISMEMBER from Redis [${this.serviceName}], key: ${key}, value: ${value}:`,
        error,
      );
      return false;
    }
  }

  /**
   * increment a key in Redis with expiration
   */
  async incrWithExpire(key: string, expireSeconds: number): Promise<number> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for INCR.`,
      );
      return -1;
    }
    try {
      const exists = await this.client.exists(key);
      const value = await this.client.incr(key);
      if (!exists) {
        await this.client.expire(key, expireSeconds);
      }
      return value;
    } catch (error: any) {
      console.error(
        `Error in INCR/EXPIRE from Redis [${this.serviceName}], key: ${key}:`,
        error,
      );
      return -1;
    }
  }

  // clear all devices cache
  async clearAllDeviceIdsCache(deviceIds: string[]): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for clearing all devices cache.`,
      );
      return;
    }
    try {
      const patterns = deviceIds.map((id) => `device:${id}:*` as const);
      let allKeys: string[] = [];
      for (const pattern of patterns) {
        const keys = await this.client.keys(pattern);
        allKeys = allKeys.concat(keys);
      }
      if (allKeys.length > 0) {
        await this.client.del(allKeys);
        this.logger.verbose(
          `Cleared all devices cache for IDs: ${deviceIds.join(', ')} [${this.serviceName}]`,
        );
      } else {
        this.logger.verbose(
          `No cache found for device IDs: ${deviceIds.join(', ')} [${this.serviceName}]`,
        );
      }
    } catch (error: any) {
      console.error(
        `Error clearing all devices cache in Redis [${this.serviceName}]:`,
        error,
      );
    }
  }

  // remove all devices from some caches
  async clearAllUserIdsCache(userIds: string[]): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for clearing all users cache.`,
      );
      return;
    }
    try {
      if (!userIds || userIds.length === 0) {
        this.logger.warn(
          `No user IDs provided for clearing users cache [${this.serviceName}].`,
        );
        return;
      }
      const pattern = '*:*:users';
      const allKeys = await this.client.keys(pattern);
      for (const key of allKeys) {
        await this.client.sRem(key, userIds);
      }
    } catch (error: any) {
      console.error(
        `Error clearing all users cache in Redis [${this.serviceName}]:`,
        error,
      );
    }
  }

  /**
   * Clear phone cache entries for multiple phones
   */
  async clearPhoneCache(phonesKeys: string[]): Promise<void> {
    if (!this.client?.isReady) {
      this.logger.error(
        `Redis client [${this.serviceName}] is not ready for clearing phone cache.`,
      );
      return;
    }
    try {
      if (!phonesKeys || phonesKeys.length === 0) {
        return;
      }
      const keysToDelete = phonesKeys.filter((phoneKey) => phoneKey); // Filter out null/undefined

      if (keysToDelete.length > 0) {
        await this.client.del(keysToDelete);
      }
    } catch (error: any) {
      console.error(
        `Error clearing phone cache in Redis [${this.serviceName}]:`,
        error,
      );
    }
  }
}
