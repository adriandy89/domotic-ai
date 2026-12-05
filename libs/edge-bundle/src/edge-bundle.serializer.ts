import { DbService } from '@app/db';
import {
  EdgeApplianceMonitor,
  EdgeDisplay,
  EdgeDisplayDevice,
  EdgeBundle,
  EdgeDeviceMeta,
  EdgeRule,
  EdgeSchedule,
  ResultType,
  SignedEdgeBundle,
  signBundle,
} from '@app/rules-evaluator';

/** As many devices as a display's snapshot shows (apps/api MAX_DEVICES). */
const DISPLAY_DEVICES_MAX = 500;

/**
 * Builds the offline rules bundle for a home from Postgres. This is the single
 * serializer used by BOTH the retained-MQTT publisher (mqtt-core) and the HTTP
 * pull endpoint (api), so the edge always gets an identical, signable payload.
 *
 * Only `run_offline` + `active` rules/schedules of an active member of the home
 * are included, and only COMMAND
 * results — notifications are never sent offline. Device metadata
 * (unique_id/protocol/attributes) is resolved here because the edge has no Postgres.
 */
export async function serializeEdgeBundle(
  db: DbService,
  homeUniqueId: string,
): Promise<EdgeBundle | null> {
  // Automations act as their author: only those of an active MANAGER/ADMIN
  // member of the home go offline (as the central engine, rules-engine
  // author-scope). An expiry later than now is not seen offline until the
  // next bundle.
  const authorScope = {
    is_active: true,
    role: { in: ['MANAGER' as const, 'ADMIN' as const] },
    organization: { is_active: true },
    OR: [{ expiration_time: null }, { expiration_time: { gt: new Date() } }],
    homes: { some: { home: { unique_id: homeUniqueId } } },
  };
  const home = await db.home.findUnique({
    where: { unique_id: homeUniqueId },
    select: {
      unique_id: true,
      organization_id: true,
      timezone: true,
      devices: {
        select: {
          id: true,
          unique_id: true,
          protocol: true,
          attributes: true,
          // Hub mode: which of them the displays may command.
          name: true,
          disabled: true,
          organization_id: true,
        },
      },
      rules: {
        where: { active: true, run_offline: true, user: authorScope },
        select: {
          id: true,
          name: true,
          type: true,
          active: true,
          all: true,
          interval: true,
          window_active: true,
          window_days: true,
          window_all_day: true,
          window_start: true,
          window_end: true,
          created_at: true,
          conditions: {
            select: {
              id: true,
              device_id: true,
              attribute: true,
              operation: true,
              data: true,
              trigger: true,
            },
          },
          results: {
            select: {
              id: true,
              device_id: true,
              event: true,
              attribute: true,
              data: true,
              type: true,
              channel: true,
              resend_after: true,
            },
          },
        },
      },
      schedules: {
        where: { active: true, run_offline: true, user: authorScope },
        select: {
          id: true,
          name: true,
          active: true,
          date: true,
          frequency: true,
          days: true,
          actions: {
            select: { device_id: true, attribute: true, data: true },
          },
        },
      },
      appliance_monitors: {
        where: { active: true },
        select: {
          id: true,
          source_device_unique_id: true,
          appliance_unique_id: true,
          power_field: true,
          run_threshold_w: true,
          idle_threshold_w: true,
          min_run_seconds: true,
          min_finish_seconds: true,
          active: true,
        },
      },
      // Hub mode: which displays may command through the edge (no secrets).
      display_tokens: {
        where: { revoked_at: null },
        select: { id: true, allow_control: true, allow_critical: true },
        orderBy: { created_at: 'asc' },
      },
    },
  });

  if (!home) return null;

  const rules: EdgeRule[] = home.rules
    .map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      active: r.active,
      all: r.all,
      interval: r.interval,
      window_active: r.window_active,
      window_days: r.window_days,
      window_all_day: r.window_all_day,
      window_start: r.window_start,
      window_end: r.window_end,
      created_at: r.created_at.toISOString(),
      conditions: r.conditions.map((c) => ({
        id: c.id,
        device_id: c.device_id,
        attribute: c.attribute,
        operation: c.operation,
        data: c.data,
        trigger: c.trigger,
      })),
      // Offline only ever acts via COMMAND results.
      results: r.results
        .filter((res) => res.type === ResultType.COMMAND)
        .map((res) => ({
          id: res.id,
          device_id: res.device_id,
          event: res.event,
          attribute: res.attribute,
          data: res.data,
          type: res.type,
          channel: res.channel,
          resend_after: res.resend_after,
        })),
    }))
    // A rule with no COMMAND result does nothing offline (notifications are
    // central-only), so keep the bundle lean by dropping those.
    .filter((r) => r.results.length > 0);

  const schedules: EdgeSchedule[] = home.schedules.map((s) => ({
    id: s.id,
    name: s.name,
    active: s.active,
    date: s.date ? s.date.toISOString() : null,
    frequency: s.frequency,
    days: s.days,
    actions: s.actions.map((a) => ({
      device_id: a.device_id,
      attribute: a.attribute,
      data: a.data,
    })),
  }));

  // Ship only the devices the bundle references (keeps it small).
  const referenced = new Set<string>();
  for (const r of rules) {
    r.conditions.forEach((c) => referenced.add(c.device_id));
    r.results.forEach((res) => res.device_id && referenced.add(res.device_id));
  }
  for (const s of schedules) {
    s.actions.forEach((a) => a.device_id && referenced.add(a.device_id));
  }

  const devices: EdgeDeviceMeta[] = home.devices
    .filter((d) => referenced.has(d.id))
    .map((d) => ({
      id: d.id,
      uniqueId: d.unique_id,
      protocol: d.protocol,
      attributes: d.attributes,
    }));

  const applianceMonitors: EdgeApplianceMonitor[] = home.appliance_monitors.map(
    (m) => ({
      id: m.id,
      sourceDeviceUniqueId: m.source_device_unique_id,
      applianceUniqueId: m.appliance_unique_id,
      powerField: m.power_field,
      runThresholdW: Number(m.run_threshold_w),
      idleThresholdW: Number(m.idle_threshold_w),
      minRunSeconds: m.min_run_seconds,
      minFinishSeconds: m.min_finish_seconds,
      active: m.active,
    }),
  );

  const displays: EdgeDisplay[] = home.display_tokens.map((d) => ({
    id: d.id,
    allowControl: d.allow_control,
    allowCritical: d.allow_critical,
  }));

  // What a display's snapshot shows (apps/api display-snapshot: enabled, of
  // the home and its organization, the first 500 by name) is all the hub may
  // command: a device paired but not approved, or turned off, is refused.
  const displayDevices: EdgeDisplayDevice[] = home.devices
    .filter((d) => !d.disabled && d.organization_id === home.organization_id)
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    .slice(0, DISPLAY_DEVICES_MAX)
    .map((d) => ({ protocol: d.protocol, uniqueId: d.unique_id }));

  return {
    homeUniqueId: home.unique_id,
    organizationId: home.organization_id,
    timezone: home.timezone,
    version: Date.now(),
    devices,
    rules,
    schedules,
    applianceMonitors,
    displays,
    ...(displays.length > 0 ? { displayDevices } : {}),
  };
}

/** Serialize + HMAC-sign for a home; null when the home doesn't exist. */
export async function buildSignedEdgeBundle(
  db: DbService,
  homeUniqueId: string,
  token: string,
): Promise<SignedEdgeBundle | null> {
  const bundle = await serializeEdgeBundle(db, homeUniqueId);
  return bundle ? signBundle(bundle, token) : null;
}
