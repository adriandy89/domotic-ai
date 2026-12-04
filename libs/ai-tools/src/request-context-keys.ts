export const RC = {
  userId: 'userId',
  organizationId: 'organizationId',
  userRole: 'userRole',
  timeZone: 'timeZone',
  dbService: 'dbService',
  natsClient: 'natsClient',
  /** Design assistant: the home being edited and the turn's draft. */
  homeId: 'homeId',
  layoutTurn: 'layoutTurn',
} as const;

export type RcKey = (typeof RC)[keyof typeof RC];
