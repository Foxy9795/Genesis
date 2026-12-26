import {useEffect, useMemo} from 'react';
import * as THREE from 'three';
import {sampleRenderedTerrainHeight} from '../sim/worldBoxGen';
import type {Building, WorldBoxState} from '../types';
import {buildingScale} from '../sim/buildingFootprints';
import {Architecture, useArchitecture} from './Architecture';
import {fitFoundation} from './foundationFit';

type Model = 'cottage' | 'barn' | 'tower';
const BASE = {
  cottage: {width: .604, depth: .541, bottom: -.110},
  barn: {width: .637, depth: .555, bottom: -.110},
  tower: {width: .690, depth: .690, bottom: -.160},
};

export function GroundedArchitecture({building, world, segments, terrainRevision, model, assets, color, shadows}: {
  building: Building;
  world: WorldBoxState;
  segments: number;
  terrainRevision: number;
  model: Model;
  assets: ReturnType<typeof useArchitecture>;
  color: string;
  shadows: boolean;
}) {
  const {x, z, kind, race} = building;
  const scale = buildingScale(kind);
  const height = scale * (kind === 'house' ? race === 'elf' ? 1.1 : race === 'dwarf' ? .81 : 1 : 1);
  const base = BASE[model];
  const {seat, skirt} = useMemo(() => {
    const {seat, points} = fitFoundation((px, pz) => sampleRenderedTerrainHeight(world, px, pz, segments),
      x, z, base.width * scale, base.depth * scale, model === 'tower');
    const bottom = base.bottom * height;
    if (!points.some((p) => p.height - seat < bottom - .025)) return {seat, skirt: null};
    const positions: number[] = [];
    const uv: number[] = [];
    const color: number[] = [];
    const indices: number[] = [];
    const top = bottom + .034;
    let length = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const start = positions.length / 3;
      const end = length + Math.hypot(a.x - b.x, a.z - b.z);
      const lowA = Math.min(top - .035, a.height - seat - .09);
      const lowB = Math.min(top - .035, b.height - seat - .09);
      positions.push(a.x, lowA, a.z, b.x, lowB, b.z, b.x, top, b.z, a.x, top, a.z);
      uv.push(length * .65, lowA * .67, end * .65, lowB * .67, end * .65, top * .67, length * .65, top * .67);
      color.push(.63, .63, .63, .63, .63, .63, .93, .93, .93, .93, .93, .93);
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
      length = end;
    }
    const skirt = new THREE.BufferGeometry();
    skirt.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    skirt.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    skirt.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    skirt.setIndex(indices);
    skirt.computeVertexNormals();
    return {seat, skirt};
  }, [world, segments, terrainRevision, x, z, base, scale, height, model]);
  useEffect(() => () => skirt?.dispose(), [skirt]);

  return (
    <group position={[x, seat, z]}>
      {skirt && <mesh geometry={skirt} material={assets.materials[6]} castShadow={shadows} receiveShadow />}
      <group scale={[scale, height, scale]}>
        <Architecture model={model} assets={assets} castShadow={shadows} />
        {model !== 'barn' && (
          <mesh position={model === 'tower' ? [.19, 2.27, .56] : [-.31, .66, .53]}
            rotation={[0, model === 'tower' ? .3 : 0, 0]}>
            <boxGeometry args={model === 'tower' ? [.22, .44, .014] : [.16, .23, .012]} />
            <meshStandardMaterial color={color} roughness={1} />
          </mesh>
        )}
      </group>
    </group>
  );
}


