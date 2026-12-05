import type { FloorMaterial, PartRole, RoomKind } from '@app/home-layout';

/**
 * The home display's fixed colours (a dark wall-display theme): room fills of
 * the 2D plan, floor materials and furniture roles of the 3D view, and the UI
 * states. Sent in the snapshot so the Rust app holds no colour table of its
 * own; a kind it does not know falls back to `ui.unknown`.
 */
export const DISPLAY_PALETTE = {
  rooms: {
    living: '#3d4b6b',
    kitchen: '#6b5a3d',
    dining: '#5f4d6b',
    bedroom: '#3d6b5f',
    bathroom: '#3d5f6b',
    toilet: '#3d5a66',
    hall: '#50505c',
    office: '#5a6b3d',
    laundry: '#4d5f6b',
    storage: '#56525c',
    garage: '#4a4a4a',
    terrace: '#4f6b4a',
    other: '#4a505c',
  } satisfies Record<RoomKind, string>,
  floors: {
    wood: '#b98b5e',
    tile: '#d6d2c8',
    stone: '#a9a49a',
    carpet: '#8c8fa6',
    concrete: '#9d9d9a',
    grass: '#6f9e58',
  } satisfies Record<FloorMaterial, string>,
  parts: {
    body: '#cfc8bd',
    fabric: '#7d8fa8',
    wood: '#a8805a',
    metal: '#9aa3ad',
    stone: '#b5b0a8',
    ceramic: '#e8e6e1',
    glass: '#a9d6ef',
    screen: '#1f2329',
    leaf: '#5f9e5a',
    accent: '#d9a441',
    wall: '#e9e4da',
    door: '#a8805a',
  } satisfies Record<PartRole | 'wall' | 'door', string>,
  ui: {
    background: '#14171c',
    surface: '#1e232b',
    text: '#f1f3f5',
    muted: '#8b949e',
    accent: '#4f8cff',
    on: '#f5c04a',
    off: '#6b7280',
    alert: '#e5484d',
    offline: '#4b5563',
    unknown: '#4a505c',
  },
} as const;
