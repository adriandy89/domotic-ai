import { brightestLights, lightState } from '../../../lib/home3d/lights';
import type { Device } from '../../../store/useDevicesStore';
import type { DevicePlacement } from '../../../vendor/home-layout';

/** Lights with a real point light. Fixed: a changing count recompiles shaders. */
const POINT_LIGHTS = 8;
const OFF_COLOR = '#9ca3af';

interface DeviceLightsProps {
  placements: DevicePlacement[];
  devices: Record<string, Device | undefined>;
  devicesData: Record<string, { data: Record<string, unknown> } | undefined>;
  dark: boolean;
}

/**
 * A bulb per light of the level: glowing in its colour when on. The eight
 * brightest also light the room around them.
 */
export function DeviceLights({
  placements,
  devices,
  devicesData,
  dark,
}: DeviceLightsProps) {
  const lit = brightestLights(placements, devices, devicesData, POINT_LIGHTS);
  // Lamps read stronger at night (dark theme) than in a bright room.
  const strength = dark ? 7 : 4;
  return (
    <>
      {placements.map((p) => {
        const device = devices[p.deviceId];
        const state = device
          ? lightState(device, devicesData[p.deviceId]?.data ?? {})
          : null;
        if (!state) return null;
        return (
          <mesh key={p.deviceId} position={p.position}>
            <sphereGeometry args={[0.09, 14, 10]} />
            <meshStandardMaterial
              color={state.on ? state.color : OFF_COLOR}
              emissive={state.on ? state.color : '#000000'}
              emissiveIntensity={state.on ? 0.8 + 1.6 * state.intensity : 0}
              toneMapped={!state.on}
            />
          </mesh>
        );
      })}
      {Array.from({ length: POINT_LIGHTS }, (_, i) => {
        const light = lit[i];
        const [x, y, z] = light?.placement.position ?? [0, -100, 0];
        return (
          <pointLight
            key={i}
            position={[x, y - 0.2, z]}
            color={light?.color ?? '#ffffff'}
            intensity={light ? strength * (0.4 + 0.6 * light.intensity) : 0}
            distance={6}
            decay={1.6}
          />
        );
      })}
    </>
  );
}
