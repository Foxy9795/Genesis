import type {City, Kingdom, Ship, WorldBoxState} from '../types';
import {isLandConnected} from './pathfinding';
import {BIOME_ENUM, gridToWorld, GRID_SIZE, isSolidDrySite, sampleWorldHeight, worldToGrid} from './worldBoxGen';

type Point = {x: number; z: number};
type NavalPlan = {origin: Point; landing: Point; waypoints: Point[]};
const TILE_COUNT = GRID_SIZE * GRID_SIZE;

export function isNavalWater(state: WorldBoxState, x: number, z: number): boolean {
  if (Math.abs(x) >= state.worldSize * 0.5 || Math.abs(z) >= state.worldSize * 0.5) return false;
  const cell = worldToGrid(x, z, state.worldSize);
  return state.heights[cell.gz * GRID_SIZE + cell.gx] <= -0.18;
}

export function planNavalLanding(
  state: WorldBoxState, home: City, target: City | undefined, visible: (x: number, z: number) => boolean,
  origin?: Point,
): NavalPlan | undefined {
  const size = state.worldSize;
  const width = size / GRID_SIZE;
  const harborRange = 75;
  const cellRadius = Math.ceil(harborRange / width);
  const shoreSite = (water: number, next: number) => {
    const direction = next - water;
    for (let step = 0, tile = next; step < 4; step++, tile += direction) {
      if (tile < 0 || tile >= TILE_COUNT || state.biomes[tile] === BIOME_ENUM.lava ||
          (Math.abs(direction) === 1 && Math.floor(tile / GRID_SIZE) !== Math.floor(water / GRID_SIZE))) return;
      if (state.heights[tile] <= -0.18) return;
      if (state.heights[tile] < 0.22) continue;
      const land = gridToWorld(tile % GRID_SIZE, Math.floor(tile / GRID_SIZE), size);
      if (isSolidDrySite(state, land.x, land.z, 0.12) && sampleWorldHeight(state, land.x, land.z) > 0.13) {
        return {tile, land};
      }
    }
  };
  const starts: number[] = [];
  if (origin) {
    if (!isNavalWater(state, origin.x, origin.z)) return;
    const {gx, gz} = worldToGrid(origin.x, origin.z, size);
    starts.push(gz * GRID_SIZE + gx);
  }
  for (let row = Math.max(1, home.gz - cellRadius); !origin && row <= Math.min(GRID_SIZE - 2, home.gz + cellRadius); row++) {
    for (let col = Math.max(1, home.gx - cellRadius); col <= Math.min(GRID_SIZE - 2, home.gx + cellRadius); col++) {
      const id = row * GRID_SIZE + col;
      if (state.heights[id] > -0.18) continue;
      const point = gridToWorld(col, row, size);
      if (Math.hypot(point.x - home.x, point.z - home.z) > harborRange) continue;
      const nearby = [id - 1, id + 1, id - GRID_SIZE, id + GRID_SIZE];
      if (!nearby.some((tile) => {
        const site = shoreSite(id, tile);
        return site && isLandConnected(state, home.x, home.z, site.land.x, site.land.z);
      })) continue;
      starts.push(id);
    }
  }
  if (starts.length === 0) return;

  const parent = new Int32Array(TILE_COUNT).fill(-2);
  const queue = new Int32Array(TILE_COUNT);
  let pushed = 0;
  for (const id of starts) { queue[pushed++] = id; parent[id] = -1; }
  for (let cursor = 0; cursor < pushed; cursor++) {
    const tile = queue[cursor];
    const x = tile % GRID_SIZE, z = Math.floor(tile / GRID_SIZE);
    const neighbors = [x > 0 ? tile - 1 : -1, x < GRID_SIZE - 1 ? tile + 1 : -1,
      z > 0 ? tile - GRID_SIZE : -1, z < GRID_SIZE - 1 ? tile + GRID_SIZE : -1];
    for (const next of neighbors) {
      if (next < 0 || parent[next] !== -2) continue;
      if (state.heights[next] <= -0.18) {
        parent[next] = tile;
        queue[pushed++] = next;
        continue;
      }
      if ((!origin && parent[tile] === -1) || (target &&
          Math.hypot((x + 0.5) * width - size / 2 - target.x, (z + 0.5) * width - size / 2 - target.z) > 66 + width * 4)) continue;
      const site = shoreSite(tile, next);
      if (!site) continue;
      const {land} = site;
      if (target) {
        if (Math.hypot(land.x - target.x, land.z - target.z) > 66 ||
            !isLandConnected(state, land.x, land.z, target.x, target.z)) continue;
      } else if (state.setupZone[site.tile] !== 1 || visible(land.x, land.z) || isLandConnected(state, home.x, home.z, land.x, land.z)) {
        continue;
      }

      const path: number[] = [];
      for (let walk = tile; walk !== -1; walk = parent[walk]) path.push(walk);
      path.reverse();
      const point = (id: number) => gridToWorld(id % GRID_SIZE, Math.floor(id / GRID_SIZE), size);
      const waypoints = path.slice(1).flatMap((id, i) =>
        i + 2 >= path.length || id - path[i] !== path[i + 2] - id ? [point(id)] : []);
      const startPoint = point(path[0]);
      if (origin && Math.hypot(startPoint.x - origin.x, startPoint.z - origin.z) > 0.2) waypoints.unshift(startPoint);
      if (waypoints.length === 0) waypoints.push(startPoint);
      return {origin: origin ?? startPoint, landing: land, waypoints};
    }
  }
}


/** Find a short patrol inside one body of water. Stops are joined along tile edges. */
export function planNavalPatrol(state: WorldBoxState, ship: Ship, turn: number): Point[] {
  if (!isNavalWater(state, ship.x, ship.z)) return [];
  const {gx, gz} = worldToGrid(ship.x, ship.z, state.worldSize);
  const start = gz * GRID_SIZE + gx;
  const parents = new Map<number, number>([[start, -1]]);
  const queue = [start];
  let best = start, highest = 0;
  const angle = (turn + 1) * 2.399963;
  const directionX = Math.sin(angle), directionZ = Math.cos(angle);
  for (let i = 0; i < queue.length && i < 240; i++) {
    const tile = queue[i], x = tile % GRID_SIZE, z = Math.floor(tile / GRID_SIZE);
    const dx = x - gx, dz = z - gz;
    const score = Math.hypot(dx, dz) + (dx * directionX + dz * directionZ) * 0.75;
    if (score > highest) { highest = score; best = tile; }
    if (Math.hypot(dx, dz) >= 8) continue;
    for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
      if (nx < 0 || nz < 0 || nx >= GRID_SIZE || nz >= GRID_SIZE) continue;
      const next = nz * GRID_SIZE + nx;
      if (parents.has(next) || state.heights[next] > -0.18) continue;
      parents.set(next, tile);
      queue.push(next);
    }
  }
  if (best === start) return [];
  const path: number[] = [];
  for (let tile = best; tile !== -1; tile = parents.get(tile)!) path.unshift(tile);
  return path.filter((tile, i) => i === 0 || i === path.length - 1 || tile - path[i - 1] !== path[i + 1] - tile)
    .map((tile) => gridToWorld(tile % GRID_SIZE, Math.floor(tile / GRID_SIZE), state.worldSize));
}

export function launchNavalExpedition(
  state: WorldBoxState, kingdom: Kingdom, homes: City[], target: City | undefined, visible: (x: number, z: number) => boolean,
): Ship | undefined {
  const gold = target ? 68 : 29;
  const food = target ? 14 : 5;
  if (kingdom.gold < gold + 35 || state.ships.some((ship) => ship.kingdomId === kingdom.id && ship.mission)) return;
  for (const city of homes) {
    if (city.wood < 20 || city.food < food + 22 || city.water < 23 || city.siege?.blockaded) continue;
    const plan = planNavalLanding(state, city, target, visible);
    if (!plan || plan.waypoints.length === 0) continue;
    city.wood -= 20;
    city.food -= food;
    kingdom.gold -= gold;
    const ship: Ship = {
      id: `shp-${state.nextId++}`, kingdomId: kingdom.id, color: kingdom.color, race: kingdom.race,
      ...plan.origin, targetX: plan.waypoints[0].x, targetZ: plan.waypoints[0].z, heading: 0,
      passengers: target ? (kingdom.upgrades.includes('fleet') ? 6 : 4) : 1,
      cargoGold: 0, mission: {waypoints: plan.waypoints, landing: plan.landing, targetCityId: target?.id},
    };
    state.ships.push(ship);
    return ship;
  }
}

export function readNavalMission(raw: unknown, size: number): Ship['mission'] {
  if (!raw || typeof raw !== 'object') return;
  const value = raw as Record<string, unknown>;
  const point = (input: unknown): Point | undefined => {
    if (!input || typeof input !== 'object') return;
    const p = input as Partial<Point>;
    return typeof p.x === 'number' && typeof p.z === 'number' &&
      Math.abs(p.x) < size / 2 && Math.abs(p.z) < size / 2 ? {x: p.x, z: p.z} : undefined;
  };
  const landing = point(value.landing);
  if (!landing || !Array.isArray(value.waypoints) || value.waypoints.length === 0 ||
      value.waypoints.length > TILE_COUNT) return;
  const waypoints: Point[] = [];
  for (const step of value.waypoints) {
    const next = point(step);
    if (!next) return;
    waypoints.push(next);
  }
  if (value.targetCityId !== undefined && (typeof value.targetCityId !== 'string' || value.targetCityId.length > 150)) return;
  return {landing, waypoints, ...(typeof value.targetCityId === 'string' ? {targetCityId: value.targetCityId} : {})};
}
