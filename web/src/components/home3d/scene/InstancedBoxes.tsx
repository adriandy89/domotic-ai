import { useThree } from '@react-three/fiber';
import { useLayoutEffect, useRef } from 'react';
import { Euler, Matrix4, Quaternion, Vector3, type InstancedMesh } from 'three';
import type { SceneBox } from '../../../lib/home3d/scene-boxes';

interface InstancedBoxesProps {
  boxes: SceneBox[];
  color: string;
  opacity?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  emissive?: string;
  emissiveIntensity?: number;
  /**
   * The editor may pick these boxes: each instance's `key` is kept on the
   * mesh (`userData.keys[instanceId]`) for the editor's raycast.
   */
  pickable?: boolean;
}

const matrix = new Matrix4();
const position = new Vector3();
const scale = new Vector3();
const rotation = new Quaternion();
const euler = new Euler();

/** Many boxes of one colour in a single draw call. */
export function InstancedBoxes({
  boxes,
  color,
  opacity = 1,
  castShadow,
  receiveShadow,
  emissive,
  emissiveIntensity,
  pickable = false,
}: InstancedBoxesProps) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    boxes.forEach((b, i) => {
      position.set(b.position[0], b.position[1], b.position[2]);
      rotation.setFromEuler(euler.set(0, b.rotationY, 0));
      scale.set(b.size[0], b.size[1], b.size[2]);
      matrix.compose(position, rotation, scale);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.count = boxes.length;
    mesh.userData.keys = pickable ? boxes.map((b) => b.key ?? null) : undefined;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [boxes, pickable, invalidate]);

  if (boxes.length === 0) return null;
  return (
    // The capacity is fixed when the mesh is made: a new count, a new mesh.
    <instancedMesh
      key={boxes.length}
      ref={ref}
      args={[undefined, undefined, boxes.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    >
      <boxGeometry />
      <meshStandardMaterial
        color={color}
        roughness={0.85}
        metalness={0}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 1}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
      />
    </instancedMesh>
  );
}
