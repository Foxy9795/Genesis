import {useEffect, useMemo, useRef} from 'react';
import {useFrame} from '@react-three/fiber';
import * as THREE from 'three';
import type {WorldBoxState} from '../types';
import {gridToWorld, GRID_SIZE, sampleWorldHeight} from '../sim/worldBoxGen';

const LIMIT = 168;

export function ShallowWaterFish({worldRef, heightRevision}: {
  worldRef: React.MutableRefObject<WorldBoxState>; heightRevision: number;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const transform = useMemo(() => new THREE.Object3D(), []);
  const schools = useMemo(() => {
    const world = worldRef.current;
    const found: Array<{x: number; z: number; phase: number}> = [];
    for (let z = 4; z < GRID_SIZE - 4; z += 2) {
      for (let x = 4; x < GRID_SIZE - 4; x += 2) {
        const depth = -world.heights[z * GRID_SIZE + x];
        if (depth < 0.39 || depth > 1.22) continue;
        const hash = Math.sin(x * 18.31 + z * 74.9) * 31938.34;
        const phase = hash - Math.floor(hash);
        if (phase > 0.25) continue;
        found.push({...gridToWorld(x, z, world.worldSize), phase: phase * 25.1});
      }
    }
    return found;
  }, [worldRef, heightRevision]);

  useFrame(({clock, camera}) => {
    const instance = mesh.current;
    if (!instance) return;
    const world = worldRef.current;
    let count = 0;
    for (const school of schools) {
      if ((camera.position.x - school.x) ** 2 + (camera.position.z - school.z) ** 2 > 13_000 ||
          camera.position.y > 105 || count >= LIMIT - 3) continue;
      for (let i = 0; i < 3; i++) {
        const phase = clock.elapsedTime * 0.53 + school.phase - i * 0.26;
        const x = school.x + Math.cos(phase) * (1.5 + i * 0.32);
        const z = school.z + Math.sin(phase) * (1.5 + i * 0.32);
        const bed = sampleWorldHeight(world, x, z);
        if (bed > -0.27) continue;
        transform.position.set(x, Math.max(bed + 0.14, -0.28 - i * 0.04), z);
        transform.rotation.set(0, -phase + Math.PI, 0);
        transform.updateMatrix();
        instance.setMatrixAt(count++, transform.matrix);
      }
    }
    instance.count = count;
    if (count > 0) instance.instanceMatrix.needsUpdate = true;
  });

  const geometry = useMemo(() => {
    const fish = new THREE.Shape();
    fish.moveTo(0, 0.37);
    fish.quadraticCurveTo(0.17, 0.10, 0.045, -0.19);
    fish.lineTo(0.115, -0.34);
    fish.lineTo(0, -0.30);
    fish.lineTo(-0.115, -0.34);
    fish.lineTo(-0.045, -0.19);
    fish.quadraticCurveTo(-0.17, 0.10, 0, 0.37);
    const shape = new THREE.ShapeGeometry(fish, 5);
    shape.rotateX(-Math.PI / 2);
    return shape;
  }, []);

  useEffect(() => () => geometry.dispose(), [geometry]);
  return <instancedMesh ref={mesh} args={[geometry, undefined, LIMIT]} count={0} frustumCulled={false}>
    <meshStandardMaterial color="#263a39" roughness={0.78} side={THREE.DoubleSide} />
  </instancedMesh>;
}
