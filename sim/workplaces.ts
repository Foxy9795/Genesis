import {blockingBuilding, buildingRadius, indexBuildingFootprints} from './buildingFootprints';
import {floodDepth} from './flooding';
import {findNavPath, isLandConnected, isPointWalkable, isSegmentWalkable} from './pathfinding';
import {canGrowCrops, GRID_SIZE} from './worldBoxGen';
import type {Building, City, Unit, WorldBoxState} from '../types';

const JOB_ROLE = {farm: 'farmer', mine: 'miner', academy: 'scholar'} as const;
type JobKind = keyof typeof JOB_ROLE;
type Footprints = ReturnType<typeof indexBuildingFootprints>;
type Point = {x: number; z: number};

export interface Workplace {
  building: Building;
  point: Point;
}

export function countNearbyOre(state: WorldBoxState, gx: number, gz: number, radius = 3): number {
  let sum = 0;
  for (let z = Math.max(0, gz - radius); z <= Math.min(GRID_SIZE - 1, gz + radius); z++) {
    for (let x = Math.max(0, gx - radius); x <= Math.min(GRID_SIZE - 1, gx + radius); x++) {
      const i = z * GRID_SIZE + x;
      sum += state.ore[i] + state.starIron[i];
    }
  }
  return sum;
}

export function isWorkableFarm(state: WorldBoxState, city: City, building: Building): boolean {
  const tile = building.gz * GRID_SIZE + building.gx;
  return building.cityId === city.id && building.kingdomId === city.kingdomId && building.hp > 0 &&
    building.kind === 'farm' && state.fires[tile] <= .15 && floodDepth(state, tile) <= .3 && canGrowCrops(state, tile) &&
    isLandConnected(state, city.x, city.z, building.x, building.z);
}

export function canReachWorkPoint(state: WorldBoxState, from: Point, to: Point): boolean {
  return isLandConnected(state, from.x, from.z, to.x, to.z) &&
    (isSegmentWalkable(state, from.x, from.z, to.x, to.z) ||
      findNavPath(state, from.x, from.z, to.x, to.z).reachable);
}

export function workplaceEntrances(state: WorldBoxState, building: Building, footprints: Footprints): Point[] {
  const radius = buildingRadius(building) + 1.15;
  const points: Point[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const x = building.x + Math.cos(angle) * radius;
    const z = building.z + Math.sin(angle) * radius;
    if (isPointWalkable(state, x, z) && !blockingBuilding(footprints, x, z, x, z)) points.push({x, z});
  }
  return points;
}

export function planCityWork(
  state: WorldBoxState, city: City, residents: readonly Unit[], buildings: readonly Building[], footprints: Footprints,
) {
  const sites: {building: Building; role: Unit['role']; gates: Point[]; priority: number; capacity: number}[] = [];
  for (const building of buildings) {
    if (building.cityId !== city.id || building.kingdomId !== city.kingdomId || building.hp <= 0) continue;
    const tile = building.gz * GRID_SIZE + building.gx;
    if (state.fires[tile] > .15 || floodDepth(state, tile) > .3) continue;
    const hasJob = Object.hasOwn(JOB_ROLE, building.kind);
    const repair = building.hp < building.maxHp && city.wood >= 1 && !city.siege?.blockaded;
    if (!hasJob && !repair) continue;
    const kind = building.kind as JobKind;
    const ore = kind === 'mine' ? countNearbyOre(state, building.gx, building.gz) : 0;
    const gates = workplaceEntrances(state, building, footprints).filter((gate) =>
      isLandConnected(state, city.x, city.z, gate.x, gate.z));
    if (gates.length === 0) continue;
    if (repair) sites.push({building, role: 'builder', gates, capacity: 1,
      priority: 22 * (1 - building.hp / building.maxHp) + (kind === 'farm' || building.kind === 'granary' ? 7 : 0)});
    if (!hasJob || kind === 'farm' && !isWorkableFarm(state, city, building) || kind === 'mine' && ore < .01) continue;
    sites.push({building, role: JOB_ROLE[kind], gates, capacity: kind === 'academy' ? 1 : 2,
      priority: kind === 'farm' ? 10 * state.fertility[building.gz * GRID_SIZE + building.gx] : Math.min(7, ore)});
  }

  const byWorker = new Map<string, Workplace>();
  const staff = new Map<string, number>();
  const claimed = new Set<Point>();
  const repairCrew = new Set<string>();
  const workers = residents.filter((unit) => unit.hp > 0 && unit.kingdomId === city.kingdomId && !unit.retreating && unit.behaviorState !== 'evacuating' &&
    (unit.role === 'farmer' || unit.role === 'miner' || unit.role === 'scholar' || unit.role === 'builder'))
    .sort((a, b) => Number(Boolean(b.workplaceId)) - Number(Boolean(a.workplaceId)) || a.id.localeCompare(b.id));
  for (const unit of workers) {
    const candidates = sites.filter((site) => site.role === unit.role && (site.role === 'builder'
      ? !repairCrew.has(site.building.id) : (staff.get(site.building.id) ?? 0) < site.capacity));
    const rank = (site: typeof sites[number]) => Math.hypot(site.building.x - unit.x, site.building.z - unit.z) -
      site.priority + (staff.get(site.building.id) ?? 0) * 12 - (unit.workplaceId === site.building.id ? 22 : 0);
    candidates.sort((a, b) => rank(a) - rank(b) || a.building.id.localeCompare(b.building.id));
    for (const site of candidates) {
      const gates = site.gates.slice().sort((a, b) =>
        (a.x - unit.x) ** 2 + (a.z - unit.z) ** 2 - (b.x - unit.x) ** 2 - (b.z - unit.z) ** 2);
      const point = gates.find((gate) => !claimed.has(gate) && canReachWorkPoint(state, unit, gate));
      if (!point) continue;
      byWorker.set(unit.id, {building: site.building, point});
      claimed.add(point);
      if (site.role === 'builder') repairCrew.add(site.building.id);
      else staff.set(site.building.id, (staff.get(site.building.id) ?? 0) + 1);
      break;
    }
  }
  return {byWorker, staff, sites, claimed};
}

export function assignWorkRoute(unit: Unit, job: Workplace): void {
  unit.workplaceId = job.building.id;
  if (Math.hypot(job.point.x - unit.targetX, job.point.z - unit.targetZ) < .3 && unit.behaviorState !== 'blocked') return;
  unit.targetX = job.point.x;
  unit.targetZ = job.point.z;
  unit.waypoints = [];
  unit.repathCooldown = 0;
}

export function reserveFarmVacancy(
  state: WorldBoxState, unit: Unit, plan: ReturnType<typeof planCityWork>,
): Workplace | undefined {
  let chosen: Workplace | undefined;
  let best = Infinity;
  for (const site of plan.sites) {
    if (site.role !== 'farmer' || (plan.staff.get(site.building.id) ?? 0) >= site.capacity) continue;
    for (const point of site.gates) {
      const distance = Math.hypot(point.x - unit.x, point.z - unit.z);
      if (plan.claimed.has(point) || distance >= best || !canReachWorkPoint(state, unit, point)) continue;
      best = distance;
      chosen = {building: site.building, point};
    }
  }
  if (chosen) {
    plan.claimed.add(chosen.point);
    plan.staff.set(chosen.building.id, (plan.staff.get(chosen.building.id) ?? 0) + 1);
  }
  return chosen;
}

