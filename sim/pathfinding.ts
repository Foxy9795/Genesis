import {FLOOD_BLOCK_DEPTH, floodDepth} from './flooding';
import type {WorldBoxState} from '../types';
import {BIOME_ENUM, GRID_SIZE, sampleWorldHeight, WORLD_SIZE, worldToGrid} from './worldBoxGen';

export const NAV_SIZE = 60; // 240 / 4 = 60x60 regional navigation cells
const CELL_TILES = GRID_SIZE / NAV_SIZE; // 4
const NAV_CELL_WORLD = WORLD_SIZE / NAV_SIZE; // 38m per nav cell

export type PathStatus = 'complete' | 'partial' | 'incomplete' | 'unreachable';

export interface NavPathResult {
  status: PathStatus;
  reachable: boolean;
  waypoints: Array<{x: number; z: number}>;
}

interface NavCache {
  cost: Float32Array;
  regionId: Int32Array;
  dirty: boolean;
}

const navCacheMap = new WeakMap<WorldBoxState, NavCache>();

// Reusable typed scratch buffers for zero-GC A* searches
const gScore = new Float32Array(NAV_SIZE * NAV_SIZE);
const fScore = new Float32Array(NAV_SIZE * NAV_SIZE);
const cameFrom = new Int32Array(NAV_SIZE * NAV_SIZE);
const closedSet = new Uint8Array(NAV_SIZE * NAV_SIZE);
const inOpenSet = new Uint8Array(NAV_SIZE * NAV_SIZE);
const heapNodes = new Int32Array(NAV_SIZE * NAV_SIZE);

const navigationRevisions = new WeakMap<WorldBoxState, number>();

export function navigationRevision(state: WorldBoxState): number {
  return navigationRevisions.get(state) ?? 0;
}

export function invalidateNavCache(state: WorldBoxState): void {
  navigationRevisions.set(state, navigationRevision(state) + 1);
  const c = navCacheMap.get(state);
  if (c) c.dirty = true;
}

function worldToNav(wx: number, wz: number, worldSize = WORLD_SIZE): {nx: number; nz: number} {
  const nx = Math.max(
    0,
    Math.min(NAV_SIZE - 1, Math.floor(((wx + worldSize * 0.5) / worldSize) * NAV_SIZE)),
  );
  const nz = Math.max(
    0,
    Math.min(NAV_SIZE - 1, Math.floor(((wz + worldSize * 0.5) / worldSize) * NAV_SIZE)),
  );
  return {nx, nz};
}

function navToWorld(nx: number, nz: number, worldSize = WORLD_SIZE): {x: number; z: number} {
  return {
    x: ((nx + 0.5) / NAV_SIZE - 0.5) * worldSize,
    z: ((nz + 0.5) / NAV_SIZE - 0.5) * worldSize,
  };
}

export function isPointWalkable(state: WorldBoxState, wx: number, wz: number): boolean {
  const ws = state.worldSize || WORLD_SIZE;
  const {gx, gz} = worldToGrid(wx, wz, ws);
  const idx = gz * GRID_SIZE + gx;
  const h = sampleWorldHeight(state, wx, wz);
  return h > -0.14 && state.biomes[idx] !== BIOME_ENUM.lava && floodDepth(state, idx) < FLOOD_BLOCK_DEPTH;
}

export function isSegmentWalkable(
  state: WorldBoxState,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
): boolean {
  const ws = state.worldSize || WORLD_SIZE;
  const dist = Math.hypot(x2 - x1, z2 - z1);
  const steps = Math.max(2, Math.ceil(dist / 3.5));
  let prevH = sampleWorldHeight(state, x1, z1);
  if (!isPointWalkable(state, x1, z1)) return false;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t;
    const z = z1 + (z2 - z1) * t;
    const {gx, gz} = worldToGrid(x, z, ws);
    const idx = gz * GRID_SIZE + gx;
    const h = sampleWorldHeight(state, x, z);
    if (h <= -0.14 || state.biomes[idx] === BIOME_ENUM.lava || floodDepth(state, idx) >= FLOOD_BLOCK_DEPTH) return false;
    if (Math.abs(h - prevH) > 2.8) return false;
    prevH = h;
  }
  return true;
}

function ensureNavCache(state: WorldBoxState): NavCache {
  let cache = navCacheMap.get(state);
  if (!cache) {
    cache = {
      cost: new Float32Array(NAV_SIZE * NAV_SIZE),
      regionId: new Int32Array(NAV_SIZE * NAV_SIZE),
      dirty: true,
    };
    navCacheMap.set(state, cache);
  }
  if (!cache.dirty) return cache;

  const {cost, regionId} = cache;
  regionId.fill(0);

  for (let nz = 0; nz < NAV_SIZE; nz++) {
    for (let nx = 0; nx < NAV_SIZE; nx++) {
      let walkableTiles = 0;
      let costSum = 0;
      let maxH = -99;
      let minH = 99;
      for (let dz = 0; dz < CELL_TILES; dz++) {
        const gz = nz * CELL_TILES + dz;
        for (let dx = 0; dx < CELL_TILES; dx++) {
          const gx = nx * CELL_TILES + dx;
          const idx = gz * GRID_SIZE + gx;
          const h = state.heights[idx];
          const b = state.biomes[idx];
          if (h > maxH) maxH = h;
          if (h < minH) minH = h;
          if (h > -0.14 && b !== BIOME_ENUM.lava && floodDepth(state, idx) < FLOOD_BLOCK_DEPTH) {
            walkableTiles++;
            let tc = 1.0;
            if (h <= 0.0) tc = 2.6;
            else if (b === BIOME_ENUM.snow) tc = 1.65;
            else if (b === BIOME_ENUM.mountain) tc = 1.95;
            else if (b === BIOME_ENUM.gravel) tc = 1.35;
            else if (b === BIOME_ENUM.forest) tc = 1.2;
            else if (b === BIOME_ENUM.desert) tc = 1.3;
            costSum += tc;
          }
        }
      }
      const nIdx = nz * NAV_SIZE + nx;
      if (walkableTiles >= 4 && maxH - minH < 6.8) {
        cost[nIdx] = costSum / walkableTiles;
      } else if (walkableTiles >= 2 && maxH < 9.5) {
        cost[nIdx] = (costSum / walkableTiles) * 1.45;
      } else {
        cost[nIdx] = 0;
      }
    }
  }

  // Orthogonal-safe flood fill matching corner-cut prevention
  let nextReg = 1;
  const queue = new Int32Array(NAV_SIZE * NAV_SIZE);
  for (let i = 0; i < NAV_SIZE * NAV_SIZE; i++) {
    if (cost[i] <= 0 || regionId[i] !== 0) continue;
    const reg = nextReg++;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    regionId[i] = reg;
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % NAV_SIZE;
      const cz = Math.floor(cur / NAV_SIZE);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (nx < 0 || nx >= NAV_SIZE || nz < 0 || nz >= NAV_SIZE) continue;
          const nIdx = nz * NAV_SIZE + nx;
          if (cost[nIdx] <= 0 || regionId[nIdx] !== 0) continue;
          if (dx !== 0 && dz !== 0) {
            // Prevent diagonal corner cutting across water/lava
            if (cost[cz * NAV_SIZE + nx] <= 0 || cost[nz * NAV_SIZE + cx] <= 0) continue;
          }
          regionId[nIdx] = reg;
          queue[tail++] = nIdx;
        }
      }
    }
  }

  cache.dirty = false;
  return cache;
}

function findNearestWalkableNav(cache: NavCache, nx: number, nz: number, maxR = 2): number {
  if (cache.cost[nz * NAV_SIZE + nx] > 0) return nz * NAV_SIZE + nx;
  for (let r = 1; r <= maxR; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const cx = nx + dx;
        const cz = nz + dz;
        if (cx < 0 || cx >= NAV_SIZE || cz < 0 || cz >= NAV_SIZE) continue;
        const idx = cz * NAV_SIZE + cx;
        if (cache.cost[idx] > 0) return idx;
      }
    }
  }
  return -1;
}

export function isLandConnected(
  state: WorldBoxState,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
): boolean {
  if (!isPointWalkable(state, x1, z1) || !isPointWalkable(state, x2, z2)) {
    return false;
  }
  const ws = state.worldSize || WORLD_SIZE;
  const navCellWorld = ws / NAV_SIZE;
  if (Math.hypot(x2 - x1, z2 - z1) < navCellWorld * 1.15) {
    if (isSegmentWalkable(state, x1, z1, x2, z2)) return true;
  }
  const cache = ensureNavCache(state);
  const a = worldToNav(x1, z1, ws);
  const b = worldToNav(x2, z2, ws);
  const sIdx = findNearestWalkableNav(cache, a.nx, a.nz, 1);
  const tIdx = findNearestWalkableNav(cache, b.nx, b.nz, 1);
  if (sIdx < 0 || tIdx < 0) return false;
  return cache.regionId[sIdx] === cache.regionId[tIdx];
}

/**
 * Computes a local detour waypoint for short-range terrain/building obstacles
 * when `isSegmentWalkable` is blocked inside a single 38m macro nav cell.
 */
export function findLocalBypassWaypoint(
  state: WorldBoxState,
  sx: number,
  sz: number,
  tx: number,
  tz: number,
): {x: number; z: number} | null {
  const dx = tx - sx;
  const dz = tz - sz;
  const dist = Math.hypot(dx, dz);
  if (dist < 1.5) return null;
  const baseAng = Math.atan2(dx, dz);
  const probeDist = Math.min(18, Math.max(7, dist * 0.65));
  const offsets = [0.55, -0.55, 1.05, -1.05, 1.55, -1.55];
  for (const off of offsets) {
    const ang = baseAng + off;
    const mx = sx + Math.sin(ang) * probeDist;
    const mz = sz + Math.cos(ang) * probeDist;
    if (isPointWalkable(state, mx, mz) && isSegmentWalkable(state, sx, sz, mx, mz)) {
      return {x: mx, z: mz};
    }
  }
  return null;
}

export function findNavPath(
  state: WorldBoxState,
  sx: number,
  sz: number,
  tx: number,
  tz: number,
  maxExpansions = 520,
): NavPathResult {
  if (maxExpansions <= 0) {
    return {status: 'incomplete', reachable: false, waypoints: []};
  }
  if (!isPointWalkable(state, tx, tz)) {
    return {status: 'unreachable', reachable: false, waypoints: []};
  }

  const ws = state.worldSize || WORLD_SIZE;
  const navCellWorld = ws / NAV_SIZE;
  const distDirect = Math.hypot(tx - sx, tz - sz);
  if (distDirect < navCellWorld * 1.35 && isSegmentWalkable(state, sx, sz, tx, tz)) {
    return {status: 'complete', reachable: true, waypoints: [{x: tx, z: tz}]};
  }

  const cache = ensureNavCache(state);
  const sNav = worldToNav(sx, sz, ws);
  const tNav = worldToNav(tx, tz, ws);
  const startIdx = findNearestWalkableNav(cache, sNav.nx, sNav.nz, 1);
  const goalIdx = findNearestWalkableNav(cache, tNav.nx, tNav.nz, 1);

  if (startIdx < 0 || goalIdx < 0) {
    return {status: 'unreachable', reachable: false, waypoints: []};
  }
  if (cache.regionId[startIdx] !== cache.regionId[goalIdx]) {
    return {status: 'unreachable', reachable: false, waypoints: []};
  }
  if (startIdx === goalIdx) {
    if (isSegmentWalkable(state, sx, sz, tx, tz)) {
      return {status: 'complete', reachable: true, waypoints: [{x: tx, z: tz}]};
    }
    const bypass = findLocalBypassWaypoint(state, sx, sz, tx, tz);
    if (bypass) {
      return {status: 'complete', reachable: true, waypoints: [bypass, {x: tx, z: tz}]};
    }
    return {status: 'unreachable', reachable: false, waypoints: []};
  }

  gScore.fill(1e9);
  fScore.fill(1e9);
  cameFrom.fill(-1);
  closedSet.fill(0);
  inOpenSet.fill(0);

  const gx = goalIdx % NAV_SIZE;
  const gz = Math.floor(goalIdx / NAV_SIZE);

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot((startIdx % NAV_SIZE) - gx, Math.floor(startIdx / NAV_SIZE) - gz);
  let heapLen = 0;
  heapNodes[heapLen++] = startIdx;
  inOpenSet[startIdx] = 1;

  const pushHeap = (node: number) => {
    let idx = heapLen++;
    heapNodes[idx] = node;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (fScore[heapNodes[parent]] <= fScore[heapNodes[idx]]) break;
      const tmp = heapNodes[parent];
      heapNodes[parent] = heapNodes[idx];
      heapNodes[idx] = tmp;
      idx = parent;
    }
  };

  const popHeap = (): number => {
    const top = heapNodes[0];
    heapLen--;
    if (heapLen > 0) {
      heapNodes[0] = heapNodes[heapLen];
      let idx = 0;
      while (true) {
        const l = idx * 2 + 1;
        const r = idx * 2 + 2;
        let smallest = idx;
        if (l < heapLen && fScore[heapNodes[l]] < fScore[heapNodes[smallest]]) smallest = l;
        if (r < heapLen && fScore[heapNodes[r]] < fScore[heapNodes[smallest]]) smallest = r;
        if (smallest === idx) break;
        const tmp = heapNodes[idx];
        heapNodes[idx] = heapNodes[smallest];
        heapNodes[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  };

  let expansions = 0;
  let found = false;
  let closestIdx = startIdx;
  let closestDist = fScore[startIdx];

  while (heapLen > 0 && expansions < maxExpansions) {
    const cur = popHeap();
    inOpenSet[cur] = 0;
    if (cur === goalIdx) {
      found = true;
      break;
    }
    closedSet[cur] = 1;
    expansions++;

    const cx = cur % NAV_SIZE;
    const cz = Math.floor(cur / NAV_SIZE);
    const hCur = Math.hypot(cx - gx, cz - gz);
    if (hCur < closestDist) {
      closestDist = hCur;
      closestIdx = cur;
    }

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= NAV_SIZE || nz < 0 || nz >= NAV_SIZE) continue;
        const nIdx = nz * NAV_SIZE + nx;
        if (closedSet[nIdx] || cache.cost[nIdx] <= 0) continue;
        if (dx !== 0 && dz !== 0) {
          if (cache.cost[cz * NAV_SIZE + nx] <= 0 || cache.cost[nz * NAV_SIZE + cx] <= 0) continue;
        }

        const stepLen = dx !== 0 && dz !== 0 ? 1.414 : 1.0;
        const tentativeG = gScore[cur] + stepLen * cache.cost[nIdx];
        if (tentativeG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentativeG;
          fScore[nIdx] = tentativeG + Math.hypot(nx - gx, nz - gz) * 1.1;
          if (!inOpenSet[nIdx]) {
            inOpenSet[nIdx] = 1;
            pushHeap(nIdx);
          }
        }
      }
    }
  }

  const endNode = found ? goalIdx : closestIdx;
  const rev: Array<{x: number; z: number}> = [];
  let trace = endNode;
  let safety = 0;
  while (trace >= 0 && trace !== startIdx && safety < 240) {
    const txN = trace % NAV_SIZE;
    const tzN = Math.floor(trace / NAV_SIZE);
    rev.push(navToWorld(txN, tzN, ws));
    trace = cameFrom[trace];
    safety++;
  }

  if (rev.length === 0) {
    return found
      ? {status: 'complete', reachable: true, waypoints: [{x: tx, z: tz}]}
      : {status: heapLen > 0 ? 'incomplete' : 'unreachable', reachable: false, waypoints: []};
  }
  rev.reverse();
  const thinned: Array<{x: number; z: number}> = [];
  for (let i = 0; i < rev.length; i++) {
    if (i === rev.length - 1 || i % 2 === 1) {
      thinned.push(rev[i]);
    }
  }
  if (found) {
    thinned[thinned.length - 1] = {x: tx, z: tz};
    return {status: 'complete', reachable: true, waypoints: thinned};
  }
  return {
    status: heapLen > 0 ? 'incomplete' : 'partial',
    reachable: false,
    waypoints: thinned,
  };
}
