import type {Building, BuildingKind} from '../types';

export function buildingScale(kind: BuildingKind): number {
  if (kind === 'house') return 2.4;
  if (kind === 'campfire' || kind === 'dock') return 1;
  return kind === 'tower' ? 1.45 : 1.65;
}

export function buildingRadius(building: Pick<Building, 'kind'>): number {
  const kind = building.kind;
  if (kind === 'campfire') return 0.58;
  if (kind === 'dock') return 0;
  const base = kind === 'house' ? 0.83 : kind === 'tower' ? 0.74 : 0.94;
  return base * buildingScale(kind);
}

interface Footprint {x: number; z: number; radius: number}
const CELL = 8;

const key = (x: number, z: number) => z * 4096 + x;

export function indexBuildingFootprints(buildings: Building[]) {
  const buckets = new Map<number, Footprint[]>();
  for (const building of buildings) {
    const radius = buildingRadius(building);
    if (building.hp <= 0 || radius <= 0) continue;
    const x = Math.floor(building.x / CELL), z = Math.floor(building.z / CELL);
    const id = key(x, z);
    const bucket = buckets.get(id) ?? [];
    bucket.push({x: building.x, z: building.z, radius: radius + 0.28});
    buckets.set(id, bucket);
  }
  return buckets;
}

type Footprints = ReturnType<typeof indexBuildingFootprints>;

export function blockingBuilding(grid: Footprints, x: number, z: number, toX: number, toZ: number, padding = 0): Footprint | undefined {
  if (grid.size === 0) return;
  const dx = toX - x, dz = toZ - z;
  const lengthSq = dx * dx + dz * dz;
  let first: Footprint | undefined;
  let firstT = Infinity;
  const margin = 3 + padding;
  for (let row = Math.floor((Math.min(z, toZ) - margin) / CELL); row <= Math.floor((Math.max(z, toZ) + margin) / CELL); row++) {
    for (let column = Math.floor((Math.min(x, toX) - margin) / CELL); column <= Math.floor((Math.max(x, toX) + margin) / CELL); column++) {
      const nearby = grid.get(key(column, row));
      if (!nearby) continue;
      for (const obstacle of nearby) {
        const ox = obstacle.x - x, oz = obstacle.z - z;
        const radiusSq = (obstacle.radius + padding) ** 2;
        const startSq = ox * ox + oz * oz;
        const endSq = (toX - obstacle.x) ** 2 + (toZ - obstacle.z) ** 2;
        // Units from older saves or freshly placed buildings can walk out.
        if (startSq < radiusSq && endSq > startSq) continue;
        const t = lengthSq ? Math.max(0, Math.min(1, (dx * ox + dz * oz) / lengthSq)) : 0;
        if (t < firstT && (ox - dx * t) ** 2 + (oz - dz * t) ** 2 < radiusSq) {
          first = obstacle;
          firstT = t;
        }
      }
    }
  }
  return first;
}
