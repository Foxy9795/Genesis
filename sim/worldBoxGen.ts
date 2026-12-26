import {buildingRadius} from './buildingFootprints';
import {floodDepth} from './flooding';
import type {
  BotDifficulty,
  BotDoctrine,
  Building,
  City,
  CivPersonality,
  CreatureKind,
  DiscoveryKind,
  DiscoveryNode,
  GameMode,
  Kingdom,
  RaceType,
  SandboxRules,
  Unit,
  UnitRole,
  UnitTrait,
  VictoryConditionType,
  WorldBoxState,
  WorldGenConfig,
  WorldSizePreset,
  WorldTemplateName,
} from '../types';
import {
  RACE_SPECS,
  RESOURCE_BASE_PRICES,
  TECH_REGISTRY,
  TRAIT_SPECS,
} from './definitions';
import {createSeededRng, makeNoise3D} from './noise';

export const GRID_SIZE = 240;
export const WORLD_SIZE = 2280;
export const TILE_SIZE = WORLD_SIZE / GRID_SIZE;

export const WORLD_SIZE_PRESETS: Record<WorldSizePreset, number> = {
  Small: 1520,
  Standard: 2280,
  Large: 3040,
  Huge: 3800,
};

export const BIOME_ENUM = {
  deep_ocean: 0,
  shallow_water: 1,
  sand: 2,
  plains: 3,
  forest: 4,
  desert: 5,
  snow: 6,
  mountain: 7,
  lava: 8,
  scorched: 9,
  gravel: 10,
} as const;

export const UPGRADE_DEFS = TECH_REGISTRY;
export const RACE_CONFIG = RACE_SPECS;

export const DEFAULT_WORLD_GEN_CONFIG: WorldGenConfig = {
  worldSizePreset: 'Standard',
  landCoverage: 1.0,
  mountainCoverage: 1.0,
  riverFrequency: 1.0,
  forestCoverage: 1.0,
  fertilityScale: 1.0,
  resourceAbundance: 1.0,
};

export function worldToGrid(x: number, z: number, worldSize = WORLD_SIZE): {gx: number; gz: number} {
  const gx = Math.max(
    0,
    Math.min(GRID_SIZE - 1, Math.floor(((x + worldSize * 0.5) / worldSize) * GRID_SIZE)),
  );
  const gz = Math.max(
    0,
    Math.min(GRID_SIZE - 1, Math.floor(((z + worldSize * 0.5) / worldSize) * GRID_SIZE)),
  );
  return {gx, gz};
}

export function gridToWorld(gx: number, gz: number, worldSize = WORLD_SIZE): {x: number; z: number} {
  const x = ((gx + 0.5) / GRID_SIZE - 0.5) * worldSize;
  const z = ((gz + 0.5) / GRID_SIZE - 0.5) * worldSize;
  return {x, z};
}

export function isSolidDrySite(state: WorldBoxState, wx: number, wz: number, minHeight = 0.22): boolean {
  const ws = state.worldSize || WORLD_SIZE;
  if (!Number.isFinite(wx) || !Number.isFinite(wz)) return false;
  if (Math.abs(wx) > ws * 0.44 || Math.abs(wz) > ws * 0.44) return false;
  const {gx, gz} = worldToGrid(wx, wz, ws);
  if (gx < 3 || gx >= GRID_SIZE - 3 || gz < 3 || gz >= GRID_SIZE - 3) return false;
  if (state.heights[gz * GRID_SIZE + gx] < minHeight) return false;
  let dryNeighbors = 0;
  for (let dz = -2; dz <= 2; dz += 2) {
    for (let dx = -2; dx <= 2; dx += 2) {
      if (state.heights[(gz + dz) * GRID_SIZE + (gx + dx)] > 0.08) dryNeighbors++;
    }
  }
  return dryNeighbors >= 6;
}

export function sampleWorldHeight(state: WorldBoxState, x: number, z: number): number {
  const ws = state.worldSize || WORLD_SIZE;
  const fx = ((x + ws * 0.5) / ws) * GRID_SIZE - 0.5;
  const fz = ((z + ws * 0.5) / ws) * GRID_SIZE - 0.5;
  const x0 = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(fx)));
  const z0 = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(fz)));
  const x1 = Math.min(GRID_SIZE - 1, x0 + 1);
  const z1 = Math.min(GRID_SIZE - 1, z0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const tz = Math.max(0, Math.min(1, fz - z0));

  const h00 = state.heights[z0 * GRID_SIZE + x0];
  const h10 = state.heights[z0 * GRID_SIZE + x1];
  const h01 = state.heights[z1 * GRID_SIZE + x0];
  const h11 = state.heights[z1 * GRID_SIZE + x1];
  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz;
}

function smoothCoastalHeight(state: WorldBoxState, x: number, z: number, height: number): number {
  if (height < -1.7 || height > 1.35) return height;
  const size = state.worldSize || WORLD_SIZE;
  const fx = (x / size + 0.5) * GRID_SIZE - 0.5;
  const fz = (z / size + 0.5) * GRID_SIZE - 0.5;
  const gx = Math.floor(fx), gz = Math.floor(fz);
  if (gx < 1 || gz < 1 || gx >= GRID_SIZE - 2 || gz >= GRID_SIZE - 2) return height;
  const cubic = (a: number, b: number, c: number, d: number, t: number) => {
    const curve = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    return Math.max(Math.min(b, c), Math.min(Math.max(b, c), curve));
  };
  const tx = fx - gx;
  const row = (zIndex: number) => {
    const i = zIndex * GRID_SIZE + gx;
    const h = state.heights;
    return cubic(h[i - 1], h[i], h[i + 1], h[i + 2], tx);
  };
  const coastal = cubic(row(gz - 1), row(gz), row(gz + 1), row(gz + 2), fz - gz);
  const influence = Math.max(0, 1 - Math.abs(height) / (height < 0 ? 1.7 : 1.35));
  return height + (coastal - height) * influence * 0.8;
}

/** Render-only coastal smoothing and highland relief share the visible mesh sampler. */
export function sampleTerrainVertexHeight(state: WorldBoxState, x: number, z: number): number {
  const height = smoothCoastalHeight(state, x, z, sampleWorldHeight(state, x, z));
  const aboveCoast = Math.max(0, height - 0.45);
  const highland = Math.max(0, height - 1.8);
  return height + 1.15 * aboveCoast + 6.2 * highland * highland / (highland + 2.2);
}

/**
 * Evaluates the EXACT rendered PlaneGeometry triangle surface at `(x, z)` for a given `segments`
 * count, matching Three.js `PlaneGeometry` triangulation `(a, b, d)` / `(b, c, d)` after `rotateX(-PI/2)`.
 * Ensures ground NPCs and buildings align to the visible terrain triangles with 0.000m mismatch!
 */
export function sampleRenderedTerrainHeight(
  state: WorldBoxState,
  x: number,
  z: number,
  segments = 192,
): number {
  const ws = state.worldSize || WORLD_SIZE;
  const seg = Math.max(16, segments);
  const fx = Math.max(0, Math.min(seg - 1e-6, (x / ws + 0.5) * seg));
  const fz = Math.max(0, Math.min(seg - 1e-6, (z / ws + 0.5) * seg));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;

  const x0 = (ix / seg - 0.5) * ws;
  const x1 = ((ix + 1) / seg - 0.5) * ws;
  const z0 = (iz / seg - 0.5) * ws;
  const z1 = ((iz + 1) / seg - 0.5) * ws;

  const h00 = sampleTerrainVertexHeight(state, x0, z0);
  const h10 = sampleTerrainVertexHeight(state, x1, z0);
  const h01 = sampleTerrainVertexHeight(state, x0, z1);
  const h11 = sampleTerrainVertexHeight(state, x1, z1);

  if (u + v <= 1.0) {
    return h00 + u * (h10 - h00) + v * (h01 - h00);
  }
  return h11 + (1.0 - u) * (h01 - h11) + (1.0 - v) * (h10 - h11);
}

export function makeRaceName(race: RaceType, rng: () => number): string {
  const cfg = RACE_SPECS[race];
  const p = cfg.prefixes[Math.floor(rng() * cfg.prefixes.length)];
  const s = cfg.suffixes[Math.floor(rng() * cfg.suffixes.length)];
  return `${p}${s}`;
}

export function makeUnitName(kind: CreatureKind, rng: () => number): string {
  const firsts = [
    'Alden', 'Lyra', 'Bram', 'Sera', 'Thrain', 'Kael', 'Gorg', 'Nia',
    'Rowan', 'Elowen', 'Dain', 'Zug', 'Torin', 'Mira', 'Vex', 'Orin',
  ];
  if (kind === 'dragon') return `Ignis ${firsts[Math.floor(rng() * firsts.length)]}`;
  if (kind === 'ufo') return `Scout-${Math.floor(100 + rng() * 899)}`;
  if (kind === 'sheep' || kind === 'wolf' || kind === 'bear') {
    return `${kind.charAt(0).toUpperCase() + kind.slice(1)} #${Math.floor(10 + rng() * 89)}`;
  }
  return firsts[Math.floor(rng() * firsts.length)];
}

export function computeUnitFoodNeed(
  u: Pick<Unit, 'kind' | 'role' | 'traits'>,
  season: WorldBoxState['season'],
): number {
  if (u.kind === 'skeleton' || u.kind === 'ufo') return 0;
  const isRace = u.kind === 'human' || u.kind === 'elf' || u.kind === 'dwarf' || u.kind === 'orc';
  const raceFactor = isRace ? RACE_SPECS[u.kind as RaceType].foodConsumption / 100 : 0.7;
  let traitFactor = 1.0;
  for (const t of u.traits) {
    traitFactor *= TRAIT_SPECS[t]?.foodMult ?? 1.0;
  }
  const roleFactor =
    u.role === 'child'
      ? 0.55
      : u.role === 'heavy' || u.role === 'soldier' || u.role === 'archer'
        ? 1.15
        : u.role === 'scout'
          ? 0.9
          : 1.0;
  const seasonFactor = season === 'Winter' ? 1.2 : season === 'Summer' ? 1.04 : 1.0;
  return 0.33 * raceFactor * traitFactor * roleFactor * seasonFactor;
}

export function createUnitEntity(
  state: WorldBoxState,
  kind: CreatureKind,
  x: number,
  z: number,
  role: UnitRole,
  kingdomId: string | null,
  cityId: string | null,
  rng: () => number,
  options?: {isNewborn?: boolean},
): Unit {
  const isRace = kind === 'human' || kind === 'elf' || kind === 'dwarf' || kind === 'orc';
  const raceCfg = isRace ? RACE_SPECS[kind] : null;

  let hp = raceCfg ? raceCfg.baseHp : 60;
  let dmg = raceCfg ? raceCfg.baseDamage : 10;
  let spd = raceCfg ? raceCfg.baseSpeed : 2.5;
  let armor = kind === 'dwarf' ? 5 : kind === 'orc' ? 3 : 2;
  let maxAge = raceCfg ? raceCfg.maxAge : 35;
  let intelligence = raceCfg ? raceCfg.learning / 100 : 0.2;
  let attackRange = role === 'archer' ? (kind === 'elf' ? 15.0 : 11.5) : 2.6;

  if (role === 'child') {
    hp = Math.round(hp * 0.45);
    dmg = 0;
    armor = 0;
    spd *= 0.85;
  } else if (role === 'heavy') {
    hp = Math.round(hp * 1.55);
    dmg = Math.round(dmg * 1.12);
    armor += 7;
    spd *= 0.8;
    attackRange = 2.5;
  } else if (role === 'archer') {
    hp = Math.round(hp * 0.85);
    dmg = Math.round(dmg * 0.96);
    armor = Math.max(0, armor - 1);
    spd *= 1.08;
  } else if (role === 'scout') {
    hp = Math.round(hp * 0.78);
    dmg = Math.round(dmg * 0.72);
    spd *= 1.38;
    intelligence *= 1.2;
  } else if (role === 'citizen' || role === 'farmer' || role === 'builder' || role === 'miner' || role === 'scholar') {
    dmg = Math.round(dmg * 0.45);
  }

  // Dragons & UFOs NEVER despawn or die of old age
  if (kind === 'sheep') { hp = 45; dmg = 0; armor = 0; spd = 1.9; maxAge = 24; }
  else if (kind === 'wolf') { hp = 95; dmg = 17; armor = 1; spd = 3.6; maxAge = 26; }
  else if (kind === 'bear') { hp = 210; dmg = 27; armor = 5; spd = 2.5; maxAge = 34; }
  else if (kind === 'dragon') { hp = 1650; dmg = 88; armor = 14; spd = 5.8; maxAge = 999999; attackRange = 9.5; }
  else if (kind === 'ufo') { hp = 820; dmg = 52; armor = 10; spd = 5.4; maxAge = 999999; attackRange = 10.5; }
  else if (kind === 'skeleton') { hp = 85; dmg = 16; armor = 2; spd = 2.6; maxAge = 999999; }

  const traits: UnitTrait[] = [];
  if (rng() < 0.08) traits.push('Giant');
  if (rng() < 0.1) traits.push('Fast');
  if (rng() < 0.09) traits.push('Tough');
  if (isRace && rng() < 0.1) traits.push('Wise');
  if (kind === 'dragon') traits.push('Fireproof');
  if (role === 'king' && !traits.includes('Wise')) traits.push('Wise');

  for (const t of traits) {
    const spec = TRAIT_SPECS[t];
    hp *= spec.hpMult;
    dmg *= spec.dmgMult;
    spd *= spec.speedMult;
    intelligence *= spec.learningMult;
  }

  if (role === 'king') {
    hp *= 1.45;
    dmg *= 1.25;
    armor += 5;
  }

  const y =
    kind === 'dragon' || kind === 'ufo'
      ? Math.max(0, sampleWorldHeight(state, x, z)) + 9.0
      : sampleWorldHeight(state, x, z);

  const initialAge =
    role === 'child'
      ? options?.isNewborn
        ? 0
        : Math.floor(rng() * 11)
      : 16 + Math.floor(rng() * 14);

  return {
    id: `u-${state.nextId++}`,
    name: makeUnitName(kind, rng),
    kind,
    role,
    kingdomId,
    cityId,
    x,
    y,
    z,
    vx: 0,
    vz: 0,
    heading: rng() * Math.PI * 2,
    hp: Math.round(hp),
    maxHp: Math.round(hp),
    damage: Math.round(dmg),
    armor,
    gearTier: 0,
    supply: 100,
    attackRange,
    speed: spd,
    intelligence,
    hunger: 0,
    age: initialAge,
    maxAge: kind === 'dragon' || kind === 'ufo' || kind === 'skeleton' ? 999999 : maxAge + Math.floor(rng() * 16),
    kills: 0,
    level: 1,
    traits,
    favorite: false,
    lifeEvents: [],
    carryResource: 'none',
    targetX: x,
    targetZ: z,
    targetUnitId: null,
    waypoints: [],
    repathCooldown: 0,
    steerBias: rng() < 0.5 ? 1 : -1,
    stuckTicks: 0,
    lastProgressDist: 0,
    attackCooldown: 0,
    windupTimer: 0,
    pendingTargetId: null,
    actionTimer: 0,
    hitFlashTimer: 0,
    blockTimer: 0,
    retreating: false,
    retreatTimer: 0,
    orderReached: false,
    formationSlotX: null,
    formationSlotZ: null,
    behaviorState: 'idle',
    state: kind === 'dragon' || kind === 'ufo' ? 'fly' : 'idle',
  };
}

function isCultivableSoil(state: WorldBoxState, tile: number): boolean {
  const biome = state.biomes[tile];
  return state.heights[tile] > 0.1 && biome !== BIOME_ENUM.gravel && biome !== BIOME_ENUM.lava &&
    floodDepth(state, tile) < 0.22;
}

export function canGrowCrops(state: WorldBoxState, tile: number): boolean {
  return state.trees[tile] === 0 && isCultivableSoil(state, tile);
}

export function plantFarmPlots(state: WorldBoxState, gx: number, gz: number): void {
  for (let row = Math.max(0, gz - 1); row <= Math.min(GRID_SIZE - 1, gz + 1); row++) {
    for (let col = Math.max(0, gx - 1); col <= Math.min(GRID_SIZE - 1, gx + 1); col++) {
      const tile = row * GRID_SIZE + col;
      if (!isCultivableSoil(state, tile)) continue;
      state.trees[tile] = 0;
      state.crops[tile] = 1;
    }
  }
}

export function sampleGroundSupport(state: WorldBoxState, x: number, z: number, yaw: number, radius: number, segments: number): number {
  const center = sampleRenderedTerrainHeight(state, x, z, segments);
  if (radius <= 0) return center;
  const dx = Math.cos(yaw) * radius;
  const dz = -Math.sin(yaw) * radius;
  return Math.max(center,
    sampleRenderedTerrainHeight(state, x + dx, z + dz, segments),
    sampleRenderedTerrainHeight(state, x - dx, z - dz, segments),
    sampleRenderedTerrainHeight(state, x - dz, z + dx, segments),
    sampleRenderedTerrainHeight(state, x + dz, z - dx, segments));
}

export function classifyTileBiome(
  height: number,
  moisture: number,
  tempC: number,
): number {
  if (height < -1.15) return BIOME_ENUM.deep_ocean;
  if (height < 0.0) return BIOME_ENUM.shallow_water;
  if (height < 0.42) return BIOME_ENUM.sand;
  if (height > 6.9 || (tempC < -5 && height > 2.4)) return BIOME_ENUM.snow;
  if (height > 3.85) return BIOME_ENUM.mountain;
  if (moisture < 0.26 && tempC > 18) return BIOME_ENUM.desert;
  if (moisture > 0.54) return BIOME_ENUM.forest;
  return BIOME_ENUM.plains;
}

export interface TerritoryProfile {
  zoneId: number;
  usableTiles: number;
  fertileTiles: number;
  forestTiles: number;
  mountainTiles: number;
  oreTiles: number;
  freshwaterScore: number;
  oreSum: number;
  avgTemp: number;
}

export function analyzeTerritoryProfile(state: WorldBoxState, zoneId: number): TerritoryProfile {
  let usableTiles = 0;
  let fertileTiles = 0;
  let forestTiles = 0;
  let mountainTiles = 0;
  let oreTiles = 0;
  let freshwaterScore = 0;
  let oreSum = 0;

  for (let i = 0; i < state.heights.length; i++) {
    if (state.mode === 'versus_bot' && state.setupZone[i] !== zoneId) continue;
    const h = state.heights[i];
    const b = state.biomes[i];
    if (h > 0.12 && h < 5.8 && b !== BIOME_ENUM.lava) {
      usableTiles++;
      if (state.fertility[i] > 0.60) fertileTiles++;
      if (b === BIOME_ENUM.forest || state.trees[i] > 0) forestTiles++;
      if (h > 3.55 || b === BIOME_ENUM.mountain || b === BIOME_ENUM.snow) mountainTiles++;
      if (state.ore[i] > 0.25) oreTiles++;
    } else if (h <= 0.1 && h > -1.35) {
      freshwaterScore++;
    }
    oreSum += state.ore[i];
  }

  return {
    zoneId,
    usableTiles,
    fertileTiles,
    forestTiles,
    mountainTiles,
    oreTiles,
    freshwaterScore,
    oreSum,
    avgTemp: state.template === 'Frozen North' ? 2 : 18,
  };
}

/**
 * Balanced Autonomous Rival Civilization Selection:
 * Evaluates centered/normalized territory composition relative to map baselines
 * so Human, Elf, Dwarf, and Orc all emerge logically across seeds and templates.
 */
export function chooseBotRaceAutonomous(
  state: WorldBoxState,
  rng: () => number,
): {race: RaceType; doctrine: BotDoctrine; reason: string} {
  const prof = analyzeTerritoryProfile(state, 2);
  const total = Math.max(1, prof.usableTiles);
  const forestRatio = prof.forestTiles / total;
  const mtnRatio = prof.mountainTiles / total;
  const fertRatio = prof.fertileTiles / total;
  const oreRatio = prof.oreTiles / total;
  const coastRatio = Math.min(0.4, prof.freshwaterScore / total);
  const arable = Math.min(1, fertRatio);
  const open = Math.max(0, 1 - forestRatio - mtnRatio * 0.35);
  const cold = state.template === 'Frozen North';
  const harshness = Math.max(0, 1 - arable);
  const siteSeed = Math.floor(rng() * 0xffffffff);

  // Evaluate the same candidate locations for each race. Common survival value
  // comes from the actual capital site, while regional bonuses describe the
  // sustainable developments each race can support after founding.
  const strategies: {race: RaceType; doctrine: BotDoctrine; value: number; rationale: string}[] = [
    {
      race: 'human', doctrine: 'Economic Supremacy',
      value: 43 + arable * 24 + coastRatio * 18 + open * 6,
      rationale: 'arable land and coastal access support agriculture, trade and research',
    },
    {
      race: 'elf', doctrine: 'Ecological Growth',
      value: 40 + forestRatio * 51 + arable * 14 - (cold ? 4 : 0),
      rationale: 'woodland supports Elven food yields, cover and movement',
    },
    {
      race: 'dwarf', doctrine: mtnRatio > 0.58 ? 'Defensive Engineering' : 'Tech Superiority',
      value: 39 + mtnRatio * 20 + Math.min(0.6, oreRatio) * 14 + arable * 4 + (cold ? 9 : 0),
      rationale: 'highlands and reachable mineral deposits support defended mining',
    },
    {
      race: 'orc', doctrine: arable < 0.45 ? 'Attrition Warfare' : 'Rapid Mobilization',
      value: 38 + open * 25 + harshness * 13 - (cold ? 6 : 0),
      rationale: 'open ground and fewer agricultural opportunities reward efficient mobilization',
    },
  ];
  for (const plan of strategies) {
    const site = pickStrategicZoneCapitalTile(state, 2, plan.race, createSeededRng(siteSeed).next);
    plan.value += site < 0 ? -80 : state.fertility[site] * 10 + state.moisture[site] * 4;
  }
  const best = strategies.reduce((leader, plan) => plan.value > leader.value ? plan : leader);
  return {race: best.race, doctrine: best.doctrine, reason: `Rival chose ${RACE_SPECS[best.race].label}: ${best.rationale}.`};
}

export function generateWorldBoxWorld(
  template: WorldTemplateName = 'Continents',
  seed = 42077,
  oceanOffset = 0,
  mountainMult = 1.0,
  startingKingdoms = 0,
  options?: {
    mode?: GameMode;
    victoryCondition?: VictoryConditionType;
    playerRace?: RaceType;
    botRace?: RaceType | 'auto';
    botDifficulty?: BotDifficulty;
    sandboxRules?: Partial<SandboxRules>;
    genConfig?: Partial<WorldGenConfig>;
    autoStartVersus?: boolean;
  },
): WorldBoxState {
  const mode: GameMode = options?.mode ?? 'sandbox';
  const botDifficulty: BotDifficulty = options?.botDifficulty ?? 'Normal';
  const victoryCondition: VictoryConditionType = options?.victoryCondition ?? 'conquest';
  const matchPhase =
    mode === 'versus_bot' && !options?.autoStartVersus ? 'setup' : 'active';

  const genConfig: WorldGenConfig = {
    ...DEFAULT_WORLD_GEN_CONFIG,
    ...options?.genConfig,
  };
  const worldSize = WORLD_SIZE_PRESETS[genConfig.worldSizePreset] ?? WORLD_SIZE;

  const rngObj = createSeededRng(seed);
  const rng = rngObj.next;
  const noise = makeNoise3D(seed);
  const detail = makeNoise3D(seed + 4999);
  const oreNoise = makeNoise3D(seed + 9113);

  const seedClimateBias = (rng() - 0.5) * 10;
  const seedMoistureBias = (rng() - 0.5) * 0.28;
  const seedMineralBias = 0.72 + rng() * 0.68;
  const seedLandBias = (rng() - 0.35) * 1.15;
  const splitAngle = (rng() - 0.5) * 0.85;
  const cosSplit = Math.cos(splitAngle);
  const sinSplit = Math.sin(splitAngle);

  const effMtnMult = mountainMult * genConfig.mountainCoverage;
  const landLift = (genConfig.landCoverage - 1.0) * 2.2 + 0.85 + seedLandBias * 0.35;

  const total = GRID_SIZE * GRID_SIZE;
  const heights = new Float32Array(total);
  const biomes = new Uint8Array(total);
  const trees = new Uint8Array(total);
  const crops = new Float32Array(total);
  const fires = new Float32Array(total);
  const territory = new Int16Array(total);
  const setupZone = new Uint8Array(total);
  const moisture = new Float32Array(total);
  const fertility = new Float32Array(total);
  const ore = new Float32Array(total);
  const starIron = new Float32Array(total);
  const pollution = new Float32Array(total);

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    const nz = (gz / GRID_SIZE) * 2 - 1;
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const nx = (gx / GRID_SIZE) * 2 - 1;
      const idx = gz * GRID_SIZE + gx;
      const distFromCenter = Math.hypot(nx, nz);
      const boxEdge = Math.max(Math.abs(nx), Math.abs(nz));

      const fbm = noise.fbm3(nx * 2.85, 0.3, nz * 2.85, 5);
      const ridge = noise.ridged3(nx * 4.8, 0.7, nz * 4.8, 4);
      const micro = detail.fbm3(nx * 11.2, 1.1, nz * 11.2, 3);
      const valley = Math.abs(
        detail.fbm3(nx * (3.1 * genConfig.riverFrequency) + 4.1, 0.2, nz * (3.1 * genConfig.riverFrequency) - 2.7, 3),
      );

      // Sculpt distinct mountain chains & passes above ridge 0.34 while keeping valleys & plains lush!
      const mtnPeak = Math.max(0, ridge - 0.34) * 8.4 * effMtnMult;
      let h = fbm * 4.9 + mtnPeak + micro * 0.72;

      const radialMask = Math.max(0, (distFromCenter - 0.68) / 0.32);
      const radialFalloff = Math.pow(radialMask, 1.55) * 12.2;

      if (template === 'Continents') {
        h = h + 1.65 + landLift * 0.8 - radialFalloff;
      } else if (template === 'Archipelago') {
        const arch = noise.fbm3(nx * 6.0, 1.5, nz * 6.0, 4);
        h = arch * 5.8 + mtnPeak * 0.65 + 0.45 + landLift * 0.65 - radialFalloff * 0.85;
      } else if (template === 'Pangaea') {
        const dome = (1 - Math.min(1, distFromCenter * 1.04)) * 3.8;
        h = dome + fbm * 3.6 + mtnPeak * 0.85 - 0.25 + landLift * 0.55 - radialFalloff * 0.45;
      } else if (template === 'Ring Atoll') {
        const ringDist = Math.abs(distFromCenter - 0.48);
        const ring = Math.max(-2.6, (0.28 - ringDist) * 14);
        h = ring + fbm * 2.8 + mtnPeak * 0.55 + landLift * 0.45 - radialFalloff * 0.45;
      } else if (template === 'Twin Realms') {
        const leftLobe = Math.exp(-Math.pow((nx + 0.43) * 2.15, 2) - Math.pow(nz * 1.8, 2));
        const rightLobe = Math.exp(-Math.pow((nx - 0.43) * 2.15, 2) - Math.pow(nz * 1.8, 2));
        h = (leftLobe + rightLobe) * 5.2 + fbm * 2.8 + mtnPeak * 0.65 - 1.15 + landLift * 0.55 - radialFalloff * 0.35;
      } else if (template === 'Frozen North') {
        h = h + 1.35 + landLift * 0.8 - radialFalloff;
      } else if (template === 'Volcanic Caldera') {
        const cone = Math.max(-2.0, (0.62 - distFromCenter) * 10.2);
        const crater = distFromCenter < 0.12 ? -(0.12 - distFromCenter) * 30 : 0;
        h = cone + crater + mtnPeak * 0.7 + fbm * 2.0 + landLift * 0.45 - radialFalloff * 0.35;
      }

      const riverThreshold = 0.048 * genConfig.riverFrequency;
      if (h > 0.28 && h < 3.7 && valley < riverThreshold) {
        h -= (riverThreshold - valley) * 18;
      }

      if (boxEdge > 0.82) {
        const t = Math.min(1, (boxEdge - 0.82) / 0.14);
        h = h * (1 - t) + (-4.4) * t;
      }

      h -= oceanOffset * 2.5;
      heights[idx] = Math.max(-5.0, Math.min(13.5, h));

      const moist = Math.max(
        0.05,
        Math.min(0.98, 0.54 + seedMoistureBias + detail.fbm3(nx * 2.8, 4.2, nz * 2.8, 3) * 0.52),
      );
      moisture[idx] = moist;

      const latTemp = (template === 'Frozen North' ? -10 + nz * 12 : 22 - Math.abs(nz) * 20) + seedClimateBias;
      let b = classifyTileBiome(heights[idx], moist, latTemp);
      if (template === 'Volcanic Caldera' && distFromCenter < 0.11) {
        b = BIOME_ENUM.lava;
      }
      biomes[idx] = b;

      const fertBase =
        heights[idx] <= 0
          ? 0
          : b === BIOME_ENUM.plains || b === BIOME_ENUM.forest
            ? Math.min(1, 0.65 + moist * 0.35)
            : b === BIOME_ENUM.desert || b === BIOME_ENUM.sand
              ? 0.25
              : b === BIOME_ENUM.snow || b === BIOME_ENUM.scorched
                ? 0.14
                : 0.46;
      fertility[idx] = Math.min(1, fertBase * genConfig.fertilityScale);

      const oreRich = oreNoise.ridged3(nx * 6.5, 2.2, nz * 6.5, 3);
      const oreMult = seedMineralBias * genConfig.resourceAbundance;
      if (heights[idx] > 2.2 && oreRich > 0.52) {
        ore[idx] = Math.min(1.25, (oreRich - 0.40) * 1.65 * oreMult);
      } else if (heights[idx] > 0.4 && oreRich > 0.72) {
        ore[idx] = Math.min(1.0, (oreRich - 0.68) * 1.4 * oreMult);
      } else {
        ore[idx] = 0;
      }

      const forestChance = Math.min(0.96, 0.72 * genConfig.forestCoverage);
      if (b === BIOME_ENUM.forest && rng() < forestChance) {
        trees[idx] = latTemp < 6 ? 2 : 1;
      } else if (b === BIOME_ENUM.plains && rng() < 0.065 * genConfig.forestCoverage) {
        trees[idx] = 1;
      } else if (b === BIOME_ENUM.sand && moist > 0.45 && rng() < 0.1 * genConfig.forestCoverage) {
        trees[idx] = 3;
      }

      if (mode === 'versus_bot') {
        const rotX = nx * cosSplit - nz * sinSplit + Math.sin(nz * 4.0) * 0.04;
        if (rotX < -0.025) setupZone[idx] = 1;
        else if (rotX > 0.025) setupZone[idx] = 2;
        else setupZone[idx] = 0;
      }
    }
  }

  if (mode === 'versus_bot') {
    for (const zId of [1, 2]) {
      let dryCount = 0;
      let fertCount = 0;
      let oreCount = 0;
      for (let i = 0; i < total; i++) {
        if (setupZone[i] !== zId) continue;
        if (heights[i] > 0.2 && heights[i] < 5.0) {
          dryCount++;
          if (fertility[i] > 0.55) fertCount++;
        }
        if (ore[i] > 0.2) oreCount++;
      }
      if (dryCount < 2500) {
        for (let gz = 28; gz < GRID_SIZE - 28; gz++) {
          for (let gx = 28; gx < GRID_SIZE - 28; gx++) {
            const idx = gz * GRID_SIZE + gx;
            if (setupZone[idx] !== zId) continue;
            if (heights[idx] < 0.8) {
              const cx = (gx / GRID_SIZE) * 2 - 1;
              const cz = (gz / GRID_SIZE) * 2 - 1;
              const sideX = zId === 1 ? -0.42 : 0.42;
              const d = Math.hypot(cx - sideX, cz);
              if (d < 0.28) {
                heights[idx] = 1.15 + (0.28 - d) * 3.5;
                moisture[idx] = Math.max(0.55, moisture[idx]);
                fertility[idx] = Math.max(0.7, fertility[idx]);
                biomes[idx] = BIOME_ENUM.plains;
              }
            }
          }
        }
      }
      if (fertCount < 450 || oreCount < 120) {
        for (let i = 0; i < total; i++) {
          if (setupZone[i] !== zId || heights[i] <= 0.2) continue;
          if (fertCount < 450 && heights[i] < 2.2) {
            fertility[i] = Math.max(fertility[i], 0.72);
            moisture[i] = Math.max(moisture[i], 0.55);
            if (biomes[i] === BIOME_ENUM.desert) biomes[i] = BIOME_ENUM.plains;
          }
          if (oreCount < 120 && heights[i] > 2.2) {
            ore[i] = Math.max(ore[i], 0.55);
          }
        }
      }
    }
  }

  const discoveries: DiscoveryNode[] = [];
  const landIndices: number[] = [];
  for (let i = 0; i < total; i++) {
    const b = biomes[i];
    if (b === BIOME_ENUM.plains || b === BIOME_ENUM.forest || b === BIOME_ENUM.sand || b === BIOME_ENUM.mountain) {
      if (heights[i] > 0.25 && heights[i] < 6.0) landIndices.push(i);
    }
  }

  const discoveryCatalog: Array<{kind: DiscoveryKind; label: string; rewardText: string}> = [
    {kind: 'ancient_ruin', label: 'Sunken Citadel Ruins', rewardText: '+24 Knowledge & +5 Arcane Crystals'},
    {kind: 'star_vein', label: 'Exposed Star-Iron Vein', rewardText: '+8 Star-Iron & Star-Iron research boost'},
    {kind: 'forgotten_workshop', label: 'Forgotten Dwarven Forge', rewardText: '+20 Metal, +18 Knowledge & Iron boost'},
    {kind: 'ancient_archive', label: 'Elder Library Vault', rewardText: '+35 Knowledge & Sanitation/Arcane boost'},
    {kind: 'skywreck', label: 'Crashed Orbital Reliquary', rewardText: '+10 Xenotech Parts & Xenotech boost'},
    {kind: 'sacred_grove', label: 'Primeval World Tree', rewardText: '+16 Essence, +4 Arcane Crystals & Agronomy boost'},
  ];

  for (let dIdx = 0; dIdx < 12 && landIndices.length > 30; dIdx++) {
    const cat = discoveryCatalog[dIdx % discoveryCatalog.length];
    let chosen = -1;
    for (let att = 0; att < 80; att++) {
      const cand = landIndices[Math.floor(rng() * landIndices.length)];
      const gx = cand % GRID_SIZE;
      const gz = Math.floor(cand / GRID_SIZE);
      const {x, z} = gridToWorld(gx, gz, worldSize);
      if (discoveries.every((dn) => Math.hypot(dn.x - x, dn.z - z) > 220 * (worldSize / WORLD_SIZE))) {
        chosen = cand;
        break;
      }
    }
    if (chosen >= 0) {
      const gx = chosen % GRID_SIZE;
      const gz = Math.floor(chosen / GRID_SIZE);
      const {x, z} = gridToWorld(gx, gz, worldSize);
      discoveries.push({
        id: `disc-${dIdx + 1}`,
        kind: cat.kind,
        label: cat.label,
        gx,
        gz,
        x,
        y: heights[chosen],
        z,
        scoutedByKingdomIds: [],
        claimedByKingdomId: null,
        rewardText: cat.rewardText,
      });
    }
  }

  const targetReadinessMonths =
    botDifficulty === 'Easy'
      ? 10 + Math.floor(rng() * 5)
      : botDifficulty === 'Hard' || botDifficulty === 'Brutal' || botDifficulty === 'Ascendant'
        ? 5 + Math.floor(rng() * 5)
        : 7 + Math.floor(rng() * 5);

  const state: WorldBoxState = {
    version: 7,
    mode,
    victoryCondition,
    matchPhase,
    botDifficulty,
    sandboxRules: {
      unlimitedResources: mode === 'sandbox',
      freeCivCheats: false,
      spawnCount: 1,
      monthDurationSec: 5.0,
      disasterIntensity: 1.0,
      ...options?.sandboxRules,
    },
    genConfig,
    playerKingdomId: null,
    botKingdomId: null,
    botPlannedRace: 'orc',
    botAi: {
      statusLabel: 'Planning',
      readinessPhase: 'Scouting Territory',
      readinessScore: 0,
      doctrine: 'Adaptive Hybrid',
      activeStrategy: 'Evaluating Territory',
      chosenReason: 'Scouting mineral veins, rivers, and defensive ridges...',
      decisionTimer: 1.0,
      raidCooldown: botDifficulty === 'Ascendant' ? 1 : botDifficulty === 'Brutal' ? 3 : botDifficulty === 'Hard' ? 5 : 18,
      powerCooldown: botDifficulty === 'Ascendant' ? 1 : botDifficulty === 'Brutal' ? 2 : botDifficulty === 'Hard' ? 4 : 12,
      aggression:
        botDifficulty === 'Ascendant'
          ? 1.5
          : botDifficulty === 'Brutal'
            ? 1.35
            : botDifficulty === 'Hard'
              ? 1.2
              : botDifficulty === 'Easy'
                ? 0.75
                : 1.0,
      observedPlayerPowers: {},
      prepMonths: 0,
      targetReadinessMonths,
      failedPlans: 0,
    },
    seed,
    template,
    name: mode === 'versus_bot' ? `${template} Strategy` : `${template} World`,
    gridSize: GRID_SIZE,
    worldSize,
    year: 1,
    month: 1,
    season: 'Spring',
    dayTime: 0.32,
    simTimeSec: 0,
    simTimeMs: 0,
    tacticalTickCount: 0,
    schedulerState: {tacticalAccumMs: 0, monthAccumMs: 0, stallBacklogMs: 0},
    heights,
    biomes,
    trees,
    crops,
    fires,
    territory,
    setupZone,
    moisture,
    fertility,
    ore,
    starIron,
    pollution,
    kingdoms: {},
    cities: {},
    buildings: [],
    units: [],
    ships: [],
    discoveries,
    market: {
      demandMult: {
        food: 1.0,
        water: 1.0,
        wood: 1.0,
        stone: 1.0,
        ore: 1.0,
        metal: 1.0,
        starIron: 1.0,
      },
      history: [],
    },
    battleReports: [],
    projectiles: [],
    tornadoes: [],
    floods: [],
    meteors: [],
    explosions: [],
    lightnings: [],
    weatherZones: [],
    events: [
      {
        id: 'ev-init',
        year: 1,
        category: 'Nature',
        text:
          mode === 'versus_bot'
            ? `Symmetrical Preparation: Both Gods hold half the realm. Place your Capital on the blue half while the Rival God prepares its own realm!`
            : `An untouched 2280m ${template} world awaits your creation.`,
      },
    ],
    nextId: 10,
    nextTerritoryId: 1,
    rngState: rngObj.state(),
    powerCooldowns: {},
    botPowerCooldowns: {},
    score: 120,
    whisperOriginKingdomId: null,
    matchOutcome: 'ongoing',
  };

  void RESOURCE_BASE_PRICES;

  if (mode === 'versus_bot') {
    if (options?.botRace && options.botRace !== 'auto') {
      state.botPlannedRace = options.botRace;
      state.botAi.doctrine = 'Adaptive Hybrid';
      state.botAi.chosenReason = `Custom Battle assignment: ${RACE_SPECS[options.botRace].label}.`;
    } else {
      const choice = chooseBotRaceAutonomous(state, rng);
      state.botPlannedRace = choice.race;
      state.botAi.doctrine = choice.doctrine;
      state.botAi.chosenReason = choice.reason;
    }
  }

  if (landIndices.length > 0) {
    const wildCount = Math.round(115 * (worldSize / WORLD_SIZE));
    for (let s = 0; s < wildCount; s++) {
      const idx = landIndices[Math.floor(rng() * landIndices.length)];
      const gx = idx % GRID_SIZE;
      const gz = Math.floor(idx / GRID_SIZE);
      const {x, z} = gridToWorld(gx, gz, worldSize);
      const kind: CreatureKind = s < wildCount * 0.64 ? 'sheep' : s < wildCount * 0.85 ? 'wolf' : 'bear';
      state.units.push(createUnitEntity(state, kind, x, z, 'beast', null, null, rng));
    }
  }

  if (mode === 'versus_bot' && !options?.autoStartVersus) {
    const botCapIdx = pickStrategicBotCapitalTile(state, state.botPlannedRace, rng);
    if (botCapIdx >= 0) {
      const bgx = botCapIdx % GRID_SIZE;
      const bgz = Math.floor(botCapIdx / GRID_SIZE);
      const botCity = foundKingdomAtTile(state, bgx, bgz, state.botPlannedRace, rng, {
        faction: 'bot',
        colorOverride: '#dc2626',
        customKingdomName: 'Crimson Overlord (Bot)',
      });
      if (botCity) {
        state.botKingdomId = botCity.kingdomId;
        state.botAi.readinessPhase = 'Establishing Base';
        state.botAi.activeStrategy = `${RACE_SPECS[state.botPlannedRace].label} (${state.botAi.doctrine})`;
      }
    }
  }

  if (mode === 'versus_bot' && options?.autoStartVersus && landIndices.length > 40) {
    const pRace = options?.playerRace ?? 'human';
    const bRace = state.botPlannedRace;
    const pIdx = pickStrategicZoneCapitalTile(state, 1, pRace, rng);
    if (pIdx >= 0) {
      const pCity = foundKingdomAtTile(state, pIdx % GRID_SIZE, Math.floor(pIdx / GRID_SIZE), pRace, rng, {
        faction: 'player',
        colorOverride: '#2563eb',
        customKingdomName: 'Guardian Realm (You)',
      });
      if (pCity) state.playerKingdomId = pCity.kingdomId;
    }

    const bIdx = pickStrategicBotCapitalTile(state, bRace, rng);
    if (bIdx >= 0) {
      const bCity = foundKingdomAtTile(state, bIdx % GRID_SIZE, Math.floor(bIdx / GRID_SIZE), bRace, rng, {
        faction: 'bot',
        colorOverride: '#dc2626',
        customKingdomName: 'Crimson Overlord (Bot)',
      });
      if (bCity) state.botKingdomId = bCity.kingdomId;
    }

    if (state.playerKingdomId && state.botKingdomId) {
      const pk = state.kingdoms[state.playerKingdomId];
      const bk = state.kingdoms[state.botKingdomId];
      pk.relations[bk.id] = 'war';
      bk.relations[pk.id] = 'war';
      state.botAi.readinessPhase = 'Active War';
    }
  } else if (mode === 'sandbox' && startingKingdoms > 0) {
    const races: RaceType[] = ['human', 'elf', 'dwarf', 'orc'];
    const usedSpots: Array<{x: number; z: number}> = [];
    for (let k = 0; k < startingKingdoms && landIndices.length > 20; k++) {
      const race = races[k % races.length];
      let chosenIdx = -1;
      for (let attempt = 0; attempt < 120; attempt++) {
        const cand = landIndices[Math.floor(rng() * landIndices.length)];
        const b = biomes[cand];
        if (b !== BIOME_ENUM.plains && b !== BIOME_ENUM.forest) continue;
        const {x, z} = gridToWorld(cand % GRID_SIZE, Math.floor(cand / GRID_SIZE), worldSize);
        if (usedSpots.every((u) => Math.hypot(u.x - x, u.z - z) > 160)) {
          chosenIdx = cand;
          usedSpots.push({x, z});
          break;
        }
      }
      if (chosenIdx >= 0) {
        foundKingdomAtTile(state, chosenIdx % GRID_SIZE, Math.floor(chosenIdx / GRID_SIZE), race, rng, {
          faction: 'neutral',
        });
      }
    }
  }

  state.rngState = rngObj.state();
  return state;
}

export function pickStrategicZoneCapitalTile(
  state: WorldBoxState,
  zoneId: number,
  race: RaceType,
  rng: () => number,
): number {
  let bestIdx = -1;
  let bestScore = -999999;

  for (let attempt = 0; attempt < 340; attempt++) {
    const gx = 16 + Math.floor(rng() * (GRID_SIZE - 32));
    const gz = 16 + Math.floor(rng() * (GRID_SIZE - 32));
    const idx = gz * GRID_SIZE + gx;
    if (state.mode === 'versus_bot' && state.setupZone[idx] !== zoneId) continue;
    const h = state.heights[idx];
    if (h < 0.35 || h > 4.2) continue;

    let drySpace = 0;
    let waterNear = 0;
    let oreNear = 0;
    let forestNear = 0;
    let fertSum = 0;
    for (let dz = -5; dz <= 5; dz += 2) {
      for (let dx = -5; dx <= 5; dx += 2) {
        const nx = gx + dx;
        const nz = gz + dz;
        if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
        const nIdx = nz * GRID_SIZE + nx;
        const nh = state.heights[nIdx];
        if (nh > 0.15 && nh < 4.8) {
          drySpace++;
          fertSum += state.fertility[nIdx];
        } else if (nh <= 0.15 && nh > -1.5) {
          waterNear++;
        }
        oreNear += state.ore[nIdx];
        if (state.trees[nIdx] > 0 || state.biomes[nIdx] === BIOME_ENUM.forest) forestNear++;
      }
    }
    if (drySpace < 20) continue;

    let borderDistScore = 0;
    const edgeCheck = state.setupZone[gz * GRID_SIZE + Math.max(0, Math.min(GRID_SIZE - 1, gx + (zoneId === 1 ? 14 : -14)))];
    if (edgeCheck === zoneId) borderDistScore = 18;

    const sc =
      drySpace * 1.4 +
      Math.min(12, waterNear * 1.8) +
      fertSum * (race === 'human' ? 2.4 : 1.5) +
      oreNear * (race === 'dwarf' ? 14 : 6.5) +
      forestNear * (race === 'elf' ? 2.8 : 0.7) +
      h * (race === 'dwarf' ? 5.5 : 2.5) +
      borderDistScore;

    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = idx;
    }
  }
  return bestIdx;
}

export function pickStrategicBotCapitalTile(
  state: WorldBoxState,
  race: RaceType,
  rng: () => number,
): number {
  return pickStrategicZoneCapitalTile(state, 2, race, rng);
}

export function foundKingdomAtTile(
  state: WorldBoxState,
  gx: number,
  gz: number,
  race: RaceType,
  rng: () => number,
  opts?: {
    faction?: 'player' | 'bot' | 'neutral';
    colorOverride?: string;
    customKingdomName?: string;
  },
): City | null {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') return null;
  if (!Number.isInteger(gx) || !Number.isInteger(gz) || gx < 0 || gz < 0 ||
      gx >= GRID_SIZE || gz >= GRID_SIZE || !Object.hasOwn(RACE_SPECS, race)) return null;
  const idx = gz * GRID_SIZE + gx;
  if (state.heights[idx] <= 0.05 || state.biomes[idx] === BIOME_ENUM.lava || state.territory[idx] !== 0) return null;

  const ws = state.worldSize || WORLD_SIZE;
  const {x, z} = gridToWorld(gx, gz, ws);
  const kId = `king-${state.nextId++}`;
  const cId = `city-${state.nextId++}`;
  const cfg = RACE_SPECS[race];
  const faction = opts?.faction ?? 'neutral';
  const color =
    opts?.colorOverride ??
    (faction === 'player' ? '#2563eb' : faction === 'bot' ? '#dc2626' : cfg.color);
  const kName =
    opts?.customKingdomName ??
    (faction === 'player' ? `${makeRaceName(race, rng)} (You)` : `${makeRaceName(race, rng)} Kingdom`);
  const cName = makeRaceName(race, rng);

  const personalities: CivPersonality[] = [
    'Expansionist',
    'Defensive',
    'Scientific',
    'Commercial',
    'Ecological',
    'Militaristic',
  ];
  const personality =
    race === 'elf'
      ? 'Ecological'
      : race === 'dwarf'
        ? 'Defensive'
        : race === 'orc'
          ? 'Militaristic'
          : personalities[Math.floor(rng() * personalities.length)];

  const king = createUnitEntity(state, race, x + 2.0, z + 2.0, 'king', kId, cId, rng);
  state.units.push(king);

  // Balanced competitive starting budget: 200 Gold, 35 Essence (finite, strategic)
  const startGold = faction === 'player' || faction === 'bot' ? 200 : 80;
  const startEssence = faction === 'player' || faction === 'bot' ? 35 : 14;

  const kingdom: Kingdom = {
    id: kId,
    name: kName,
    race,
    color,
    faction,
    personality,
    specialization: 'none',
    brain: {
      objective: 'Establish Food, Water & Core Settlement Security',
      priorityTier: 'Infrastructure',
      activePlan: 'Consolidate Capital & Basic Farms',
      planSteps: ['Secure Food Runway', 'Ensure Freshwater Supply', 'Expand Infrastructure'],
      planStepIndex: 0,
      planRemainingMonths: 4,
      planTargetCityId: cId,
      planGoalMetric: 0,
      planLastOutcome: `Founded ${cName}.`,
      chosenReason: `Initial ${personality} charter for ${cName}.`,
      alternativesConsidered: [],
      failedActions: {},
      forecast: {
        foodRunwayMonths: 24,
        waterRunwayMonths: 36,
        goldRunwayMonths: 36,
        housingHeadroom: 13,
        oreRemaining: 0,
        diagnosedCause: 'healthy',
      },
      aiMemories: {
        famineCount: 0,
        droughtCount: 0,
        defeatCount: 0,
        floodCount: 0,
        profitableTrades: 0,
        mineralFindCount: 0,
      },
      lastEvaluatedMonth: 0,
    },
    kingUnitId: king.id,
    capitalCityId: cId,
    techLevel: 1,
    upgrades: [],
    activeResearchId: null,
    researchProgress: 0,
    researchTarget: 0,
    researchQueue: [],
    pausedResearch: {},
    researchProjects: {},
    equippedMetalUnits: 0,
    equippedStarIronUnits: 0,
    gold: startGold,
    essence: startEssence,
    knowledge: 10,
    rareMaterials: 0,
    rareStock: {starIron: 0, dragonScales: 0, xenotechParts: 0, arcaneCrystals: 0},
    netGoldRate: 0,
    netEssenceRate: 0,
    taxRate: 'normal',
    morale: 84,
    warExhaustion: 0,
    stability: 85,
    stance: 'balanced',
    militaryOrder: {
      id: `ord-${state.nextId++}`,
      type: 'none',
      targetX: null,
      targetZ: null,
      status: 'none',
      assignedUnitIds: [],
      issuedMonth: 0,
      blockedCount: 0,
      statusNote: 'No active flag order',
    },
    rallyTargetX: null,
    rallyTargetZ: null,
    holdTargetX: null,
    holdTargetZ: null,
    foundedYear: state.year,
    relations: {},
    memories: [`Founded in ${cName} during ${state.season} of Year ${state.year}.`],
    divineAttitude: {trust: 60, fear: 10, gratitude: 55, ecologicalCare: 50},
    totalKills: 0,
    totalLosses: 0,
    historyPop: [9],
    historyGold: [startGold],
    econBreakdown: {
      taxIncome: 0,
      mineIncome: 0,
      marketIncome: 0,
      tradeIncome: 0,
      armyUpkeep: 0,
      buildingUpkeep: 0,
      researchUpkeep: 0,
    },
    discoveredNodes: [],
    researchDiscountTechs: {},
  };

  for (const other of Object.values(state.kingdoms)) {
    let rel: 'peace' | 'war' | 'friendly' | 'suspicious' | 'allied' = 'peace';
    if (
      state.matchPhase === 'active' &&
      ((faction === 'player' && other.faction === 'bot') ||
        (faction === 'bot' && other.faction === 'player'))
    ) {
      rel = 'war';
    } else if (race === other.race) {
      rel = 'friendly';
    } else if (race === 'orc' || other.race === 'orc') {
      rel = 'suspicious';
    }
    kingdom.relations[other.id] = rel;
    other.relations[kId] = rel;
  }
  state.kingdoms[kId] = kingdom;

  const numericCityIdx = state.nextTerritoryId++;
  const city: City = {
    id: cId,
    numericId: numericCityIdx,
    name: cName,
    kingdomId: kId,
    race,
    color,
    gx,
    gz,
    x,
    z,
    wood: 55,
    stone: 30,
    ore: 0,
    metal: 6,
    food: 82,
    water: 120,
    waterIncome: 0,
    waterExpense: 0,
    gold: 20,
    knowledge: 0,
    population: 9,
    childrenCount: 1,
    housingCap: 22,
    morale: 84,
    health: 92,
    unrest: 5,
    foodIncome: 0,
    foodExpense: 0,
    shortageMonths: 0,
    isCapital: true,
    foundedAtMonth: (state.year - 1) * 12 + state.month,
    foundedYear: state.year,
  };
  state.cities[cId] = city;

  for (let dz = -5; dz <= 5; dz++) {
    for (let dx = -5; dx <= 5; dx++) {
      if (dx * dx + dz * dz > 26) continue;
      const nx = gx + dx;
      const nz = gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const nIdx = nz * GRID_SIZE + nx;
      if (state.heights[nIdx] > -0.2 && state.territory[nIdx] === 0) {
        state.territory[nIdx] = numericCityIdx;
      }
    }
  }

  const placeBuilding = (kind: Building['kind'], ox: number, oz: number): Building | null => {
    const bx = x + ox;
    const bz = z + oz;
    const bg = worldToGrid(bx, bz, ws);
    if (sampleWorldHeight(state, bx, bz) <= 0.10 || state.biomes[bg.gz * GRID_SIZE + bg.gx] === BIOME_ENUM.lava) return null;
    const radius = buildingRadius({kind});
    if (state.buildings.some((building) => building.hp > 0 && Math.hypot(building.x - bx, building.z - bz) <
        Math.max(2.6, radius + buildingRadius(building) + 0.45))) return null;
    state.trees[bg.gz * GRID_SIZE + bg.gx] = 0;
    const building: Building = {
      id: `bld-${state.nextId++}`,
      kind,
      cityId: cId,
      kingdomId: kId,
      race,
      gx: bg.gx,
      gz: bg.gz,
      x: bx,
      y: sampleWorldHeight(state, bx, bz),
      z: bz,
      level: 1,
      hp: 210,
      maxHp: 210,
      fireCooldown: 0,
      supplyLevel: 100,
    };
    state.buildings.push(building);
    return building;
  };

  placeBuilding('campfire', 0, 0);
  if (!placeBuilding('house', -4.5, 2.5)) placeBuilding('house', -6.5, 0);
  if (!placeBuilding('house', 4.5, -2.5)) placeBuilding('house', 6.5, 0);
  const farmSites = [[-5.5,-3.5], [5.5,-5.5], [-5.5,5.5], [6,3.5], [0,8], [-8,0], [8,0], [0,-8]];
  let starterFarms = 0;
  for (const [dx, dz] of farmSites) {
    const farm = placeBuilding('farm', dx, dz);
    if (!farm) continue;
    plantFarmPlots(state, farm.gx, farm.gz);
    if (++starterFarms === 2) break;
  }
  if (faction === 'player' || faction === 'bot') {
    for (const [dx, dz] of [[5.5, 5], [2, 8], [-8, 1], [0, -8]]) {
      if (placeBuilding('tower', dx, dz)) break;
    }
  }

  const roles: UnitRole[] = ['farmer', 'farmer', 'builder', 'miner', 'scholar', 'child', 'heavy', 'archer', 'scout'];
  for (let i = 0; i < roles.length; i++) {
    const ang = (i / roles.length) * Math.PI * 2;
    const ux = x + Math.cos(ang) * 5.0;
    const uz = z + Math.sin(ang) * 5.0;
    state.units.push(createUnitEntity(state, race, ux, uz, roles[i], kId, cId, rng));
  }

  state.events.unshift({
    id: `ev-${state.nextId++}`,
    year: state.year,
    category: 'Kingdom',
    text: `${cName} (${kName}) established!`,
    x,
    z,
  });
  return city;
}

export function createBattlePreviewWorld(): WorldBoxState {
  const state = generateWorldBoxWorld('Pangaea', 88421, -0.15, 1.1, 0, {
    mode: 'versus_bot',
    playerRace: 'human',
    botRace: 'orc',
    botDifficulty: 'Hard',
    autoStartVersus: true,
  });

  const smooth = (value: number) => {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
  };
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = gz * GRID_SIZE + gx;
      const {x, z} = gridToWorld(gx, gz);
      const dist = Math.hypot(x, z);
      if (dist < 140) {
        const ridgeCenter = Math.abs(z + Math.sin(x * 0.028) * 11) - 19;
        const ridgeWalls = smooth(ridgeCenter / 53) * (2.8 + Math.sin(x * 0.044 + z * 0.022) * 0.85);
        const grassland = 1.35 + Math.sin(x * 0.065) * Math.cos(z * 0.11) * 0.41 + ridgeWalls;
        const riverCenter = Math.sin(z * 0.042) * 7;
        const river = (1 - smooth((Math.abs(x - riverCenter) - 5) / 12))
          * smooth((Math.abs(z) - 7.5) / 13);
        const valley = grassland + (-1.55 - grassland) * river;
        const blend = 1 - smooth((dist - 89) / 51);
        const h = state.heights[idx] + (valley - state.heights[idx]) * blend;
        state.heights[idx] = h;
        if (h <= 0) {
          state.biomes[idx] = BIOME_ENUM.shallow_water;
          state.trees[idx] = 0;
        } else if (Math.abs(z) < 26 && Math.abs(x) < 58) {
          state.biomes[idx] = BIOME_ENUM.plains;
          if (Math.abs(x) < 42 && Math.abs(z) < 16) state.trees[idx] = 0;
        } else if (ridgeWalls > 2.2) {
          state.biomes[idx] = ridgeWalls > 4.2 ? BIOME_ENUM.snow : BIOME_ENUM.mountain;
          if (ridgeWalls < 3.4 && (gx + gz) % 3 === 0) state.trees[idx] = 2;
        }
      }
    }
  }

  state.cities = {};
  state.kingdoms = {};
  state.buildings = [];
  state.units = [];
  state.territory.fill(0);
  state.nextTerritoryId = 1;

  const rngObj = createSeededRng(77331);
  const rng = rngObj.next;

  const westGrid = worldToGrid(-38, 0);
  const eastGrid = worldToGrid(38, 0);

  const blueCity = foundKingdomAtTile(state, westGrid.gx, westGrid.gz, 'human', rng, {
    faction: 'player',
    colorOverride: '#2563eb',
    customKingdomName: 'Royal Vanguard',
  });
  const redCity = foundKingdomAtTile(state, eastGrid.gx, eastGrid.gz, 'orc', rng, {
    faction: 'bot',
    colorOverride: '#dc2626',
    customKingdomName: 'Crimson Horde',
  });

  if (blueCity && redCity) {
    state.playerKingdomId = blueCity.kingdomId;
    state.botKingdomId = redCity.kingdomId;
    const bk = state.kingdoms[blueCity.kingdomId];
    const rk = state.kingdoms[redCity.kingdomId];
    bk.relations[rk.id] = 'war';
    rk.relations[bk.id] = 'war';
    bk.stance = 'attack';
    rk.stance = 'attack';
    bk.gold = 9999;
    bk.essence = 999;
    rk.gold = 9999;
    rk.essence = 999;

    const extraBlds: Array<{k: Building['kind']; x: number; z: number; side: 'b' | 'r'}> = [
      {k: 'tower', x: -22, z: -11, side: 'b'},
      {k: 'tower', x: -22, z: 11, side: 'b'},
      {k: 'barracks', x: -30, z: -8, side: 'b'},
      {k: 'tower', x: 22, z: -11, side: 'r'},
      {k: 'tower', x: 22, z: 11, side: 'r'},
      {k: 'barracks', x: 30, z: 8, side: 'r'},
    ];
    for (const eb of extraBlds) {
      if (state.buildings.some((building) => Math.hypot(building.x - eb.x, building.z - eb.z) <
          buildingRadius(building) + buildingRadius({kind: eb.k}) + 0.45)) continue;
      const g = worldToGrid(eb.x, eb.z);
      const isB = eb.side === 'b';
      state.buildings.push({
        id: `bld-${state.nextId++}`,
        kind: eb.k,
        cityId: isB ? blueCity.id : redCity.id,
        kingdomId: isB ? bk.id : rk.id,
        race: isB ? 'human' : 'orc',
        gx: g.gx,
        gz: g.gz,
        x: eb.x,
        y: sampleWorldHeight(state, eb.x, eb.z),
        z: eb.z,
        level: 1,
        hp: 350,
        maxHp: 350,
      });
    }

    for (let i = 0; i < 42; i++) {
      const row = Math.floor(i / 7);
      const col = i % 7;
      const ux = -11 - col * 2.1;
      const uz = (row - 2.5) * 3.1;
      const role: UnitRole = col >= 4 ? 'archer' : col === 0 ? 'heavy' : 'soldier';
      const u = createUnitEntity(state, i % 4 === 0 ? 'elf' : 'human', ux, uz, role, bk.id, blueCity.id, rng);
      u.heading = Math.PI * 0.5;
      u.targetX = 12;
      u.targetZ = uz * 0.6;
      if (i === 0 || i === 14) {
        u.traits.push('Champion', 'Giant');
        u.maxHp *= 2;
        u.hp = u.maxHp;
      }
      state.units.push(u);
    }

    for (let i = 0; i < 42; i++) {
      const row = Math.floor(i / 7);
      const col = i % 7;
      const ux = 11 + col * 2.1;
      const uz = (row - 2.5) * 3.1;
      const role: UnitRole = col >= 4 ? 'archer' : col === 0 ? 'heavy' : 'soldier';
      const u = createUnitEntity(state, i % 5 === 0 ? 'dwarf' : 'orc', ux, uz, role, rk.id, redCity.id, rng);
      u.heading = -Math.PI * 0.5;
      u.targetX = -12;
      u.targetZ = uz * 0.6;
      if (i === 0 || i === 14) {
        u.traits.push('Champion', 'Giant');
        u.maxHp *= 2;
        u.hp = u.maxHp;
      }
      state.units.push(u);
    }

    const blueDragon = createUnitEntity(state, 'dragon', -12, -8, 'beast', bk.id, blueCity.id, rng);
    blueDragon.targetX = 12;
    blueDragon.targetZ = 4;
    state.units.push(blueDragon);

    const redDragon = createUnitEntity(state, 'dragon', 12, 8, 'beast', rk.id, redCity.id, rng);
    redDragon.targetX = -12;
    redDragon.targetZ = -4;
    state.units.push(redDragon);
  }

  state.rngState = rngObj.state();
  return state;
}
