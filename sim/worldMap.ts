import type {City, MapLandmark, WorldBoxState} from '../types';
import {BIOME_ENUM, GRID_SIZE} from './worldBoxGen';
import {getPlayerSightSources} from './visibility';

export interface MapPoint {
  x: number;
  z: number;
}

export const MAX_LANDMARKS = 8;

export function readMapLandmarks(value: unknown, worldSize: number): MapLandmark[] {
  if (!Array.isArray(value)) return [];
  const landmarks: MapLandmark[] = [];
  for (const entry of value) {
    if (landmarks.length >= MAX_LANDMARKS) break;
    if (!entry || !Number.isSafeInteger(entry.id) || entry.id < 1 ||
        typeof entry.name !== 'string' || !entry.name.trim() ||
        !Number.isFinite(entry.x) || !Number.isFinite(entry.z) ||
        Math.abs(entry.x) > worldSize / 2 || Math.abs(entry.z) > worldSize / 2 ||
        landmarks.some((landmark) => landmark.id === entry.id)) continue;
    landmarks.push({id: entry.id, name: entry.name.trim().slice(0, 32), x: entry.x, z: entry.z});
  }
  return landmarks;
}

export function mapPointAt(u: number, v: number, worldSize: number): MapPoint {
  const clamp = (n: number) => Math.max(0.02, Math.min(0.98, n));
  return {x: (clamp(u) - 0.5) * worldSize, z: (clamp(v) - 0.5) * worldSize};
}

export type MapLayer = 'terrain' | 'territory' | 'resources' | 'supplies';

export function getSupplyStatus(city: City): 'Low food & water' | 'Low food' | 'Low water' | 'Supplied' {
  const foodLow = city.food < Math.max(8, city.population);
  const waterLow = city.water < Math.max(8, city.population * 0.5);
  if (foodLow && waterLow) return 'Low food & water';
  if (foodLow) return 'Low food';
  if (waterLow) return 'Low water';
  return 'Supplied';
}

const SUPPLY_COLORS = {
  'Low food & water': [230, 108, 108],
  'Low food': [244, 173, 83],
  'Low water': [112, 188, 255],
  'Supplied': [111, 208, 161],
} as const;

const COLORS: Record<number, readonly [number, number, number]> = {
  [BIOME_ENUM.deep_ocean]: [9, 32, 48],
  [BIOME_ENUM.shallow_water]: [18, 84, 95],
  [BIOME_ENUM.sand]: [180, 153, 105],
  [BIOME_ENUM.plains]: [85, 125, 83],
  [BIOME_ENUM.forest]: [36, 89, 68],
  [BIOME_ENUM.desert]: [175, 134, 75],
  [BIOME_ENUM.snow]: [181, 202, 205],
  [BIOME_ENUM.mountain]: [109, 110, 108],
  [BIOME_ENUM.lava]: [207, 76, 44],
  [BIOME_ENUM.scorched]: [79, 64, 57],
  [BIOME_ENUM.gravel]: [119, 110, 97],
};

function mapVisibility(world: WorldBoxState): Uint8Array {
  const visible = new Uint8Array(GRID_SIZE * GRID_SIZE);
  const scale = GRID_SIZE / world.worldSize;
  for (const source of getPlayerSightSources(world)) {
    const x = (source.x + world.worldSize / 2) * scale - 0.5;
    const z = (source.z + world.worldSize / 2) * scale - 0.5;
    const radius = source.range * scale;
    const minColumn = Math.max(0, Math.ceil(x - radius));
    const maxColumn = Math.min(GRID_SIZE - 1, Math.floor(x + radius));
    for (let row = Math.max(0, Math.ceil(z - radius)); row <= Math.min(GRID_SIZE - 1, Math.floor(z + radius)); row++) {
      for (let column = minColumn; column <= maxColumn; column++) {
        if ((column - x) ** 2 + (row - z) ** 2 < radius ** 2) visible[row * GRID_SIZE + column] = 1;
      }
    }
  }
  return visible;
}

export function paintMap(
  world: WorldBoxState,
  layer: MapLayer,
  rivalHidden: boolean,
  playerColor: string,
  rivalColor: string,
  pixels: Uint8ClampedArray,
): void {
  const sight = rivalHidden ? mapVisibility(world) : null;
  const owners = new Map<number, readonly [number, number, number]>();
  if (layer === 'territory' || layer === 'supplies') {
    for (const city of Object.values(world.cities)) {
      if (layer === 'supplies') {
        if (!rivalHidden || city.kingdomId !== world.botKingdomId) {
          owners.set(city.numericId, SUPPLY_COLORS[getSupplyStatus(city)]);
        }
        continue;
      }
      const color = city.kingdomId === world.playerKingdomId ? playerColor
        : city.kingdomId === world.botKingdomId ? rivalColor : city.color;
      if (!/^#[0-9a-f]{6}$/i.test(color)) continue;
      const rgb = Number.parseInt(color.slice(1), 16);
      owners.set(city.numericId, [rgb >> 16, (rgb >> 8) & 255, rgb & 255]);
    }
  }
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let column = 0; column < GRID_SIZE; column++) {
      const tile = row * GRID_SIZE + column;
      const h = world.heights[tile];
      const west = world.heights[column > 0 ? tile - 1 : tile];
      const north = world.heights[row > 0 ? tile - GRID_SIZE : tile];
      const scouted = !sight || sight[tile] === 1;
      const relief = h < 0 ? 1 : Math.max(0.72, Math.min(1.2, 1 + (h - west + h - north) * 0.19));
      const shade = scouted ? relief : relief * 0.62;
      const base = COLORS[world.biomes[tile]] ?? COLORS[BIOME_ENUM.plains];
      let tint: readonly [number, number, number] | undefined;
      let mix = 0;
      if (scouted && (layer === 'territory' || layer === 'supplies') && h >= 0) {
        const owner = world.territory[tile];
        tint = owners.get(owner);
        mix = (column > 0 && world.territory[tile - 1] !== owner) ||
          (row > 0 && world.territory[tile - GRID_SIZE] !== owner) ? 0.75 : 0.45;
      } else if (scouted && layer === 'resources' && h >= 0) {
        const starIron = world.starIron[tile];
        tint = starIron > 0.02 ? [105, 231, 246] : [237, 175, 82];
        mix = starIron > 0.02
          ? Math.min(0.95, 0.44 + starIron)
          : Math.min(0.83, Math.max(0, (world.ore[tile] - 0.25) * 1.2));
      }
      const offset = tile * 4;
      for (let component = 0; component < 3; component++) {
        const value = base[component] * shade;
        pixels[offset + component] = tint ? value + (tint[component] - value) * mix : value;
      }
      pixels[offset + 3] = 255;
    }
  }
}
