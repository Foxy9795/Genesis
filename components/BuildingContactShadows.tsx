import {buildingRadius} from '../sim/buildingFootprints';
import {useEffect, useMemo} from 'react';
import * as THREE from 'three';
import type {WorldBoxState} from '../types';
import {sampleRenderedTerrainHeight} from '../sim/worldBoxGen';

const SUBDIVISIONS = 4;

export function BuildingContactShadows({world, heightRevision, segments}: {
  world: WorldBoxState;
  heightRevision: number;
  segments: number;
}) {
  const footprintKey = world.buildings.map((building) =>
    building.hp > 0 ? `${building.id},${building.x},${building.z}` : '',
  ).join('|');
  const geometry = useMemo(() => {
    const positions: number[] = [];
    const uv: number[] = [];
    const rounded: number[] = [];
    const indices: number[] = [];
    const stride = SUBDIVISIONS + 1;
    for (const building of world.buildings) {
      if (building.hp <= 0 || building.kind === 'dock' || building.kind === 'farm') continue;
      const start = positions.length / 3;
      const radius = buildingRadius(building) + 0.7;
      for (let row = 0; row < stride; row++) {
        for (let column = 0; column < stride; column++) {
          const u = column / SUBDIVISIONS;
          const v = row / SUBDIVISIONS;
          const x = building.x + (u - 0.5) * radius * 2;
          const z = building.z + (v - 0.5) * radius * 2;
          positions.push(x, sampleRenderedTerrainHeight(world, x, z, segments) + 0.065, z);
          uv.push(u, v);
          rounded.push(building.kind === 'tower' || building.kind === 'sanctuary' ? 1 : 0);
          if (row < SUBDIVISIONS && column < SUBDIVISIONS) {
            const a = start + row * stride + column;
            indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
          }
        }
      }
    }
    const mesh = new THREE.BufferGeometry();
    mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mesh.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    mesh.setAttribute('aRound', new THREE.Float32BufferAttribute(rounded, 1));
    mesh.setIndex(indices);
    return mesh;
  }, [world, heightRevision, segments, footprintKey]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh geometry={geometry} renderOrder={-1}>
      <shaderMaterial
        vertexShader={`
          varying vec2 vPatch;
          attribute float aRound;
          varying float vRound;
          void main() {
            vPatch = uv * 2.0 - 1.0;
            vRound = aRound;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`}
        fragmentShader={`
          varying vec2 vPatch;
          varying float vRound;
          void main() {
            vec2 a = abs(vPatch);
            float shape = mix(max(a.x, a.y) * 0.78 + length(a) * 0.22, length(a), vRound);
            float opacity = (1.0 - smoothstep(0.28, 1.0, shape)) * 0.51;
            gl_FragColor = vec4(0.009, 0.013, 0.017, opacity);
            #include <colorspace_fragment>
          }`}
        transparent
        depthWrite={false}
      />
    </mesh>
  );
}
