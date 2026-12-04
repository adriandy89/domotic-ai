import type { ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { ExtrudeGeometry, Shape, Vector2 } from 'three';
import { mixHex, type ScenePalette } from '../../../lib/home3d/colors';
import { wallRenderHeight, type WallMode } from '../../../lib/home3d/cutaway';
import {
  itemBoxes,
  openingBoxes,
  wallBoxes,
  type SceneBox,
} from '../../../lib/home3d/scene-boxes';
import { HEX_COLOR_PATTERN, layoutBounds } from '../../../vendor/home-layout';
import type { HomeLayoutDoc, Level, Room } from '../../../vendor/home-layout';
import { InstancedBoxes } from './InstancedBoxes';

/** Floor slabs are this thick, their top at the level's elevation. */
const FLOOR_THICKNESS = 0.06;
/** A click that moved more than this (px) was a pan, not a click. */
const CLICK_SLOP = 4;

export interface LevelMeshesProps {
  doc: HomeLayoutDoc;
  level: Level;
  wallMode: WallMode;
  azimuth: number;
  palette: ScenePalette;
  /** A level under the active one: drawn faded, not interactive. */
  dim?: boolean;
  selectedRoomId?: string | null;
  onRoomClick?: (roomId: string) => void;
  /** Doors drawn open (a contact sensor on them reads open). */
  openDoors?: ReadonlySet<string>;
  /** Rooms tinted red (smoke, leak, alarm). */
  alertRooms?: ReadonlySet<string>;
  /** Rooms tinted with `tint` (someone moving in them). */
  tintRooms?: ReadonlySet<string>;
  tint?: string;
}

function RoomFloor({
  room,
  elevation,
  color,
  onClick,
}: {
  room: Room;
  elevation: number;
  color: string;
  onClick?: (roomId: string) => void;
}) {
  const geometry = useMemo(() => {
    // Shape (x, −z) turned −90° about X lands on the floor at (x, z).
    const shape = new Shape(room.polygon.map(([x, z]) => new Vector2(x, -z)));
    const g = new ExtrudeGeometry(shape, {
      depth: FLOOR_THICKNESS,
      bevelEnabled: false,
    });
    g.rotateX(-Math.PI / 2);
    return g;
  }, [room.polygon]);
  // A geometry passed as a prop is not freed by R3F: free it here.
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh
      geometry={geometry}
      position={[0, elevation - FLOOR_THICKNESS, 0]}
      receiveShadow
      onClick={
        onClick
          ? (e: ThreeEvent<MouseEvent>) => {
              if (e.delta > CLICK_SLOP) return;
              e.stopPropagation();
              onClick(room.id);
            }
          : undefined
      }
      onPointerOver={
        onClick
          ? (e: ThreeEvent<PointerEvent>) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
            }
          : undefined
      }
      onPointerOut={
        onClick ? () => (document.body.style.cursor = '') : undefined
      }
    >
      <meshStandardMaterial color={color} roughness={0.95} />
    </mesh>
  );
}

/** A level under the active one fades towards the page background. */
const faded = (hex: string, palette: ScenePalette, dim?: boolean) =>
  dim ? mixHex(hex, palette.background, palette.dimMix) : hex;

/** Groups boxes by colour: one instanced draw per colour. */
function byColor(entries: { color: string; box: SceneBox }[]) {
  const groups = new Map<string, SceneBox[]>();
  for (const { color, box } of entries) {
    const list = groups.get(color);
    if (list) list.push(box);
    else groups.set(color, [box]);
  }
  return [...groups.entries()];
}

/** Floors, walls (cut away as asked), doors, windows and furniture of a level. */
export function LevelMeshes({
  doc,
  level,
  wallMode,
  azimuth,
  palette,
  dim,
  selectedRoomId,
  onRoomClick,
  openDoors,
  alertRooms,
  tintRooms,
  tint,
}: LevelMeshesProps) {
  const fade = (hex: string) => faded(hex, palette, dim);

  const rooms = doc.rooms.filter((r) => r.levelId === level.id);
  const center = useMemo<[number, number]>(() => {
    const b = layoutBounds(doc, level.id);
    return b ? [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2] : [0, 0];
  }, [doc, level.id]);

  const { walls, doors, glass } = useMemo(() => {
    const wallEntries: { color: string; box: SceneBox }[] = [];
    const doorBoxes: SceneBox[] = [];
    const glassBoxes: SceneBox[] = [];
    for (const wall of doc.walls) {
      if (wall.levelId !== level.id) continue;
      const full = wall.height ?? level.height;
      const mode = dim ? 'up' : wallMode;
      const h = wallRenderHeight(wall, mode, azimuth, center, full);
      const color =
        wall.color && HEX_COLOR_PATTERN.test(wall.color)
          ? wall.color
          : palette.wall;
      for (const box of wallBoxes(wall, full, h, level.elevation))
        wallEntries.push({ color: faded(color, palette, dim), box });
      // A lowered wall loses its doors and windows: they would float.
      if (h < full) continue;
      for (const opening of wall.openings) {
        const open = openDoors?.has(opening.id) ?? false;
        for (const { role, box } of openingBoxes(
          wall,
          opening,
          level.elevation,
          open,
        ))
          (role === 'door' ? doorBoxes : glassBoxes).push(box);
      }
    }
    return {
      walls: byColor(wallEntries),
      doors: doorBoxes,
      glass: glassBoxes,
    };
  }, [doc.walls, level, wallMode, azimuth, center, palette, dim, openDoors]);

  const items = useMemo(() => {
    const entries: { color: string; box: SceneBox }[] = [];
    for (const item of doc.items) {
      if (item.levelId !== level.id) continue;
      const custom =
        item.color && HEX_COLOR_PATTERN.test(item.color) ? item.color : null;
      for (const { role, box } of itemBoxes(item, level.elevation)) {
        const base =
          custom && (role === 'body' || role === 'fabric')
            ? custom
            : palette.parts[role];
        entries.push({ color: faded(base, palette, dim), box });
      }
    }
    return byColor(entries);
  }, [doc.items, level, palette, dim]);

  return (
    <group>
      {rooms.map((room) => {
        let color = palette.floors[room.floor] ?? palette.floors.wood;
        if (alertRooms?.has(room.id))
          color = mixHex(color, palette.alert, 0.55);
        else if (room.id === selectedRoomId)
          color = mixHex(color, palette.accent, 0.35);
        else if (tint && tintRooms?.has(room.id))
          color = mixHex(color, tint, 0.3);
        return (
          <RoomFloor
            key={room.id}
            room={room}
            elevation={level.elevation}
            color={fade(color)}
            onClick={dim ? undefined : onRoomClick}
          />
        );
      })}
      {walls.map(([color, boxes]) => (
        <InstancedBoxes
          key={`w-${color}`}
          boxes={boxes}
          color={color}
          castShadow
          receiveShadow
        />
      ))}
      <InstancedBoxes
        boxes={doors}
        color={fade(palette.parts.wood)}
        castShadow
      />
      <InstancedBoxes boxes={glass} color={palette.glass} opacity={0.4} />
      {items.map(([color, boxes]) => (
        <InstancedBoxes
          key={`i-${color}`}
          boxes={boxes}
          color={color}
          castShadow
          receiveShadow
        />
      ))}
    </group>
  );
}
