import {buildingRadius} from '../sim/buildingFootprints';
import {useEffect, useMemo} from 'react';
import * as THREE from 'three';
import {sampleRenderedTerrainHeight} from '../sim/worldBoxGen';
import type {WorldBoxState} from '../types';
import {useSurfaceTextures} from './SurfaceTextures';

type RoadPoint = {x: number; z: number};
const STONE_TEXTURE = ['beach-color'] as const;
const PATH_DESTINATIONS = new Set(['house', 'market', 'granary', 'farm', 'barracks', 'tower']);

export function SettlementRoads({world, heightRevision, segments}: {
  world: WorldBoxState;
  heightRevision: number;
  segments: number;
}) {
  const [ground] = useSurfaceTextures(STONE_TEXTURE);
  const surface = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      map: ground, roughness: 0.94, depthWrite: false, transparent: true, side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n varying vec2 vRoad; varying float vRoadElevation;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>
          vRoad = uv;
          vRoadElevation = position.y;
          vMapUv = position.xz * 0.52;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n varying vec2 vRoad; varying float vRoadElevation;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          if (vRoadElevation < 0.11) discard;
          float edge = abs(vRoad.y * 2.0 - 1.0);
          float shoulder = 1.0 - smoothstep(0.64, 0.99, edge + 0.22 * (diffuseColor.r - 0.3));
          float tracks = 1.0 - smoothstep(0.05, 0.17, abs(edge - 0.40));
          vec3 dirt = mix(vec3(0.24, 0.16, 0.089), diffuseColor.rgb * vec3(1.13, 0.94, 0.72), 0.43);
          diffuseColor = vec4(dirt * (1.0 - tracks * 0.22), shoulder * smoothstep(0.0, 1.3, vRoad.x) * 0.82);`);
    };
    mat.customProgramCacheKey = () => 'genesis-road-surface';
    return mat;
  }, [ground]);
  useEffect(() => () => surface.dispose(), [surface]);
  const buildings = world.buildings.filter((building) => building.hp > 0 && PATH_DESTINATIONS.has(building.kind));
  const routes = (world.supplyRoutes ?? []).filter((route) => route.kingdomId === world.playerKingdomId);
  const roadKey = routes.map((road) => road.id).join('|');
  const townKey = buildings.map((building) => `${building.id}:${building.cityId}`).join('|');
  const geometry = useMemo(() => {
    const positions: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    const addRoad = (path: RoadPoint[], width: number) => {
      let previousRow = -1;
      let length = 0;
      const total = path.reduce((sum, point, i) => i ? sum + Math.hypot(point.x - path[i - 1].x, point.z - path[i - 1].z) : sum, 0);
      for (let i = 1; i < path.length; i++) {
        const from = path[i - 1];
        const to = path[i];
        const distance = Math.hypot(to.x - from.x, to.z - from.z);
        if (distance < 0.001) continue;
        const divisions = Math.ceil(distance / 1.25);
        const rightX = -(to.z - from.z) / distance;
        const rightZ = (to.x - from.x) / distance;
        for (let j = 0; j <= divisions; j++) {
          const ratio = j / divisions;
          const cx = from.x + (to.x - from.x) * ratio;
          const cz = from.z + (to.z - from.z) * ratio;
          const row = positions.length / 3;
          const along = length + distance * ratio;
          const shoulder = width * (1 + .075 * Math.sin(cx *.59 + cz *.86));
          for (let column = 0; column < 3; column++) {
            const lateral = (column - 1) * shoulder / 2;
            const x = cx + rightX * lateral;
            const z = cz + rightZ * lateral;
            positions.push(x, sampleRenderedTerrainHeight(world, x, z, segments) + 0.054, z);
            uv.push(Math.min(along, total - along), column / 2);
          }
          if (previousRow >= 0) {
            for (let column = 0; column < 2; column++) {
              const a = previousRow + column;
              const b = row + column;
              indices.push(a, a + 1, b, b, a + 1, b + 1);
            }
          }
          previousRow = row;
        }
        length += distance;
      }
    };
    const pathsPerCity = new Map<string, number>();
    for (const building of buildings) {
      const city = world.cities[building.cityId];
      if (!city) continue;
      const distance = Math.hypot(building.x - city.x, building.z - city.z);
      const count = pathsPerCity.get(city.id) ?? 0;
      if (count >= 9 || distance < 2 || distance > 54) continue;
      pathsPerCity.set(city.id, count + 1);
      const trim = buildingRadius(building);
      const end = {
        x: building.x + (city.x - building.x) * trim / distance,
        z: building.z + (city.z - building.z) * trim / distance,
      };
      addRoad([city, end], building.kind === 'farm' ? 1.35 : 1.75);
    }
    const rendered = new Set<string>();
    for (const route of routes) {
      const pair = [route.from, route.to].sort().join('|');
      if (rendered.has(pair)) continue;
      rendered.add(pair);
      addRoad(route.path, 3.2);
    }
    const result = new THREE.BufferGeometry();
    result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    result.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    result.setIndex(indices);
    result.computeVertexNormals();
    return result;
  }, [world, heightRevision, segments, townKey, roadKey]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (geometry.index?.count === 0) return null;

  return <mesh geometry={geometry} renderOrder={-1} material={surface} receiveShadow />;
}
