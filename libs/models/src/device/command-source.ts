/**
 * Where a command to a device came from, for the audit trail
 * (`command_executions.source`). `display` is a home display, identified by
 * its token (`command_executions.display_token_id`).
 */
export const COMMAND_SOURCES = [
  'api',
  'ai',
  'rule',
  'schedule',
  'alexa',
  'display',
] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];
