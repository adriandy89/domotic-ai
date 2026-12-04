/**
 * What a role may do with devices, mirroring the API: USER and above switch
 * devices (`POST /devices/command/send`; locks and sirens are refused by the
 * server below MANAGER), GUEST only views, and learning, renaming or
 * deleting IR commands needs MANAGER. ADMIN passes every role check.
 * Unknown or missing roles get nothing.
 */
export interface DevicePermissions {
  /** Switch devices and send learned commands. */
  canControl: boolean;
  /** Learn, rename and delete IR commands. */
  canManage: boolean;
}

export function devicePermissions(
  role: string | null | undefined,
): DevicePermissions {
  const canManage = role === 'ADMIN' || role === 'MANAGER';
  return { canControl: canManage || role === 'USER', canManage };
}
