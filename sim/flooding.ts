import type {FloodEntity, WorldBoxState} from '../types';
import {BIOME_ENUM, GRID_SIZE, gridToWorld, worldToGrid} from './worldBoxGen';

const depthCache = new WeakMap<WorldBoxState, {zones: FloodEntity[]; levels: Map<number, number>}>();
export const FLOOD_BLOCK_DEPTH = 0.58;

export function floodDepth(state: WorldBoxState, tile: number): number {
  const zones = state.floods;
  if (!zones?.length) return 0;
  let cache = depthCache.get(state);
  if (cache?.zones !== zones) {
    const levels = new Map<number, number>();
    for (const zone of zones) for (const cell of zone.tiles) {
      levels.set(cell, Math.max(levels.get(cell) ?? -Infinity, zone.level));
    }
    cache = {zones, levels};
    depthCache.set(state, cache);
  }
  return Math.max(0, (cache.levels.get(tile) ?? -Infinity) - state.heights[tile]);
}

export function floodDepthAt(state: WorldBoxState, x: number, z: number): number {
  if (!state.floods?.length) return 0;
  const {gx, gz} = worldToGrid(x, z, state.worldSize);
  return floodDepth(state, gz * GRID_SIZE + gx);
}

export function planFlood(state: WorldBoxState, x: number, z: number, radius: number, strength: number,
                          source: FloodEntity['source']): Omit<FloodEntity, 'id'> | null {
  const {gx, gz} = worldToGrid(x, z, state.worldSize);
  const root = gz * GRID_SIZE + gx;
  const base = state.heights[root];
  const range = Math.max(state.worldSize / GRID_SIZE * 1.5, Math.min(120, radius));
  if (base > 4.2 || state.biomes[root] === BIOME_ENUM.lava || (source === 'surge' && base > 0.30)) return null;
  const level = Math.max(0.55, base + 0.95 * strength);
  if (source === 'surge' && level > 2.6) return null;
  const queue = [root];
  const seen = new Set(queue);
  const tiles: number[] = [];
  for (let head = 0; head < queue.length; head++) {
    const tile = queue[head];
    if (state.heights[tile] > 0.06) tiles.push(tile);
    const col = tile % GRID_SIZE;
    const row = Math.floor(tile / GRID_SIZE);
    const neighbors = [col > 0 ? tile - 1 : -1, col + 1 < GRID_SIZE ? tile + 1 : -1,
      row > 0 ? tile - GRID_SIZE : -1, row + 1 < GRID_SIZE ? tile + GRID_SIZE : -1];
    for (const next of neighbors) {
      if (next < 0 || seen.has(next)) continue;
      seen.add(next);
      const p = gridToWorld(next % GRID_SIZE, Math.floor(next / GRID_SIZE), state.worldSize);
      if (Math.hypot(p.x - x, p.z - z) <= range && state.heights[next] < level - 0.10 &&
          state.biomes[next] !== BIOME_ENUM.lava) queue.push(next);
    }
  }
  return tiles.length ? {tiles, level, timeLeft: 16 + strength * 9, source} : null;
}

export function applyFloodZone(state: WorldBoxState, zone: Omit<FloodEntity, 'id'>) {
  state.floods = [...state.floods.slice(-15), {...zone, id: `flood-${state.nextId++}`}];
  for (const tile of zone.tiles) {
    state.fires[tile] = 0;
    state.moisture[tile] = Math.max(0.9, state.moisture[tile]);
    if (zone.level - state.heights[tile] > 0.35) state.crops[tile] = 0;
  }
}

export function readFloods(value: unknown): FloodEntity[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-16).flatMap((zone) => {
    if (!zone || typeof zone.id !== 'string' || !Number.isFinite(zone.level) || zone.level < 0 || zone.level > 12 ||
        !Number.isFinite(zone.timeLeft) || zone.timeLeft <= 0 || zone.timeLeft > 60 ||
        !['surge', 'rain', 'cast'].includes(zone.source) || !Array.isArray(zone.tiles)) return [];
    const tiles = [...new Set<number>(zone.tiles.slice(0, 1800).filter((id: unknown): id is number =>
      typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < GRID_SIZE * GRID_SIZE))];
    return tiles.length ? [{id: zone.id, tiles, level: zone.level, timeLeft: zone.timeLeft, source: zone.source}] : [];
  });
}
