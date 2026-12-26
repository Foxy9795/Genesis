import type {
  BrushDensity,
  BrushOptions,
  BrushSizeKey,
  City,
  Kingdom,
  PowerId,
  WorldBoxState,
} from '../types';
import {POWER_SPECS} from './definitions';
import {BIOME_ENUM, canGrowCrops, GRID_SIZE, WORLD_SIZE, worldToGrid} from './worldBoxGen';
import {isLandConnected} from './pathfinding';

export const BRUSH_SIZE_MULTS: Record<BrushSizeKey, number> = {
  S: 1.35,   // ~5 tiles on every world size
  M: 2.15,   // ~13 tiles (2.6x)
  L: 3.1,    // ~29 tiles (5.8x)
  XL: 4.55,  // ~61 tiles (12.2x)
  XXL: 6.5,  // ~125 tiles (25x regional brush)
};

// Legacy Standard-world constants for UI defaults
export const BRUSH_SIZE_RADII: Record<BrushSizeKey, number> = {
  S: 12.825,
  M: 20.425,
  L: 29.45,
  XL: 43.225,
  XXL: 61.75,
};

export const DENSITY_PROBS: Record<BrushDensity, number> = {
  sparse: 0.25,
  moderate: 0.70,
  dense: 0.96,
};

export const MAX_DISCRETE_QUANTITY = 25;

export function getWorldBrushRadius(state: WorldBoxState, sizeKey: BrushSizeKey): number {
  const ws = state.worldSize || WORLD_SIZE;
  const tileSize = ws / GRID_SIZE;
  const mult = BRUSH_SIZE_MULTS[sizeKey] ?? BRUSH_SIZE_MULTS.M;
  return Number((mult * tileSize).toFixed(3));
}

export interface BrushActionEstimate {
  validInput: boolean;
  normalizedOpts: BrushOptions;
  affectedTiles: number;
  eligibleTiles: number;
  estimatedEntities: number;
  goldCost: number;
  essenceCost: number;
  affordable: boolean;
  validTarget: boolean;
  invalidReason: string | null;
  summary: string;
  rations?: {city: City; food: number; water: number};
}

export function getEffectiveBasePowerCost(
  actorK: Kingdom | null,
  powerId: PowerId,
): {goldCost: number; essenceCost: number} {
  const base = POWER_SPECS[powerId];
  if (!actorK) return {goldCost: base.goldCost, essenceCost: base.essenceCost};
  let gold = base.goldCost;
  let ess = base.essenceCost;
  const sp = actorK.specialization;

  if (sp === 'creator') {
    if (powerId === 'plains' || powerId === 'forest_soil' || powerId === 'plant_trees' || powerId === 'rain_cloud') {
      ess = Math.round(ess * 0.75);
    } else if (powerId === 'bomb' || powerId === 'tsar_bomb' || powerId === 'meteor' || powerId === 'antimatter') {
      ess = Math.round(ess * 1.25);
    }
  } else if (sp === 'guardian') {
    if (powerId === 'blessing' || powerId === 'build_shelter') {
      ess = Math.round(ess * 0.75);
      gold = Math.round(gold * 0.85);
    } else if (powerId === 'bomb' || powerId === 'tsar_bomb' || powerId === 'meteor' || powerId === 'volcano') {
      ess = Math.round(ess * 1.2);
    }
  } else if (sp === 'destroyer') {
    if (powerId === 'bomb' || powerId === 'tsar_bomb' || powerId === 'meteor' || powerId === 'antimatter' || powerId === 'earthquake') {
      ess = Math.round(ess * 0.8);
    } else if (powerId === 'rain_cloud' || powerId === 'blessing' || powerId === 'forest_soil') {
      ess = Math.round(ess * 1.25);
    }
  } else if (sp === 'architect') {
    if (powerId === 'build_tower' || powerId === 'build_academy' || powerId === 'build_workshop' || powerId === 'build_mine') {
      gold = Math.round(gold * 0.85);
    } else if (powerId === 'spawn_dragon' || powerId === 'spawn_wolf' || powerId === 'spawn_bear') {
      ess = Math.round(ess * 1.15);
    }
  } else if (sp === 'elementalist') {
    if (powerId === 'rain_cloud' || powerId === 'snow_cloud' || powerId === 'lightning' || powerId === 'tornado' || powerId === 'volcano') {
      ess = Math.round(ess * 0.75);
    } else if (powerId === 'build_tower' || powerId === 'build_shelter') {
      gold = Math.round(gold * 1.15);
    }
  }
  return {goldCost: gold, essenceCost: ess};
}

export function validateAndNormalizeBrushAction(
  state: WorldBoxState,
  powerId: PowerId,
  wx: number,
  wz: number,
  rawOpts: Partial<BrushOptions>,
): {ok: boolean; reason?: string; opts: BrushOptions} {
  const ws = state.worldSize || WORLD_SIZE;
  const fallbackSize: BrushSizeKey = rawOpts?.sizeKey && Object.hasOwn(BRUSH_SIZE_MULTS, rawOpts.sizeKey) ? rawOpts.sizeKey : 'M';
  const defaultOpts: BrushOptions = {
    sizeKey: fallbackSize,
    radius: getWorldBrushRadius(state, fallbackSize),
    strength: 1.0,
    quantity: 1,
    density: 'moderate',
  };

  if (!rawOpts || typeof rawOpts !== 'object' || Array.isArray(rawOpts)) {
    return {ok: false, reason: 'Invalid brush parameters.', opts: defaultOpts};
  }
  if (!Object.hasOwn(POWER_SPECS, powerId)) {
    return {ok: false, reason: 'Unknown power identifier.', opts: defaultOpts};
  }
  if (!Number.isFinite(wx) || !Number.isFinite(wz) || Math.abs(wx) > ws * 0.5 || Math.abs(wz) > ws * 0.5) {
    return {ok: false, reason: 'Target coordinates are outside world bounds.', opts: defaultOpts};
  }
  if (rawOpts.sizeKey !== undefined && !Object.hasOwn(BRUSH_SIZE_MULTS, rawOpts.sizeKey)) {
    return {ok: false, reason: 'Invalid brush size key.', opts: defaultOpts};
  }
  const radius =
    rawOpts.radius !== undefined
      ? rawOpts.radius
      : getWorldBrushRadius(state, rawOpts.sizeKey ?? 'M');
  if (!Number.isFinite(radius) || radius <= 0 || radius > ws * 0.5) {
    return {ok: false, reason: 'Invalid brush radius.', opts: defaultOpts};
  }
  const strength = rawOpts.strength ?? 1.0;
  if (!Number.isFinite(strength) || strength < 0.1 || strength > 4.0) {
    return {ok: false, reason: 'Invalid brush strength: must be between 0.1 and 4.0.', opts: defaultOpts};
  }
  const density = rawOpts.density ?? 'moderate';
  if (density !== 'sparse' && density !== 'moderate' && density !== 'dense') {
    return {ok: false, reason: 'Invalid forest density.', opts: defaultOpts};
  }
  const quantity = rawOpts.quantity ?? 1;
  if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_DISCRETE_QUANTITY) {
    return {
      ok: false,
      reason: `Unsupported quantity (${quantity}): must be a whole number between 1 and ${MAX_DISCRETE_QUANTITY}.`,
      opts: defaultOpts,
    };
  }

  return {
    ok: true,
    opts: {
      sizeKey: rawOpts.sizeKey ?? fallbackSize,
      radius,
      strength,
      quantity,
      density,
    },
  };
}

/**
 * Single Authoritative Cost, Coverage & Validity Estimator used identically by BOTH UI Previews AND Execution!
 */
export function estimateBrushAction(
  state: WorldBoxState,
  powerId: PowerId,
  wx: number,
  wz: number,
  rawOpts: Partial<BrushOptions>,
  actorFaction: 'player' | 'bot' = 'player',
): BrushActionEstimate {
  const norm = validateAndNormalizeBrushAction(state, powerId, wx, wz, rawOpts);
  const opts = norm.opts;
  if (!norm.ok) {
    return {
      validInput: false,
      normalizedOpts: opts,
      affectedTiles: 0,
      eligibleTiles: 0,
      estimatedEntities: 0,
      goldCost: 0,
      essenceCost: 0,
      affordable: false,
      validTarget: false,
      invalidReason: norm.reason ?? 'Invalid brush parameters.',
      summary: 'Invalid parameters',
    };
  }

  const ws = state.worldSize || WORLD_SIZE;
  const tileSize = ws / GRID_SIZE;
  const spec = POWER_SPECS[powerId];
  const actorKId = actorFaction === 'player' ? state.playerKingdomId : state.botKingdomId;
  const actorK = actorKId ? state.kingdoms[actorKId] : null;
  const unlimited =
    actorFaction === 'player' &&
    state.mode === 'sandbox' &&
    state.sandboxRules.unlimitedResources;

  const base = getEffectiveBasePowerCost(actorK, powerId);
  const {gx: cgx, gz: cgz} = worldToGrid(wx, wz, ws);
  const radius = opts.radius;
  const tileRad = Math.max(1, Math.ceil(radius / tileSize));
  const strength = opts.strength;
  const quantity = opts.quantity;
  const density = opts.density;
  const race = powerId === 'spawn_human' ? 'human' : powerId === 'spawn_elf' ? 'elf'
    : powerId === 'spawn_dwarf' ? 'dwarf' : powerId === 'spawn_orc' ? 'orc' : null;
  const foundingCapital = race !== null && (state.mode === 'versus_bot'
    ? !actorK
    : !Object.values(state.cities).some((city) => city.race === race && Math.hypot(city.x - wx, city.z - wz) < 42));

  let affectedTiles = 0;
  let eligibleTiles = 0;

  for (let dz = -tileRad; dz <= tileRad; dz++) {
    for (let dx = -tileRad; dx <= tileRad; dx++) {
      const gx = cgx + dx;
      const gz = cgz + dz;
      if (gx < 0 || gx >= GRID_SIZE || gz < 0 || gz >= GRID_SIZE) continue;
      const dist = Math.hypot(dx, dz) * tileSize;
      // Strict `< radius` ensures every counted tile has strictly positive weight `falloff > 0`!
      if (dist >= radius) continue;
      if (state.mode === 'versus_bot' && state.matchPhase === 'setup') {
        const zReq = actorFaction === 'player' ? 1 : 2;
        if (state.setupZone[gz * GRID_SIZE + gx] !== zReq) continue;
      }
      affectedTiles++;
      const idx = gz * GRID_SIZE + gx;
      const h = state.heights[idx];
      const b = state.biomes[idx];
      if (powerId === 'forest_soil') {
        if (h > 0.15 && h < 4.8 && b !== BIOME_ENUM.lava && (state.trees[idx] === 0 || b !== BIOME_ENUM.forest || state.crops[idx] > 0)) eligibleTiles++;
      } else if (powerId === 'plant_wheat') {
        if (h > 0.15 && h < 3.6 && canGrowCrops(state, idx) && state.crops[idx] < 0.8) eligibleTiles++;
      } else if (powerId === 'plains' || powerId === 'gravel_soil') {
        if (h > 0.15 && (powerId !== 'gravel_soil' || b !== BIOME_ENUM.lava)) eligibleTiles++;
      } else if (powerId === 'raise_land') {
        if (h < 13) eligibleTiles++;
      } else if (powerId === 'lower_land') {
        if (h > -5) eligibleTiles++;
      } else if (powerId === 'shallow_water') {
        if (h > -4.8) eligibleTiles++;
      } else if (powerId === 'fire') {
        if (h > 0.05 && state.fires[idx] < 0.9) eligibleTiles++;
      } else if (powerId === 'plant_trees') {
        if (h > 0.15 && h < 4.6 && b !== BIOME_ENUM.lava && state.trees[idx] === 0) eligibleTiles++;
      } else {
        eligibleTiles++;
      }
    }
  }

  let goldCost = base.goldCost;
  let essenceCost = base.essenceCost;
  let estimatedEntities = 1;

  if (spec.controlKind === 'terrain_area') {
    const areaFactor = Math.max(1, Math.pow(affectedTiles / 5, 0.58));
    const strFactor = 0.75 + strength * 0.25;
    goldCost = Math.round(base.goldCost * areaFactor * strFactor);
    essenceCost = Math.round(base.essenceCost * areaFactor * strFactor);
    if (eligibleTiles === 0 && powerId !== 'sponge' && powerId !== 'vortex') {
      return {
        validInput: true,
        normalizedOpts: opts,
        affectedTiles,
        eligibleTiles: 0,
        estimatedEntities: 0,
        goldCost: 0,
        essenceCost: 0,
        affordable: true,
        validTarget: false,
        invalidReason: 'No suitable terrain in brush area',
        summary: '0 eligible tiles',
      };
    }
  } else if (spec.controlKind === 'forest_area') {
    const densProb = DENSITY_PROBS[density];
    const estTrees = Math.max(0, Math.round(eligibleTiles * densProb));
    estimatedEntities = estTrees;
    if (estTrees === 0) {
      return {
        validInput: true,
        normalizedOpts: opts,
        affectedTiles,
        eligibleTiles: 0,
        estimatedEntities: 0,
        goldCost: 0,
        essenceCost: 0,
        affordable: true,
        validTarget: false,
        invalidReason: 'No suitable dry land for new trees in brush',
        summary: '0 new trees',
      };
    }
    const densMult = density === 'dense' ? 1.55 : density === 'moderate' ? 1.15 : 0.8;
    const areaFactor = Math.max(1, Math.pow(estTrees / 3, 0.55));
    essenceCost = Math.max(base.essenceCost, Math.round(base.essenceCost * areaFactor * densMult));
  } else if (spec.controlKind === 'discrete_tree') {
    const actualTreeCount = Math.min(quantity, eligibleTiles);
    if (actualTreeCount === 0) {
      return {
        validInput: true,
        normalizedOpts: opts,
        affectedTiles,
        eligibleTiles: 0,
        estimatedEntities: 0,
        goldCost: 0,
        essenceCost: 0,
        affordable: true,
        validTarget: false,
        invalidReason: 'No suitable empty dry tiles inside brush for trees',
        summary: '0 eligible tree tiles',
      };
    }
    estimatedEntities = actualTreeCount;
    essenceCost = base.essenceCost * actualTreeCount;
  } else if (spec.controlKind === 'discrete_spawn') {
    const isApex = powerId === 'spawn_dragon' || powerId === 'spawn_ufo' || powerId === 'spawn_champion';
    const qty = foundingCapital ? 1 : isApex ? Math.min(3, quantity) : quantity;
    estimatedEntities = qty;
    goldCost = base.goldCost * qty;
    essenceCost = base.essenceCost * qty;
  } else if (spec.controlKind === 'disaster_area' || spec.controlKind === 'weather_area') {
    const sizeMult =
      opts.sizeKey === 'XXL'
        ? 1.95
        : opts.sizeKey === 'XL'
          ? 1.55
          : opts.sizeKey === 'L'
            ? 1.28
            : opts.sizeKey === 'M'
              ? 1.1
              : 1.0;
    const strMult = 0.75 + strength * 0.25;
    essenceCost = Math.round(base.essenceCost * sizeMult * strMult);
  }

  if (unlimited || (foundingCapital && !actorK)) {
    goldCost = 0;
    essenceCost = 0;
  }

  let affordable = true;
  let invalidReason: string | null = null;
  let rations: BrushActionEstimate['rations'];
  const combatDeployment = (race !== null && !foundingCapital) || powerId === 'spawn_heavy' || powerId === 'spawn_scout' || powerId === 'spawn_champion';
  if (state.mode === 'versus_bot' && actorK && combatDeployment) {
    const depot = Object.values(state.cities).filter((city) => city.kingdomId === actorK.id &&
      Math.hypot(city.x - wx, city.z - wz) < 65 && isLandConnected(state, city.x, city.z, wx, wz))
      .sort((a, b) => Math.hypot(a.x - wx, a.z - wz) - Math.hypot(b.x - wx, b.z - wz))[0];
    const orcs = (race ?? actorK.race) === 'orc';
    const food = estimatedEntities * (orcs ? 6 : 4);
    const water = estimatedEntities * (orcs ? 4 : 3);
    if (!depot || depot.siege?.blockaded) {
      affordable = false;
      invalidReason = 'Recruit within reach of an unbesieged friendly settlement.';
    } else {
      rations = {city: depot, food, water};
      if (depot.food < food || depot.water < water) {
        affordable = false;
        invalidReason = `${depot.name} needs ${food} food and ${water} water to recruit.`;
      }
    }
  }
  if (!unlimited && !actorK && (goldCost > 0 || essenceCost > 0)) {
    affordable = false;
    invalidReason = 'Found a capital to fund this action.';
  } else if (!unlimited && actorK) {
    if (goldCost > 0 && actorK.gold < goldCost) {
      affordable = false;
      invalidReason = `Need ${goldCost}g (have ${Math.floor(actorK.gold)}g)`;
    } else if (essenceCost > 0 && actorK.essence < essenceCost) {
      affordable = false;
      invalidReason = `Need ${essenceCost}e (have ${Math.floor(actorK.essence)}e)`;
    }
  }

  const summary =
    spec.controlKind === 'forest_area'
      ? `~${estimatedEntities} trees across ${eligibleTiles} eligible tiles (${density})`
      : spec.controlKind === 'discrete_tree'
        ? `${estimatedEntities} tree(s) in ${opts.sizeKey} brush`
        : spec.controlKind === 'discrete_spawn'
          ? (foundingCapital ? 'Found a capital' : `${estimatedEntities} unit(s)${rations ? ` · ${rations.food} food · ${rations.water} water` : ''}`)
          : spec.controlKind === 'terrain_area'
            ? `${eligibleTiles} changed tiles (${strength}x str)`
            : `${opts.sizeKey} (${affectedTiles} tiles)`;

  return {
    validInput: true,
    normalizedOpts: opts,
    affectedTiles,
    eligibleTiles,
    estimatedEntities,
    goldCost,
    essenceCost,
    affordable,
    validTarget: true,
    invalidReason,
    summary,
    rations,
  };
}
