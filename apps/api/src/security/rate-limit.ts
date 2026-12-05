import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  normalizeIp,
  SkipThrottle,
  Throttle,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { Response } from 'express';
import { isIP } from 'node:net';

/**
 * Rate limits of the HTTP API, and only of it: sensor data comes in over
 * MQTT → mqtt-core → NATS and never passes here, the NATS handlers of this
 * app (sensor data → live stream) are never limited, and neither are the
 * machine-to-machine routes that carry data or must answer in their own
 * format (edge, live stream, Telegram webhook, Alexa): see NoRateLimit.
 *
 * Counted per route and per signed-in user (session or MCP token). An
 * anonymous request is counted per client IP only when TRUST_PROXY says how
 * to find it behind the reverse proxy: otherwise every visitor would share
 * the proxy's address, and one of them could lock everybody out of signing in.
 * The AI chat also has a daily count per user, shared with Telegram (AiService).
 */

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

// Sliding windows (blockDuration 0): a refused request does not count, and
// one is let through again as soon as the oldest counted one expires.
export const THROTTLERS: ThrottlerOptions[] = [
  // A dashboard makes about 30 requests a minute, in bursts of 10-15.
  { name: 'default', ttl: MINUTE, limit: 300, blockDuration: 0 },
  { name: 'burst', ttl: 10 * SECOND, limit: 60, blockDuration: 0 },
];

/**
 * Machine-to-machine and data routes: never limited. `@SkipThrottle()` alone
 * would only skip the `default` limit, so this skips every one of them.
 */
export const NoRateLimit = () =>
  SkipThrottle(Object.fromEntries(THROTTLERS.map((t) => [t.name!, true])));

/** Another limit than the default 300 a minute, for this route. */
export const RateLimit = (limit: number, ttl: number = MINUTE) =>
  Throttle({ default: { limit, ttl } });

/** Another limit than the default 60 every 10 seconds, for this route. */
export const BurstLimit = (limit: number) =>
  Throttle({ burst: { limit, ttl: 10 * SECOND } });

/** What Express's `trust proxy` accepts and this API allows. */
export type TrustProxy = number | string[];

const PROXY_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);

/** More proxies than this in front of the API is a typo, not a setup. */
const MAX_PROXY_HOPS = 3;
/** A wider subnet (`0.0.0.0/0`, `::/0`) would trust everybody. */
const MIN_SUBNET_BITS = 8;

function isProxyAddress(entry: string): boolean {
  if (PROXY_NAMES.has(entry)) return true;
  const [address, bits, ...rest] = entry.split('/');
  const family = isIP(address);
  if (!family || rest.length > 0) return false;
  if (bits === undefined) return true;
  if (!/^\d+$/.test(bits)) return false;
  const prefix = Number(bits);
  return prefix >= MIN_SUBNET_BITS && prefix <= (family === 4 ? 32 : 128);
}

/**
 * TRUST_PROXY: how many proxies sit in front of the API (`1`; `0` when the
 * clients connect straight to it; at most 3), or their addresses/subnets
 * (`10.0.0.0/8,loopback`; /8 or narrower). Unset → undefined: no client IP
 * is known. Any other value (`true`, too many hops or `0.0.0.0/0` would let
 * a client pick its own IP) stops the boot.
 */
export function parseTrustProxy(
  raw: string | undefined,
): TrustProxy | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value) && Number(value) <= MAX_PROXY_HOPS) {
    return Number(value);
  }
  const entries = value.split(',').map((entry) => entry.trim());
  const invalid = entries.find((entry) => !isProxyAddress(entry));
  if (invalid !== undefined) {
    throw new Error(
      `TRUST_PROXY must be a number of proxies (0-${MAX_PROXY_HOPS}, e.g. 1) or a comma-separated list of proxy IPs/subnets (/${MIN_SUBNET_BITS} or narrower); "${invalid}" is neither`,
    );
  }
  return entries;
}

interface RateLimitedRequest {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  /** Session user (passport). */
  user?: { id?: unknown };
  /** MCP token user (McpAuthMiddleware). */
  auth?: { extra?: { userId?: unknown } };
  /** Home display (DisplayAuthMiddleware). */
  display?: { tokenId?: unknown };
}

/**
 * Who a request counts against: a display (its token), else the signed-in
 * user, else the client IP when it can be trusted, else nobody (undefined:
 * not limited). A request another
 * site makes the browser send (Sec-Fetch-Site: cross-site, with the session
 * cookie) never spends the user's quota: it counts against the IP, so a
 * page left open elsewhere cannot lock the user out.
 */
export function rateLimitTracker(
  req: RateLimitedRequest,
  ipTrusted: boolean,
): string | undefined {
  // A display (bearer token, never a browser) spends its own quota.
  const displayId = req.display?.tokenId;
  if (typeof displayId === 'string' && displayId) {
    return `display:${displayId}`;
  }
  const crossSite = req.headers?.['sec-fetch-site'] === 'cross-site';
  const userId = req.user?.id ?? req.auth?.extra?.userId;
  if (!crossSite && typeof userId === 'string' && userId) {
    return `user:${userId}`;
  }
  if (ipTrusted && req.ip) return `ip:${normalizeIp(req.ip)}`;
  return undefined;
}

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly ipTrusted: boolean;

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService,
  ) {
    super(options, storage, reflector);
    this.ipTrusted =
      parseTrustProxy(config.get<string>('TRUST_PROXY')) !== undefined;
  }

  protected shouldSkip(context: ExecutionContext): Promise<boolean> {
    // NATS handlers (sensor data → live stream) are never limited.
    if (context.getType() !== 'http') return Promise.resolve(true);
    const req = context.switchToHttp().getRequest<RateLimitedRequest>();
    return Promise.resolve(rateLimitTracker(req, this.ipTrusted) === undefined);
  }

  protected getTracker(req: RateLimitedRequest): Promise<string> {
    // shouldSkip only lets through requests that have a tracker.
    return Promise.resolve(rateLimitTracker(req, this.ipTrusted) ?? 'unknown');
  }

  /** One standard Retry-After, whichever limit was hit. */
  protected async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(detail.timeToBlockExpire));
    return super.throwThrottlingException(context, detail);
  }
}
