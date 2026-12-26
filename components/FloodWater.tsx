import {useFrame} from '@react-three/fiber';
import {useEffect, useMemo} from 'react';
import * as THREE from 'three';
import type {WorldBoxState} from '../types';
import {GRID_SIZE, gridToWorld} from '../sim/worldBoxGen';

type BankPoint = {x: number; z: number; depth: number};

export function FloodWater({world}: {world: WorldBoxState}) {
  const geometry = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const depths: number[] = [];
    const occupied = new Set<number>();
    for (const zone of [...world.floods].sort((a, b) => b.level - a.level)) {
      const flooded = new Set(zone.tiles.filter((tile) => {
        if (occupied.has(tile) || zone.level - world.heights[tile] < 0.07) return false;
        occupied.add(tile);
        return true;
      }));
      const candidates = new Set<number>();
      for (const tile of flooded) {
        candidates.add(tile);
        if (tile >= GRID_SIZE) candidates.add(tile - GRID_SIZE);
        if (tile % GRID_SIZE > 0) {
          candidates.add(tile - 1);
          if (tile >= GRID_SIZE) candidates.add(tile - GRID_SIZE - 1);
        }
      }
      const point = (tile: number): BankPoint => {
        const p = gridToWorld(tile % GRID_SIZE, Math.floor(tile / GRID_SIZE), world.worldSize);
        const dry = zone.level - world.heights[tile];
        const depth = flooded.has(tile) ? Math.min(2, dry) : Math.min(-0.88, dry);
        return {...p, depth};
      };
      const add = (triangle: BankPoint[]) => {
        const corners: BankPoint[] = [];
        for (let i = 0; i < 3; i++) {
          const a = triangle[i];
          const b = triangle[(i + 1) % 3];
          if (a.depth > 0) corners.push(a);
          if ((a.depth > 0) !== (b.depth > 0)) {
            const t = a.depth / (a.depth - b.depth);
            corners.push({x: THREE.MathUtils.lerp(a.x,b.x,t), z: THREE.MathUtils.lerp(a.z,b.z,t), depth: 0});
          }
        }
        for (let i = 1; i < corners.length - 1; i++) {
          for (const vertex of [corners[0], corners[i], corners[i + 1]]) {
            positions.push(vertex.x, zone.level, vertex.z);
            depths.push(vertex.depth);
          }
        }
      };
      for (const tile of candidates) {
        if (tile % GRID_SIZE >= GRID_SIZE - 1 || tile >= GRID_SIZE * (GRID_SIZE - 1)) continue;
        const a = point(tile);
        const b = point(tile + 1);
        const c = point(tile + GRID_SIZE + 1);
        const d = point(tile + GRID_SIZE);
        add([a, d, c]);
        add([a, c, b]);
      }
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    return geometry;
  }, [world.floods, world.heights, world.worldSize]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {uTime: {value: 0}},
    vertexShader: `
      attribute float aDepth;
      varying vec2 vGround;
      varying float vDepth;
      void main() {
        vGround = position.xz;
        vDepth = aDepth;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vGround;
      varying float vDepth;
      void main() {
        vec2 p = vGround;
        float footprint = max(length(dFdx(p)), length(dFdy(p)));
        float bend = sin(dot(p, vec2(0.10, -0.16)) + uTime * 0.5);
        float rise = sin(dot(p, vec2(0.77, 0.42)) + bend * 1.35 - uTime * 1.08);
        float ripples = sin(dot(p, vec2(1.90, -1.28)) + bend * 2.2 + uTime * 1.42) *
          (1.0 - smoothstep(0.16, 0.85, footprint));
        float edge = smoothstep(0.04, 0.14, vDepth) * (1.0 - smoothstep(0.14, 0.32, vDepth));
        float foam = edge * smoothstep(0.49, 0.98, rise * 0.57 + ripples * 0.52);
        vec3 water = mix(vec3(0.16, 0.24, 0.19), vec3(0.064, 0.115, 0.107), smoothstep(0.05, 1.45, vDepth));
        gl_FragColor = vec4(mix(water * (1.0 + rise * 0.13 + ripples * 0.078), vec3(0.55, 0.60, 0.52), foam * 0.29),
          smoothstep(0.00, 0.27, vDepth) * mix(0.57, 0.94, smoothstep(0.18, 1.3, vDepth)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  }), []);
  useFrame(({clock}) => { material.uniforms.uTime.value = clock.elapsedTime; });
  useEffect(() => () => material.dispose(), [material]);
  return <mesh geometry={geometry} material={material} renderOrder={1} />;
}
