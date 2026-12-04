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
import { HEX_COLOR_PATTERN, polygonBounds } from '../../../vendor/home-layout';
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
  /** A lens's colour per room (heat, energy…): wins over the rest. */
  roomColors?: ReadonlyMap<string, string>;
  /** The editor picks on this level: boxes and floors carry their keys. */
  pickable?: boolean;
  /** Pick keys (`wall:w1`…) drawn as selected, and as colliding. */
  selectedKeys?: ReadonlySet<string>;
  alertKeys?: ReadonlySet<string>;
}

function RoomFloor({
  room,
  elevation,
  color,
  onClick,
  pickable,
}: {
  room: Room;
  elevation: number;
  color: string;
  onClick?: (roomId: string) => void;
  pickable?: boolean;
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
      userData={pickable ? { key: `room:${room.id}` } : {}}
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
  roomColors,
  pickable = false,
  selectedKeys,
  alertKeys,
}: LevelMeshesProps) {
  const fade = (hex: string) => faded(hex, palette, dim);
  // What is selected glows with the accent; what collides, red.
  const tone = useMemo(() => {
    return (hex: string, key: string | undefined) => {
      if (key && alertKeys?.has(key)) return mixHex(hex, palette.alert, 0.55);
      if (key && selectedKeys?.has(key))
        return mixHex(hex, palette.accent, 0.5);
      return hex;
    };
  }, [palette, selectedKeys, alertKeys]);

  const allRooms = doc.rooms;
  const rooms = allRooms.filter((r) => r.levelId === level.id);
  // From the rooms only: dragging a piece makes a new doc every few
  // centimetres, and that must not rebuild every wall.
  const [cx, cz] = useMemo<[number, number]>(() => {
    const points = allRooms
      .filter((r) => r.levelId === level.id)
      .flatMap((r) => r.polygon);
    if (!points.length) return [0, 0];
    const b = polygonBounds(points);
    return [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2];
  }, [allRooms, level.id]);

  const { walls, doors, glass } = useMemo(() => {
    const wallEntries: { color: string; box: SceneBox }[] = [];
    const doorEntries: { color: string; box: SceneBox }[] = [];
    const glassEntries: { color: string; box: SceneBox }[] = [];
    const wood = faded(palette.parts.wood, palette, dim);
    for (const wall of doc.walls) {
      if (wall.levelId !== level.id) continue;
      const full = wall.height ?? level.height;
      const mode = dim ? 'up' : wallMode;
      const h = wallRenderHeight(wall, mode, azimuth, [cx, cz], full);
      const color =
        wall.color && HEX_COLOR_PATTERN.test(wall.color)
          ? wall.color
          : palette.wall;
      for (const box of wallBoxes(wall, full, h, level.elevation))
        wallEntries.push({
          color: tone(faded(color, palette, dim), box.key),
          box,
        });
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
          if (role === 'door')
            doorEntries.push({ color: tone(wood, box.key), box });
          else glassEntries.push({ color: tone(palette.glass, box.key), box });
      }
    }
    return {
      walls: byColor(wallEntries),
      doors: byColor(doorEntries),
      glass: byColor(glassEntries),
    };
  }, [
    doc.walls,
    level,
    wallMode,
    azimuth,
    cx,
    cz,
    palette,
    dim,
    openDoors,
    tone,
  ]);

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
        entries.push({ color: tone(faded(base, palette, dim), box.key), box });
      }
    }
    return byColor(entries);
  }, [doc.items, level, palette, dim, tone]);

  return (
    <group>
      {rooms.map((room) => {
        let color = palette.floors[room.floor] ?? palette.floors.wood;
        const lens = roomColors?.get(room.id);
        if (lens) color = mixHex(color, lens, 0.7);
        else if (alertRooms?.has(room.id))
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
            pickable={pickable}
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
          pickable={pickable}
        />
      ))}
      {doors.map(([color, boxes]) => (
        <InstancedBoxes
          key={`d-${color}`}
          boxes={boxes}
          color={color}
          castShadow
          pickable={pickable}
        />
      ))}
      {glass.map(([color, boxes]) => (
        <InstancedBoxes
          key={`g-${color}`}
          boxes={boxes}
          color={color}
          opacity={0.4}
          pickable={pickable}
        />
      ))}
      {items.map(([color, boxes]) => (
        <InstancedBoxes
          key={`i-${color}`}
          boxes={boxes}
          color={color}
          castShadow
          receiveShadow
          pickable={pickable}
        />
      ))}
    </group>
  );
}
