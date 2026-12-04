import { DbService, memberDeviceWhere } from '@app/db';
import {
  DEVICE_KINDS,
  type DeviceInfo,
  type DeviceKind,
} from '@app/home-layout';

const isKind = (v: unknown): v is DeviceKind =>
  typeof v === 'string' && (DEVICE_KINDS as readonly string[]).includes(v);

/**
 * The devices of the home the user may act on (their organization, a home
 * they belong to, this home), as the design assistant knows them. `kinds`
 * are the editor's hints (it reads the devices' capabilities); a device
 * without one is `other`. Only reads.
 */
export async function loadHomeDevices(
  db: DbService,
  organizationId: string,
  userId: string,
  homeId: string,
  kinds: Readonly<Record<string, unknown>> = {},
): Promise<DeviceInfo[]> {
  const rows = await db.device.findMany({
    where: {
      ...memberDeviceWhere(organizationId, userId),
      home_id: homeId,
      disabled: false,
    },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
    take: 300,
  });
  return rows.map((d) => {
    const hint = Object.prototype.hasOwnProperty.call(kinds, d.id)
      ? kinds[d.id]
      : undefined;
    return { id: d.id, name: d.name, kind: isKind(hint) ? hint : 'other' };
  });
}
