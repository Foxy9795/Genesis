import {assignWorkRoute, canReachWorkPoint, countNearbyOre, reserveFarmVacancy, isWorkableFarm, planCityWork, type Workplace, workplaceEntrances} from './workplaces';
export {isWorkableFarm} from './workplaces';
import {blockingBuilding, buildingRadius, indexBuildingFootprints} from './buildingFootprints';
import {routeAroundBuildings} from './streetNavigation';
import {createKingdomVisibility, createPlayerVisibility} from './visibility';
import {isNavalWater, launchNavalExpedition, planNavalLanding, planNavalPatrol} from './navalCampaign';
import {assessAssault, assessRivalHome, chooseVisibleStrike, estimateCampaignStrength, planScoutDestination, rivalPressure} from './rivalStrategy';
import type {
  BattleCommandSummary,
  BattleReport,
  BotDifficulty,
  BotDoctrine,
  BrushOptions,
  BrushSizeKey,
  Building,
  BuildingKind,
  BuildingOperationalReport,
  City,
  CivAlert,
  CivStatusLabel,
  CreatureKind,
  DiplomaticRelation,
  DivineSpecialization,
  EnemyGroupCluster,
  EnemyIntelReport,
  Kingdom,
  MilitaryOrderType,
  PowerId,
  RaceType,
  StrategicCommand,
  TaxRate,
  TechId,
  TradableResource,
  Unit,
  WorldBoxState,
  WorldEvent,
} from '../types';
import {type CivActionBridge, harvestNaturalForageAndFish, runAllCivilizationControllers} from './civAi';
import {
  BUILDING_SPECS,
  COMMAND_SPECS,
  DIVINE_SPECIALIZATIONS,
  POWER_SPECS,
  RACE_SPECS,
  RESOURCE_BASE_PRICES,
  TECH_REGISTRY,
} from './definitions';
import {createSeededRng} from './noise';
import {
  findLocalBypassWaypoint,
  findNavPath,
  invalidateNavCache,
  navigationRevision,
  isLandConnected,
  isPointWalkable,
  isSegmentWalkable,
} from './pathfinding';
import {applyFloodZone, FLOOD_BLOCK_DEPTH, floodDepth, floodDepthAt, planFlood} from './flooding';
import {getCityFoodCapacity, getCityWaterCapacity, runSupplyRoutes} from './supplyRoutes';
import {advanceCitySiege, chooseBorderDiplomacy, findThreatenedCity, hasSuppliedArmy, isSiegeTroop, isWildThreat, OCCUPATION_RADIUS, selectAssaultTarget} from './campaign';
import {campaignBreachTarget, crownDiplomacy, evaluateCampaignOutcome, stepCampaignMonth} from './storyCampaign';
import {accordPartners} from './campaignSecondAct';
import {
  estimateBrushAction,
  getEffectiveBasePowerCost,
  getWorldBrushRadius,
  DENSITY_PROBS,
} from './pricing';
import {
  hydrateSavedWorld,
  loadSavedBranchSlots,
  loadWorldBoxSnapshot,
  saveWorldBoxSnapshot,
  saveWorldBoxSnapshotAsync,
} from './storage';
import {
  BIOME_ENUM,
  classifyTileBiome,
  canGrowCrops,
  plantFarmPlots,
  computeUnitFoodNeed,
  createUnitEntity,
  foundKingdomAtTile,
  GRID_SIZE,
  gridToWorld,
  makeRaceName,
  sampleWorldHeight,
  isSolidDrySite,
  WORLD_SIZE,
  worldToGrid,
} from './worldBoxGen';

export const TACTICAL_STEP_MS = 50; // Fixed integer 50ms step (20 Hz deterministic clock)
export const TACTICAL_DT = TACTICAL_STEP_MS / 1000; // 0.05s
export const COLONY_GOLD_COST = 100;

export interface StepResult {
  terrainDirty: boolean;
  heightsDirty?: boolean;
  floraDirty?: boolean;
  entitiesChanged: boolean;
  soundCue: null | 'explosion' | 'lightning' | 'sword' | 'laser' | 'power' | 'rain' | 'coin' | 'mining' | 'arrow';
  toast: string | null;
}

export const POWER_COSTS: Partial<Record<PowerId, {gold?: number; essence?: number; cooldown?: number}>> =
  Object.fromEntries(
    Object.values(POWER_SPECS).map((p) => [p.id, {gold: p.goldCost, essence: p.essenceCost, cooldown: 0}]),
  );

function syncRareTotal(k: Kingdom): void {
  k.rareMaterials =
    (k.rareStock.starIron || 0) +
    (k.rareStock.dragonScales || 0) +
    (k.rareStock.xenotechParts || 0) +
    (k.rareStock.arcaneCrystals || 0);
}

function addWorldEvent(
  state: WorldBoxState,
  category: WorldEvent['category'],
  text: string,
  extra?: {cause?: string; consequences?: string[]; x?: number; z?: number},
): void {
  state.events.unshift({
    id: `ev-${state.nextId++}`,
    year: Math.floor(state.year),
    category,
    text,
    cause: extra?.cause,
    consequences: extra?.consequences,
    x: extra?.x,
    z: extra?.z,
  });
  if (state.events.length > 180) state.events.length = 180;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * Math.min(1, t);
}

function pairHash01(idA: string, idB: string, tickSeed: number): number {
  const s = `${idA}:${idB}:${tickSeed}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function isSentientCitizen(u: Unit): boolean {
  return u.kind === 'human' || u.kind === 'elf' || u.kind === 'dwarf' || u.kind === 'orc';
}

export function isMilitaryUnit(u: Pick<Unit, 'role' | 'kind'>): boolean {
  return (
    u.role === 'soldier' ||
    u.role === 'heavy' ||
    u.role === 'archer' ||
    u.role === 'king' ||
    u.kind === 'dragon' ||
    u.kind === 'ufo'
  );
}

export function syncCityDemographics(state: WorldBoxState): void {
  const counts = new Map<string, {pop: number; children: number}>();
  for (const u of state.units) {
    if (u.hp <= 0 || !u.cityId || !isSentientCitizen(u)) continue;
    let entry = counts.get(u.cityId);
    if (!entry) {
      entry = {pop: 0, children: 0};
      counts.set(u.cityId, entry);
    }
    entry.pop += 1;
    if (u.role === 'child') entry.children += 1;
  }
  for (const city of Object.values(state.cities)) {
    const c = counts.get(city.id);
    city.population = c ? c.pop : 0;
    city.childrenCount = c ? c.children : 0;
  }
}

export function findNearestDryLand(
  state: WorldBoxState,
  wx: number,
  wz: number,
  maxRadius = 56,
): {x: number; z: number} | null {
  const ws = state.worldSize || WORLD_SIZE;
  const tileSize = ws / GRID_SIZE;
  const {gx: cgx, gz: cgz} = worldToGrid(wx, wz, ws);
  const maxTiles = Math.ceil(maxRadius / tileSize);
  let nearest: {x: number; z: number; range: number} | undefined;
  for (let r = 1; r <= maxTiles; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const gx = cgx + dx;
        const gz = cgz + dz;
        if (gx < 1 || gx >= GRID_SIZE - 1 || gz < 1 || gz >= GRID_SIZE - 1) continue;
        if (state.heights[gz * GRID_SIZE + gx] > 0.22 && floodDepth(state, gz * GRID_SIZE + gx) < 0.2) {
          const p = gridToWorld(gx, gz, ws);
          if (!isPointWalkable(state, p.x, p.z)) continue;
          const range = Math.hypot(p.x - wx, p.z - wz);
          if (!nearest || range < nearest.range) nearest = {...p, range};

        }
      }
    }
    if (nearest && nearest.range <= (r + 0.5) * tileSize) return {x: nearest.x, z: nearest.z};
  }
  return nearest ? {x: nearest.x, z: nearest.z} : null;
}

export {isSolidDrySite} from './worldBoxGen';

function consumeNearbyMinerals(
  state: WorldBoxState,
  gx: number,
  gz: number,
  amount: number,
  radiusTiles = 3,
): {oreTaken: number; starIronTaken: number} {
  let oreTaken = 0;
  let starIronTaken = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles && oreTaken + starIronTaken < amount; dz++) {
    for (let dx = -radiusTiles; dx <= radiusTiles && oreTaken + starIronTaken < amount; dx++) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      if (state.starIron[idx] > 0.001) {
        const takeSI = Math.min(state.starIron[idx], amount - (oreTaken + starIronTaken));
        state.starIron[idx] = Math.max(0, state.starIron[idx] - takeSI);
        starIronTaken += takeSI;
      }
      if (oreTaken + starIronTaken < amount && state.ore[idx] > 0.001) {
        const takeO = Math.min(state.ore[idx], amount - (oreTaken + starIronTaken));
        state.ore[idx] = Math.max(0, state.ore[idx] - takeO);
        oreTaken += takeO;
      }
    }
  }
  return {oreTaken, starIronTaken};
}

function countForestCoverAroundCity(state: WorldBoxState, city: City, radiusTiles = 7): number {
  let treeCount = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles; dz++) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx++) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      if (state.trees[idx] > 0 || state.biomes[idx] === BIOME_ENUM.forest) treeCount++;
    }
  }
  return Math.min(1, treeCount / 28);
}

function countWaterNearCity(state: WorldBoxState, city: City, radiusTiles = 9): number {
  let wCount = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles; dz += 2) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx += 2) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      if (state.heights[nz * GRID_SIZE + nx] <= 0.0) wCount++;
    }
  }
  return Math.min(1, wCount / 16);
}

function measureLocalMoistureAroundCity(state: WorldBoxState, city: City, radiusTiles = 5): number {
  let sum = 0;
  let n = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles; dz += 2) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx += 2) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      if (state.heights[idx] > 0) {
        sum += state.moisture[idx];
        n++;
      }
    }
  }
  return n > 0 ? sum / n : 0.45;
}

export function getCityCisternContribution(state: WorldBoxState, city: City, moisture = measureLocalMoistureAroundCity(state, city, 5)): number {
  const irrigated = state.kingdoms[city.kingdomId]?.upgrades.includes('irrigation') ?? false;
  return (4 + moisture * 2) * (irrigated ? 1.85 : 1) * (city.siege?.blockaded ? 0.72 : 1);
}

/**
 * Authoritative World State Commit & Invariant Sanitizer:
 * Guarantees that after EVERY step, disaster, or power application:
 * - Zero dead/negative-HP units or buildings remain in state.
 * - All coordinates & resource stocks are finite and non-negative.
 * - City demographics & rare resource totals are 100% reconciled.
 */
export function commitWorldState(state: WorldBoxState): boolean {
  let changed = false;

  const prevUnits = state.units.length;
  state.units = state.units.filter(
    (u) =>
      Number.isFinite(u.x) &&
      Number.isFinite(u.y) &&
      Number.isFinite(u.z) &&
      Number.isFinite(u.hp) &&
      Number.isFinite(u.maxHp) &&
      u.maxHp >= 1 &&
      u.hp > 0,
  );
  if (state.units.length !== prevUnits) changed = true;

  const prevBlds = state.buildings.length;
  state.buildings = state.buildings.filter(
    (b) => Number.isFinite(b.x) && Number.isFinite(b.z) && Number.isFinite(b.hp) && b.hp > 0,
  );
  if (state.buildings.length !== prevBlds) changed = true;

  if (cleanupOrphanedCitiesAndKingdoms(state)) changed = true;

  for (const city of Object.values(state.cities)) {
    city.food = Number.isFinite(city.food) ? Math.max(0, city.food) : 0;
    city.water = Number.isFinite(city.water) ? Math.max(0, city.water) : 0;
    city.wood = Number.isFinite(city.wood) ? Math.max(0, city.wood) : 0;
    city.stone = Number.isFinite(city.stone) ? Math.max(0, city.stone) : 0;
    city.ore = Number.isFinite(city.ore) ? Math.max(0, city.ore) : 0;
    city.metal = Number.isFinite(city.metal) ? Math.max(0, city.metal) : 0;
    city.knowledge = Number.isFinite(city.knowledge) ? Math.max(0, city.knowledge) : 0;
    city.health = Number.isFinite(city.health) ? Math.max(0, Math.min(100, city.health)) : 80;
    city.unrest = Number.isFinite(city.unrest) ? Math.max(0, Math.min(100, city.unrest)) : 0;
  }

  for (const k of Object.values(state.kingdoms)) {
    k.gold = Number.isFinite(k.gold) ? Math.max(0, k.gold) : 0;
    k.essence = Number.isFinite(k.essence) ? Math.max(0, k.essence) : 0;
    k.knowledge = Number.isFinite(k.knowledge) ? Math.max(0, k.knowledge) : 0;
    k.rareStock.starIron = Number.isFinite(k.rareStock.starIron) ? Math.max(0, k.rareStock.starIron) : 0;
    k.rareStock.dragonScales = Number.isFinite(k.rareStock.dragonScales) ? Math.max(0, k.rareStock.dragonScales) : 0;
    k.rareStock.xenotechParts = Number.isFinite(k.rareStock.xenotechParts) ? Math.max(0, k.rareStock.xenotechParts) : 0;
    k.rareStock.arcaneCrystals = Number.isFinite(k.rareStock.arcaneCrystals) ? Math.max(0, k.rareStock.arcaneCrystals) : 0;
    syncRareTotal(k);
  }

  for (const kingdom of Object.values(state.kingdoms)) {
    const order = kingdom.militaryOrder;
    if (!order || order.type === 'none') continue;
    const units = state.units.filter((unit) => unit.kingdomId === kingdom.id && isMilitaryUnit(unit));
    if (units.length === order.assignedUnitIds.length &&
        units.every((unit, i) => unit.id === order.assignedUnitIds[i])) continue;
    if (order.type === 'hold' || order.type === 'rally') assignFlagFormation(state, kingdom, units);
    else order.assignedUnitIds = units.map((unit) => unit.id);
  }

  syncCityDemographics(state);
  if (!Number.isInteger(state.nextId) || state.nextId < 1) state.nextId = 1000;
  if (!Number.isInteger(state.nextTerritoryId) || state.nextTerritoryId < 1) {
    state.nextTerritoryId = Math.max(1, Object.keys(state.cities).length + 2);
  }
  if (evaluateMatchOutcome(state)) changed = true;
  return changed;
}

/**
 * Authoritative Conquest / Competitive Match Outcome Evaluator.
 * Called on EVERY step, tactical tick, and divine power so victory/defeat/draw NEVER lags or misses!
 * - Zero living population AND zero military (even if abandoned buildings remain!) = Collapse!
 */
function findRecoveryColonySite(state: WorldBoxState, units: Unit[], enemyCities: City[]): Unit | undefined {
  return units.find((unit) => {
    if (unit.hp <= 0 || !isMilitaryUnit(unit) || !isSentientCitizen(unit)) return false;
    const grid = worldToGrid(unit.x, unit.z, state.worldSize);
    return state.territory[grid.gz * GRID_SIZE + grid.gx] === 0 &&
      isSolidDrySite(state, unit.x, unit.z, 0.2) &&
      enemyCities.every((city) => Math.hypot(city.x - unit.x, city.z - unit.z) >= 72);
  });
}

export function evaluateMatchOutcome(state: WorldBoxState): boolean {
  if (state.campaign) return evaluateCampaignOutcome(state);
  if (
    state.mode !== 'versus_bot' ||
    state.matchPhase !== 'active' ||
    state.matchOutcome !== 'ongoing' ||
    !state.playerKingdomId ||
    !state.botKingdomId
  ) {
    return false;
  }

  const ws = state.worldSize || WORLD_SIZE;
  const pCities = Object.values(state.cities).filter((c) => c.kingdomId === state.playerKingdomId);
  const bCities = Object.values(state.cities).filter((c) => c.kingdomId === state.botKingdomId);
  const pK = state.kingdoms[state.playerKingdomId];
  const bK = state.kingdoms[state.botKingdomId];

  const pUnits = state.units.filter((u) => u.kingdomId === state.playerKingdomId && u.hp > 0);
  const bUnits = state.units.filter((u) => u.kingdomId === state.botKingdomId && u.hp > 0);
  const pMilitary = pUnits.filter(isMilitaryUnit);
  const bMilitary = bUnits.filter(isMilitaryUnit);
  const pSentients = pUnits.filter(isSentientCitizen).length;
  const bSentients = bUnits.filter(isSentientCitizen).length;

  const afloat = (id: string) => state.ships.some((ship) => ship.kingdomId === id && ship.mission && ship.passengers > 0);
  const pAfloat = afloat(state.playerKingdomId);
  const bAfloat = afloat(state.botKingdomId);
  const pCollapsed = (pCities.length === 0 || pSentients === 0) && pMilitary.length === 0 && !pAfloat;
  const bCollapsed = (bCities.length === 0 || bSentients === 0) && bMilitary.length === 0 && !bAfloat;

  if (pCollapsed && bCollapsed) {
    state.matchOutcome = 'draw';
    state.outcomeReason = 'Mutual Destruction: Both civilizations lost all living citizens and fighting forces.';
    addWorldEvent(state, 'War', state.outcomeReason);
    return true;
  }
  if (pCollapsed) {
    state.matchOutcome = 'defeat';
    state.outcomeReason = 'Dominion Collapse: All your living citizens and fighting forces have fallen.';
    addWorldEvent(state, 'War', state.outcomeReason);
    return true;
  }
  if (bCollapsed) {
    state.matchOutcome = 'victory';
    state.outcomeReason =
      bCities.length > 0
        ? 'Total Victory: All Rival God citizens and armies were vanquished!'
        : 'Total Victory: All Rival God cities and armies were defeated!';
    state.score += 2000;
    addWorldEvent(state, 'Kingdom', state.outcomeReason);
    return true;
  }

  const canRecover = (kingdom: Kingdom | undefined, units: Unit[], enemies: City[]) =>
    Boolean(kingdom && kingdom.gold >= COLONY_GOLD_COST &&
      findRecoveryColonySite(state, units, enemies));
  const shouldSurrender = (own: Unit[], enemy: Unit[]) =>
    (own.length <= 3 && enemy.length >= own.length * 2) ||
    (own.length <= 5 && enemy.length >= own.length * 4);
  const playerSurrender = !pAfloat && pCities.length === 0 && shouldSurrender(pMilitary, bMilitary) &&
    !canRecover(pK, pMilitary, bCities);
  const rivalSurrender = !bAfloat && bCities.length === 0 && shouldSurrender(bMilitary, pMilitary) &&
    !canRecover(bK, bMilitary, pCities);
  if (playerSurrender || rivalSurrender) {
    state.matchOutcome = playerSurrender ? 'defeat' : 'victory';
    state.outcomeReason = `${playerSurrender ? 'Your' : 'The rival'} surviving army was outnumbered and lacked a viable settlement or way to rebuild.`;
    if (rivalSurrender) state.score += 2000;
    addWorldEvent(state, 'War', state.outcomeReason);
    return true;
  }

  if (pK && bK) {
    if (state.victoryCondition === 'technological') {
      const pMet = pK.upgrades.length >= 7;
      const bMet = bK.upgrades.length >= 7;
      if (pMet && bMet) {
        if (pK.upgrades.length === bK.upgrades.length && Math.abs(pK.knowledge - bK.knowledge) < 1) {
          state.matchOutcome = 'draw';
          state.outcomeReason = 'Simultaneous Technological Parity: Both civilizations mastered 7 technologies together.';
        } else if (pK.upgrades.length > bK.upgrades.length || (pK.upgrades.length === bK.upgrades.length && pK.knowledge > bK.knowledge)) {
          state.matchOutcome = 'victory';
          state.outcomeReason = `Technological Tie-Break Victory: ${pK.name} led with ${pK.upgrades.length} techs & ${Math.floor(pK.knowledge)}K.`;
          state.score += 1800;
        } else {
          state.matchOutcome = 'defeat';
          state.outcomeReason = `Technological Tie-Break Defeat: ${bK.name} led in research mastery.`;
        }
        return true;
      }
      if (pMet) {
        state.matchOutcome = 'victory';
        state.outcomeReason = `Technological Hegemony: ${pK.name} mastered 7 advanced technologies!`;
        state.score += 1800;
        return true;
      }
      if (bMet) {
        state.matchOutcome = 'defeat';
        state.outcomeReason = `Technological Defeat: ${bK.name} mastered 7 technologies first.`;
        return true;
      }
    } else if (state.victoryCondition === 'economic') {
      const pMet = pK.gold >= 1600;
      const bMet = bK.gold >= 1600;
      if (pMet && bMet) {
        if (Math.abs(pK.gold - bK.gold) < 1) {
          state.matchOutcome = 'draw';
          state.outcomeReason = 'Simultaneous Economic Parity: Both treasuries reached 1,600 Gold in exact lockstep.';
        } else if (pK.gold > bK.gold) {
          state.matchOutcome = 'victory';
          state.outcomeReason = `Economic Tie-Break Victory: ${pK.name} held ${Math.floor(pK.gold)}g vs ${Math.floor(bK.gold)}g.`;
          state.score += 1600;
        } else {
          state.matchOutcome = 'defeat';
          state.outcomeReason = `Economic Tie-Break Defeat: ${bK.name} held ${Math.floor(bK.gold)}g vs ${Math.floor(pK.gold)}g.`;
        }
        return true;
      }
      if (pMet) {
        state.matchOutcome = 'victory';
        state.outcomeReason = `Economic Dominance: ${pK.name} amassed 1,600 Gold in competitive trade & industry!`;
        state.score += 1600;
        return true;
      }
      if (bMet) {
        state.matchOutcome = 'defeat';
        state.outcomeReason = `Economic Defeat: ${bK.name} reached 1,600 Gold first.`;
        return true;
      }
    } else if (state.victoryCondition === 'territory') {
      const pTerr = new Set(pCities.map((c) => c.numericId));
      const bTerr = new Set(bCities.map((c) => c.numericId));
      let pTiles = 0;
      let bTiles = 0;
      let landTotal = 0;
      for (let i = 0; i < state.territory.length; i++) {
        if (state.heights[i] > 0.1) {
          landTotal++;
          if (pTerr.has(state.territory[i])) pTiles++;
          else if (bTerr.has(state.territory[i])) bTiles++;
        }
      }
      const pMet = landTotal > 0 && pTiles / landTotal >= 0.48;
      const bMet = landTotal > 0 && bTiles / landTotal >= 0.48;
      if (pMet && bMet) {
        if (pTiles === bTiles) {
          state.matchOutcome = 'draw';
          state.outcomeReason = 'Simultaneous Territorial Parity: Both dominions controlled equal land share.';
        } else if (pTiles > bTiles) {
          state.matchOutcome = 'victory';
          state.outcomeReason = `Territorial Tie-Break Victory: ${pK.name} controlled ${pTiles} vs ${bTiles} tiles.`;
          state.score += 1800;
        } else {
          state.matchOutcome = 'defeat';
          state.outcomeReason = `Territorial Tie-Break Defeat: ${bK.name} controlled ${bTiles} vs ${pTiles} tiles.`;
        }
        return true;
      }
      if (pMet) {
        state.matchOutcome = 'victory';
        state.outcomeReason = `Territorial Hegemony: ${pK.name} claimed over 48% of habitable land!`;
        state.score += 1800;
        return true;
      }
      if (bMet) {
        state.matchOutcome = 'defeat';
        state.outcomeReason = `Territorial Defeat: ${bK.name} claimed 48% of habitable land.`;
        return true;
      }
    }
  }

  return false;
}

function cleanupOrphanedCitiesAndKingdoms(state: WorldBoxState): boolean {
  let territoryCleared = false;
  const cities = Object.values(state.cities);
  const citiesWithBuildings = new Set<string>();
  const citiesWithLivingResidents = new Set<string>();
  state.buildings = state.buildings.filter((b) => {
    if (b.hp <= 0) return false;
    if (b.kind !== 'dock') {
      const h = sampleWorldHeight(state, b.x, b.z);
      if (h <= 0.02) return false;
      b.y = h;
    }
    citiesWithBuildings.add(b.cityId);
    return true;
  });

  if (cities.some((city) => !citiesWithBuildings.has(city.id))) {
    for (const unit of state.units) {
      if (!unit.cityId || citiesWithBuildings.has(unit.cityId) || citiesWithLivingResidents.has(unit.cityId) ||
          !isSentientCitizen(unit) || unit.hp <= 0 || sampleWorldHeight(state, unit.x, unit.z) <= 0) continue;
      citiesWithLivingResidents.add(unit.cityId);
    }
  }

  for (const city of cities) {
    const cityCenterH = sampleWorldHeight(state, city.x, city.z);
    const hasBlds = citiesWithBuildings.has(city.id);
    const dryUnits = citiesWithLivingResidents.has(city.id);

    if (cityCenterH <= 0.02 || (!hasBlds && !dryUnits)) {
      for (let ti = 0; ti < state.territory.length; ti++) {
        if (state.territory[ti] === city.numericId) {
          state.territory[ti] = 0;
          territoryCleared = true;
        }
      }
      state.buildings = state.buildings.filter((b) => b.cityId !== city.id);
      for (const u of state.units) {
        if (u.cityId === city.id) u.cityId = null;
      }
      delete state.cities[city.id];
      addWorldEvent(
        state,
        'Kingdom',
        cityCenterH <= 0.02 ? `${city.name} sank beneath the sea!` : `${city.name} fell into ruin.`,
        {x: city.x, z: city.z},
      );
    }
  }

  state.ships = state.ships.filter((sh) =>
    Boolean(sh.mission && sh.passengers > 0 && state.kingdoms[sh.kingdomId]) ||
      Object.values(state.cities).some((c) => c.kingdomId === sh.kingdomId),
  );

  for (const k of Object.values(state.kingdoms)) {
    if (k.capitalCityId && !state.cities[k.capitalCityId]) {
      const nextCity = Object.values(state.cities).find((c) => c.kingdomId === k.id);
      k.capitalCityId = nextCity ? nextCity.id : null;
      if (nextCity) nextCity.isCapital = true;
    }
  }

  if (state.mode === 'sandbox' && state.playerKingdomId) {
    const hasCities = Object.values(state.cities).some((c) => c.kingdomId === state.playerKingdomId);
    const hasUnits = state.units.some((u) => u.kingdomId === state.playerKingdomId && isSentientCitizen(u) && u.hp > 0);
    if (!hasCities && !hasUnits) {
      state.playerKingdomId = null;
    }
  }
  return territoryCleared;
}

function canCollectBounty(attacker: Kingdom, victim: Unit): boolean {
  if (victim.kingdomId) return attacker.relations[victim.kingdomId] === 'war' && attacker.id !== victim.kingdomId;
  return victim.kind === 'wolf' || victim.kind === 'bear' || victim.kind === 'skeleton' ||
    victim.kind === 'dragon' || victim.kind === 'ufo';
}

export function triggerExplosion(
  state: WorldBoxState,
  wx: number,
  wz: number,
  baseRadius: number,
  baseDepth: number,
  color: string,
  isMega = false,
  attackerKingdomId?: string | null,
  leaveMeteorStarIron = false,
  noSalvage = false,
  strengthMult = 1.0,
  deferCommit = false,
): void {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') return;
  if (![wx, wz, baseRadius, baseDepth, strengthMult].every(Number.isFinite) || baseRadius <= 0 || baseDepth <= 0) return;
  const ws = state.worldSize || WORLD_SIZE;
  if (Math.abs(wx) > ws * 0.5 || Math.abs(wz) > ws * 0.5) return;
  const tileSize = ws / GRID_SIZE;
  const intensity = Math.max(0.25, Math.min(2.5, (state.sandboxRules?.disasterIntensity ?? 1.0) * strengthMult));
  const specMult =
    attackerKingdomId && state.kingdoms[attackerKingdomId]?.specialization === 'destroyer' ? 1.15 : 1.0;
  const radius = baseRadius * (0.55 + 0.45 * intensity) * specMult;
  const depth = baseDepth * (0.55 + 0.45 * intensity);

  const wy = Math.max(0, sampleWorldHeight(state, wx, wz));
  state.explosions.push({
    id: `exp-${state.nextId++}`,
    x: wx,
    y: wy,
    z: wz,
    radius,
    age: 0,
    maxAge: isMega ? 1.8 : 0.9,
    color,
    isMega,
  });

  const {gx: cgx, gz: cgz} = worldToGrid(wx, wz, ws);
  const tileRad = Math.min(GRID_SIZE, Math.ceil(radius / tileSize));

  for (let dz = -tileRad; dz <= tileRad; dz++) {
    for (let dx = -tileRad; dx <= tileRad; dx++) {
      const gx = cgx + dx;
      const gz = cgz + dz;
      if (gx < 0 || gx >= GRID_SIZE || gz < 0 || gz >= GRID_SIZE) continue;
      const dist = Math.hypot(dx, dz) * tileSize;
      if (dist >= radius) continue;
      const falloff = 1 - dist / radius;
      const idx = gz * GRID_SIZE + gx;

      state.heights[idx] = Math.max(-4.8, state.heights[idx] - depth * falloff);
      state.trees[idx] = 0;
      state.crops[idx] = 0;
      if (noSalvage) {
        state.ore[idx] = 0;
        state.starIron[idx] = 0;
        state.fertility[idx] = 0.05;
      } else if (leaveMeteorStarIron && falloff > 0.22 && state.heights[idx] > 0) {
        state.starIron[idx] = Math.min(1.5, state.starIron[idx] + 0.85 * falloff * intensity);
        state.ore[idx] = Math.min(1.5, state.ore[idx] + 0.45 * falloff);
      }
      if (isMega) {
        state.pollution[idx] = Math.min(1, state.pollution[idx] + 0.65 * falloff);
      }

      if (state.heights[idx] > 0) {
        state.biomes[idx] = BIOME_ENUM.scorched;
        if (falloff > 0.25 && !isMega && !noSalvage) {
          state.fires[idx] = Math.min(1, state.fires[idx] + 0.75 * falloff);
        } else if (isMega && falloff > 0.45) {
          state.fires[idx] = 1.0;
        }
      } else {
        state.biomes[idx] = state.heights[idx] < -1.15 ? BIOME_ENUM.deep_ocean : BIOME_ENUM.shallow_water;
        state.territory[idx] = 0;
      }
    }
  }
  invalidateNavCache(state);

  const shelteredCities = new Set<string>(
    state.buildings.filter((b) => b.kind === 'shelter' && b.hp > 0).map((b) => b.cityId),
  );

  const dmgMax = (isMega ? 360 : 95) * (0.5 + 0.5 * intensity);
  for (const u of state.units) {
    const d = Math.hypot(u.x - wx, u.z - wz);
    if (u.hp > 0 && d < radius * 1.15) {
      const f = 1 - d / (radius * 1.15);
      const fireResist = u.traits.includes('Fireproof') && !isMega && !noSalvage ? 0.45 : 1.0;
      const shelterMult = u.cityId && shelteredCities.has(u.cityId) ? 0.45 : 1.0;
      u.hp -= Math.round(dmgMax * f * fireResist * shelterMult);
      u.hitFlashTimer = 0.35;
      const attacker = attackerKingdomId ? state.kingdoms[attackerKingdomId] : undefined;
      if (u.hp <= 0 && attacker && canCollectBounty(attacker, u)) attacker.gold += 4;
      const ang = Math.atan2(u.z - wz, u.x - wx);
      u.vx += Math.cos(ang) * 12 * f;
      u.vz += Math.sin(ang) * 12 * f;
    }
  }

  for (const b of state.buildings) {
    const d = Math.hypot(b.x - wx, b.z - wz);
    if (d < radius) {
      const bShelterMult = shelteredCities.has(b.cityId) && !isMega ? 0.55 : 1.0;
      b.hp -= Math.round(dmgMax * 1.2 * bShelterMult * (1 - d / radius));
    }
  }

  for (const c of Object.values(state.cities)) {
    if (Math.hypot(c.x - wx, c.z - wz) < radius * 2.4) {
      const k = state.kingdoms[c.kingdomId];
      if (k) {
        if (leaveMeteorStarIron) {
          k.memories.unshift(`Meteor carved Star-Iron crater near ${c.name} (Year ${state.year})`);
          k.divineAttitude.fear = Math.min(100, k.divineAttitude.fear + 12);
        } else if (isMega) {
          k.memories.unshift(`Endured Mega Bomb blast at ${c.name} (Year ${state.year})`);
          k.divineAttitude.fear = Math.min(100, k.divineAttitude.fear + 22);
          k.divineAttitude.trust = Math.max(0, k.divineAttitude.trust - 12);
        }
        if (k.memories.length > 10) k.memories.length = 10;
      }
    }
  }

  if (!deferCommit) commitWorldState(state);
}

export function setKingdomDiplomacy(
  state: WorldBoxState,
  kAId: string,
  kBId: string,
  rel: DiplomaticRelation,
  cause = 'Territorial or diplomatic escalation',
): string {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return 'Competitive match ended. Continue in Sandbox or start a Rematch.';
  }
  if (!['allied', 'friendly', 'peace', 'suspicious', 'war'].includes(rel)) return '';
  if (state.mode === 'versus_bot' && state.matchPhase !== 'active') return '';
  if (!Object.hasOwn(state.kingdoms, kAId) || !Object.hasOwn(state.kingdoms, kBId)) return '';
  const kA = state.kingdoms[kAId];
  const kB = state.kingdoms[kBId];
  if (!kA || !kB || kAId === kBId) return '';
  const previous = kA.relations[kBId] ?? 'peace';
  const relationChanged = previous !== rel || kB.relations[kAId] !== rel;
  if (!relationChanged && rel !== 'war') return `Relations remain ${rel}.`;
  kA.relations[kBId] = rel;
  kB.relations[kAId] = rel;
  if (rel === 'war') {
    for (const kingdom of [kA, kB]) {
      const standingOrder = kingdom.militaryOrder?.type;
      if (kingdom.stance !== 'attack' && (!standingOrder || standingOrder === 'none')) {
        setKingdomStance(state, kingdom.id, 'attack');
      }
    }
    if (!relationChanged) return 'War is already underway.';
    addWorldEvent(state, 'War', `${kA.name} declared WAR on ${kB.name}!`, {
      cause,
      consequences: ['Border raids', 'Higher army upkeep', 'Trade suspension'],
    });
    return `WAR! ${kA.name} vs ${kB.name}!`;
  }
  for (const city of Object.values(state.cities)) {
    if ((city.kingdomId === kAId && city.siege?.attackerId === kBId) ||
        (city.kingdomId === kBId && city.siege?.attackerId === kAId)) delete city.siege;
  }
  if (previous === 'war') {
    for (const kingdom of [kA, kB]) {
      kingdom.warExhaustion = Math.max(0, kingdom.warExhaustion - 25);
      if (!Object.values(kingdom.relations).includes('war') && kingdom.stance === 'attack') {
        clearMilitaryOrders(state, kingdom.id);
        setKingdomStance(state, kingdom.id, 'balanced');
      }
    }
  }
  if (rel === 'suspicious') {
    const warning = `Border tensions: ${kA.name} and ${kB.name}.`;
    addWorldEvent(state, 'Kingdom', warning, {cause, consequences: ['A continuing buildup may lead to war']});
    return warning;
  }
  if (rel === 'allied' || rel === 'friendly') {
    addWorldEvent(state, 'Kingdom', `${kA.name} and ${kB.name} agreed to ${rel === 'allied' ? 'an alliance' : 'friendly trade'}.`, {
      cause,
      consequences: ['Market trade bonus', 'Mutual security'],
    });
    return `${kA.name} and ${kB.name} opened diplomatic trade.`;
  }
  addWorldEvent(state, 'Kingdom', `${kA.name} and ${kB.name} signed Peace.`, {cause});
  return `Peace between ${kA.name} & ${kB.name}.`;
}

export function signCampaignAccord(state: WorldBoxState): {ok: boolean; message: string} {
  const accord = state.campaign?.chapter === 'three-banners' && state.matchOutcome === 'ongoing' && accordPartners(state);
  if (!accord || accord.allied !== 2 || accord.peaceful) return {ok: false, message: 'Greybank and Valewatch must both agree to ally with the League first.'};
  const {home, first, second} = accord;
  if (home.food < 40 || home.water < 20) return {ok: false, message: 'The relief convoy needs 40 food and 20 water at Alderhold.'};
  home.food -= 40;
  home.water -= 20;
  for (const city of [first, second]) {
    city.food += 20;
    city.water += 10;
  }
  setKingdomDiplomacy(state, first.kingdomId, second.kingdomId, 'allied', 'The League funded the relief accord');
  evaluateCampaignOutcome(state);
  return {ok: true, message: 'Greybank and Valewatch signed the relief accord.'};
}

export function setKingdomSpecialization(
  state: WorldBoxState,
  kingdomId: string,
  spec: DivineSpecialization,
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k || !Object.hasOwn(DIVINE_SPECIALIZATIONS, spec)) return {ok: false, message: 'Invalid specialization.'};
  k.specialization = spec;
  const def = DIVINE_SPECIALIZATIONS[spec];
  addWorldEvent(state, 'GodPower', `${k.name} embraced ${def.label} doctrine.`, {
    cause: def.bonus,
    consequences: [def.tradeoff],
  });
  return {ok: true, message: `${def.label}: ${def.bonus}`};
}

export function getEffectivePowerCost(
  _state: WorldBoxState,
  actorK: Kingdom | null,
  powerId: PowerId,
): {goldCost: number; essenceCost: number} {
  return getEffectiveBasePowerCost(actorK, powerId);
}

/**
 * Fair Civ Cheat Guard (Section 24):
 * Only bypasses civilization Gold/Knowledge/Research costs if `sandboxRules.freeCivCheats` is explicitly enabled!
 * Unlimited Divine Powers (`sandboxRules.unlimitedResources`) no longer secretly give Sandbox Civ #1 free instant tech!
 */
function hasCivFreeCheat(state: WorldBoxState, k: Kingdom): boolean {
  return state.mode === 'sandbox' && Boolean(state.sandboxRules?.freeCivCheats) && k.faction === 'player';
}

export function recruitKingdomSquad(
  state: WorldBoxState,
  kingdomId: string,
  cityId?: string,
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  const townCanRecruit = (c: City) => c.kingdomId === kingdomId && !c.siege?.blockaded &&
    isPointWalkable(state, c.x, c.z);
  const options = cityId ? [state.cities[cityId]].filter((city) => !!city) : Object.values(state.cities);
  const cities = options.filter(townCanRecruit);
  if (!k || !cities.length) return {ok: false, message: 'No accessible, unbesieged city to recruit from.'};
  const freeCheat = hasCivFreeCheat(state, k);
  const food = k.race === 'orc' ? 18 : 12;
  const water = k.race === 'orc' ? 14 : 10;
  const city = freeCheat ? cities[0] : cities.find((c) => c.food >= food && c.water >= water) ?? cities[0];
  if (!freeCheat) {
    if (k.gold < 65) return {ok: false, message: `Need 65 Gold to levy a Squad (have ${Math.floor(k.gold)}g).`};
    if (city.food < food) return {ok: false, message: `${city.name} needs ${food} food rations (has ${Math.floor(city.food)}).`};
    if (city.water < water) return {ok: false, message: `${city.name} needs ${water} water (has ${Math.floor(city.water)}).`};
    k.gold -= 65;
    city.food -= food;
    city.water -= water;
  }
  const rngObj = createSeededRng(state.rngState);
  const roles = ['heavy', 'soldier', 'archer', 'archer'] as const;
  for (let i = 0; i < roles.length; i++) {
    const ux = city.x + (rngObj.next() - 0.5) * 6;
    const uz = city.z + (rngObj.next() - 0.5) * 6;
    const safePt = sampleWorldHeight(state, ux, uz) > 0.1 ? {x: ux, z: uz} : {x: city.x, z: city.z};
    state.units.push(
      createUnitEntity(state, k.race, safePt.x, safePt.z, roles[i], k.id, city.id, rngObj.next),
    );
  }
  syncCityDemographics(state);
  state.rngState = rngObj.state();
  addWorldEvent(state, 'Kingdom', `${city.name} mustered Heavy Guard, Swordsman & 2 Archers.`, {x: city.x, z: city.z});
  return {ok: true, message: `Recruited Coordinated Squad at ${city.name}!`};
}

export function getTechEffectiveCosts(
  k: Kingdom,
  techId: TechId,
): {gold: number; knowledge: number; researchPoints: number} {
  const def = Object.hasOwn(TECH_REGISTRY, techId) ? TECH_REGISTRY[techId] : undefined;
  if (!def) return {gold: 999, knowledge: 999, researchPoints: 999};
  const discount = k.researchDiscountTechs?.[techId] ?? 0;
  const humanAdaptMult = k.race === 'human' && k.memories.length > 1 ? 0.85 : 1.0;
  const mult = Math.max(0.45, (1 - discount) * humanAdaptMult);
  return {
    gold: Math.round(def.goldCost * mult),
    knowledge: Math.round(def.knowledgeCost * mult),
    researchPoints: Math.max(4, Math.round(def.researchPoints * mult)),
  };
}

export function canStartKingdomResearch(
  state: WorldBoxState,
  kingdomId: string,
  techId: TechId,
  opts?: {allowQueuedPromotion?: boolean},
): {ok: boolean; reason?: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, reason: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  const def = Object.hasOwn(TECH_REGISTRY, techId) ? TECH_REGISTRY[techId] : undefined;
  if (!k || !def) return {ok: false, reason: 'Unknown technology.'};
  if (k.upgrades.includes(techId)) return {ok: false, reason: `${def.label} already researched.`};
  if (k.activeResearchId === techId || (!opts?.allowQueuedPromotion && k.researchQueue.includes(techId))) {
    return {ok: false, reason: `${def.label} already active or queued.`};
  }
  if (def.prereqs) {
    for (const pre of def.prereqs) {
      if (!k.upgrades.includes(pre)) {
        return {ok: false, reason: `Requires ${TECH_REGISTRY[pre]?.label ?? pre} first.`};
      }
    }
  }
  if (hasCivFreeCheat(state, k)) return {ok: true};

  const academies = state.buildings.filter((b) => b.kingdomId === k.id && b.kind === 'academy' && b.hp > 0).length;
  const scholars = state.units.filter((u) => u.kingdomId === k.id && u.role === 'scholar' && u.hp > 0).length;
  if (academies === 0 && scholars === 0) {
    return {ok: false, reason: `Requires an Academy or Scholar.`};
  }

  // Already-funded projects (whether paused or queued!) NEVER require paying Gold, Knowledge, or Rare Materials a second time!
  const existingProj = k.researchProjects?.[techId];
  if (existingProj?.funded || k.pausedResearch[techId] !== undefined) {
    return {ok: true};
  }

  const {gold: gCost, knowledge: kCost} = getTechEffectiveCosts(k, techId);
  if (k.gold < gCost) return {ok: false, reason: `Need ${gCost} Gold (have ${Math.floor(k.gold)}g).`};
  if (k.knowledge < kCost) return {ok: false, reason: `Need ${kCost} Knowledge (have ${Math.floor(k.knowledge)}K).`};
  if (def.rareReq) {
    if (def.rareReq.starIron && k.rareStock.starIron < def.rareReq.starIron) {
      return {ok: false, reason: `Need ${def.rareReq.starIron} Star-Iron.`};
    }
    if (def.rareReq.dragonScales && k.rareStock.dragonScales < def.rareReq.dragonScales) {
      return {ok: false, reason: `Need ${def.rareReq.dragonScales} Dragon Scales.`};
    }
    if (def.rareReq.xenotechParts && k.rareStock.xenotechParts < def.rareReq.xenotechParts) {
      return {ok: false, reason: `Need ${def.rareReq.xenotechParts} Xenotech Parts.`};
    }
    if (def.rareReq.arcaneCrystals && k.rareStock.arcaneCrystals < def.rareReq.arcaneCrystals) {
      return {ok: false, reason: `Need ${def.rareReq.arcaneCrystals} Arcane Crystals.`};
    }
  }
  return {ok: true};
}

/**
 * Progressive Research Queue with Non-Double-Billing Project Lifecycle:
 * - Resuming a paused project NEVER double-bills Gold, Knowledge, or Rare Materials!
 * - Queued projects hold zero duplicate charges; switching (`queueIfBusy: false`) safely pauses current project.
 */
export function buyKingdomUpgrade(
  state: WorldBoxState,
  kingdomId: string,
  techId: TechId,
  opts?: {queueIfBusy?: boolean; promotingFromQueue?: boolean},
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  const def = Object.hasOwn(TECH_REGISTRY, techId) ? TECH_REGISTRY[techId] : undefined;
  if (!k || !def) return {ok: false, message: 'Technology unavailable.'};
  if (!k.researchProjects) k.researchProjects = {};

  const check = canStartKingdomResearch(state, kingdomId, techId, {
    allowQueuedPromotion: Boolean(opts?.promotingFromQueue),
  });
  if (!check.ok) {
    return {ok: false, message: check.reason ?? `Cannot research ${def.label}.`};
  }

  if (hasCivFreeCheat(state, k)) {
    completeTechResearch(state, k, techId);
    return {ok: true, message: `Cheat Unlocked ${def.label}!`};
  }

  const existingProj = k.researchProjects[techId];
  const isResumingFunded =
    Boolean(existingProj?.funded) || k.pausedResearch[techId] !== undefined;

  if (k.activeResearchId !== null) {
    if (opts?.queueIfBusy !== false) {
      if (k.researchQueue.length >= 4) {
        return {ok: false, message: 'Research queue is full (max 4 projects).'};
      }
      k.researchQueue.push(techId);
      if (existingProj && (existingProj.status === 'paused' || existingProj.funded)) {
        existingProj.status = 'queued';
        existingProj.funded = true;
      }
      return {ok: true, message: `Queued ${def.label} behind ${TECH_REGISTRY[k.activeResearchId].label}!`};
    } else {
      pauseKingdomResearch(state, kingdomId);
    }
  }

  const {gold: gCost, knowledge: kCost, researchPoints} = getTechEffectiveCosts(k, techId);

  if (isResumingFunded) {
    const preserved = existingProj?.progress ?? k.pausedResearch[techId] ?? 0;
    const target = existingProj && existingProj.target > 0 ? existingProj.target : researchPoints;
    k.activeResearchId = techId;
    k.researchProgress = preserved;
    k.researchTarget = target;
    delete k.pausedResearch[techId];
    k.researchProjects[techId] = {
      techId,
      status: 'active',
      funded: true,
      progress: preserved,
      target,
      paidGold: existingProj?.paidGold ?? gCost,
      paidKnowledge: existingProj?.paidKnowledge ?? kCost,
      paidRare: existingProj?.paidRare ?? {...(def.rareReq ?? {})},
    };
    return {
      ok: true,
      message: `Resumed ${def.label} (${Math.round(preserved)}/${target}) — funding already committed!`,
    };
  }

  k.gold -= gCost;
  k.knowledge -= kCost;
  if (def.rareReq?.starIron) k.rareStock.starIron -= def.rareReq.starIron;
  if (def.rareReq?.dragonScales) k.rareStock.dragonScales -= def.rareReq.dragonScales;
  if (def.rareReq?.xenotechParts) k.rareStock.xenotechParts -= def.rareReq.xenotechParts;
  if (def.rareReq?.arcaneCrystals) k.rareStock.arcaneCrystals -= def.rareReq.arcaneCrystals;
  syncRareTotal(k);

  k.activeResearchId = techId;
  k.researchProgress = 0;
  k.researchTarget = researchPoints;
  k.researchProjects[techId] = {
    techId,
    status: 'active',
    funded: true,
    progress: 0,
    target: researchPoints,
    paidGold: gCost,
    paidKnowledge: kCost,
    paidRare: {...(def.rareReq ?? {})},
  };
  addWorldEvent(state, 'Tech', `${k.name} began researching ${def.label} (0/${researchPoints}).`);
  return {ok: true, message: `Started Research: ${def.label} (Scholars & Academies progressing)!`};
}

export function pauseKingdomResearch(state: WorldBoxState, kingdomId: string): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k || !k.activeResearchId) return {ok: false, message: 'No active research project to pause.'};
  if (!k.researchProjects) k.researchProjects = {};
  const tid = k.activeResearchId;
  const prog = k.researchProgress;
  const target = k.researchTarget;
  k.pausedResearch[tid] = prog;
  const prevProj = k.researchProjects[tid];
  const def = TECH_REGISTRY[tid];
  k.researchProjects[tid] = {
    techId: tid,
    status: 'paused',
    funded: true,
    progress: prog,
    target: target > 0 ? target : def.researchPoints,
    paidGold: prevProj?.paidGold ?? def.goldCost,
    paidKnowledge: prevProj?.paidKnowledge ?? def.knowledgeCost,
    paidRare: prevProj?.paidRare ?? {...(def.rareReq ?? {})},
  };
  k.activeResearchId = null;
  k.researchProgress = 0;
  k.researchTarget = 0;
  return {ok: true, message: `Paused ${def.label}; progress & funding preserved.`};
}

export function removeQueuedResearch(
  state: WorldBoxState,
  kingdomId: string,
  techId: TechId,
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  const def = Object.hasOwn(TECH_REGISTRY, techId) ? TECH_REGISTRY[techId] : undefined;
  if (!k || !def) return {ok: false, message: 'Invalid research project.'};
  const qIdx = k.researchQueue.indexOf(techId);
  if (qIdx < 0) return {ok: false, message: `${def.label} is not queued.`};
  k.researchQueue.splice(qIdx, 1);
  const qp = k.researchProjects?.[techId];
  if (qp && qp.funded) {
    qp.status = 'paused';
    return {ok: true, message: `Unqueued ${def.label} (paused funding & progress retained).`};
  }
  return {ok: true, message: `Removed ${def.label} from queue.`};
}

export function cancelKingdomResearch(
  state: WorldBoxState,
  kingdomId: string,
  techId: TechId,
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  const def = Object.hasOwn(TECH_REGISTRY, techId) ? TECH_REGISTRY[techId] : undefined;
  if (!k || !def) return {ok: false, message: 'Invalid research project.'};
  if (!k.researchProjects) k.researchProjects = {};

  const qIdx = k.researchQueue.indexOf(techId);
  if (qIdx >= 0) k.researchQueue.splice(qIdx, 1);

  const proj = k.researchProjects[techId];
  const wasActive = k.activeResearchId === techId;
  const wasPaused = k.pausedResearch[techId] !== undefined || proj?.status === 'paused' || proj?.status === 'queued';
  if (!wasActive && !wasPaused && qIdx < 0) {
    return {ok: false, message: `${def.label} is not active, paused, or queued.`};
  }

  if (wasActive) {
    k.activeResearchId = null;
    k.researchProgress = 0;
    k.researchTarget = 0;
  }
  delete k.pausedResearch[techId];
  if (proj && proj.funded) {
    proj.funded = false;
    proj.status = 'cancelled';
    const refundGold = Math.round(proj.paidGold * 0.5);
    const refundKnow = Math.round(proj.paidKnowledge * 0.5);
    k.gold += refundGold;
    k.knowledge += refundKnow;
    if (proj.paidRare.starIron) k.rareStock.starIron += proj.paidRare.starIron;
    if (proj.paidRare.dragonScales) k.rareStock.dragonScales += proj.paidRare.dragonScales;
    if (proj.paidRare.xenotechParts) k.rareStock.xenotechParts += proj.paidRare.xenotechParts;
    if (proj.paidRare.arcaneCrystals) k.rareStock.arcaneCrystals += proj.paidRare.arcaneCrystals;
    syncRareTotal(k);
    delete k.researchProjects[techId];
    return {ok: true, message: `Cancelled ${def.label} (refunded ${refundGold}g, ${refundKnow}K & rare materials).`};
  }
  return {ok: true, message: `Removed ${def.label}.`};
}

function completeTechResearch(state: WorldBoxState, k: Kingdom, techId: TechId): void {
  if (k.upgrades.includes(techId) || !Object.hasOwn(TECH_REGISTRY, techId)) return;
  if (!k.researchProjects) k.researchProjects = {};
  const def = TECH_REGISTRY[techId];
  k.upgrades.push(techId);
  k.techLevel = Math.min(12, k.techLevel + 1);
  k.activeResearchId = null;
  k.researchProgress = 0;
  k.researchTarget = 0;
  delete k.pausedResearch[techId];
  k.researchProjects[techId] = {
    techId,
    status: 'completed',
    funded: true,
    progress: def.researchPoints,
    target: def.researchPoints,
    paidGold: k.researchProjects[techId]?.paidGold ?? def.goldCost,
    paidKnowledge: k.researchProjects[techId]?.paidKnowledge ?? def.knowledgeCost,
    paidRare: k.researchProjects[techId]?.paidRare ?? {...(def.rareReq ?? {})},
  };
  k.essence = Math.min(500, k.essence + 3);
  k.divineAttitude.gratitude = Math.min(100, k.divineAttitude.gratitude + 5);

  if (techId === 'masonry') {
    for (const b of state.buildings) {
      if (b.kingdomId === k.id) {
        b.maxHp = Math.round(b.maxHp * 1.45);
        b.hp = b.maxHp;
      }
    }
  }
  addWorldEvent(state, 'Tech', `${k.name} completed ${def.label}!`, {
    cause: 'Progressive Academy & Scholar research',
    consequences: [def.desc],
  });

  // Automatically promote next eligible queued project WITHOUT deleting blocked entries!
  for (let qi = 0; qi < k.researchQueue.length && k.activeResearchId === null; qi++) {
    const nextId = k.researchQueue[qi];
    const nextCheck = canStartKingdomResearch(state, k.id, nextId, {allowQueuedPromotion: true});
    if (nextCheck.ok) {
      k.researchQueue.splice(qi, 1);
      buyKingdomUpgrade(state, k.id, nextId, {queueIfBusy: false, promotingFromQueue: true});
      break;
    }
  }
}

const MARKET_MIN_DEMAND = 0.55;
const MARKET_MAX_DEMAND = 1.85;
const MARKET_IMPACT = 0.004;

export function quoteMarketTrade(
  state: WorldBoxState,
  resource: TradableResource,
  action: 'buy' | 'sell',
  amount: number,
): {gold: number; nextDemand: number} {
  const rawDemand = state.market.demandMult[resource];
  const demand = Number.isFinite(rawDemand)
    ? Math.max(MARKET_MIN_DEMAND, Math.min(MARKET_MAX_DEMAND, rawDemand)) : 1;
  const buy = action === 'buy';
  const limit = buy ? MARKET_MAX_DEMAND : MARKET_MIN_DEMAND;
  const rampUnits = Math.min(amount, Math.abs(limit - demand) / MARKET_IMPACT);
  const nextDemand = rampUnits < amount ? limit : demand + (buy ? 1 : -1) * rampUnits * MARKET_IMPACT;
  // Marginal prices move through the entire order, including any volume at the demand limit.
  const integratedDemand = (demand + nextDemand) * rampUnits / 2 + nextDemand * (amount - rampUnits);
  const subtotal = RESOURCE_BASE_PRICES[resource] * integratedDemand * (buy ? 1.24 : 0.68);
  return {gold: buy ? Math.ceil(subtotal) : Math.floor(subtotal), nextDemand};
}

export {getCityFoodCapacity};

export function tradeCityResource(
  state: WorldBoxState,
  kingdomId: string,
  cityId: string,
  resource: TradableResource,
  action: 'buy' | 'sell',
  amount: number,
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  if (!Number.isFinite(amount) || !Number.isSafeInteger(amount) || amount <= 0) {
    return {ok: false, message: 'Invalid trade quantity: must be a positive whole number.'};
  }
  if (!Object.hasOwn(RESOURCE_BASE_PRICES, resource)) {
    return {ok: false, message: 'Unknown tradable resource.'};
  }
  if (action !== 'buy' && action !== 'sell') {
    return {ok: false, message: 'Invalid trade action.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  const city = Object.hasOwn(state.cities, cityId) ? state.cities[cityId] : undefined;
  if (!k || !city || city.kingdomId !== kingdomId) {
    return {ok: false, message: 'No valid city selected for trade.'};
  }
  if (city.siege?.blockaded) return {ok: false, message: `${city.name} is blockaded. Lift the siege to reopen trade.`};
  const hasMarket = state.buildings.some((b) => b.cityId === city.id && b.kind === 'market' && b.hp > 0);
  if (!hasMarket) {
    return {ok: false, message: `${city.name} needs a Market building to trade goods!`};
  }
  const quote = quoteMarketTrade(state, resource, action, amount);
  const campaignExport = state.campaign?.chapter === 'guild-charter' && state.playerKingdomId === kingdomId &&
    state.campaign.homeId === cityId && (resource === 'ore' || resource === 'wood' || resource === 'metal') ? state.campaign : null;

  const getStock = (): number =>
    resource === 'starIron' ? k.rareStock.starIron : (city[resource] as number);
  const setStock = (val: number) => {
    if (resource === 'starIron') {
      k.rareStock.starIron = Math.max(0, val);
      syncRareTotal(k);
    } else {
      (city[resource] as number) = Math.max(0, val);
    }
  };

  if (action === 'sell') {
    const avail = getStock();
    if (avail < amount) {
      return {ok: false, message: `Not enough ${resource} in ${city.name} (have ${Math.floor(avail)}).`};
    }
    const goldEarned = quote.gold;
    if (goldEarned < 1) return {ok: false, message: 'This sale is worth less than one Gold. Sell a larger batch.'};
    setStock(avail - amount);
    k.gold += goldEarned;
    k.econBreakdown.tradeIncome += goldEarned;
    state.market.demandMult[resource] = quote.nextDemand;
    state.market.history.unshift({
      id: `tx-${state.nextId++}`,
      year: state.year,
      kingdomName: k.name,
      cityName: city.name,
      action: 'sell',
      resource,
      amount,
      goldTotal: goldEarned,
    });
    if (state.market.history.length > 40) state.market.history.length = 40;
    if (campaignExport) {
      campaignExport.exportGold = (campaignExport.exportGold ?? 0) + goldEarned;
      evaluateCampaignOutcome(state);
    }
    return {ok: true, message: `Sold ${amount} ${resource} for +${goldEarned}g`};
  } else {
    if (resource === 'food' || resource === 'water') {
      const granaries = state.buildings.filter((b) => b.cityId === city.id && b.kind === 'granary' && b.hp > 0).length;
      const capacity = resource === 'food' ? getCityFoodCapacity(granaries) : getCityWaterCapacity(granaries);
      const space = Math.max(0, Math.floor(capacity - getStock()));
      if (amount > space) return {ok: false, message: `${city.name} has storage for ${space} more ${resource === 'food' ? 'Food' : 'Water'}.`};
    }
    const goldCost = quote.gold;
    if (k.gold < goldCost) {
      return {ok: false, message: `Need ${goldCost} Gold to buy ${amount} ${resource}!`};
    }
    k.gold -= goldCost;
    if (campaignExport) campaignExport.exportGold = (campaignExport.exportGold ?? 0) - goldCost;
    k.econBreakdown.tradeIncome -= goldCost;
    setStock(getStock() + amount);
    state.market.demandMult[resource] = quote.nextDemand;
    state.market.history.unshift({
      id: `tx-${state.nextId++}`,
      year: state.year,
      kingdomName: k.name,
      cityName: city.name,
      action: 'buy',
      resource,
      amount,
      goldTotal: goldCost,
    });
    if (state.market.history.length > 40) state.market.history.length = 40;
    return {ok: true, message: `Bought ${amount} ${resource} for ${goldCost}g`};
  }
}

export function setKingdomTaxRate(state: WorldBoxState, kingdomId: string, tax: TaxRate): void {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') return;
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (k && (tax === 'low' || tax === 'normal' || tax === 'high')) k.taxRate = tax;
}

function getFormationSlot(
  anchorX: number,
  anchorZ: number,
  slotIdx: number,
  total: number,
  role: Unit['role'],
): {x: number; z: number} {
  const cols = Math.max(3, Math.ceil(Math.sqrt(total)));
  const col = slotIdx % cols;
  const row = Math.floor(slotIdx / cols);
  const spacing = 2.65;
  const rankBias = role === 'archer' ? 1.8 : role === 'heavy' || role === 'king' ? -1.4 : 0;
  return {
    x: anchorX + (col - (cols - 1) * 0.5) * spacing,
    z: anchorZ + (row - 0.5) * spacing + rankBias,
  };
}

function ensureMilitaryOrder(k: Kingdom) {
  if (!k.militaryOrder) {
    k.militaryOrder = {
      id: `ord-${k.id}`,
      type: k.rallyTargetX !== null ? 'rally' : k.holdTargetX !== null ? 'hold' : 'none',
      targetX: k.rallyTargetX ?? k.holdTargetX ?? null,
      targetZ: k.rallyTargetZ ?? k.holdTargetZ ?? null,
      status: k.rallyTargetX !== null || k.holdTargetX !== null ? 'moving' : 'none',
      assignedUnitIds: [],
      issuedMonth: 0,
      blockedCount: 0,
      statusNote: 'No active flag order',
    };
  }
  return k.militaryOrder;
}

function assignFlagFormation(state: WorldBoxState, kingdom: Kingdom, units: Unit[]): void {
  const order = kingdom.militaryOrder;
  if (!order || order.targetX === null || order.targetZ === null) return;
  const limit = (state.worldSize || WORLD_SIZE) * 0.49;
  const footprints = indexBuildingFootprints(state.buildings);
  const occupied: {x: number; z: number}[] = [];
  order.assignedUnitIds = units.map((unit) => unit.id);
  for (const [index, unit] of units.entries()) {
    const slot = getFormationSlot(order.targetX, order.targetZ, index, units.length, unit.role);
    const usable = (point: {x: number; z: number}) => Math.abs(point.x) <= limit && Math.abs(point.z) <= limit &&
      isPointWalkable(state, point.x, point.z) && !blockingBuilding(footprints, point.x, point.z, point.x, point.z) &&
      occupied.every((other) => (point.x - other.x) ** 2 + (point.z - other.z) ** 2 >= 1.5 ** 2);
    let destination = usable(slot) ? slot : undefined;
    for (let step = 1; !destination && step <= 16; step++) {
      const radius = step <= 8 ? 2.65 : 5.3;
      const angle = (index + step) * Math.PI / 4;
      const candidate = {x: slot.x + Math.cos(angle) * radius, z: slot.z + Math.sin(angle) * radius};
      if (usable(candidate) && isLandConnected(state, order.targetX, order.targetZ, candidate.x, candidate.z)) destination = candidate;
    }
    if (destination) occupied.push(destination);
    unit.formationSlotX = destination?.x ?? order.targetX;
    unit.formationSlotZ = destination?.z ?? order.targetZ;
    unit.orderReached = false;
    if (!unit.targetUnitId && !unit.retreating) {
      unit.targetX = unit.formationSlotX;
      unit.targetZ = unit.formationSlotZ;
      unit.waypoints = [];
      unit.repathCooldown = 0;
      unit.behaviorState = 'rallying';
    }
  }
}

export function issueMilitaryOrder(
  state: WorldBoxState,
  kingdomId: string,
  type: MilitaryOrderType,
  wx: number,
  wz: number,
): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended. Continue in Sandbox or start a Rematch.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k) return {ok: false, message: 'Found a Kingdom first!'};
  // Targeted orders are flags. Defense and retreat are created through doctrine.
  if (type !== 'rally' && type !== 'hold') {
    return {ok: false, message: 'Choose Rally Flag or Hold Point. Use doctrine to attack, defend, or recover.'};
  }
  const ws = state.worldSize || WORLD_SIZE;
  if (!Number.isFinite(wx) || !Number.isFinite(wz) || Math.abs(wx) > ws * 0.49 || Math.abs(wz) > ws * 0.49) {
    return {ok: false, message: 'Invalid flag coordinates: target is outside world bounds.'};
  }
  const grid = worldToGrid(wx, wz, ws);
  const tile = grid.gz * GRID_SIZE + grid.gx;
  if (state.mode === 'versus_bot' && state.matchPhase === 'setup' &&
      state.setupZone[tile] !== (kingdomId === state.playerKingdomId ? 1 : kingdomId === state.botKingdomId ? 2 : -1)) {
    return {ok: false, message: 'Place flags inside your territory while preparing.'};
  }
  if (!isPointWalkable(state, wx, wz)) {
    return {ok: false, message: 'Invalid flag location: place flags on dry land or shallow fords.'};
  }

  k.rallyTargetX = type === 'rally' ? wx : null;
  k.rallyTargetZ = type === 'rally' ? wz : null;
  k.holdTargetX = type === 'hold' ? wx : null;
  k.holdTargetZ = type === 'hold' ? wz : null;

  const combatUnits = state.units.filter((u) => u.kingdomId === kingdomId && u.hp > 0 && isMilitaryUnit(u));
  k.militaryOrder = {
    id: `ord-${state.nextId++}`,
    type,
    targetX: wx,
    targetZ: wz,
    status: type === 'hold' ? 'holding' : 'moving',
    assignedUnitIds: [],
    issuedMonth: (state.year - 1) * 12 + state.month,
    blockedCount: 0,
    statusNote: type === 'rally'
      ? 'Moving to Rally Flag (defends & engages nearby enemies)'
      : 'Holding Perimeter & Engaging Nearby Threats',
  };
  for (const u of combatUnits) {
    if (k.stance !== 'recover' && u.hp >= u.maxHp * 0.3) {
      u.retreating = false;
      u.retreatTimer = 0;
    }
  }

  assignFlagFormation(state, k, combatUnits);
  if (combatUnits.length === 0) {
    return {ok: true, message: `${type === 'rally' ? 'Rally flag' : 'Hold point'} marked. Recruit troops to use it.`};
  }
  const crown = type === 'rally' ? crownDiplomacy(state, kingdomId) : undefined;
  if (crown && !crown.atWar) {
    return {ok: true, message: `Rally flag placed. Your troops will hold fire against ${crown.name} while you are at peace.`};
  }
  return {
    ok: true,
    message:
      type === 'rally'
        ? `Rally Flag placed (${combatUnits.length} units marching; doctrine ${COMMAND_SPECS[k.stance].label} preserved).`
        : `Hold Point anchored (${combatUnits.length} units defending perimeter).`,
  };
}

export function removeRallyFlag(state: WorldBoxState, kingdomId: string): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k) return {ok: false, message: 'No active Kingdom.'};
  const had = k.rallyTargetX !== null || k.militaryOrder?.type === 'rally';
  k.rallyTargetX = null;
  k.rallyTargetZ = null;
  if (k.militaryOrder?.type === 'rally') {
    return clearMilitaryOrders(state, kingdomId);
  }
  return {ok: had, message: had ? 'Rally Flag removed.' : 'No Rally Flag active.'};
}

export function removeHoldFlag(state: WorldBoxState, kingdomId: string): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k) return {ok: false, message: 'No active Kingdom.'};
  const had = k.holdTargetX !== null || k.militaryOrder?.type === 'hold';
  k.holdTargetX = null;
  k.holdTargetZ = null;
  if (k.militaryOrder?.type === 'hold') {
    return clearMilitaryOrders(state, kingdomId);
  }
  return {ok: had, message: had ? 'Hold Point removed.' : 'No Hold Point active.'};
}

export function clearMilitaryOrders(state: WorldBoxState, kingdomId: string): {ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Competitive match ended.'};
  }
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k) return {ok: false, message: 'No active Kingdom.'};

  k.rallyTargetX = null;
  k.rallyTargetZ = null;
  k.holdTargetX = null;
  k.holdTargetZ = null;
  k.militaryOrder = {
    id: `ord-${state.nextId++}`,
    type: 'none',
    targetX: null,
    targetZ: null,
    status: 'cancelled',
    assignedUnitIds: [],
    issuedMonth: (state.year - 1) * 12 + state.month,
    blockedCount: 0,
    statusNote: 'Orders cleared — returning to active Doctrine',
  };

  for (const u of state.units) {
    if (u.kingdomId !== kingdomId || u.hp <= 0 || !isMilitaryUnit(u)) continue;
    u.formationSlotX = null;
    u.formationSlotZ = null;
    u.orderReached = false;
    if (!u.targetUnitId) {
      u.waypoints = [];
      u.targetX = u.x;
      u.targetZ = u.z;
      u.behaviorState = u.retreating ? 'retreating' : 'idle';
    }
  }

  return {ok: true, message: `Cleared all military flag orders — forces follow ${COMMAND_SPECS[k.stance].label}.`};
}

export function setKingdomStance(
  state: WorldBoxState,
  kingdomId: string,
  stance: StrategicCommand,
  defenseCityId?: string,
): void {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') return;
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k || !Object.hasOwn(COMMAND_SPECS, stance)) return;
  const previousStance = k.stance;
  k.stance = stance;
  const previousOrder = ensureMilitaryOrder(k);
  if ((previousOrder.type === 'retreat' && stance !== 'recover') ||
      (previousOrder.type === 'defend_city' && stance !== 'defend') ||
      (previousOrder.type === 'hold' && stance !== 'hold') ||
      (previousOrder.type === 'rally' && (stance === 'defend' || stance === 'recover'))) {
    clearMilitaryOrders(state, kingdomId);
  }
  const ord = ensureMilitaryOrder(k);

  const rngObj = createSeededRng(state.rngState);
  const rng = rngObj.next;
  const cities = Object.values(state.cities).filter((c) => c.kingdomId === kingdomId);
  const homeCity = cities.find((city) => city.id === defenseCityId) ?? cities[0];
  const seeCity = state.mode === 'versus_bot' && kingdomId === state.botKingdomId
    ? createKingdomVisibility(state, kingdomId) : () => true;
  const enemyCity = stance === 'attack'
    ? selectAssaultTarget(state, cities, Object.values(state.cities).filter((city) =>
      k.relations[city.kingdomId] === 'war' && seeCity(city.x, city.z)))
    : undefined;
  const mineBld = state.buildings.find((b) => b.kingdomId === kingdomId && b.kind === 'mine');

  const combatUnits = state.units.filter((u) => u.kingdomId === kingdomId && u.hp > 0 &&
    (isMilitaryUnit(u) || u.role === 'scout' || u.role === 'scholar'));
  if ((stance === 'defend' || stance === 'recover') && homeCity) {
    const type = stance === 'recover' ? 'retreat' : 'defend_city';
    k.militaryOrder = {
      id: ord.type === type ? ord.id : `ord-${state.nextId++}`,
      type,
      targetX: homeCity.x,
      targetZ: homeCity.z,
      status: 'moving',
      assignedUnitIds: combatUnits.filter(isMilitaryUnit).map((u) => u.id),
      issuedMonth: ord.type === type ? ord.issuedMonth : (state.year - 1) * 12 + state.month,
      blockedCount: 0,
      statusNote: stance === 'recover' ? 'Retreating to settlements to recover' : 'Defending home settlements',
    };
  }
  let slotCounter = 0;

  for (const u of combatUnits) {
    if (stance !== 'recover' && u.retreating && u.hp >= u.maxHp * 0.28) {
      u.retreating = false;
      u.retreatTimer = 0;
    }

    if (ord.type === 'rally' || (ord.type === 'hold' && stance === 'hold')) continue;

    if (previousStance !== stance && !u.targetUnitId) {
      u.formationSlotX = null;
      u.formationSlotZ = null;
      u.orderReached = false;
      u.waypoints = [];
      u.targetX = u.x;
      u.targetZ = u.z;
    }

    if (stance === 'defend' && homeCity) {
      const slot = getFormationSlot(homeCity.x, homeCity.z, slotCounter++, combatUnits.length, u.role);
      u.targetUnitId = null;
      u.pendingTargetId = null;
      u.windupTimer = 0;
      u.waypoints = [];
      u.formationSlotX = slot.x;
      u.formationSlotZ = slot.z;
      u.targetX = slot.x;
      u.targetZ = slot.z;
      u.orderReached = false;
      u.behaviorState = 'defending';
    } else if (stance === 'recover' && homeCity) {
      const shelter = isLandConnected(state, u.x, u.z, homeCity.x, homeCity.z) ? homeCity :
        [...cities].filter((city) => !city.siege?.blockaded && city.food > 8 && city.water > 8)
          .sort((a, b) => Math.hypot(u.x - a.x, u.z - a.z) - Math.hypot(u.x - b.x, u.z - b.z))
          .find((city) => isLandConnected(state, u.x, u.z, city.x, city.z));
      u.retreating = true;
      u.retreatTimer = 14.0;
      u.targetUnitId = null;
      u.pendingTargetId = null;
      u.windupTimer = 0;
      u.waypoints = [];
      u.formationSlotX = null;
      u.formationSlotZ = null;
      const x = (shelter?.x ?? u.x) + (rng() - 0.5) * 9;
      const z = (shelter?.z ?? u.z) + (rng() - 0.5) * 9;
      const canReachSlot = !!shelter && isLandConnected(state, shelter.x, shelter.z, x, z);
      u.targetX = canReachSlot ? x : shelter?.x ?? u.x;
      u.targetZ = canReachSlot ? z : shelter?.z ?? u.z;
      u.orderReached = false;
      u.behaviorState = 'retreating';
    } else if (stance === 'hold') {
      const hasActiveHold = ord.type === 'hold' && k.holdTargetX !== null && k.holdTargetZ !== null;
      const hx = hasActiveHold ? k.holdTargetX! : homeCity?.x ?? u.x;
      const hz = hasActiveHold ? k.holdTargetZ! : homeCity?.z ?? u.z;
      const slot = getFormationSlot(hx, hz, slotCounter++, combatUnits.length, u.role);
      u.waypoints = [];
      u.formationSlotX = slot.x;
      u.formationSlotZ = slot.z;
      u.targetX = slot.x;
      u.targetZ = slot.z;
      u.orderReached = false;
      u.behaviorState = 'holding';
    } else if (stance === 'secure' && mineBld) {
      const slot = getFormationSlot(mineBld.x, mineBld.z, slotCounter++, combatUnits.length, u.role);
      u.waypoints = [];
      u.formationSlotX = slot.x;
      u.formationSlotZ = slot.z;
      u.targetX = slot.x;
      u.targetZ = slot.z;
      u.orderReached = false;
      u.behaviorState = 'defending';
    } else if (stance === 'explore') {
      const poi = state.discoveries.find((d) => !d.claimedByKingdomId);
      if (poi && (u.role === 'scout' || u.role === 'scholar' || rng() < 0.35)) {
        u.waypoints = [];
        u.targetX = poi.x;
        u.targetZ = poi.z;
        u.behaviorState = 'moving';
      }
    } else if (stance === 'attack') {
      u.retreating = false;
      u.retreatTimer = 0;
      u.waypoints = [];
      u.orderReached = false;
      if (enemyCity) {
        const slot = getFormationSlot(enemyCity.x, enemyCity.z, slotCounter++, combatUnits.length, u.role);
        u.targetX = slot.x;
        u.targetZ = slot.z;
        u.behaviorState = 'pursuing';
      }
    } else if (stance === 'balanced' || stance === 'economic' || stance === 'research') {
      if (!u.targetUnitId && ord.type === 'none') {
        u.formationSlotX = null;
        u.formationSlotZ = null;
        u.orderReached = false;
        u.behaviorState = 'idle';
      }
    }
  }
  state.rngState = rngObj.state();
}

export function getBattleCommandSummary(state: WorldBoxState, kingdomId: string): BattleCommandSummary | null {
  const k = Object.hasOwn(state.kingdoms, kingdomId) ? state.kingdoms[kingdomId] : undefined;
  if (!k) return null;
  const ord = k.militaryOrder;
  const hasFlag = ord?.type === 'rally' || ord?.type === 'hold';
  const mil = state.units.filter((u) => u.kingdomId === kingdomId && u.hp > 0 && isMilitaryUnit(u));

  let movingCount = 0;
  let engagingCount = 0;
  let holdingCount = 0;
  let recoveringCount = 0;
  let blockedCount = 0;

  for (const u of mil) {
    if (u.retreating || u.behaviorState === 'retreating' || u.behaviorState === 'recovering') recoveringCount++;
    else if (u.behaviorState === 'blocked') blockedCount++;
    else if (u.targetUnitId || u.behaviorState === 'attacking' || u.behaviorState === 'pursuing') engagingCount++;
    else if (u.orderReached || (!hasFlag && u.behaviorState === 'holding')) holdingCount++;
    else if (hasFlag && u.formationSlotX != null && u.formationSlotZ != null) movingCount++;
    else if (u.state === 'walk' || u.state === 'run' || u.behaviorState === 'rallying' || u.behaviorState === 'moving') movingCount++;
    else holdingCount++;
  }

  let orderStatus = ord?.status ?? 'none';
  if (hasFlag && mil.length > 0) {
    if (blockedCount > 0 && movingCount === 0 && engagingCount === 0) orderStatus = 'blocked';
    else if (engagingCount > 0) orderStatus = 'engaging';
    else if (mil.every((u) => u.orderReached)) orderStatus = ord.type === 'hold' ? 'holding' : 'reached';
    else orderStatus = 'moving';
  }

  const crown = ord?.type === 'rally' ? crownDiplomacy(state, kingdomId) : undefined;
  const lowSupplyCount = mil.filter((unit) => isSiegeTroop(unit) && unit.supply < 32).length;
  const problemNote = hasFlag && !mil.length ? 'Waiting for troops. Recruit a squad to use this flag.' :
    crown && !crown.atWar ? 'At peace with the Crown. Troops will rally and hold fire against Crown units.' :
    blockedCount > 0 ? `${blockedCount} ${blockedCount === 1 ? 'unit cannot' : 'units cannot'} find a walkable route. Check for water, cliffs, or buildings in the way.` :
    ord?.type === 'rally' && lowSupplyCount > 0 ? `${lowSupplyCount} low on supplies. Resupply near a stocked friendly settlement before attacking.` : null;

  return {
    strategyLabel: COMMAND_SPECS[k.stance]?.label ?? k.stance,
    orderType: ord?.type ?? 'none',
    orderStatus,
    orderNote: ord?.statusNote ?? 'No active flag order',
    movingCount,
    engagingCount,
    holdingCount,
    recoveringCount,
    blockedCount,
    lowSupplyCount,
    problemNote,
  };
}

/**
 * Symmetrical Battle Initiation with Strict Capital Land & Viability Checks (Sections 29 & 30):
 * Rejects initiation if either Capital is submerged or lacks living settlements/population!
 */
export function startConquestBattlePhase(
  state: WorldBoxState,
  initiator: 'player' | 'bot' = 'player',
): {ok: boolean; message: string} {
  if (state.mode !== 'versus_bot' || (initiator !== 'player' && initiator !== 'bot')) {
    return {ok: false, message: 'Battle initiation requires an active competitive matchup.'};
  }
  if (state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Match already concluded.'};
  }
  if (state.matchPhase === 'active') return {ok: true, message: 'Battle already active!'};

  const pCities = state.playerKingdomId
    ? Object.values(state.cities).filter(
        (c) => c.kingdomId === state.playerKingdomId && sampleWorldHeight(state, c.x, c.z) > 0.05,
      )
    : [];
  const bCities = state.botKingdomId
    ? Object.values(state.cities).filter(
        (c) => c.kingdomId === state.botKingdomId && sampleWorldHeight(state, c.x, c.z) > 0.05,
      )
    : [];

  if (pCities.length === 0) {
    return {ok: false, message: 'No dry Player Capital! Found your settlement on dry land inside Blue territory.'};
  }
  if (bCities.length === 0) {
    return {ok: false, message: 'Rival God lacks a valid dry settlement — cannot start battle yet!'};
  }

  const pTotalPop = pCities.reduce((s, c) => s + c.population, 0);
  const bTotalPop = bCities.reduce((s, c) => s + c.population, 0);
  if (pTotalPop < 4 || bTotalPop < 4) {
    return {ok: false, message: 'Both sides need at least 4 living citizens before war begins!'};
  }

  const now = (state.year - 1) * 12 + state.month;
  const hasPreparedSettlement = (cities: City[]) => cities.some((city) =>
    now - (city.foundedAtMonth ?? ((city.foundedYear - 1) * 12 + 1)) >= 4 &&
    city.population >= 4 && city.food >= 10 && city.water >= 10,
  );
  if (!hasPreparedSettlement(pCities) || !hasPreparedSettlement(bCities)) {
    return {ok: false, message: 'Both sides need four months of development and a dry settlement with at least four citizens, 10 food, and 10 water.'};
  }

  state.matchPhase = 'active';
  state.botAi.readinessPhase = 'Active War';
  if (state.playerKingdomId && state.botKingdomId) {
    setKingdomDiplomacy(state, state.playerKingdomId, state.botKingdomId, 'war');
  }
  addWorldEvent(
    state,
    'War',
    initiator === 'bot'
      ? `The Rival God (${state.kingdoms[state.botKingdomId!]?.name ?? 'Crimson Overlord'}) declared WAR and initiated Battle!`
      : `Battle Started! Both Gods may now strike across the frontier!`,
  );
  return {
    ok: true,
    message:
      initiator === 'bot'
        ? 'RIVAL INITIATED BATTLE! Defend your Dominion!'
        : 'CONQUEST BATTLE STARTED! Outsmart the Rival God!',
  };
}

function isFriendlyDeploymentAllowed(
  state: WorldBoxState,
  actorK: Kingdom,
  wx: number,
  wz: number,
  tileIdx: number,
): {allowed: boolean; nearCity: City | null; reason?: string} {
  const kCities = Object.values(state.cities).filter((c) => c.kingdomId === actorK.id);
  const enemyCities = Object.values(state.cities).filter((c) => c.kingdomId !== actorK.id);

  const terrNum = state.territory[tileIdx];
  if (terrNum > 0) {
    const ownerCity = Object.values(state.cities).find((c) => c.numericId === terrNum);
    if (ownerCity && ownerCity.kingdomId !== actorK.id) {
      return {
        allowed: false,
        nearCity: null,
        reason: 'Enemy Territory! Cannot deploy ordinary troops inside rival borders.',
      };
    }
  }

  if (enemyCities.some((ec) => Math.hypot(ec.x - wx, ec.z - wz) < 48)) {
    return {
      allowed: false,
      nearCity: null,
      reason: 'Too close to an enemy settlement! March troops from friendly cities instead.',
    };
  }

  let nearCity: City | null = null;
  let bestDist = 38;
  for (const pc of kCities) {
    const d = Math.hypot(pc.x - wx, pc.z - wz);
    if (d < bestDist) {
      bestDist = d;
      nearCity = pc;
    }
  }

  const nearFriendlyBld = state.buildings.some(
    (b) =>
      b.kingdomId === actorK.id &&
      (b.kind === 'barracks' || b.kind === 'dock' || b.kind === 'campfire') &&
      Math.hypot(b.x - wx, b.z - wz) < 32,
  );

  const inFriendlyTerr = terrNum > 0 && kCities.some((c) => c.numericId === terrNum);
  if (!inFriendlyTerr && !nearCity && !nearFriendlyBld) {
    return {
      allowed: false,
      nearCity: null,
      reason: 'Requires Friendly Territory or proximity to your Cities/Barracks/Docks!',
    };
  }

  return {allowed: true, nearCity: nearCity ?? kCities[0] ?? null};
}

function inferSizeKey(state: WorldBoxState, radius: number): BrushSizeKey {
  const ws = state.worldSize || WORLD_SIZE;
  const tileSize = ws / GRID_SIZE;
  const mult = radius / tileSize;
  if (mult <= 1.7) return 'S';
  if (mult <= 2.6) return 'M';
  if (mult <= 3.8) return 'L';
  if (mult <= 5.5) return 'XL';
  return 'XXL';
}

/**
 * Shared Authoritative Divine Action Pipeline used identically by Player & Rival Bot.
 * - Uses ONE normalized & validated action object (`estimateBrushAction`).
 * - Blocks competitive actions once `matchOutcome !== 'ongoing'`.
 * - Separates `found_colony` (100g) from `spawn_human/elf/dwarf/orc` so preview === execution!
 */
function reconcileElevationEdit(state: WorldBoxState, idx: number, previousHeight: number, gz: number): void {
  const height = state.heights[idx];
  const previousBiome = state.biomes[idx];
  const latitudeHeat = 20 - Math.abs((gz / GRID_SIZE) * 2 - 1) * 20;
  const natural = classifyTileBiome(height, state.moisture[idx], latitudeHeat);
  if (height <= 0) {
    state.biomes[idx] = height < -1.15 ? BIOME_ENUM.deep_ocean : BIOME_ENUM.shallow_water;
    state.trees[idx] = 0;
    state.crops[idx] = 0;
    state.fires[idx] = 0;
    state.territory[idx] = 0;
    if (previousHeight > 0) {
      state.moisture[idx] = 1;
      state.fertility[idx] = Math.min(0.35, state.fertility[idx]);
    }
    return;
  }
  if (previousHeight <= 0) {
    state.moisture[idx] = Math.min(0.50, state.moisture[idx]);
    state.fertility[idx] = Math.min(0.48, state.fertility[idx] + 0.10);
    state.biomes[idx] = classifyTileBiome(height, state.moisture[idx], latitudeHeat);
    return;
  }
  const previousNatural = classifyTileBiome(previousHeight, state.moisture[idx], latitudeHeat);
  if (natural !== previousNatural && (natural === BIOME_ENUM.sand || height >= 3.85 || previousHeight >= 3.85)) {
    state.biomes[idx] = natural;
    if (height >= 3.85 || natural === BIOME_ENUM.sand) {
      state.crops[idx] = 0;
      if (height >= 6.9 || natural === BIOME_ENUM.sand) state.trees[idx] = 0;
      state.fertility[idx] = Math.min(state.fertility[idx], height >= 3.85 ? 0.38 : 0.29);
    }
  } else {
    state.biomes[idx] = previousBiome;
  }
}

export function applyWorldBoxPower(
  state: WorldBoxState,
  powerId: PowerId,
  wx: number,
  wz: number,
  brushRadiusOrOpts: number | Partial<BrushOptions>,
  actorFaction: 'player' | 'bot' = 'player',
): StepResult {
  if ((actorFaction !== 'player' && actorFaction !== 'bot') ||
      (typeof brushRadiusOrOpts !== 'number' &&
        (!brushRadiusOrOpts || typeof brushRadiusOrOpts !== 'object' || Array.isArray(brushRadiusOrOpts)))) {
    return {terrainDirty: false, entitiesChanged: false, soundCue: null, toast: 'Invalid caster or brush parameters.'};
  }
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing' && powerId !== 'inspect') {
    return {
      terrainDirty: false,
      entitiesChanged: false,
      soundCue: null,
      toast: `Match concluded (${state.matchOutcome}). Click Continue in Sandbox or Rematch.`,
    };
  }

  const ws = state.worldSize || WORLD_SIZE;
  const tileSize = ws / GRID_SIZE;
  const rawOpts: Partial<BrushOptions> =
    typeof brushRadiusOrOpts === 'number'
      ? {
          sizeKey: inferSizeKey(state, brushRadiusOrOpts),
          radius: brushRadiusOrOpts,
          strength: 1.0,
          quantity: actorFaction === 'player' && state.mode === 'sandbox' ? state.sandboxRules.spawnCount : 1,
          density: 'moderate',
        }
      : {
          sizeKey:
            brushRadiusOrOpts.sizeKey ??
            (brushRadiusOrOpts.radius !== undefined ? inferSizeKey(state, brushRadiusOrOpts.radius) : 'M'),
          radius:
            brushRadiusOrOpts.radius ??
            getWorldBrushRadius(state, brushRadiusOrOpts.sizeKey ?? 'M'),
          strength: brushRadiusOrOpts.strength ?? 1.0,
          quantity:
            brushRadiusOrOpts.quantity ??
            (actorFaction === 'player' && state.mode === 'sandbox' ? state.sandboxRules.spawnCount : 1),
          density: brushRadiusOrOpts.density ?? 'moderate',
        };

  const estimate = estimateBrushAction(state, powerId, wx, wz, rawOpts, actorFaction);
  if (!estimate.validInput || !estimate.validTarget) {
    return {
      terrainDirty: false,
      entitiesChanged: false,
      soundCue: null,
      toast: estimate.invalidReason ?? 'Invalid brush parameters or target.',
    };
  }

  const normOpts = estimate.normalizedOpts;
  const brushRadius = normOpts.radius;
  const spec = POWER_SPECS[powerId];
  const actorKId = actorFaction === 'player' ? state.playerKingdomId : state.botKingdomId;
  const actorK = actorKId ? state.kingdoms[actorKId] : null;
  const unlimited =
    actorFaction === 'player' &&
    state.mode === 'sandbox' &&
    state.sandboxRules.unlimitedResources;

  const {gx: cgx, gz: cgz} = worldToGrid(wx, wz, ws);
  const tileRad = Math.max(1, Math.ceil(brushRadius / tileSize));
  const tileIdx = cgz * GRID_SIZE + cgx;

  if (state.mode === 'versus_bot' && state.matchPhase === 'setup') {
    const zone = state.setupZone[tileIdx];
    const targetZone = actorFaction === 'player' ? 1 : 2;
    const isOffensiveDisaster =
      powerId === 'bomb' ||
      powerId === 'tsar_bomb' ||
      powerId === 'meteor' ||
      powerId === 'antimatter' ||
      powerId === 'volcano' ||
      powerId === 'earthquake' ||
      powerId === 'tornado' ||
      powerId === 'flood' ||
      powerId === 'lightning' ||
      powerId === 'fire' ||
      powerId === 'madness' ||
      powerId === 'whisper_war';

    if (isOffensiveDisaster) {
      return {
        terrainDirty: false,
        entitiesChanged: false,
        soundCue: null,
        toast: 'Ceasefire active during Preparation! Click START BATTLE to launch offensive attacks.',
      };
    }

    if (zone !== targetZone && powerId !== 'inspect') {
      return {
        terrainDirty: false,
        entitiesChanged: false,
        soundCue: null,
        toast:
          actorFaction === 'player'
            ? 'Rival Territory! During Preparation, build & sculpt inside your own Blue territory half.'
            : 'Outside Bot territory during setup.',
      };
    }
  }

  if (!unlimited && !estimate.affordable) {
    return {
      terrainDirty: false,
      entitiesChanged: false,
      soundCue: null,
      toast: `Insufficient resources for ${spec.label}: ${estimate.invalidReason}`,
    };
  }
  if (!unlimited && !actorK && state.mode === 'versus_bot' && estimate.essenceCost > 0) {
    return {
      terrainDirty: false,
      entitiesChanged: false,
      soundCue: null,
      toast: 'Found your Capital first to channel Divine Essence!',
    };
  }

  const rngObj = createSeededRng(state.rngState);
  const rng = rngObj.next;

  let terrainDirty = false;
  let heightsDirty = false;
  let floraDirty = false;
  let entitiesChanged = false;
  let soundCue: StepResult['soundCue'] = 'power';
  let toast: string | null = null;
  let spent = true;
  let totalGoldSpent = estimate.goldCost;
  let totalEssenceSpent = estimate.essenceCost;

  const forEachBrushTile = (fn: (idx: number, gx: number, gz: number, falloff: number) => void) => {
    for (let dz = -tileRad; dz <= tileRad; dz++) {
      for (let dx = -tileRad; dx <= tileRad; dx++) {
        const gx = cgx + dx;
        const gz = cgz + dz;
        if (gx < 0 || gx >= GRID_SIZE || gz < 0 || gz >= GRID_SIZE) continue;
        if (state.mode === 'versus_bot' && state.matchPhase === 'setup') {
          const zReq = actorFaction === 'player' ? 1 : 2;
          if (state.setupZone[gz * GRID_SIZE + gx] !== zReq) continue;
        }
        const dist = Math.hypot(dx, dz) * tileSize;
        if (dist >= brushRadius) continue;
        const falloff = Math.max(0.12, 1 - dist / brushRadius);
        fn(gz * GRID_SIZE + gx, gx, gz, falloff);
      }
    }
  };

  const placeKingdomBuilding = (kind: BuildingKind, label: string): boolean => {
    if (!actorK) {
      toast = 'Found your Kingdom Capital first before constructing buildings!';
      spent = false;
      return false;
    }
    const terrNum = state.territory[tileIdx];
    if (terrNum > 0) {
      const ownerCity = Object.values(state.cities).find((c) => c.numericId === terrNum);
      if (ownerCity && ownerCity.kingdomId !== actorK.id) {
        toast = 'Enemy Territory! Cannot construct inside rival borders.';
        spent = false;
        return false;
      }
    }
    if (!isSolidDrySite(state, wx, wz, 0.15) || floodDepthAt(state, wx, wz) > 0.15) {
      toast = 'Invalid Terrain: buildings require solid dry land!';
      spent = false;
      return false;
    }
    if (state.buildings.some((b) => b.hp > 0 &&
        Math.hypot(b.x - wx, b.z - wz) < Math.max(2.6, buildingRadius(b) + buildingRadius({kind}) + 0.45))) {
      toast = 'Location Occupied: too close to an existing building!';
      spent = false;
      return false;
    }
    if (kind === 'mine' && countNearbyOre(state, cgx, cgz, 3) < 0.08) {
      toast = 'Missing Ore Deposit! Build Ore Mines near Mountains, Volcanoes, or Star-Iron Craters.';
      spent = false;
      return false;
    }

    const kCities = Object.values(state.cities).filter((c) => c.kingdomId === actorK.id);
    if (kCities.length === 0) {
      toast = 'No active city to anchor this building!';
      spent = false;
      return false;
    }
    let nearCity = kCities[0];
    let bestCityDist = Math.hypot(nearCity.x - wx, nearCity.z - wz);
    for (let ci = 1; ci < kCities.length; ci++) {
      const d = Math.hypot(kCities[ci].x - wx, kCities[ci].z - wz);
      if (d < bestCityDist) {
        bestCityDist = d;
        nearCity = kCities[ci];
      }
    }
    if (bestCityDist > 95 && state.mode === 'versus_bot') {
      toast = 'Too far from friendly cities! Expand territory or use Found Colony first.';
      spent = false;
      return false;
    }

    state.trees[tileIdx] = 0;
    if (kind === 'farm') {
      plantFarmPlots(state, cgx, cgz);
    }
    const maxHp = actorK.upgrades.includes('masonry') ? 320 : 220;
    const hHere = sampleWorldHeight(state, wx, wz);
    state.buildings.push({
      id: `bld-${state.nextId++}`,
      kind,
      cityId: nearCity.id,
      kingdomId: actorK.id,
      race: nearCity.race,
      gx: cgx,
      gz: cgz,
      x: wx,
      y: hHere,
      z: wz,
      level: 1,
      hp: maxHp,
      maxHp,
      fireCooldown: 0,
      supplyLevel: 100,
    });
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const nx = cgx + dx;
        const nz = cgz + dz;
        if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
          const nIdx = nz * GRID_SIZE + nx;
          if (state.heights[nIdx] > -0.1 && state.territory[nIdx] === 0) {
            state.territory[nIdx] = nearCity.numericId;
          }
        }
      }
    }
    terrainDirty = true;
    floraDirty = true;
    entitiesChanged = true;
    soundCue = 'coin';
    toast = `Built ${label} in ${nearCity.name}!`;
    return true;
  };

  switch (powerId) {
    case 'spawn_bot_rival': {
      if (state.mode !== 'sandbox' || actorFaction !== 'player') {
        toast = 'Summon Rival God from Sandbox.';
        spent = false;
        break;
      }
      if (!isSolidDrySite(state, wx, wz, 0.25)) {
        toast = 'Invalid Terrain: place Rival Bot fortress on solid dry land!';
        spent = false;
        break;
      }
      const existingBot = state.botKingdomId ? state.kingdoms[state.botKingdomId] : null;
      const existingBotCities = existingBot
        ? Object.values(state.cities).filter((c) => c.kingdomId === existingBot.id)
        : [];
      if (existingBot && existingBotCities.length > 0) {
        toast = `Rival Bot (${existingBot.name}) is already active!`;
        spent = false;
        break;
      }
      const botCity = foundKingdomAtTile(state, cgx, cgz, state.botPlannedRace || 'orc', rng, {
        faction: 'bot',
        colorOverride: '#dc2626',
        customKingdomName: 'Crimson Overlord (Bot)',
      });
      if (botCity) {
        state.botKingdomId = botCity.kingdomId;
        state.mode = 'versus_bot';
        state.matchOutcome = 'ongoing';
        state.matchPhase = 'active';
        if (state.playerKingdomId && state.kingdoms[state.playerKingdomId]) {
          setKingdomDiplomacy(state, state.playerKingdomId, botCity.kingdomId, 'war');
          toast = `Rival Bot (${botCity.name}) entered at WAR!`;
        } else {
          toast = `Rival Bot (${botCity.name}) placed!`;
        }
        terrainDirty = true;
        entitiesChanged = true;
      }
      break;
    }

    case 'found_colony': {
      if (!actorK) {
        toast = 'Found your Kingdom Capital first before creating colonies!';
        spent = false;
        break;
      }
      const enemyNear = Object.values(state.cities).some(
        (ec) => ec.kingdomId !== actorK.id && Math.hypot(ec.x - wx, ec.z - wz) < 72,
      );
      const terrOwner =
        state.territory[tileIdx] > 0
          ? Object.values(state.cities).find((c) => c.numericId === state.territory[tileIdx])
          : null;
      if (enemyNear || (terrOwner && terrOwner.kingdomId !== actorK.id)) {
        toast = 'Enemy Territory! Cannot found colonies inside rival territory.';
        spent = false;
        break;
      }
      if (!isSolidDrySite(state, wx, wz, 0.2) || floodDepthAt(state, wx, wz) > 0.15) {
        toast = 'Invalid Terrain: colonies require solid flat dry land!';
        spent = false;
        break;
      }
      if (Object.values(state.cities).some((c) => Math.hypot(c.x - wx, c.z - wz) < 38)) {
        toast = 'Too close to an existing city! Place colonies farther afield.';
        spent = false;
        break;
      }
      const newCityId = `city-${state.nextId++}`;
      const numId = state.nextTerritoryId++;
      const cname = makeRaceName(actorK.race, rng);
      state.cities[newCityId] = {
        id: newCityId,
        numericId: numId,
        name: cname,
        kingdomId: actorK.id,
        race: actorK.race,
        color: actorK.color,
        gx: cgx,
        gz: cgz,
        x: wx,
        z: wz,
        wood: 45,
        stone: 25,
        ore: 0,
        metal: 5,
        food: 42,
        water: 100,
        waterIncome: 0,
        waterExpense: 0,
        gold: 20,
        knowledge: 0,
        population: 4,
        childrenCount: 0,
        housingCap: 16,
        morale: actorK.morale,
        health: 92,
        unrest: 5,
        foodIncome: 0,
        foodExpense: 0,
        isCapital: !actorK.capitalCityId,
        foundedAtMonth: (state.year - 1) * 12 + state.month,
        foundedYear: state.year,
      };
      for (let dz = -4; dz <= 4; dz++) {
        for (let dx = -4; dx <= 4; dx++) {
          const nx = cgx + dx;
          const nz = cgz + dz;
          if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
            const nIdx = nz * GRID_SIZE + nx;
            if (state.heights[nIdx] > -0.1 && state.territory[nIdx] === 0) state.territory[nIdx] = numId;
          }
        }
      }
      state.buildings.push({
        id: `bld-${state.nextId++}`,
        kind: 'farm',
        cityId: newCityId,
        kingdomId: actorK.id,
        race: actorK.race,
        gx: cgx,
        gz: cgz,
        x: wx,
        y: sampleWorldHeight(state, wx, wz),
        z: wz,
        level: 1,
        hp: 210,
        maxHp: 210,
      });
      plantFarmPlots(state, cgx, cgz);
      for (let i = 0; i < 4; i++) {
        const role = i < 2 ? 'farmer' : i === 2 ? 'heavy' : 'archer';
        state.units.push(
          createUnitEntity(state, actorK.race, wx + (rng() - 0.5) * 4, wz + (rng() - 0.5) * 4, role, actorK.id, newCityId, rng),
        );
      }
      if (!actorK.capitalCityId) actorK.capitalCityId = newCityId;
      syncCityDemographics(state);
      addWorldEvent(state, 'Kingdom', `${actorK.name} founded colony ${cname}!`, {x: wx, z: wz});
      toast = `Founded Colony ${cname}! (-${COLONY_GOLD_COST}g)`;
      entitiesChanged = true;
      terrainDirty = true;
      floraDirty = true;
      soundCue = 'coin';
      break;
    }

    case 'rally_flag':
      if (actorK) {
        const r = issueMilitaryOrder(state, actorK.id, 'rally', wx, wz);
        toast = r.message;
        if (r.ok) entitiesChanged = true;
        else spent = false;
      } else {
        toast = 'Found a Kingdom first!';
        spent = false;
      }
      break;

    case 'hold_flag':
      if (actorK) {
        const r = issueMilitaryOrder(state, actorK.id, 'hold', wx, wz);
        toast = r.message;
        if (r.ok) entitiesChanged = true;
        else spent = false;
      } else {
        toast = 'Found a Kingdom first!';
        spent = false;
      }
      break;

    case 'build_tower': placeKingdomBuilding('tower', 'Watchtower'); break;
    case 'build_mine': placeKingdomBuilding('mine', 'Ore Mine'); break;
    case 'build_market': placeKingdomBuilding('market', 'Trade Market'); break;
    case 'build_barracks': placeKingdomBuilding('barracks', 'Barracks'); break;
    case 'build_farm': placeKingdomBuilding('farm', 'Granary Farm'); break;
    case 'build_granary': placeKingdomBuilding('granary', 'Granary'); break;
    case 'build_academy': placeKingdomBuilding('academy', 'Academy'); break;
    case 'build_workshop': placeKingdomBuilding('workshop', 'Workshop'); break;
    case 'build_sanctuary': placeKingdomBuilding('sanctuary', 'Sanctuary'); break;
    case 'build_shelter': placeKingdomBuilding('shelter', 'Disaster Shelter'); break;

    case 'spawn_heavy':
    case 'spawn_scout':
    case 'spawn_champion': {
      if (state.heights[tileIdx] <= 0.1 || !actorK) {
        toast = !actorK ? 'Found a Kingdom first!' : 'Deploy ground units on dry land!';
        spent = false;
        break;
      }
      if (state.mode === 'versus_bot' && !unlimited) {
        const dep = isFriendlyDeploymentAllowed(state, actorK, wx, wz, tileIdx);
        if (!dep.allowed) {
          toast = dep.reason ?? 'Must deploy inside friendly territory!';
          spent = false;
          break;
        }
      }
      const nearCity = estimate.rations?.city ??
        Object.values(state.cities).find((c) => c.kingdomId === actorK.id && Math.hypot(c.x - wx, c.z - wz) < 55) ??
        Object.values(state.cities).find((c) => c.kingdomId === actorK.id);
      const count = estimate.estimatedEntities;
      for (let q = 0; q < count; q++) {
        const ox = wx + (rng() - 0.5) * 3.5;
        const oz = wz + (rng() - 0.5) * 3.5;
        if (powerId === 'spawn_champion') {
          const champ = createUnitEntity(state, actorK.race, ox, oz, 'heavy', actorK.id, nearCity?.id ?? null, rng);
          champ.name = `Champion ${champ.name}`;
          champ.traits.push('Champion', 'Blessed');
          champ.maxHp = Math.round(champ.maxHp * 2.1);
          champ.hp = champ.maxHp;
          champ.damage = Math.round(champ.damage * 1.8);
          champ.lifeEvents.push(`Summoned by divine grace in Year ${state.year}`);
          state.units.push(champ);
        } else {
          const role = powerId === 'spawn_heavy' ? 'heavy' : 'scout';
          state.units.push(createUnitEntity(state, actorK.race, ox, oz, role, actorK.id, nearCity?.id ?? null, rng));
        }
      }
      syncCityDemographics(state);
      entitiesChanged = true;
      toast =
        powerId === 'spawn_champion'
          ? `Summoned ${count} Champion(s)!`
          : `Deployed ${count} ${powerId === 'spawn_heavy' ? 'Heavy Guard(s)' : 'Recon Scout(s)'}!`;
      break;
    }

    case 'raise_land':
    case 'lower_land':
    case 'flatten_land':
    case 'shallow_water':
    case 'deep_ocean': {
      const targetHeight = Math.max(0.35, state.heights[tileIdx]);
      forEachBrushTile((idx, _, gz, falloff) => {
        const before = state.heights[idx];
        const strength = normOpts.strength;
        switch (powerId) {
          case 'raise_land': state.heights[idx] = Math.min(13, before + 1.15 * strength * falloff); break;
          case 'lower_land': state.heights[idx] = Math.max(-5, before - 1.15 * strength * falloff); break;
          case 'flatten_land': {
            const blend = Math.min(1, Math.sqrt(falloff) * 0.88 * strength);
            state.heights[idx] = before + (targetHeight - before) * blend;
            break;
          }
          case 'shallow_water': state.heights[idx] = Math.min(before, Math.max(-4.8, Math.min(-0.35, before - 0.85 * strength))); break;
          case 'deep_ocean': state.heights[idx] = Math.min(before, -2.8); break;
        }
        reconcileElevationEdit(state, idx, before, gz);
      });
      invalidateNavCache(state);
      const displaced = cleanupOrphanedCitiesAndKingdoms(state);
      syncCityDemographics(state);
      entitiesChanged ||= displaced || powerId !== 'raise_land';
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      if (powerId === 'flatten_land') toast = `Flattened terrain toward ${targetHeight.toFixed(1)}m.`;
      break;
    }

    case 'sand':
      forEachBrushTile((idx) => {
        if (state.heights[idx] < 0.25) state.heights[idx] = 0.28;
        state.moisture[idx] = Math.min(0.32, state.moisture[idx]);
        state.biomes[idx] = BIOME_ENUM.sand;
        state.fertility[idx] = 0.25;
        state.trees[idx] = 0;
        state.crops[idx] = 0;
      });
      invalidateNavCache(state);
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      break;

    case 'plains':
      forEachBrushTile((idx) => {
        if (state.heights[idx] <= 0.15) return;
        state.moisture[idx] = Math.max(0.48, state.moisture[idx]);
        state.fertility[idx] = Math.min(1.0, Math.max(0.75, state.fertility[idx] + 0.15 * normOpts.strength));
        state.biomes[idx] = BIOME_ENUM.plains;
        state.trees[idx] = 0;
      });
      invalidateNavCache(state);
      terrainDirty = true;
      floraDirty = true;
      break;

    case 'gravel_soil': {
      forEachBrushTile((idx) => {
        if (state.heights[idx] <= 0.15 || state.biomes[idx] === BIOME_ENUM.lava) return;
        state.biomes[idx] = BIOME_ENUM.gravel;
        state.moisture[idx] = Math.min(0.27, state.moisture[idx]);
        state.fertility[idx] = Math.min(0.24, state.fertility[idx]);
        state.trees[idx] = 0;
        state.crops[idx] = 0;
      });
      invalidateNavCache(state);
      terrainDirty = true;
      floraDirty = true;
      break;
    }

    case 'forest_soil': {
      const prob = DENSITY_PROBS[normOpts.density];
      let planted = 0;
      forEachBrushTile((idx, _, gz) => {
        if (state.heights[idx] <= 0.15 || state.heights[idx] >= 4.8 || state.biomes[idx] === BIOME_ENUM.lava) return;
        state.moisture[idx] = Math.max(0.72, state.moisture[idx]);
        state.fertility[idx] = Math.max(0.78, state.fertility[idx]);
        state.biomes[idx] = BIOME_ENUM.forest;
        state.crops[idx] = 0;
        if (state.trees[idx] === 0 && rng() < prob) {
          const nz = Math.abs((gz / GRID_SIZE) * 2 - 1);
          state.trees[idx] = state.heights[idx] > 3.2 || nz > 0.65 ? 2 : 1;
          planted++;
        }
      });
      if (actorK) {
        actorK.divineAttitude.ecologicalCare = Math.min(100, actorK.divineAttitude.ecologicalCare + 3);
      }
      terrainDirty = true;
      floraDirty = true;
      invalidateNavCache(state);
      toast = `Created ${normOpts.density} forest (+${planted} trees across ${estimate.eligibleTiles} eligible tiles).`;
      break;
    }

    case 'mountain':
      forEachBrushTile((idx, _, gz, f) => {
        const before = state.heights[idx];
        state.heights[idx] = Math.min(13.0, Math.max(3.8, state.heights[idx] + 1.8 * normOpts.strength * f));
        state.trees[idx] = 0;
        state.crops[idx] = 0;
        reconcileElevationEdit(state, idx, before, gz);
        state.fertility[idx] = Math.min(0.38, state.fertility[idx]);
        state.ore[idx] = Math.min(1.0, state.ore[idx] + 0.18 * f);
        state.biomes[idx] = state.heights[idx] > 6.5 ? BIOME_ENUM.snow : BIOME_ENUM.mountain;
      });
      invalidateNavCache(state);
      cleanupOrphanedCitiesAndKingdoms(state);
      syncCityDemographics(state);
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      break;

    case 'vortex': {
      const snap = new Float32Array(state.heights);
      forEachBrushTile((idx, gx, gz, f) => {
        const dx = gx - cgx;
        const dz = gz - cgz;
        const sx = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(cgx + dx * 0.8 - dz * 0.45)));
        const sz = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(cgz + dx * 0.45 + dz * 0.8)));
        const sIdx = sz * GRID_SIZE + sx;
        state.heights[idx] = state.heights[idx] * (1 - f * 0.7) + snap[sIdx] * (f * 0.7);
        reconcileElevationEdit(state, idx, snap[idx], gz);
      });
      invalidateNavCache(state);
      cleanupOrphanedCitiesAndKingdoms(state);
      syncCityDemographics(state);
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      break;
    }

    case 'sponge':
      forEachBrushTile((idx) => {
        state.fires[idx] = 0;
        state.crops[idx] = 0;
        state.trees[idx] = 0;
        state.pollution[idx] = 0;
        state.territory[idx] = 0;
        if (state.biomes[idx] === BIOME_ENUM.lava || state.biomes[idx] === BIOME_ENUM.scorched) {
          state.biomes[idx] = state.heights[idx] > 0 ? BIOME_ENUM.plains : BIOME_ENUM.shallow_water;
        }
      });
      state.buildings = state.buildings.filter((b) => Math.hypot(b.x - wx, b.z - wz) > brushRadius);
      state.units = state.units.filter((u) => Math.hypot(u.x - wx, u.z - wz) > brushRadius);
      cleanupOrphanedCitiesAndKingdoms(state);
      syncCityDemographics(state);
      terrainDirty = true;
      floraDirty = true;
      entitiesChanged = true;
      break;

    case 'plant_trees': {
      // Strictly respects circular brushRadius AND setupZone territory!
      const candidateTiles: number[] = [];
      forEachBrushTile((idx) => {
        if (state.heights[idx] > 0.15 && state.heights[idx] < 4.6 && state.trees[idx] === 0 && state.biomes[idx] !== BIOME_ENUM.lava) {
          candidateTiles.push(idx);
        }
      });
      if (candidateTiles.length === 0) {
        toast = 'No empty suitable dry land inside brush for trees!';
        spent = false;
        break;
      }
      candidateTiles.sort((a, b) => {
        const da = Math.hypot((a % GRID_SIZE) - cgx, Math.floor(a / GRID_SIZE) - cgz);
        const db = Math.hypot((b % GRID_SIZE) - cgx, Math.floor(b / GRID_SIZE) - cgz);
        return da - db;
      });
      const want = Math.min(normOpts.quantity, candidateTiles.length);
      for (let t = 0; t < want; t++) {
        const idx = candidateTiles[t];
        const b = state.biomes[idx];
        state.trees[idx] = b === BIOME_ENUM.sand ? 3 : b === BIOME_ENUM.snow || state.heights[idx] > 3.2 ? 2 : 1;
        if (b === BIOME_ENUM.plains) state.biomes[idx] = BIOME_ENUM.forest;
      }
      // Price strictly matches estimate.essenceCost when want === estimatedEntities!
      const baseCost = getEffectiveBasePowerCost(actorK, 'plant_trees').essenceCost;
      totalEssenceSpent = unlimited ? 0 : baseCost * want;
      terrainDirty = true;
      floraDirty = true;
      toast = `Planted ${want} tree(s).`;
      break;
    }

    case 'plant_wheat':
      forEachBrushTile((idx) => {
        if (state.heights[idx] > 0.15 && state.heights[idx] < 3.6 && canGrowCrops(state, idx)) {
          state.crops[idx] = 1.0;
        }
      });
      terrainDirty = true;
      floraDirty = true;
      break;

    case 'rain_cloud':
    case 'snow_cloud':
      state.weatherZones.push({
        id: `wz-${state.nextId++}`,
        x: wx,
        z: wz,
        vx: (rng() - 0.5) * 2.2,
        vz: (rng() - 0.5) * 2.2,
        life: 0,
        maxLife: 12 + 4 * normOpts.strength,
        isSnow: powerId === 'snow_cloud',
      });
      entitiesChanged = true;
      soundCue = 'rain';
      toast = powerId === 'snow_cloud' ? 'Summoned Snowstorm' : 'Summoned Cleansing Rain';
      if (powerId === 'rain_cloud' && actorK) {
        const nearby = Object.values(state.cities).filter((city) => city.kingdomId === actorK.id &&
          Math.hypot(city.x - wx, city.z - wz) < 28);
        let collected = 0;
        for (const city of nearby) {
          const capacity = getCityWaterCapacity(state.buildings.filter((b) =>
            b.cityId === city.id && b.kind === 'granary' && b.hp > 0).length);
          const amount = Math.max(0, Math.min(12, capacity - city.water));
          city.water += amount;
          collected += amount;
        }
        if (collected > 0) toast = `Rain collected ${Math.round(collected)} Water for nearby settlements.`;
      }
      break;

    case 'lightning':
      state.lightnings.push({
        id: `lgt-${state.nextId++}`,
        x: wx,
        y: Math.max(0, sampleWorldHeight(state, wx, wz)),
        z: wz,
        age: 0,
        maxAge: 0.45,
      });
      triggerExplosion(state, wx, wz, 5.2, 0.35, '#93c5fd', false, actorKId, false, false, normOpts.strength);
      for (const u of state.units) {
        if (u.hp > 0 && (!actorKId || u.kingdomId === actorKId) &&
            Math.hypot(u.x - wx, u.z - wz) < 6.0 && !u.traits.includes('Blessed')) {
          u.traits.push('Blessed');
          u.damage = Math.round(u.damage * 1.25);
        }
      }
      entitiesChanged = true;
      soundCue = 'lightning';
      terrainDirty = true;
      break;

    case 'flood': {
      const result = planFlood(state, wx, wz, brushRadius, Math.max(0.5, Math.min(2.5, normOpts.strength)), 'cast');
      if (!result) {
        spent = false;
        toast = 'Choose low ground near a floodable basin.';
        break;
      }
      startFlood(state, result);
      terrainDirty = floraDirty = entitiesChanged = true;
      soundCue = 'rain';
      toast = 'Floodwaters are rising. Move ground units uphill.';
      addWorldEvent(state, 'Disaster', toast, {x: wx, z: wz});
      break;
    }

    case 'tornado': {
      const intensity = Math.max(0.25, Math.min(2.5, (state.sandboxRules?.disasterIntensity ?? 1.0) * normOpts.strength));
      state.tornadoes.push({
        id: `tor-${state.nextId++}`,
        x: wx,
        z: wz,
        vx: (rng() - 0.5) * 4.5,
        vz: (rng() - 0.5) * 4.5,
        life: 0,
        maxLife: 14 + 4 * intensity,
        scale: (1 + brushRadius * 0.05) * (0.65 + 0.35 * intensity),
      });
      const surge = planFlood(state, wx, wz, Math.max(45, brushRadius * 1.2), intensity, 'surge');
      if (surge) {
        startFlood(state, surge);
        terrainDirty = floraDirty = true;
        addWorldEvent(state, 'Disaster', 'A coastal cyclone drove a storm surge ashore.', {x: wx, z: wz});
      }
      addWorldEvent(state, 'Disaster', 'A roaring tornado touched down!', {x: wx, z: wz});
      entitiesChanged = true;
      toast = 'Unleashed Tornado!';
      break;
    }

    case 'earthquake': {
      const intensity = Math.max(0.25, Math.min(2.5, (state.sandboxRules?.disasterIntensity ?? 1.0) * normOpts.strength));
      forEachBrushTile((idx, _, gz, f) => {
        const before = state.heights[idx];
        state.heights[idx] = Math.max(-4, Math.min(12, before + (rng() - 0.45) * 2.8 * f * intensity));
        state.ore[idx] = Math.min(1.0, state.ore[idx] + 0.12 * f * intensity);
        reconcileElevationEdit(state, idx, before, gz);
      });
      let casualties = 0;
      for (const unit of state.units) {
        const distance = Math.hypot(unit.x - wx, unit.z - wz);
        if (unit.hp <= 0 || distance >= brushRadius || unit.kind === 'dragon' || unit.kind === 'ufo') continue;
        const force = (1 - distance / brushRadius) * intensity;
        const sheltered = state.buildings.some((b) => b.kind === 'shelter' && b.hp > 0 &&
          b.kingdomId === unit.kingdomId && Math.hypot(b.x - unit.x, b.z - unit.z) <= 8);
        unit.hp -= Math.max(1, Math.round(155 * force * (sheltered ? 0.45 : 1)));
        unit.hitFlashTimer = 0.4;
        if (unit.hp <= 0) casualties++;
        entitiesChanged = true;
      }
      invalidateNavCache(state);
      for (const b of state.buildings) {
        const distance = Math.hypot(b.x - wx, b.z - wz);
        if (distance >= brushRadius) continue;
        const armor = b.kind === 'shelter' || state.kingdoms[b.kingdomId]?.upgrades.includes('masonry') ? 0.6 : 1;
        b.hp -= Math.round(115 * (1 - distance / brushRadius) * intensity * armor);
      }
      cleanupOrphanedCitiesAndKingdoms(state);
      syncCityDemographics(state);
      soundCue = 'explosion';
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      entitiesChanged = true;
      toast = casualties > 0 ? `Earthquake killed ${casualties} ground units.` : 'Earthquake fractured the terrain.';
      break;
    }

    case 'volcano':
      forEachBrushTile((idx, gx, gz, f) => {
        const dist = Math.hypot(gx - cgx, gz - cgz);
        if (dist <= 1.6) {
          state.heights[idx] = Math.min(13, Math.max(5.5, state.heights[idx] + 2.4 * normOpts.strength));
          state.biomes[idx] = BIOME_ENUM.lava;
          state.trees[idx] = 0;
          state.crops[idx] = 0;
          state.fires[idx] = 1;
          state.ore[idx] = Math.min(1.2, state.ore[idx] + 0.45);
        } else {
          state.heights[idx] = Math.min(12.0, state.heights[idx] + 3.2 * f * normOpts.strength);
          state.biomes[idx] = state.heights[idx] > 4.5 ? BIOME_ENUM.mountain : BIOME_ENUM.scorched;
          state.fertility[idx] = Math.min(1.0, state.fertility[idx] + 0.35 * f);
          state.ore[idx] = Math.min(1.0, state.ore[idx] + 0.25 * f);
          state.trees[idx] = 0;
          state.crops[idx] = 0;
          if (f > 0.30 && state.heights[idx] > 0) state.fires[idx] = Math.max(state.fires[idx], f);
        }
      });
      for (const unit of state.units) {
        const distance = Math.hypot(unit.x - wx, unit.z - wz);
        if (unit.hp <= 0 || distance >= brushRadius || unit.kind === 'dragon' || unit.kind === 'ufo') continue;
        unit.hp -= (unit.traits.includes('Fireproof') ? 34 : 133) * Math.min(1.7, normOpts.strength) * (1 - distance / brushRadius);
        unit.hitFlashTimer = 0.45;
      }
      invalidateNavCache(state);
      cleanupOrphanedCitiesAndKingdoms(state);
      syncCityDemographics(state);
      entitiesChanged = true;
      addWorldEvent(state, 'Disaster', 'A fiery volcano erupted, enriching future soil & ore!', {x: wx, z: wz});
      soundCue = 'explosion';
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      toast = 'Volcano Erupted!';
      break;

    case 'fire':
      forEachBrushTile((idx) => {
        if (state.heights[idx] > 0) state.fires[idx] = 1.0;
      });
      soundCue = 'explosion';
      terrainDirty = true;
      floraDirty = true;
      break;

    case 'spawn_human':
    case 'spawn_elf':
    case 'spawn_dwarf':
    case 'spawn_orc': {
      const race: RaceType =
        powerId === 'spawn_human'
          ? 'human'
          : powerId === 'spawn_elf'
            ? 'elf'
            : powerId === 'spawn_dwarf'
              ? 'dwarf'
              : 'orc';
      if (state.heights[tileIdx] <= 0.1) {
        toast = 'Invalid Terrain: click on dry land to deploy forces!';
        spent = false;
        break;
      }

      if (state.mode === 'versus_bot' && actorK) {
        // Explicit separation: reinforcing friendly cities ONLY! (Use Found Colony for new settlements!)
        const dep = isFriendlyDeploymentAllowed(state, actorK, wx, wz, tileIdx);
        if (!dep.allowed) {
          toast = dep.reason ?? 'Requires friendly territory! (Use Found Colony to expand elsewhere)';
          spent = false;
          break;
        }
        const targetCity = estimate.rations?.city ?? dep.nearCity;
        const totalSpawn = estimate.estimatedEntities;
        for (let i = 0; i < totalSpawn; i++) {
          const role = i % 3 === 0 ? 'heavy' : i % 3 === 1 ? 'archer' : 'soldier';
          state.units.push(
            createUnitEntity(
              state,
              race,
              wx + (rng() - 0.5) * 4,
              wz + (rng() - 0.5) * 4,
              role,
              actorK.id,
              targetCity?.id ?? null,
              rng,
            ),
          );
        }
        syncCityDemographics(state);
        toast = `Deployed ${totalSpawn} ${RACE_SPECS[race].label} to ${targetCity?.name ?? actorK.name}!`;
      } else {
        const nearCity = state.mode === 'sandbox' ? Object.values(state.cities).find(
          (c) => c.race === race && Math.hypot(c.x - wx, c.z - wz) < 42,
        ) : undefined;
        if (nearCity) {
          const totalSpawn = estimate.estimatedEntities;
          for (let i = 0; i < totalSpawn; i++) {
            const role = i % 4 === 0 ? 'heavy' : i % 4 === 1 ? 'archer' : i % 4 === 2 ? 'soldier' : 'citizen';
            state.units.push(
              createUnitEntity(
                state,
                race,
                wx + (rng() - 0.5) * 4,
                wz + (rng() - 0.5) * 4,
                role,
                nearCity.kingdomId,
                nearCity.id,
                rng,
              ),
            );
          }
          syncCityDemographics(state);
          toast = `Reinforced ${nearCity.name} (+${totalSpawn} ${RACE_SPECS[race].label})`;
        } else {
          if (!isSolidDrySite(state, wx, wz, 0.2) || floodDepthAt(state, wx, wz) > 0.15) {
            toast = 'Invalid Terrain: select larger flat dry land to found a Capital!';
            spent = false;
            break;
          }
          const isFirstKingdom = state.mode === 'versus_bot' && actorFaction === 'player' && !state.playerKingdomId;
          const city = foundKingdomAtTile(state, cgx, cgz, race, rng, {
            faction: isFirstKingdom ? 'player' : 'neutral',
          });
          if (city && isFirstKingdom) {
            state.playerKingdomId = city.kingdomId;
            if (state.matchPhase === 'active' && state.botKingdomId && state.kingdoms[state.botKingdomId]) {
              setKingdomDiplomacy(state, city.kingdomId, state.botKingdomId, 'war');
            }
          }
          if (!city) {
            spent = false;
            toast = 'Select clear dry land!';
            break;
          }
          syncCityDemographics(state);
          toast = `Founded ${city.name}!`;
        }
      }
      entitiesChanged = true;
      terrainDirty = true;
      break;
    }

    case 'spawn_sheep':
    case 'spawn_wolf':
    case 'spawn_bear':
    case 'spawn_dragon':
    case 'spawn_ufo':
    case 'spawn_skeleton': {
      const kindMap: Record<string, CreatureKind> = {
        spawn_sheep: 'sheep',
        spawn_wolf: 'wolf',
        spawn_bear: 'bear',
        spawn_dragon: 'dragon',
        spawn_ufo: 'ufo',
        spawn_skeleton: 'skeleton',
      };
      const kind = kindMap[powerId];
      if (kind !== 'dragon' && kind !== 'ufo' && state.heights[tileIdx] <= 0.05) {
        toast = 'Invalid Terrain: place land creatures on dry ground!';
        spent = false;
        break;
      }
      if (state.mode === 'versus_bot' && !unlimited && actorK && kind !== 'sheep') {
        const dep = isFriendlyDeploymentAllowed(state, actorK, wx, wz, tileIdx);
        if (!dep.allowed) {
          toast = `Summon allied creatures inside friendly territory!`;
          spent = false;
          break;
        }
      }
      const alliedKId = kind !== 'sheep' && actorK ? actorK.id : null;
      const alliedCityId = alliedKId
        ? Object.values(state.cities).find((c) => c.kingdomId === alliedKId)?.id ?? null
        : null;
      const count = estimate.estimatedEntities;
      for (let i = 0; i < count; i++) {
        state.units.push(
          createUnitEntity(
            state,
            kind,
            wx + (rng() - 0.5) * 4,
            wz + (rng() - 0.5) * 4,
            kind === 'skeleton' ? 'soldier' : 'beast',
            alliedKId,
            alliedCityId,
            rng,
          ),
        );
      }
      if (kind === 'dragon') {
        addWorldEvent(
          state,
          alliedKId ? 'Kingdom' : 'Disaster',
          alliedKId ? `${actorK?.name} unleashed ${count} Immortal War Dragon(s)!` : 'An Immortal Dragon descended upon the realm!',
          {x: wx, z: wz},
        );
      }
      if (kind === 'ufo') {
        addWorldEvent(
          state,
          alliedKId ? 'Kingdom' : 'Disaster',
          alliedKId ? `${actorK?.name} deployed ${count} Arcane Skyship(s)!` : 'An alien UFO saucer entered airspace!',
          {x: wx, z: wz},
        );
      }
      entitiesChanged = true;
      toast = alliedKId
        ? `Summoned ${count}x Allied ${kind.toUpperCase()} for ${actorK?.name ?? 'your Army'}!`
        : `Spawned ${count}x ${kind.toUpperCase()}!`;
      break;
    }

    case 'bomb':
      triggerExplosion(state, wx, wz, Math.max(5.5, brushRadius * 0.52), 1.4, '#fb923c', false, actorKId, false, false, normOpts.strength);
      soundCue = 'explosion';
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      entitiesChanged = true;
      break;

    case 'tsar_bomb':
      triggerExplosion(state, wx, wz, Math.max(14, brushRadius * 0.95), 3.4, '#f43f5e', true, actorKId, false, false, normOpts.strength);
      addWorldEvent(state, 'Disaster', 'A Mega Bomb reshaped the continent!', {x: wx, z: wz});
      soundCue = 'explosion';
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      entitiesChanged = true;
      toast = 'MEGA BOMB DETONATED!';
      break;

    case 'meteor':
      state.meteors.push({
        id: `met-${state.nextId++}`,
        x: wx + 26,
        y: 48,
        z: wz - 18,
        vx: -14,
        vy: -28,
        vz: 11,
        power: Math.max(9.0, brushRadius * 0.65) * (0.7 + 0.3 * normOpts.strength),
        casterKingdomId: actorKId,
      });
      addWorldEvent(state, 'Disaster', 'A blazing meteor streaked across the heavens!', {x: wx, z: wz});
      entitiesChanged = true;
      toast = 'Meteor Incoming!';
      break;

    case 'antimatter':
      triggerExplosion(state, wx, wz, Math.max(12, brushRadius * 0.8), 6.2, '#38bdf8', true, actorKId, false, true, normOpts.strength);
      addWorldEvent(state, 'Disaster', 'Antimatter annihilated terrain into an abyssal trench!', {x: wx, z: wz});
      soundCue = 'laser';
      terrainDirty = true;
      heightsDirty = true;
      floraDirty = true;
      entitiesChanged = true;
      break;

    case 'blessing': {
      let blessed = 0;
      for (const u of state.units) {
        if (u.hp > 0 && (actorFaction !== 'bot' || u.kingdomId === actorK?.id) &&
            Math.hypot(u.x - wx, u.z - wz) <= brushRadius * 1.25 &&
            (u.hp < u.maxHp || u.traits.includes('Mad') || !u.traits.includes('Blessed'))) {
          u.hp = u.maxHp;
          u.traits = u.traits.filter((t) => t !== 'Mad');
          if (!u.traits.includes('Blessed')) {
            u.traits.push('Blessed');
            u.damage = Math.round(u.damage * 1.25);
            u.maxHp = Math.round(u.maxHp * 1.2);
            u.hp = u.maxHp;
          }
          blessed++;
        }
      }
      if (blessed === 0) {
        toast = 'No living units need Blessing in this area.';
        spent = false;
      } else {
        if (actorK) actorK.divineAttitude.gratitude = Math.min(100, actorK.divineAttitude.gratitude + 4);
        entitiesChanged = true;
        toast = `Blessed ${blessed} unit(s) with vitality!`;
      }
      break;
    }

    case 'madness': {
      let count = 0;
      for (const u of state.units) {
        if (u.hp > 0 && !u.traits.includes('Mad') && Math.hypot(u.x - wx, u.z - wz) <= brushRadius * 1.25) {
          u.traits.push('Mad');
          count++;
        }
      }
      if (count === 0) {
        toast = 'No unaffected living units within the brush.';
        spent = false;
      } else {
        entitiesChanged = true;
        toast = `Inflicted Madness on ${count} unit(s)!`;
      }
      break;
    }

    case 'friendship': {
      const kingdoms = Object.values(state.kingdoms);
      const signers = new Set<string>();
      let treaties = 0;
      for (const [index, a] of kingdoms.entries()) {
        for (const b of kingdoms.slice(index + 1)) {
          const relation = a.relations[b.id];
          if (relation === 'allied' || relation === 'friendly') continue;
          a.relations[b.id] = 'friendly';
          b.relations[a.id] = 'friendly';
          signers.add(a.id);
          signers.add(b.id);
          treaties++;
        }
      }
      if (!treaties) {
        spent = false;
        toast = 'No new trade treaties to sign.';
        break;
      }
      for (const k of kingdoms) {
        if (!signers.has(k.id)) continue;
        if (k.stance === 'attack' && !Object.values(k.relations).includes('war')) {
          clearMilitaryOrders(state, k.id);
          setKingdomStance(state, k.id, 'balanced');
        }
        k.warExhaustion = Math.max(0, k.warExhaustion - 25);
        k.morale = Math.min(100, k.morale + 6);
      }
      for (const city of Object.values(state.cities)) {
        if (signers.has(city.kingdomId)) city.morale = Math.min(100, city.morale + 6);
        if (city.siege && state.kingdoms[city.kingdomId]?.relations[city.siege.attackerId] !== 'war') delete city.siege;
      }
      entitiesChanged = true;
      addWorldEvent(state, 'Kingdom', `Divine Peace brokered ${treaties} trade treaties and raised morale.`);
      toast = `Peace established ${treaties} trade treaties and raised morale.`;
      break;
    }

    case 'whisper_war': {
      const terrNum = state.territory[tileIdx];
      const terrCity =
        terrNum > 0 ? Object.values(state.cities).find((c) => c.numericId === terrNum) : undefined;
      const nearCity =
        terrCity ?? Object.values(state.cities).find((c) => Math.hypot(c.x - wx, c.z - wz) < 32);
      const nearUnit = !nearCity
        ? state.units.find((u) => u.kingdomId && Math.hypot(u.x - wx, u.z - wz) < 14)
        : undefined;
      const targetKingdomId = nearCity?.kingdomId ?? nearUnit?.kingdomId ?? null;

      if (!targetKingdomId) {
        toast = 'Invalid Target: click inside any Kingdom territory or unit to Whisper War!';
        spent = false;
        break;
      }
      if (!state.whisperOriginKingdomId || !state.kingdoms[state.whisperOriginKingdomId]) {
        state.whisperOriginKingdomId = targetKingdomId;
        entitiesChanged = true;
        const k = state.kingdoms[targetKingdomId];
        toast = `Selected ${k?.name ?? 'Kingdom'}. Now click a rival Kingdom!`;
        spent = false;
      } else if (state.whisperOriginKingdomId === targetKingdomId) {
        toast = 'Already selected! Click a different Kingdom to declare War.';
        spent = false;
      } else {
        const origin = state.whisperOriginKingdomId;
        state.whisperOriginKingdomId = null;
        entitiesChanged = true;
        if (state.kingdoms[origin].relations[targetKingdomId] === 'war') {
          spent = false;
          toast = 'These kingdoms are already at war.';
        } else {
          const msg = setKingdomDiplomacy(state, origin, targetKingdomId, 'war');
          spent = Boolean(msg);
          toast = msg || 'These kingdoms could not declare war.';
        }
      }
      break;
    }

    default:
      spent = false;
      break;
  }

  if (spent) {
    if (estimate.rations) {
      const {city, food, water} = estimate.rations;
      city.food -= food;
      city.water -= water;
      if (toast) toast += ` Used ${food} food and ${water} water.`;
    }
    if (!unlimited && actorK) {
      if (totalGoldSpent > 0 || totalEssenceSpent > 0) {
        actorK.gold = Math.max(0, actorK.gold - totalGoldSpent);
        actorK.essence = Math.max(0, actorK.essence - totalEssenceSpent);
        entitiesChanged = true;
      }
    }
    if (actorFaction === 'player' && state.mode === 'versus_bot' && powerId !== 'inspect' &&
        createKingdomVisibility(state, state.botKingdomId)(wx, wz)) {
      state.botAi.observedPlayerPowers[powerId] = (state.botAi.observedPlayerPowers[powerId] ?? 0) + 1;
    }
  }

  commitWorldState(state);
  state.rngState = rngObj.state();
  return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, soundCue, toast};
}

/**
 * Fixed-Step 20 Hz Authoritative Tactical Combat, Building Siege, Projectiles & Environment Clock.
 * - Integer tick progression (`simTimeMs += 50`, `tacticalTickCount += 1`) eliminates FPS rounding drift.
 * - Simultaneous combat applies ALL damage BEFORE determining deaths and rewards, so dead killers NEVER resurrect!
 * - Building attacks happen tactically here rather than waiting 5s for the monthly tick!
 */
function startFlood(state: WorldBoxState, zone: NonNullable<ReturnType<typeof planFlood>>) {
  applyFloodZone(state, zone);
  invalidateNavCache(state);
}

export function stepWorldTacticalTick(
  state: WorldBoxState,
  _dt = TACTICAL_DT,
  simSpeed = 1,
): StepResult {
  let terrainDirty = false;
  let heightsDirty = false;
  let floraDirty = false;
  let entitiesChanged = false;
  let soundCue: StepResult['soundCue'] = null;
  let toast: string | null = null;

  const ws = state.worldSize || WORLD_SIZE;
  const speedFactor = Math.min(8, Math.max(0.25, simSpeed));
  const stepDt = TACTICAL_DT * speedFactor;
  state.simTimeMs += Math.round(TACTICAL_STEP_MS * speedFactor);
  state.simTimeSec = state.simTimeMs / 1000;
  state.tacticalTickCount += 1;
  const tickBucket = state.tacticalTickCount;
  let refugeFootprints: ReturnType<typeof indexBuildingFootprints> | undefined;

  const rngObj = createSeededRng(state.rngState);
  const rng = rngObj.next;

  const unitById = new Map<string, Unit>();
  const TAC_CELL = 32;
  const spatial = new Map<number, Unit[]>();
  const cityByNum = new Map<number, City>();
  for (const c of Object.values(state.cities)) cityByNum.set(c.numericId, c);
  const warTowers = new Map<string, Building[]>();
  const hostileTowers = (kingdom: Kingdom) => {
    let towers = warTowers.get(kingdom.id);
    if (!towers) {
      towers = state.buildings.filter((building) => building.kind === 'tower' && kingdom.relations[building.kingdomId] === 'war');
      warTowers.set(kingdom.id, towers);
    }
    return towers;
  };

  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;
    unitById.set(u.id, u);
    const cx = Math.floor((u.x + ws * 0.5) / TAC_CELL);
    const cz = Math.floor((u.z + ws * 0.5) / TAC_CELL);
    const key = cz * 256 + cx;
    let arr = spatial.get(key);
    if (!arr) {
      arr = [];
      spatial.set(key, arr);
    }
    arr.push(u);
  }

  // Units in the same cell reuse the same candidate list for a given scan radius.
  // Distances and hostility are still checked per unit.
  const nearbyByCell = new Map<number, Unit[]>();
  const queryNear = (x: number, z: number, r: number): Unit[] => {
    const rc = Math.ceil(r / TAC_CELL);
    const cx = Math.floor((x + ws * 0.5) / TAC_CELL);
    const cz = Math.floor((z + ws * 0.5) / TAC_CELL);
    const key = (cz * 256 + cx) * 32 + rc;
    const cached = nearbyByCell.get(key);
    if (cached) return cached;
    const out: Unit[] = [];
    for (let dz = -rc; dz <= rc; dz++) {
      for (let dx = -rc; dx <= rc; dx++) {
        const bucket = spatial.get((cz + dz) * 256 + (cx + dx));
        if (!bucket) continue;
        for (const unit of bucket) out.push(unit);
      }
    }
    nearbyByCell.set(key, out);
    return out;
  };

  interface PendingUnitDamage {
    targetId: string;
    attackerId: string | null;
    attackerKingdomId: string | null;
    damage: number;
    knockX: number;
    knockZ: number;
  }
  interface PendingBuildingDamage {
    building: Building;
    attackerKingdomId: string | null;
    damage: number;
  }
  const pendingHits: PendingUnitDamage[] = [];
  const pendingBuildingHits: PendingBuildingDamage[] = [];

  // 1. Advance Projectiles & Queue Impacts ONLY upon arrival (`progress >= 1.0`)!
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    const tgt = p.targetUnitId ? unitById.get(p.targetUnitId) : undefined;
    if (tgt && tgt.hp > 0) {
      p.tx = tgt.x;
      p.ty = tgt.y + 0.75;
      p.tz = tgt.z;
    }
    p.progress += (p.speed || 2.8) * stepDt;
    p.x = p.x + (p.tx - p.x) * Math.min(1, p.progress * 0.45 + 0.15);
    p.z = p.z + (p.tz - p.z) * Math.min(1, p.progress * 0.45 + 0.15);
    p.y =
      p.y +
      (p.ty - p.y) * Math.min(1, p.progress * 0.45 + 0.15) +
      Math.sin(Math.min(1, p.progress) * Math.PI) * (p.isArrow ? 0.25 : 0.08);

    if (p.progress >= 1.0) {
      const shooter = p.shooterUnitId ? unitById.get(p.shooterUnitId) : undefined;
      const stillHostile = shooter?.traits.includes('Mad') || !p.shooterKingdomId || !tgt?.kingdomId ||
        (state.matchPhase === 'active' &&
          state.kingdoms[p.shooterKingdomId]?.relations[tgt.kingdomId] === 'war');
      if (tgt && tgt.hp > 0 && p.damage > 0 && stillHostile) {
        const blocked =
          (tgt.role === 'heavy' || tgt.role === 'soldier') &&
          pairHash01(p.id, tgt.id, tickBucket) < (tgt.role === 'heavy' ? 0.35 : 0.16);
        if (blocked) tgt.blockTimer = 0.4;
        const dmg = Math.max(
          1,
          Math.round(p.damage * p.dragonBaneMult * (blocked ? 0.58 : 1.0) - tgt.armor * 0.35),
        );
        pendingHits.push({
          targetId: tgt.id,
          attackerId: p.shooterUnitId ?? null,
          attackerKingdomId: p.shooterKingdomId ?? null,
          damage: dmg,
          knockX: 0,
          knockZ: 0,
        });
      }
      state.projectiles.splice(i, 1);
      entitiesChanged = true;
    }
  }

  // 2. Structure damage from fire and watchtower attacks
  for (const b of state.buildings) {
    const fire = state.fires[b.gz * GRID_SIZE + b.gx];
    if (fire > 0.25 && b.hp > 0 && b.kind !== 'campfire') {
      const owner = state.kingdoms[b.kingdomId];
      const stone = b.kind === 'tower' || b.kind === 'shelter' || owner?.upgrades.includes('masonry');
      const protection = owner?.upgrades.includes('firefighting') ? 0.45 : 1;
      b.hp -= fire * (stone ? 5 : 16) * protection * stepDt;
    }
    if (b.kind !== 'tower' || b.hp <= 0) continue;
    b.fireCooldown = Math.max(0, (b.fireCooldown ?? 0) - stepDt);
    if (b.fireCooldown > 0) continue;
    const ownerK = state.kingdoms[b.kingdomId];
    if (!ownerK || state.cities[b.cityId]?.population === 0) continue;

    const highGround = b.y > 2.0 ? 1 : 0;
    const range = (ownerK.upgrades.includes('masonry') ? 22 : 16) * (highGround ? 1.35 : 1.0);
    const baseDmg = (ownerK.upgrades.includes('masonry') ? 24 : 15) * (highGround ? 1.25 : 1.0);
    const nearUnits = queryNear(b.x, b.z, range);
    let enemy: Unit | null = null;
    let bestD = range;
    for (const u of nearUnits) {
      if (u.hp <= 0 || u.kingdomId === b.kingdomId) continue;
      const d = Math.hypot(u.x - b.x, u.z - b.z);
      if (d >= bestD) continue;
      const hostile = isWildThreat(u) || (state.matchPhase === 'active' && u.kingdomId &&
        ownerK.relations[u.kingdomId] === 'war');
      if (hostile) {
        bestD = d;
        enemy = u;
      }
    }
    if (enemy) {
      b.fireCooldown = 1.4;
      const dBane =
        (enemy.kind === 'dragon' || enemy.kind === 'ufo') && ownerK.upgrades.includes('dragonbane')
          ? 2.2
          : 1.0;
      state.projectiles.push({
        id: `prj-${state.nextId++}`,
        x: b.x,
        y: b.y + 2.6,
        z: b.z,
        tx: enemy.x,
        ty: enemy.y + 0.8,
        tz: enemy.z,
        progress: 0,
        speed: 3.2,
        color: ownerK.color,
        isArrow: true,
        shooterUnitId: null,
        shooterKingdomId: ownerK.id,
        targetUnitId: enemy.id,
        damage: baseDmg,
        dragonBaneMult: dBane,
      });
      entitiesChanged = true;
    }
  }

  // 3. Weather & Fixed-Time Environmental Damage (FPS-Independent)
  for (let i = state.weatherZones.length - 1; i >= 0; i--) {
    const wz = state.weatherZones[i];
    wz.life += stepDt;
    wz.x += wz.vx * stepDt;
    wz.z += wz.vz * stepDt;
    if (rng() < 0.12) {
      const {gx, gz} = worldToGrid(wz.x + (rng() - 0.5) * 14, wz.z + (rng() - 0.5) * 14, ws);
      const idx = gz * GRID_SIZE + gx;
      if (wz.isSnow) {
        if (state.heights[idx] > 0) {
          state.biomes[idx] = BIOME_ENUM.snow;
          state.fires[idx] = 0;
          terrainDirty = true;
        }
      } else {
        state.fires[idx] = 0;
        state.moisture[idx] = Math.min(1, state.moisture[idx] + 0.14);
        if (state.biomes[idx] === BIOME_ENUM.scorched) {
          state.biomes[idx] = BIOME_ENUM.plains;
          terrainDirty = true;
        }
      }
    }
    if (!wz.isSnow && !wz.overflowChecked && wz.life >= 8 && (state.mode !== 'versus_bot' || state.matchPhase !== 'setup')) {
      wz.overflowChecked = true;
      const {gx, gz} = worldToGrid(wz.x, wz.z, ws);
      const tile = gz * GRID_SIZE + gx;
      if (state.heights[tile] < 1.35 && state.moisture[tile] >= 0.88) {
        const overflow = planFlood(state, wz.x, wz.z, 27, 0.6, 'rain');
        if (overflow) {
          startFlood(state, overflow);
          addWorldEvent(state, 'Disaster', 'Saturated low ground flooded under prolonged rain.', {x: wz.x, z: wz.z});
          terrainDirty = floraDirty = entitiesChanged = true;
        }
      }
    }
    if (wz.life >= wz.maxLife) {
      state.weatherZones.splice(i, 1);
      entitiesChanged = true;
    }
  }

  for (let i = state.tornadoes.length - 1; i >= 0; i--) {
    const tor = state.tornadoes[i];
    tor.life += stepDt;
    tor.vx += (rng() - 0.5) * 3.0 * stepDt;
    tor.vz += (rng() - 0.5) * 3.0 * stepDt;
    tor.x = Math.max(-ws * 0.48, Math.min(ws * 0.48, tor.x + tor.vx * stepDt));
    tor.z = Math.max(-ws * 0.48, Math.min(ws * 0.48, tor.z + tor.vz * stepDt));
    if (tor.life >= tor.maxLife) {
      state.tornadoes.splice(i, 1);
      entitiesChanged = true;
      continue;
    }
    const radius = Math.min(25, 4.2 * tor.scale);
    for (const unit of queryNear(tor.x, tor.z, radius)) {
      if (unit.hp <= 0 || unit.kind === 'dragon' || unit.kind === 'ufo') continue;
      const dx = tor.x - unit.x, dz = tor.z - unit.z;
      const distance = Math.hypot(dx, dz);
      if (distance >= radius) continue;
      const pull = 1 - distance / radius;
      const inverse = 1 / Math.max(0.3, distance);
      const inward = distance > 1.35 ? 1 : -0.35;
      unit.vx += (dx * inward + dz * 0.74) * inverse * pull * 43 * stepDt;
      unit.vz += (dz * inward - dx * 0.74) * inverse * pull * 43 * stepDt;
      unit.hp -= pull * 22 * stepDt;
      unit.hitFlashTimer = Math.max(unit.hitFlashTimer, 0.10);
    }
    for (const building of state.buildings) {
      const distance = Math.hypot(building.x - tor.x, building.z - tor.z);
      if (distance < radius) building.hp -= (1 - distance / radius) * 17 * stepDt;
    }
    if (tickBucket % 8 === 0) {
      const {gx, gz} = worldToGrid(tor.x, tor.z, ws);
      const tileRadius = Math.ceil(radius * GRID_SIZE / ws);
      for (let z = Math.max(0, gz - tileRadius); z < Math.min(GRID_SIZE, gz + tileRadius + 1); z++) {
        for (let x = Math.max(0, gx - tileRadius); x < Math.min(GRID_SIZE, gx + tileRadius + 1); x++) {
          const idx = z * GRID_SIZE + x;
          if (!state.trees[idx] && !state.crops[idx]) continue;
          const point = gridToWorld(x, z, ws);
          if ((x !== gx || z !== gz) && Math.hypot(point.x - tor.x, point.z - tor.z) > radius * 0.76 + ws / GRID_SIZE * 0.45) continue;
          state.trees[idx] = 0;
          state.crops[idx] = 0;
          terrainDirty = floraDirty = true;
        }
      }
    }
  }

  if (state.floods.length) {
    let expired = false;
    for (const zone of state.floods) {
      zone.timeLeft -= stepDt;
      if (zone.timeLeft <= 0) expired = true;
    }
    if (expired) {
      state.floods = state.floods.filter((zone) => zone.timeLeft > 0);
      invalidateNavCache(state);
      entitiesChanged = true;
    }
    for (const unit of state.units) {
      if (unit.hp <= 0 || unit.kind === 'dragon' || unit.kind === 'ufo') continue;
      const depth = floodDepthAt(state, unit.x, unit.z);
      unit.hp -= Math.min(2.5, Math.max(0, depth - 0.55)) * 13 * stepDt;
    }
    for (const building of state.buildings) {
      const depth = floodDepthAt(state, building.x, building.z);
      const reinforced = building.kind === 'shelter' || state.kingdoms[building.kingdomId]?.upgrades.includes('masonry');
      building.hp -= Math.min(2, Math.max(0, depth - 0.4)) * (reinforced ? 2 : 5) * stepDt;
    }
  }

  const attackerLoad = new Map<string, number>();
  for (const u of state.units) {
    if (u.hp > 0 && u.targetUnitId) {
      attackerLoad.set(u.targetUnitId, (attackerLoad.get(u.targetUnitId) ?? 0) + 1);
    }
  }

  // 4. Unified Authoritative Tactical Combat Evaluation (20 Hz Fixed Clock)
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;

    if (u.attackCooldown > 0) u.attackCooldown = Math.max(0, u.attackCooldown - stepDt);
    if (u.actionTimer > 0) u.actionTimer = Math.max(0, u.actionTimer - stepDt);
    if ((u.retreatTimer ?? 0) > 0) u.retreatTimer = Math.max(0, (u.retreatTimer ?? 0) - stepDt);

    const ug = worldToGrid(u.x, u.z, ws);
    const tileIdx = ug.gz * GRID_SIZE + ug.gx;
    const groundHere = sampleWorldHeight(state, u.x, u.z);
    const isFlyer = u.kind === 'dragon' || u.kind === 'ufo';

    if (!isFlyer && groundHere < -0.45) {
      u.hp -= 15.0 * stepDt;
      if (u.hp <= 0) continue;
    }
    if (state.fires[tileIdx] > 0.25 || (!isFlyer && state.biomes[tileIdx] === BIOME_ENUM.lava)) {
      const lava = !isFlyer && state.biomes[tileIdx] === BIOME_ENUM.lava;
      u.hp -= (u.traits.includes('Fireproof') ? 1.5 : lava ? 28 : 10) * stepDt;
      if (u.hp <= 0) continue;
    }
    const kOwner = u.kingdomId ? state.kingdoms[u.kingdomId] : null;
    const homeCity = u.cityId ? state.cities[u.cityId] : null;

    if (u.retreating) {
      const safeAtHome = homeCity ? Math.hypot(u.x - homeCity.x, u.z - homeCity.z) < 16 : false;
      const shouldExitRetreat = u.supply >= 28 && (
        (kOwner?.stance !== 'recover' && (u.hp >= u.maxHp * 0.45 || (u.retreatTimer ?? 0) <= 0)) ||
        (safeAtHome && kOwner?.stance !== 'recover' && u.hp >= u.maxHp * 0.35));
      if (shouldExitRetreat) {
        u.retreating = false;
        u.retreatTimer = 0;
        u.behaviorState = 'idle';
      }
    }

    const isHostile = (other: Unit): boolean => {
      if (other.id === u.id || other.hp <= 0) return false;
      if (u.traits.includes('Mad')) return true;
      if (u.kingdomId && other.kingdomId === u.kingdomId) return false;
      if (u.kingdomId && other.kingdomId && u.kingdomId !== other.kingdomId) {
        return state.matchPhase === 'active' && kOwner?.relations[other.kingdomId] === 'war';
      }
      if ((u.kind === 'dragon' || u.kind === 'ufo') && !u.kingdomId) return other.kind !== u.kind;
      if (u.kind === 'skeleton') {
        return u.kingdomId
          ? Boolean(other.kingdomId && state.matchPhase === 'active' && kOwner?.relations[other.kingdomId] === 'war')
          : other.kind !== 'skeleton';
      }
      if (u.kind === 'wolf' || u.kind === 'bear') {
        if (u.kingdomId) {
          return Boolean(other.kingdomId && state.matchPhase === 'active' && kOwner?.relations[other.kingdomId] === 'war');
        }
        return other.kind === 'sheep' || (other.kind !== u.kind && other.kingdomId !== null);
      }
      if (
        u.kingdomId &&
        !other.kingdomId &&
        (other.kind === 'wolf' || other.kind === 'bear' || other.kind === 'skeleton' || other.kind === 'dragon' || other.kind === 'ufo')
      ) {
        return true;
      }
      return false;
    };

    const civilian = isSentientCitizen(u) && !isMilitaryUnit(u) && !u.traits.includes('Mad');
    if (civilian && ((i + tickBucket) % 8 === 0 || u.targetUnitId)) {
      let danger: Unit | undefined;
      let dangerDistance = 13;
      for (const other of queryNear(u.x, u.z, 13)) {
        if (!isHostile(other) || (!isMilitaryUnit(other) && !isWildThreat(other)) || other.retreating) continue;
        const distance = Math.hypot(other.x - u.x, other.z - u.z);
        if (distance >= dangerDistance || (other.kind !== 'dragon' && other.kind !== 'ufo' &&
            !isLandConnected(state, u.x, u.z, other.x, other.z))) continue;
        danger = other;
        dangerDistance = distance;
      }
      if (danger) {
        u.targetUnitId = u.pendingTargetId = null;
        u.windupTimer = 0;
        u.retreatTimer = 2.4;
        const wasEvacuating = u.behaviorState === 'evacuating';
        const safeTarget = u.behaviorState === 'evacuating' &&
          Math.hypot(u.targetX - danger.x, u.targetZ - danger.z) > dangerDistance + 7 &&
          isLandConnected(state, u.x, u.z, u.targetX, u.targetZ);
        if (!safeTarget) {
          const away = Math.atan2(u.z - danger.z, u.x - danger.x);
          const escapes = [
            ...(homeCity ? [{x: homeCity.x, z: homeCity.z}] : []),
            ...[0, -.7, .7, -1.3, 1.3].map((offset) => ({
              x: u.x + Math.cos(away + offset) * 17,
              z: u.z + Math.sin(away + offset) * 17,
            })),
          ];
          refugeFootprints ??= indexBuildingFootprints(state.buildings);
          const refuge = escapes.find((point) => Math.abs(point.x) < ws * .49 && Math.abs(point.z) < ws * .49 &&
            Math.hypot(point.x - danger.x, point.z - danger.z) > dangerDistance + 7 &&
            !blockingBuilding(refugeFootprints!, point.x, point.z, point.x, point.z) &&
            canReachWorkPoint(state, u, point));
          u.targetX = refuge?.x ?? u.x;
          u.targetZ = refuge?.z ?? u.z;
          u.waypoints = [];
          u.repathCooldown = 0;
        }
        u.behaviorState = 'evacuating';
        if (!wasEvacuating) entitiesChanged = true;
        continue;
      }
    }
    if (u.behaviorState === 'evacuating') {
      if ((u.retreatTimer ?? 0) > 0) continue;
      u.behaviorState = 'idle';
      entitiesChanged = true;
      const work = state.buildings.find((building) => building.id === u.workplaceId && building.hp > 0 &&
        building.cityId === u.cityId && building.kingdomId === u.kingdomId);
      if (work) {
        const gate = workplaceEntrances(state, work, refugeFootprints ??= indexBuildingFootprints(state.buildings))
          .find((point) => canReachWorkPoint(state, u, point));
        if (gate) assignWorkRoute(u, {building: work, point: gate});
      }
    }
    if (civilian || u.damage <= 0) {
      u.targetUnitId = u.pendingTargetId = null;
      u.windupTimer = 0;
      continue;
    }

    const isTargetAccessible = (other: Unit, dist: number): boolean => {
      if (isFlyer || other.kind === 'dragon' || other.kind === 'ufo') {
        return dist <= Math.max(u.attackRange + 1.5, 40);
      }
      if (dist <= u.attackRange + 0.5) {
        return u.role === 'archer' || isSegmentWalkable(state, u.x, u.z, other.x, other.z);
      }
      if (dist <= 26 && isSegmentWalkable(state, u.x, u.z, other.x, other.z)) return true;
      return isLandConnected(state, u.x, u.z, other.x, other.z);
    };

    let target = u.targetUnitId ? unitById.get(u.targetUnitId) ?? null : null;
    if (u.targetUnitId && !target) {
      u.targetUnitId = null;
      u.windupTimer = 0;
      u.pendingTargetId = null;
    }
    if (target) {
      const td = Math.hypot(target.x - u.x, target.z - u.z);
      if (
        target.hp <= 0 ||
        !isHostile(target) ||
        (td <= u.attackRange + .5 && !isTargetAccessible(target, td)) ||
        (!isFlyer && td > u.attackRange + 1.5 && u.stuckTicks >= 10) ||
        (u.retreating && td > u.attackRange + 1.4)
      ) {
        target = null;
        u.targetUnitId = null;
        u.windupTimer = 0;
        u.pendingTargetId = null;
      }
    }

    const isWorkerRole =
      u.role === 'citizen' ||
      u.role === 'farmer' ||
      u.role === 'builder' ||
      u.role === 'miner' ||
      u.role === 'scholar';
    const order = kOwner?.militaryOrder;
    const rally = order?.type === 'rally' && order.targetX != null && order.targetZ != null
      ? {x: order.targetX, z: order.targetZ} : undefined;

    if (!target) {
      // Contact checks stay responsive. Stagger wide searches during a march so whole armies
      // don't look for the same distant units on every simulation step.
      const scanPhase = i + tickBucket;
      if (tickBucket > 1 && scanPhase % 4 !== 0) continue;
      const fullRadius = u.retreating
        ? u.attackRange + 1.2
        : isFlyer
          ? 160
          : isWorkerRole
            ? 5.5
            : u.role === 'scout'
              ? 14
              : order?.type === 'hold' || kOwner?.stance === 'hold'
                ? Math.max(u.attackRange + 8, 28)
                : order?.type === 'rally'
                  ? 64
                  : kOwner?.stance === 'defend'
                  ? 52
                  : kOwner?.stance === 'attack' && state.matchPhase === 'active'
                    ? 84
                    : state.matchPhase === 'active'
                      ? 58
                      : 28;
      const scanRadius = tickBucket > 1 && scanPhase % 12 !== 0 ? Math.min(fullRadius, Math.max(16, u.attackRange + 2)) : fullRadius;

      const nearby = queryNear(u.x, u.z, scanRadius);
      let bestScore = Infinity;
      for (const other of nearby) {
        if (!isHostile(other)) continue;
        const dx = other.x - u.x;
        const dz = other.z - u.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > scanRadius * scanRadius) continue;
        const d = Math.sqrt(d2);
        const crowd = attackerLoad.get(other.id) ?? 0;
        const roleBonus = u.role === 'archer' && d >= 4.5 && d <= u.attackRange ? -6 : 0;
        const distraction = !isMilitaryUnit(other) && !isWildThreat(other) && !isWorkerRole ? 12 : 0;
        const victim = other.targetUnitId ? unitById.get(other.targetUnitId) : undefined;
        const protecting = isMilitaryUnit(u) && victim?.kingdomId === u.kingdomId && victim && victim.hp > 0 &&
          isSentientCitizen(victim) && !isMilitaryUnit(victim) && d < 20 &&
          Math.hypot(other.x - victim.x, other.z - victim.z) <= other.attackRange + 4;
        const sc = d + crowd * 4.5 + roleBonus + distraction - (protecting ? 9 : 0);
        if (sc < bestScore && isTargetAccessible(other, d)) {
          bestScore = sc;
          target = other;
        }
      }
      if (!target && scanPhase % 28 === 0 && !u.retreating && isSiegeTroop(u) &&
          kOwner?.stance === 'attack' && state.matchPhase === 'active' && order?.type !== 'hold' && !rally) {
        for (const other of unitById.values()) {
          if (!other.kingdomId || kOwner.relations[other.kingdomId] !== 'war' || !isHostile(other)) continue;
          const distance = Math.hypot(other.x - u.x, other.z - u.z);
          if (distance < bestScore && isTargetAccessible(other, distance)) {
            bestScore = distance;
            target = other;
          }
        }
      }
      if (target) {
        u.targetUnitId = target.id;
        attackerLoad.set(target.id, (attackerLoad.get(target.id) ?? 0) + 1);
        u.behaviorState = Math.hypot(target.x - u.x, target.z - u.z) <= u.attackRange ? 'attacking' : 'pursuing';
        if (!u.retreating) {
          u.targetX = target.x;
          u.targetZ = target.z;
        }
      }
    }

    if (!target) {
      const isCombatant =
        u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer' || u.role === 'king';
      if (
        !u.retreating &&
        isCombatant &&
        kOwner &&
        state.matchPhase === 'active' &&
        kOwner.stance !== 'defend' &&
        kOwner.stance !== 'recover' &&
        (!rally || Math.hypot(u.x - rally.x, u.z - rally.z) < 48)
      ) {
        let bestBld: Building | null = null;
        let bestBldDist = order?.type === 'hold' ? Math.max(3.2, u.attackRange) : 58;
        for (const b of hostileTowers(kOwner)) {
          if (b.hp <= 0 || (rally && Math.hypot(b.x - rally.x, b.z - rally.z) > 39)) continue;
          const d2 = (b.x - u.x) ** 2 + (b.z - u.z) ** 2;
          if (d2 < bestBldDist ** 2 && isLandConnected(state, u.x, u.z, b.x, b.z)) {
            bestBldDist = Math.sqrt(d2);
            bestBld = b;
          }
        }
        if (bestBld) {
          u.targetX = bestBld.x;
          u.targetZ = bestBld.z;
          u.behaviorState = bestBldDist <= Math.max(3.2, u.attackRange) ? 'attacking' : 'pursuing';
          const siegeRange = Math.max(3.2, u.attackRange);
          if (bestBldDist <= siegeRange && u.attackCooldown <= 0) {
            u.actionTimer = 0.45;
            u.attackCooldown = u.role === 'archer' ? 1.1 : 0.9;
            pendingBuildingHits.push({
              building: bestBld,
              attackerKingdomId: u.kingdomId,
              damage: Math.max(1, Math.round(u.damage * (u.role === 'heavy' ? 1.25 : 0.9) * campaignReadiness(u))),
            });
            soundCue = 'sword';
          }
          continue;
        }
      }
      if (!u.retreating && isMilitaryUnit(u) && (order?.type === 'hold' || order?.type === 'rally') &&
          u.formationSlotX != null && u.formationSlotZ != null) {
        if (u.targetX !== u.formationSlotX || u.targetZ !== u.formationSlotZ) {
          u.targetX = u.formationSlotX;
          u.targetZ = u.formationSlotZ;
          u.waypoints = [];
          u.repathCooldown = 0;
          u.orderReached = false;
          u.behaviorState = 'rallying';
        }
      }
      continue;
    }

    const distToTgt = Math.hypot(target.x - u.x, target.z - u.z);
    const effectiveRange =
      u.role === 'archer' && groundHere > 2.0 ? u.attackRange + 3.0 : u.attackRange;
    u.behaviorState = distToTgt <= effectiveRange ? 'attacking' : u.retreating ? 'retreating' : 'pursuing';

    if (u.windupTimer > 0) {
      u.windupTimer = Math.max(0, u.windupTimer - stepDt);
      if (u.windupTimer === 0 && target.hp > 0 && (!u.pendingTargetId || u.pendingTargetId === target.id)) {
        u.pendingTargetId = null;
        if (distToTgt <= effectiveRange + 1.15) {
          const supplyMult = campaignReadiness(u);
          const moraleMult = kOwner ? 0.72 + (kOwner.morale / 100) * 0.48 : 1.0;
          const stanceBonus = kOwner?.stance === 'attack' ? 1.12 : 1.0;
          const highGroundBonus = u.y > target.y + 0.8 ? 1.25 : 1.0;
          const eGrid = worldToGrid(target.x, target.z, ws);
          const eIdx = eGrid.gz * GRID_SIZE + eGrid.gx;
          const eBiome = state.biomes[eIdx];
          const eGround = sampleWorldHeight(state, target.x, target.z);
          const waterPenalty = eGround < -0.1 ? 1.35 : 1.0;
          const coverMult = eBiome === BIOME_ENUM.forest ? (target.kind === 'elf' ? 0.65 : 0.78) : 1.0;
          const eOwner = target.kingdomId ? state.kingdoms[target.kingdomId] : null;
          const eTerrCity = state.territory[eIdx] > 0 ? cityByNum.get(state.territory[eIdx]) : null;
          const homeTurfDef =
            eOwner &&
            (eOwner.stance === 'defend' || eOwner.stance === 'hold') &&
            eTerrCity &&
            eTerrCity.kingdomId === target.kingdomId
              ? 0.8
              : 1.0;
          const dBane =
            (target.kind === 'dragon' || target.kind === 'ufo') && kOwner?.upgrades.includes('dragonbane')
              ? 2.2
              : 1.0;

          if (u.role === 'archer' || u.kind === 'ufo') {
            const dmg = u.damage * supplyMult * moraleMult * stanceBonus * highGroundBonus;
            state.projectiles.push({
              id: `prj-${state.nextId++}`,
              x: u.x,
              y: u.y + 0.9,
              z: u.z,
              tx: target.x,
              ty: target.y + 0.75,
              tz: target.z,
              progress: 0,
              speed: u.kind === 'ufo' ? 3.5 : 2.8,
              color: kOwner?.color ?? '#fde047',
              isArrow: u.role === 'archer',
              shooterUnitId: u.id,
              shooterKingdomId: u.kingdomId,
              targetUnitId: target.id,
              damage: dmg,
              dragonBaneMult: dBane,
            });
            soundCue = u.kind === 'ufo' ? 'laser' : 'arrow';
            entitiesChanged = true;
          } else if (u.kind === 'dragon') {
            state.explosions.push({
              id: `exp-${state.nextId++}`,
              x: target.x,
              y: Math.max(0, target.y),
              z: target.z,
              radius: 5.5,
              age: 0,
              maxAge: 0.7,
              color: kOwner?.color ?? '#f97316',
            });
            const splashTargets = queryNear(target.x, target.z, 6.0);
            for (const st of splashTargets) {
              if (!isHostile(st)) continue;
              const sd = Math.hypot(st.x - target.x, st.z - target.z);
              if (sd < 5.5) {
                pendingHits.push({
                  targetId: st.id,
                  attackerId: u.id,
                  attackerKingdomId: u.kingdomId,
                  damage: Math.max(1, Math.round(u.damage * (1 - sd / 6.5))),
                  knockX: 0,
                  knockZ: 0,
                });
              }
            }
            soundCue = 'explosion';
            entitiesChanged = true;
          } else {
            const blocked =
              (target.role === 'heavy' || target.role === 'soldier') &&
              pairHash01(u.id, target.id, tickBucket) < (target.role === 'heavy' ? 0.35 : 0.18);
            if (blocked) target.blockTimer = 0.4;
            const raw =
              u.damage *
              supplyMult *
              moraleMult *
              stanceBonus *
              highGroundBonus *
              coverMult *
              waterPenalty *
              homeTurfDef *
              dBane *
              (blocked ? 0.62 : 1.0);
            const finalDmg = Math.max(1, Math.round(raw - target.armor * 0.45));
            const kAng = Math.atan2(target.z - u.z, target.x - u.x);
            pendingHits.push({
              targetId: target.id,
              attackerId: u.id,
              attackerKingdomId: u.kingdomId,
              damage: finalDmg,
              knockX: Math.cos(kAng) * 3.2,
              knockZ: Math.sin(kAng) * 3.2,
            });
            soundCue = 'sword';
          }
        }
      } else if (u.windupTimer === 0) {
        u.pendingTargetId = null;
      }
    } else if (distToTgt <= effectiveRange && u.attackCooldown <= 0) {
      u.pendingTargetId = target.id;
      u.windupTimer = u.role === 'archer' ? 0.15 : 0.18;
      u.actionTimer = 0.48;
      u.attackCooldown =
        u.kind === 'dragon'
          ? 1.5
          : u.kind === 'ufo'
            ? 1.8
            : u.role === 'archer'
              ? 1.1
              : u.role === 'heavy'
                ? 1.05
                : 0.85;
    }
  }

  // 5A. Accumulate & Apply ALL Simultaneous Unit Damage FIRST (Order-Independent!)
  const killEvents: Array<{victim: Unit; killerId: string | null; killerKingdomId: string | null}> = [];
  for (let i = 0; i < pendingHits.length; i++) {
    const h = pendingHits[i];
    const tgt = unitById.get(h.targetId);
    if (!tgt || tgt.hp <= 0) continue;
    tgt.hp -= h.damage;
    tgt.hitFlashTimer = 0.24;
    tgt.vx += h.knockX;
    tgt.vz += h.knockZ;
    if (tgt.hp <= 0) {
      tgt.hp = 0;
      killEvents.push({victim: tgt, killerId: h.attackerId, killerKingdomId: h.attackerKingdomId});
    }
  }

  // 5B. Apply Building Siege Damage
  for (let i = 0; i < pendingBuildingHits.length; i++) {
    const bh = pendingBuildingHits[i];
    if (bh.building.hp <= 0) continue;
    bh.building.hp -= bh.damage;
    if (bh.building.hp <= 0) {
      bh.building.hp = 0;
      if (bh.attackerKingdomId && state.kingdoms[bh.attackerKingdomId]) {
        state.kingdoms[bh.attackerKingdomId].gold += 8;
      }
      entitiesChanged = true;
    }
  }

  // 5C. Determine Deaths BEFORE Granting Any Rewards -> Surviving Killers ONLY (NEVER Resurrects Dead Soldiers!)
  for (let i = 0; i < killEvents.length; i++) {
    const ev = killEvents[i];
    const tgt = ev.victim;
    const killer = ev.killerId ? unitById.get(ev.killerId) : undefined;
    const kAtk = ev.killerKingdomId ? state.kingdoms[ev.killerKingdomId] : null;
    const earnsBounty = kAtk ? canCollectBounty(kAtk, tgt) : !killer?.kingdomId;
    if (killer?.targetUnitId === tgt.id) killer.targetUnitId = null;
    // CRITICAL FIX: Only reward SURVIVING killers (`killer.hp > 0`)!
    if (killer && killer.hp > 0 && earnsBounty) {
      killer.kills += 1;
      killer.level = Math.min(10, 1 + Math.floor(killer.kills / 2));
      killer.maxHp += 8;
      killer.hp = Math.min(killer.maxHp, killer.hp + 12);
      if (killer.kills >= 3 && !killer.traits.includes('Veteran')) {
        killer.traits.push('Veteran');
        killer.lifeEvents.push(`Earned Veteran status in Year ${state.year}`);
      }
    }
    const kDef = tgt.kingdomId ? state.kingdoms[tgt.kingdomId] : null;
    if (kDef) kDef.totalLosses += 1;
    if (kAtk && earnsBounty) {
      kAtk.totalKills += 1;
      kAtk.gold += 3;
      if (tgt.kind === 'dragon') {
        kAtk.rareStock.dragonScales += 12;
        syncRareTotal(kAtk);
        addWorldEvent(state, 'Kingdom', `${kAtk.name} slew a Dragon and harvested 12 Dragon Scales!`, {x: tgt.x, z: tgt.z});
      } else if (tgt.kind === 'ufo') {
        kAtk.rareStock.xenotechParts += 14;
        syncRareTotal(kAtk);
        addWorldEvent(state, 'Tech', `${kAtk.name} downed a UFO and salvaged 14 Xenotech Parts!`, {x: tgt.x, z: tgt.z});
      }
    }
  }

  const prevLen = state.units.length;
  if (commitWorldState(state)) {
    entitiesChanged = true;
    if (state.units.length !== prevLen) entitiesChanged = true;
  }

  state.rngState = rngObj.state();
  return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, soundCue, toast};
}

/**
 * Authoritative Fixed-Step Unit Movement, A* Waypoints & Ships:
 * - 100% independent of graphics presets (`sampleWorldHeight` only — NEVER uses `terrainSegments`!).
 * - Handles short-distance & long-distance terrain obstacles cleanly without erasing campaign goals on temporary stalls.
 */
const motionRevisions = new WeakMap<WorldBoxState, number>();

const seaPatrols = new WeakMap<WorldBoxState['ships'][number], {path: {x: number; z: number}[]; retry: number; turn: number}>();

export function stepWorldMotion(
  state: WorldBoxState,
  dt: number,
  simSpeed: number,
): StepResult {
  let entitiesChanged = false;

  const ws = state.worldSize || WORLD_SIZE;
  const mult = Math.min(8, Math.max(0.25, simSpeed));
  const halfWorld = ws * 0.48;
  const footprints = indexBuildingFootprints(state.buildings);
  const rngObj = createSeededRng(state.rngState);
  const rng = rngObj.next;

  for (let i = state.explosions.length - 1; i >= 0; i--) {
    state.explosions[i].age += dt;
    if (state.explosions[i].age >= state.explosions[i].maxAge) {
      state.explosions.splice(i, 1);
      entitiesChanged = true;
    }
  }

  for (let i = state.lightnings.length - 1; i >= 0; i--) {
    state.lightnings[i].age += dt;
    if (state.lightnings[i].age >= state.lightnings[i].maxAge) {
      state.lightnings.splice(i, 1);
      entitiesChanged = true;
    }
  }

  let meteorImpact = false;
  for (let i = state.meteors.length - 1; i >= 0; i--) {
    const m = state.meteors[i];
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.z += m.vz * dt;
    const groundY = Math.max(-1, sampleWorldHeight(state, m.x, m.z));
    if (m.y <= groundY) {
      triggerExplosion(state, m.x, m.z, m.power, 2.4, '#fb923c', false, m.casterKingdomId, true, false, 1, true);
      state.meteors.splice(i, 1);
      meteorImpact = true;
      entitiesChanged = true;
    }
  }

  if (meteorImpact) commitWorldState(state);

  for (let i = state.ships.length - 1; i >= 0; i--) {
    const sh = state.ships[i];
    if (sh.mission) {
      const mission = sh.mission;
      const owner = state.kingdoms[sh.kingdomId];
      const target = mission.targetCityId ? state.cities[mission.targetCityId] : undefined;
      const point = mission.waypoints[0];
      const range = point ? Math.hypot(point.x - sh.x, point.z - sh.z) : 0;
      if (!owner || (mission.targetCityId && (!target || owner.relations[target.kingdomId] !== 'war'))) {
        state.ships.splice(i, 1);
        entitiesChanged = true;
      } else if (point && range > 0.15) {
        const step = Math.min(range, (owner.upgrades.includes('fleet') ? 12 : 9) * dt * mult);
        const nextX = sh.x + (point.x - sh.x) * step / range;
        const nextZ = sh.z + (point.z - sh.z) * step / range;
        if (isNavalWater(state, nextX, nextZ) && isNavalWater(state, (nextX + sh.x) / 2, (nextZ + sh.z) / 2)) {
          sh.heading = lerpAngle(sh.heading, Math.atan2(point.x - sh.x, point.z - sh.z), dt * 5);
          sh.x = nextX;
          sh.z = nextZ;
        } else {
          const cities = Object.values(state.cities).filter((city) => city.kingdomId === owner.id);
          const home = cities.sort((a, b) => Math.hypot(a.x - sh.x, a.z - sh.z) - Math.hypot(b.x - sh.x, b.z - sh.z))[0];
          const route = home ? planNavalLanding(state, home, target, createKingdomVisibility(state, owner.id), sh) : undefined;
          const firstStep = route?.waypoints[0];
          if (route && firstStep && Math.hypot(firstStep.x - sh.x, firstStep.z - sh.z) > 0.15) {
            mission.waypoints = route.waypoints;
            mission.landing = route.landing;
            sh.targetX = firstStep.x;
            sh.targetZ = firstStep.z;
            addWorldEvent(state, 'War', `${owner.name}'s ship rerouted around a closed channel.`, {x: sh.x, z: sh.z});
          } else {
            sh.mission = undefined;
            sh.targetX = sh.x;
            sh.targetZ = sh.z;
            entitiesChanged = true;
            addWorldEvent(state, 'Disaster', `${owner.name}'s expedition halted when its sea route closed. Its ship and crew survived.`, {x: sh.x, z: sh.z});
          }
        }
      } else {
        if (point) mission.waypoints.shift();
        const next = mission.waypoints[0];
        if (next) {
          sh.targetX = next.x;
          sh.targetZ = next.z;
        } else {
          const {x, z} = mission.landing;
          if (isSolidDrySite(state, x, z, 0.12) && (!target || isLandConnected(state, x, z, target.x, target.z))) {
            const roles = ['heavy', 'soldier', 'archer'] as const;
            for (let n = 0; n < sh.passengers; n++) {
              const landed = createUnitEntity(state, sh.race, x, z, target ? roles[n % roles.length] : 'scout', owner.id, null, rng);
              if (target) {
                landed.targetX = target.x;
                landed.targetZ = target.z;
              }
              state.units.push(landed);
            }
            addWorldEvent(state, 'War', target ? `${owner.name} landed an expedition near ${target.name}.` :
              `${owner.name} landed a scout on a new coast.`, {x, z});
            state.ships.splice(i, 1);
            if (state.campaign?.chapter === 'salt-crossing' && owner.id === state.playerKingdomId && target?.id === state.campaign.rivalId) {
              state.campaign.expeditionLanded = true;
              evaluateCampaignOutcome(state);
            }
          } else {
            sh.mission = undefined;
            seaPatrols.delete(sh);
            addWorldEvent(state, 'War', `${owner.name}'s landing site was cut off. Its crew stayed aboard.`, {x: sh.x, z: sh.z});
          }
          entitiesChanged = true;
        }
      }
      continue;
    }
    let patrol = seaPatrols.get(sh);
    if (!patrol) {
      patrol = {path: [], retry: 0, turn: i + state.month};
      seaPatrols.set(sh, patrol);
    }
    patrol.retry -= dt * mult;
    if (patrol.path.length === 0 && patrol.retry <= 0) {
      patrol.retry = 3;
      const owner = state.kingdoms[sh.kingdomId];
      const city = owner && sh.passengers > 0 && state.matchPhase === 'active' &&
        Object.values(state.cities).filter((c) => owner.relations[c.kingdomId] === 'war')
          .filter((c) => Math.hypot(c.x - sh.x, c.z - sh.z) < 145)
          .sort((a, b) => Math.hypot(a.x - sh.x, a.z - sh.z) - Math.hypot(b.x - sh.x, b.z - sh.z))[0];
      const home = city && Object.values(state.cities).find((c) => c.kingdomId === sh.kingdomId);
      const landing = home && city ? planNavalLanding(state, home, city, () => true, sh) : undefined;
      if (landing && city) {
        sh.mission = {waypoints: landing.waypoints, landing: landing.landing, targetCityId: city.id};
        entitiesChanged = true;
        continue;
      }
      patrol.path = planNavalPatrol(state, sh, patrol.turn++);
    }
    const point = patrol.path[0];
    if (!point) {
      sh.targetX = sh.x;
      sh.targetZ = sh.z;
      continue;
    }
    sh.targetX = point.x;
    sh.targetZ = point.z;
    const dx = point.x - sh.x, dz = point.z - sh.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.18) {
      patrol.path.shift();
      continue;
    }
    const step = Math.min(distance, dt * 6.2 * mult);
    const nx = sh.x + dx * step / distance, nz = sh.z + dz * step / distance;
    if (isNavalWater(state, nx, nz) && isNavalWater(state, (nx + sh.x) / 2, (nz + sh.z) / 2)) {
      sh.x = nx;
      sh.z = nz;
      sh.heading = lerpAngle(sh.heading, Math.atan2(dx, dz), dt * 5);
    } else {
      patrol.path = [];
      patrol.retry = 0.75;
    }
  }

  const cellSpan = 3.2;
  const spatial = new Map<number, Unit[]>();
  const unitById = new Map<string, Unit>();
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;
    unitById.set(u.id, u);
    const cx = Math.floor((u.x + ws * 0.5) / cellSpan);
    const cz = Math.floor((u.z + ws * 0.5) / cellSpan);
    const key = cz * 2048 + cx;
    let bucket = spatial.get(key);
    if (!bucket) {
      bucket = [];
      spatial.set(key, bucket);
    }
    bucket.push(u);
  }

  let pathBudget = 14;
  let streetBudget = 3;
  const revision = navigationRevision(state);
  const terrainChanged = (motionRevisions.get(state) ?? 0) !== revision;
  motionRevisions.set(state, revision);

  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;
    if (u.hitFlashTimer > 0) u.hitFlashTimer = Math.max(0, u.hitFlashTimer - dt);
    if (u.blockTimer > 0) u.blockTimer = Math.max(0, u.blockTimer - dt);
    if (u.repathCooldown > 0) u.repathCooldown = Math.max(0, u.repathCooldown - dt * mult);
    if (u.streetRetry) u.streetRetry = Math.max(0,u.streetRetry-dt*mult);

    if (u.targetUnitId) {
      const tgt = unitById.get(u.targetUnitId);
      if (tgt && tgt.hp > 0) {
        if (u.role === 'archer' && !u.retreating) {
          const dtgt = Math.hypot(tgt.x - u.x, tgt.z - u.z);
          if (dtgt < 4.5) {
            const awayAng = Math.atan2(u.x - tgt.x, u.z - tgt.z);
            u.targetX = Math.max(-halfWorld, Math.min(halfWorld, u.x + Math.sin(awayAng) * 8));
            u.targetZ = Math.max(-halfWorld, Math.min(halfWorld, u.z + Math.cos(awayAng) * 8));
            u.waypoints = [];
          } else {
            u.targetX = tgt.x;
            u.targetZ = tgt.z;
          }
        } else {
          u.targetX = tgt.x;
          u.targetZ = tgt.z;
        }
      } else {
        u.targetUnitId = null;
      }
    }

    if (Math.abs(u.vx) > 0.05 || Math.abs(u.vz) > 0.05) {
      const kx = Math.max(-halfWorld, Math.min(halfWorld, u.x + u.vx * dt));
      const kz = Math.max(-halfWorld, Math.min(halfWorld, u.z + u.vz * dt));
      if (u.kind === 'dragon' || u.kind === 'ufo' ||
          (sampleWorldHeight(state, kx, kz) > -0.25 && !blockingBuilding(footprints, u.x, u.z, kx, kz))) {
        u.x = kx;
        u.z = kz;
      }
      u.vx *= Math.max(0, 1 - 6 * dt);
      u.vz *= Math.max(0, 1 - 6 * dt);
    }

    const isFlyer = u.kind === 'dragon' || u.kind === 'ufo';
    const curGround = sampleWorldHeight(state, u.x, u.z);
    const evacuating = u.behaviorState === 'evacuating';

    if (terrainChanged && !isFlyer) {
      u.waypoints = [];
      u.repathCooldown = 0;
      u.stuckTicks = 0;
      if (u.behaviorState === 'blocked') u.behaviorState = 'repathing';
    }

    if (!isFlyer && !isPointWalkable(state, u.x, u.z)) {
      const dry = findNearestDryLand(state, u.x, u.z, Math.max(80, (ws / GRID_SIZE) * 10));
      if (dry) {
        const sdx = dry.x - u.x;
        const sdz = dry.z - u.z;
        const sd = Math.hypot(sdx, sdz) || 1;
        const swimSpd = u.speed * 0.55 * dt * mult;
        const step = Math.min(swimSpd, sd);
        const nextX = u.x + (sdx / sd) * step, nextZ = u.z + (sdz / sd) * step;
        if (!blockingBuilding(footprints, u.x, u.z, nextX, nextZ)) {
          u.x = nextX;
          u.z = nextZ;
          u.waypoints = [];
          u.repathCooldown = 0;
          if (!evacuating && !isMilitaryUnit(u) && !isPointWalkable(state, u.targetX, u.targetZ)) {
            u.behaviorState = 'blocked';
          }
        }
        u.heading = lerpAngle(u.heading, Math.atan2(sdx, sdz), dt * 8);
        u.state = 'walk';
      }
      u.y = Math.max(-0.45, sampleWorldHeight(state, u.x, u.z) + Math.max(0, floodDepthAt(state, u.x, u.z) - 0.4));
      continue;
    }

    let sepX = 0;
    let sepZ = 0;
    if (!isFlyer) {
      const cx = Math.floor((u.x + ws * 0.5) / cellSpan);
      const cz = Math.floor((u.z + ws * 0.5) / cellSpan);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const bucket = spatial.get((cz + dz) * 2048 + (cx + dx));
          if (!bucket) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const other = bucket[bi];
            if (other.id === u.id || other.kind === 'dragon' || other.kind === 'ufo') continue;
            let ox = u.x - other.x;
            let oz = u.z - other.z;
            let dSq = ox * ox + oz * oz;
            if (dSq <= .0001) {
              // Stacked arrivals in an old save have no separation direction.
              const first=u.id<other.id?u:other, second=first===u?other:u;
              const angle=(first.heading+second.heading)*.5+first.id.charCodeAt(first.id.length-1)*2.4;
              const sign=first===u?.012:-.012;
              ox=Math.cos(angle)*sign;oz=Math.sin(angle)*sign;dSq=sign*sign;
            }
            if (dSq < 1.25) {
              const d = Math.sqrt(dSq);
              const push = (1.12 - d) * 3.8;
              sepX += (ox / d) * push;
              sepZ += (oz / d) * push;
            }
          }
        }
      }
    }

    if (!isFlyer && !u.targetUnitId && !isMilitaryUnit(u) &&
        (terrainChanged || u.behaviorState === 'blocked') &&
        !isPointWalkable(state, u.targetX, u.targetZ)) {
      const near = findNearestDryLand(state, u.targetX, u.targetZ);
      if (near && isSegmentWalkable(state, u.x, u.z, near.x, near.z)) {
        u.targetX = near.x;
        u.targetZ = near.z;
      } else {
        u.targetX = u.x;
        u.targetZ = u.z;
      }
      u.waypoints = [];
      u.repathCooldown = 0;
      if (!evacuating) u.behaviorState = 'idle';
    }

    const finalDx = u.targetX - u.x;
    const finalDz = u.targetZ - u.z;
    const finalDist = Math.hypot(finalDx, finalDz);

    const needsShortDetour =
      !isFlyer &&
      finalDist > 1.5 &&
      finalDist <= 42 &&
      u.waypoints.length === 0 &&
      u.repathCooldown <= 0 &&
      !isSegmentWalkable(state, u.x, u.z, u.targetX, u.targetZ);

    if (!isFlyer && (finalDist > 42 || needsShortDetour) && u.waypoints.length === 0 && u.repathCooldown <= 0 && pathBudget > 0) {
      pathBudget--;
      u.repathCooldown = 2.2 + rng() * 1.2;
      const res = findNavPath(state, u.x, u.z, u.targetX, u.targetZ, 380);
      if (res.reachable && res.waypoints.length > 0) {
        u.waypoints = res.waypoints;
        if (u.behaviorState === 'blocked' && isMilitaryUnit(u)) entitiesChanged = true;
        if (u.behaviorState === 'blocked' || u.behaviorState === 'repathing') u.behaviorState = 'moving';
      } else if (res.status === 'partial' && res.waypoints.length > 0) {
        u.waypoints = res.waypoints;
      } else if (res.status === 'incomplete') {
        if (!evacuating) u.behaviorState = 'repathing';
      } else {
        const bypass = findLocalBypassWaypoint(state, u.x, u.z, u.targetX, u.targetZ);
        if (bypass && needsShortDetour) {
          u.waypoints = [bypass];
        } else {
          u.targetUnitId = null;
          if (u.behaviorState !== 'blocked' && isMilitaryUnit(u)) entitiesChanged = true;
          if (!evacuating) u.behaviorState = 'blocked';
        }
      }
    }

    while (u.waypoints.length > 0 && Math.hypot(u.waypoints[0].x - u.x, u.waypoints[0].z - u.z) < .42) {
      u.waypoints.shift();
    }

    let steerTargetX = u.waypoints.length > 0 ? u.waypoints[0].x : u.targetX;
    let steerTargetZ = u.waypoints.length > 0 ? u.waypoints[0].z : u.targetZ;
    let obstacleStop = false;
    if (!isFlyer && finalDist > 0.2) {
      const look = Math.min(8, Math.hypot(steerTargetX - u.x, steerTargetZ - u.z));
      const angle = Math.atan2(steerTargetX - u.x, steerTargetZ - u.z);
      const obstacle = blockingBuilding(footprints, u.x, u.z,
        u.x + Math.sin(angle) * look, u.z + Math.cos(angle) * look);
      let routed = false;
      if (obstacle && streetBudget > 0 && !u.streetRetry &&
          Math.hypot(steerTargetX-obstacle.x,steerTargetZ-obstacle.z)>obstacle.radius) {
        streetBudget--;
        u.streetRetry=.65;
        const street = routeAroundBuildings(state,footprints,u.x,u.z,steerTargetX,steerTargetZ);
        if (street.length) {
          u.waypoints.unshift(...street);
          steerTargetX=street[0].x;steerTargetZ=street[0].z;
          routed=true;
        }
      }
      if (obstacle && !routed) {
        const ox = u.x - obstacle.x, oz = u.z - obstacle.z;
        const distance = Math.hypot(ox, oz);
        const targetInside = Math.hypot(steerTargetX - obstacle.x, steerTargetZ - obstacle.z) < obstacle.radius;
        if (distance < 0.01) {
          steerTargetX = u.x + Math.sin(angle) * (obstacle.radius + 0.5);
          steerTargetZ = u.z + Math.cos(angle) * (obstacle.radius + 0.5);
        } else {
          const approach = Math.atan2(ox, oz);
          const side = u.steerBias || 1;
          const nextAngle = targetInside ? approach : approach + side * 0.78;
          const clearance = obstacle.radius + 0.64;
          steerTargetX = obstacle.x + Math.sin(nextAngle) * clearance;
          steerTargetZ = obstacle.z + Math.cos(nextAngle) * clearance;
          obstacleStop = targetInside && Math.hypot(steerTargetX - u.x, steerTargetZ - u.z) <= 0.50;
        }
      }
    }
    const dx = steerTargetX - u.x;
    const dz = steerTargetZ - u.z;
    const dist = Math.hypot(dx, dz);

    const stopDist = u.targetUnitId && u.role === 'archer' && !u.retreating ? u.attackRange * 0.78 : 0.45;

    if (!obstacleStop && finalDist > stopDist && dist > 0.25) {
      const baseAngle = Math.atan2(dx, dz);
      const rationPace = isSiegeTroop(u) && u.supply < 40 ? 0.63 + u.supply * 0.00925 : 1;
      const step = Math.min(dist, u.speed * rationPace * dt * Math.min(3.5, mult));
      const bias = u.steerBias || 1;
      const lookAhead = Math.max(1.8, step * 2.5);

      const offsets = [0, 0.45 * bias, 0.9 * bias, 1.45 * bias, -0.45 * bias, -0.95 * bias, -1.55 * bias, 2.15 * bias];
      let moved = false;

      for (let ai = 0; ai < offsets.length; ai++) {
        const tryAng = baseAngle + offsets[ai];
        const dirX = Math.sin(tryAng);
        const dirZ = Math.cos(tryAng);

        if (isFlyer) {
          u.x = Math.max(-halfWorld, Math.min(halfWorld, u.x + dirX * step));
          u.z = Math.max(-halfWorld, Math.min(halfWorld, u.z + dirZ * step));
          u.heading = lerpAngle(u.heading, tryAng, dt * 7);
          u.state = 'fly';
          moved = true;
          break;
        }

        const probeX = Math.max(-halfWorld, Math.min(halfWorld, u.x + dirX * lookAhead));
        const probeZ = Math.max(-halfWorld, Math.min(halfWorld, u.z + dirZ * lookAhead));
        const pg = worldToGrid(probeX, probeZ, ws);
        const pIdx = pg.gz * GRID_SIZE + pg.gx;
        const probeH = state.heights[pIdx];
        const probeBiome = state.biomes[pIdx];

        const candX = Math.max(-halfWorld, Math.min(halfWorld, u.x + dirX * step + sepX * dt));
        const candZ = Math.max(-halfWorld, Math.min(halfWorld, u.z + dirZ * step + sepZ * dt));
        const cg = worldToGrid(candX, candZ, ws);
        const cIdx = cg.gz * GRID_SIZE + cg.gx;
        const candH = sampleWorldHeight(state, candX, candZ);

        const walkable = candH > -0.15 && (probeH > -0.18 || isPointWalkable(state, probeX, probeZ)) && probeBiome !== BIOME_ENUM.lava &&
          floodDepth(state, cIdx) < FLOOD_BLOCK_DEPTH && floodDepth(state, pIdx) < FLOOD_BLOCK_DEPTH;
        const slopeOk = candH - curGround < 2.1;
        if (walkable && slopeOk) {
          const climbPenalty = candH > curGround ? Math.max(0.62, 1 - (candH - curGround) * 0.22) : 1.0;
          const terrainSpeedMult =
            probeBiome === BIOME_ENUM.snow
              ? 0.68
              : probeBiome === BIOME_ENUM.desert
                ? 0.85
                : probeBiome === BIOME_ENUM.forest && u.kind === 'elf'
                  ? 1.15
                  : 1.0;
          const nextX = Math.max(-halfWorld, Math.min(halfWorld, u.x + dirX * step * climbPenalty * terrainSpeedMult + sepX * dt));
          const nextZ = Math.max(-halfWorld, Math.min(halfWorld, u.z + dirZ * step * climbPenalty * terrainSpeedMult + sepZ * dt));
          if (!isPointWalkable(state, nextX, nextZ) || blockingBuilding(footprints, u.x, u.z, nextX, nextZ)) continue;
          u.x = nextX;
          u.z = nextZ;
          u.heading = lerpAngle(u.heading, tryAng, dt * 11);
          u.state = u.actionTimer > 0 ? 'action' : u.targetUnitId || u.retreating || u.speed > 3.0 ? 'run' : 'walk';
          u.stuckTicks = Math.max(0, (u.stuckTicks || 0) - 1);
          moved = true;
          break;
        }
      }

      if (!moved) {
        u.stuckTicks = (u.stuckTicks || 0) + 1;
        if (u.stuckTicks > 6 && pathBudget > 0) {
          pathBudget--;
          u.steerBias = -(u.steerBias || 1);
          u.waypoints = [];
          u.repathCooldown = 0;
          u.stuckTicks = 0;
          const recovery = findNavPath(state, u.x, u.z, u.targetX, u.targetZ, 300);
          if (recovery.waypoints.length > 0) {
            u.waypoints = recovery.waypoints;
            if (!evacuating) u.behaviorState = 'repathing';
          } else if (recovery.status === 'unreachable') {
            u.targetUnitId = null;
            if (u.behaviorState !== 'blocked' && isMilitaryUnit(u)) entitiesChanged = true;
            if (!evacuating) u.behaviorState = 'blocked';
          }
        }
        u.state = 'idle';
      }
    } else {
      if (u.targetUnitId) {
        const tgt = unitById.get(u.targetUnitId);
        if (tgt) u.heading = lerpAngle(u.heading, Math.atan2(tgt.x - u.x, tgt.z - u.z), dt * 12);
      } else {
        if (u.formationSlotX != null && u.formationSlotZ != null && obstacleStop &&
            blockingBuilding(footprints, u.formationSlotX, u.formationSlotZ, u.formationSlotX, u.formationSlotZ)) {
          if (u.behaviorState !== 'blocked' || u.orderReached) entitiesChanged = true;
          u.orderReached = false;
          u.behaviorState = 'blocked';
        } else if (u.formationSlotX != null && u.formationSlotZ != null && !obstacleStop && finalDist <= 3.5) {
          if (!u.orderReached && isMilitaryUnit(u)) entitiesChanged = true;
          u.orderReached = true;
          const kOwner = u.kingdomId ? state.kingdoms[u.kingdomId] : null;
          if (kOwner?.militaryOrder?.type === 'hold' || kOwner?.stance === 'hold') u.behaviorState = 'holding';
          else if (u.behaviorState === 'rallying' || u.behaviorState === 'moving') u.behaviorState = 'idle';
        }
        if ((!u.orderReached || sepX*sepX+sepZ*sepZ>4) && (Math.abs(sepX) > 0.05 || Math.abs(sepZ) > 0.05)) {
          const sx = Math.max(-halfWorld, Math.min(halfWorld, u.x + sepX * dt * 0.6));
          const sz = Math.max(-halfWorld, Math.min(halfWorld, u.z + sepZ * dt * 0.6));
          if (isPointWalkable(state, sx, sz) && !blockingBuilding(footprints, u.x, u.z, sx, sz)) {
            u.x = sx;
            u.z = sz;
          }
        }
      }
      u.state = u.actionTimer > 0 && !isFlyer ? 'action' : isFlyer ? 'fly' : 'idle';
    }

    const groundH = sampleWorldHeight(state, u.x, u.z);
    u.y = isFlyer ? Math.max(0, groundH) + 9.0 : Math.max(-0.22, groundH);
  }

  state.rngState = rngObj.state();
  return {
    terrainDirty: meteorImpact,
    heightsDirty: meteorImpact,
    floraDirty: meteorImpact,
    entitiesChanged,
    soundCue: meteorImpact ? 'explosion' : null,
    toast: meteorImpact ? 'Meteor Impact! Finite Star-Iron deposited on crater rim.' : null,
  };
}

/**
 * Competitive Rival God AI (Sections 26–32):
 * - Genuine Readiness requires positive sustainable Food, Water, Military & Defenses (never declares war starving!).
 * - Meaningful Difficulty Differences: Normal vs Hard vs Brutal/Ascendant differ in planning depth,
 *   sanctuary channeling, market trading, tower avoidance, and counterplay!
 */
function runSmartBotAI(
  state: WorldBoxState,
  rng: () => number,
): {terrainDirty: boolean; heightsDirty: boolean; floraDirty: boolean; entitiesChanged: boolean; toast: string | null} {
  let terrainDirty = false;
  let heightsDirty = false;
  let floraDirty = false;
  let entitiesChanged = false;
  let toast: string | null = null;

  if (state.mode !== 'versus_bot' || !state.botKingdomId || state.matchOutcome !== 'ongoing') {
    return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
  }

  const ws = state.worldSize || WORLD_SIZE;
  const botK = state.kingdoms[state.botKingdomId];
  const playerK = state.playerKingdomId ? state.kingdoms[state.playerKingdomId] : null;
  if (!botK) return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};

  const botCities = Object.values(state.cities).filter(
    (c) => c.kingdomId === botK.id && sampleWorldHeight(state, c.x, c.z) > 0.05,
  );
  if (botCities.length === 0) {
    if (state.matchPhase === 'active' && botK.gold >= COLONY_GOLD_COST) {
      const units = state.units.filter((unit) => unit.kingdomId === botK.id);
      const enemyCities = Object.values(state.cities).filter((city) => city.kingdomId !== botK.id);
      const site = findRecoveryColonySite(state, units, enemyCities);
      if (site) {
        state.botAi.statusLabel = 'Recovering';
        const result = applyWorldBoxPower(state, 'found_colony', site.x, site.z, {sizeKey: 'S'}, 'bot');
        return {...result, heightsDirty: Boolean(result.heightsDirty), floraDirty: Boolean(result.floraDirty)};
      }
    }
    state.botAi.statusLabel = 'Recovering';
    state.botAi.activeStrategy = state.ships.some((ship) => ship.kingdomId === botK.id && ship.mission)
      ? 'Awaiting the Landing' : 'Searching for a Safe Capital';
    state.botAi.chosenReason = 'The rival lost its last settlement and needs to rebuild on safe ground.';
    return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
  }

  const diff = state.botDifficulty;
  const pressure = rivalPressure(diff);
  const botCap = botCities.find((city) => city.isCapital) ?? botCities[0];
  const botUnits = state.units.filter((u) => u.kingdomId === botK.id && u.hp > 0);
  const botFarms = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'farm').length;
  const botMines = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'mine').length;
  const botTowers = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'tower').length;
  const botBarracks = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'barracks').length;
  const botWorkshops = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'workshop').length;
  const botShelters = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'shelter').length;
  const botSanctuaries = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'sanctuary').length;

  const castBotPower = (pid: PowerId, x: number, z: number, sizeKey: BrushSizeKey = 'S'): boolean => {
    const res = applyWorldBoxPower(
      state,
      pid,
      x,
      z,
      {sizeKey, radius: getWorldBrushRadius(state, sizeKey), strength: 1.0, quantity: 1, density: 'moderate'},
      'bot',
    );
    if (res.terrainDirty) terrainDirty = true;
    if (res.heightsDirty) heightsDirty = true;
    if (res.floraDirty) floraDirty = true;
    if (res.entitiesChanged) entitiesChanged = true;
    return res.entitiesChanged || res.terrainDirty || res.heightsDirty === true;
  };

  const findSpot = (cx: number, cz: number, minDist: number, maxDist: number, mode: 'high' | 'fertile' | 'ore' | 'farm' | 'grove'): {x: number; z: number} | null => {
    let best: {x: number; z: number; score: number} | null = null;
    const attempts = diff === 'Easy' ? 18 : diff === 'Normal' ? 36 : 56;
    const clearance = mode === 'grove' ? getWorldBrushRadius(state, 'M') + ws / GRID_SIZE * 2 : 2.8;
    for (let a = 0; a < attempts; a++) {
      const ang = rng() * Math.PI * 2;
      const dist = minDist + rng() * (maxDist - minDist);
      const bx = cx + Math.cos(ang) * dist;
      const bz = cz + Math.sin(ang) * dist;
      if (!isSolidDrySite(state, bx, bz, 0.2)) continue;
      if (state.mode === 'versus_bot' && state.matchPhase === 'setup') {
        const bg = worldToGrid(bx, bz, ws);
        if (state.setupZone[bg.gz * GRID_SIZE + bg.gx] !== 2) continue;
      }
      if (state.buildings.some((b) => Math.hypot(b.x - bx, b.z - bz) < clearance)) continue;
      const {gx, gz} = worldToGrid(bx, bz, ws);
      const by = sampleWorldHeight(state, bx, bz);
      const tile = gz * GRID_SIZE + gx;
      if (mode === 'farm' && (!canGrowCrops(state, tile) || state.fertility[tile] < 0.28)) continue;
      const oreHere = mode === 'ore' ? countNearbyOre(state, gx, gz, 3) : 0;
      if (mode === 'ore' && oreHere < 0.08) continue;
      const sc =
        mode === 'ore'
          ? oreHere * 30 + by * 2
          : mode === 'high'
            ? by * 3
            : state.fertility[gz * GRID_SIZE + gx] * 10 - Math.abs(by - 1.2);
      if (!best || sc > best.score) best = {x: bx, z: bz, score: sc};
    }
    return best ? {x: best.x, z: best.z} : null;
  };

  if (state.matchPhase === 'setup') {
    state.botAi.prepMonths += 1;
    const botGranaries = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'granary').length;
    const botAcademies = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'academy').length;

    const desiredFarmers = Math.max(2, botFarms + 1);
    const curFarmers = botUnits.filter((u) => u.role === 'farmer').length;
    if (curFarmers < desiredFarmers) {
      for (const worker of botUnits) {
        if (worker.role === 'citizen' || worker.role === 'builder' || worker.role === 'miner') {
          worker.role = 'farmer';
          if (botUnits.filter((u) => u.role === 'farmer').length >= desiredFarmers) break;
        }
      }
    }

    const actionsBudget =
      diff === 'Easy' ? (state.botAi.prepMonths % 2 === 1 ? 1 : 0) : diff === 'Normal' ? 1 : 2;
    const targetArmyMin = diff === 'Easy' ? 4 : diff === 'Normal' ? 6 : diff === 'Hard' ? 7 : 8;

    for (let stepIdx = 0; stepIdx < actionsBudget; stepIdx++) {
      const curFarms = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'farm').length;
      const curCombat = state.units.filter(
        (u) => u.kingdomId === botK.id && u.hp > 0 && (u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer' || u.role === 'king'),
      ).length;
      const curFarmersNow = state.units.filter((u) => u.kingdomId === botK.id && u.hp > 0 && u.role === 'farmer').length;
      const foodLow = botCap.food < botCap.population * 2.0 || (botCap.foodIncome < botCap.foodExpense && botCap.food < 45);

      if ((curFarms < 3 || (foodLow && curFarmersNow >= curFarms)) && curFarms < 4 && botK.gold >= POWER_SPECS.build_farm.goldCost) {
        state.botAi.statusLabel = 'Expanding';
        state.botAi.activeStrategy = 'Securing Sustainable Food';
        const spot = findSpot(botCap.x, botCap.z, 5, 34, 'farm');
        if (spot && castBotPower('build_farm', spot.x, spot.z)) continue;
      }
      if ((botCap.water < 40 || botCap.waterIncome < botCap.waterExpense) && botGranaries < 1 && botK.gold >= POWER_SPECS.build_granary.goldCost) {
        state.botAi.statusLabel = 'Expanding';
        state.botAi.activeStrategy = 'Building Water Cistern & Granary';
        const spot = findSpot(botCap.x, botCap.z, 5, 22, 'fertile');
        if (spot && castBotPower('build_granary', spot.x, spot.z)) continue;
      }
      if ((diff === 'Hard' || diff === 'Brutal' || diff === 'Ascendant') && botAcademies < 1 && botK.gold >= POWER_SPECS.build_academy.goldCost) {
        state.botAi.statusLabel = 'Planning';
        state.botAi.activeStrategy = 'Establishing Research Academy';
        const spot = findSpot(botCap.x, botCap.z, 5, 22, 'fertile');
        if (spot && castBotPower('build_academy', spot.x, spot.z)) continue;
      }
      if ((diff === 'Hard' || diff === 'Brutal' || diff === 'Ascendant') && !botK.activeResearchId && botAcademies >= 1) {
        const nextTech: TechId | undefined = (['agronomy', 'iron', 'masonry'] as TechId[]).find(
          (tid) => !botK.upgrades.includes(tid) && canStartKingdomResearch(state, botK.id, tid).ok,
        );
        if (nextTech && buyKingdomUpgrade(state, botK.id, nextTech).ok) {
          entitiesChanged = true;
          continue;
        }
      }
      if (curCombat < targetArmyMin && botK.gold >= 65 && botCap.food >= 16 && botCap.water >= 14) {
        state.botAi.statusLabel = 'Expanding';
        state.botAi.activeStrategy = 'Mobilizing Fighting Squads';
        if (recruitKingdomSquad(state, botK.id).ok) {
          entitiesChanged = true;
          continue;
        }
      }
      if (botTowers < (diff === 'Easy' ? 1 : 2) && botK.gold >= POWER_SPECS.build_tower.goldCost) {
        state.botAi.statusLabel = 'Fortifying';
        state.botAi.activeStrategy = 'Constructing Frontier Watchtowers';
        const spot = findSpot(botCap.x, botCap.z, 6, 26, 'high');
        if (spot && castBotPower('build_tower', spot.x, spot.z)) continue;
      }
      if ((diff === 'Brutal' || diff === 'Ascendant' || state.botAi.doctrine === 'Tech Superiority') &&
          botWorkshops < 1 && botMines >= 1 && botCap.food >= botCap.population * 3 &&
          botK.gold >= POWER_SPECS.build_workshop.goldCost + 35) {
        const spot = findSpot(botCap.x, botCap.z, 4, 16, 'fertile');
        if (spot && castBotPower('build_workshop', spot.x, spot.z)) continue;
      }
      if ((diff === 'Brutal' || diff === 'Ascendant') && botShelters < 1 && botK.gold >= POWER_SPECS.build_shelter.goldCost) {
        const spot = findSpot(botCap.x, botCap.z, 4, 14, 'fertile');
        if (spot && castBotPower('build_shelter', spot.x, spot.z)) continue;
      }
      if (botMines < 1 && botK.gold >= POWER_SPECS.build_mine.goldCost) {
        const spot = findSpot(botCap.x, botCap.z, 6, 56, 'ore');
        if (spot && castBotPower('build_mine', spot.x, spot.z)) {
          state.botAi.statusLabel = 'Mining Ore';
          state.botAi.activeStrategy = 'Claiming Ore Deposits';
          continue;
        }
      }
      if (botBarracks < 1 && botK.gold >= POWER_SPECS.build_barracks.goldCost) {
        const spot = findSpot(botCap.x, botCap.z, 5, 18, 'fertile');
        if (spot && castBotPower('build_barracks', spot.x, spot.z)) continue;
      }
      if (diff !== 'Easy' && botSanctuaries < 1 && botK.gold >= POWER_SPECS.build_sanctuary.goldCost) {
        const spot = findSpot(botCap.x, botCap.z, 5, 20, 'high');
        if (spot && castBotPower('build_sanctuary', spot.x, spot.z)) continue;
      }
      if (botK.essence >= POWER_SPECS.forest_soil.essenceCost + 12 && botK.race === 'elf') {
        state.botAi.statusLabel = 'Terraforming';
        state.botAi.activeStrategy = 'Growing Elven Groves';
        const radius = getWorldBrushRadius(state, 'M');
        const spot = findSpot(botCap.x, botCap.z, radius + 20, radius + 62, 'grove');
        if (spot) castBotPower('forest_soil', spot.x, spot.z, 'M');
      } else if (botK.essence >= POWER_SPECS.mountain.essenceCost + 14 && botK.race === 'dwarf') {
        state.botAi.statusLabel = 'Terraforming';
        state.botAi.activeStrategy = 'Raising Defensive Ridge';
        const clearance = getWorldBrushRadius(state, 'S') + ws / GRID_SIZE * 2;
        const rx = botCap.x - clearance - 12;
        const rz = botCap.z + (rng() - 0.5) * 16;
        const rZone = state.setupZone[worldToGrid(rx, rz, ws).gz * GRID_SIZE + worldToGrid(rx, rz, ws).gx];
        if (rZone === 2 && !state.buildings.some((b) => Math.hypot(b.x - rx, b.z - rz) < clearance)) {
          castBotPower('mountain', rx, rz, 'S');
        }
      }
      break;
    }

    const curCombatNow = state.units.filter(
      (u) => u.kingdomId === botK.id && u.hp > 0 && (u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer' || u.role === 'king'),
    ).length;
    const curFarmsNow = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'farm').length;
    const curTowersNow = state.buildings.filter((b) => b.kingdomId === botK.id && b.kind === 'tower').length;

    const foodSecure = botCap.food >= Math.max(12, botCap.population * 1.0) && (botCap.foodIncome >= botCap.foodExpense * 0.75 || botCap.food >= 32);
    const waterSecure = botCap.water >= 20;
    const foodScore = foodSecure ? 28 : Math.min(14, Math.round(botCap.food * 0.5));
    const waterScore = waterSecure ? 18 : 6;
    const armyScore = Math.min(34, curCombatNow * 5);
    const defScore = Math.min(12, curTowersNow * 6);
    const ecoScore = (botMines >= 1 ? 4 : 0) + (botBarracks >= 1 ? 4 : 0) + (curFarmsNow >= 2 ? 4 : 0);
    const readiness = Math.min(100, foodScore + waterScore + armyScore + defScore + ecoScore);

    state.botAi.readinessScore = readiness;
    state.botAi.readinessPhase =
      readiness >= 70 && foodSecure && waterSecure
        ? 'Ready for War'
        : curCombatNow >= 4
          ? 'Mobilizing Forces'
          : curFarmsNow >= 2
            ? 'Preparing Infrastructure'
            : 'Establishing Base';

    const playerReady =
      playerK &&
      Object.values(state.cities).some(
        (c) =>
          c.kingdomId === playerK.id &&
          c.population >= 4 &&
          sampleWorldHeight(state, c.x, c.z) > 0.05,
      );
    const minMilitaryMet = curCombatNow >= (diff === 'Easy' ? 4 : diff === 'Normal' ? 6 : 7);

    const timedOutReady =
      state.botAi.prepMonths >= state.botAi.targetReadinessMonths + 6 &&
      curCombatNow >= 4 &&
      botCap.food >= 10 &&
      botCap.water >= 10;

    if (
      playerReady &&
      ((minMilitaryMet && foodSecure && waterSecure && readiness >= 70 && state.botAi.prepMonths >= state.botAi.targetReadinessMonths) ||
        timedOutReady)
    ) {
      const res = startConquestBattlePhase(state, 'bot');
      if (res.ok) {
        terrainDirty = true;
        entitiesChanged = true;
        toast = res.message;
      }
    }
    return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
  }

  const ai = state.botAi;
  const plan = (status: typeof ai.statusLabel, title: string, reason: string) => {
    ai.statusLabel = status;
    ai.activeStrategy = title;
    ai.chosenReason = reason;
  };
  ai.powerCooldown = Math.max(0, (ai.powerCooldown || 0) - 1);
  ai.raidCooldown = Math.max(0, (ai.raidCooldown || 0) - 1);
  const home = assessRivalHome(state, botK, botCities, botUnits);
  const response = home.response;
  if (response && castBotPower(response.power, response.x, response.z)) {
    const task = response.relief === 'healing' ? 'Healing the Wounded' :
      response.relief === 'drought' ? 'Relieving Drought' : 'Extinguishing Wildfire';
    plan('Countering', task, response.reason);
    toast = `Rival God: ${response.reason}`;
  }

  const atWar = !!playerK && botK.relations[playerK.id] === 'war';
  const visible = createKingdomVisibility(state, botK.id);
  const hostileCities = playerK
    ? Object.values(state.cities).filter((city) => city.kingdomId === playerK.id &&
      (visible(city.x, city.z) || (botK.militaryOrder?.type === 'rally' &&
        botK.militaryOrder.targetX === city.x && botK.militaryOrder.targetZ === city.z))) : [];
  const visibleEnemies = playerK ? state.units.filter((unit) =>
    unit.hp > 0 && unit.kingdomId === playerK.id && visible(unit.x, unit.z)) : [];
  const threatened = findThreatenedCity(state, botK, botCities, pressure?.threatRadius);
  const muster = (goal: number, destination?: City) => {
    if (!pressure || home.army.length >= goal || botK.gold < 95 || (botK.netGoldRate < -5 && botK.gold < 165)) return;
    const candidates = home.stocked.filter((city) =>
      city.food >= 18 + Math.max(18, city.foodExpense * 1.5, 3 * (city.foodExpense - city.foodIncome)) &&
      city.water >= 14 + Math.max(14, city.waterExpense * 1.5, 3 * (city.waterExpense - city.waterIncome)) &&
      (!destination || isLandConnected(state, city.x, city.z, destination.x, destination.z)))
      .sort((a, b) => destination ? Math.hypot(a.x - destination.x, a.z - destination.z) - Math.hypot(b.x - destination.x, b.z - destination.z)
        : Math.min(b.food, b.water) - Math.min(a.food, a.water));
    const depot = candidates[0];
    if (depot && recruitKingdomSquad(state, botK.id, depot.id).ok) {
      entitiesChanged = true;
      return depot;
    }
  };
  if (threatened) {
    const order = botK.militaryOrder;
    if (order?.type !== 'defend_city' || order.targetX !== threatened.x || order.targetZ !== threatened.z) {
      setKingdomStance(state, botK.id, 'defend', threatened.id);
      entitiesChanged = true;
    }
    plan('Fortifying', threatened.siege?.blockaded ? `Relieving ${threatened.name}` : `Defending ${threatened.name}`,
      'Protecting the threatened settlement takes priority over the offensive.');
    const invaders = (atWar ? visibleEnemies : []).filter((unit) => isSiegeTroop(unit) && !unit.retreating &&
      Math.hypot(unit.x - threatened.x, unit.z - threatened.z) < (pressure?.threatRadius ?? 46));
    const reachable = (unit: Unit) => isLandConnected(state, unit.x, unit.z, threatened.x, threatened.z);
    const fightingInvaders = estimateCampaignStrength(invaders.filter(reachable));
    const localGuards = estimateCampaignStrength(home.army.filter((unit) => unit.supply >= 32 &&
      Math.hypot(unit.x - threatened.x, unit.z - threatened.z) < 46 && reachable(unit)));
    if (pressure && fightingInvaders > Math.max(2, localGuards * 1.1)) {
      const depot = muster(Math.min(pressure.armyLimit, Math.max(pressure.fieldArmy, Math.ceil(fightingInvaders * 1.45))), threatened);
      if (depot) {
        setKingdomStance(state, botK.id, 'defend', threatened.id);
        plan('Fortifying', `Sending relief to ${threatened.name}`, `${depot.name} paid for a reserve squad to intercept the advance.`);
      }
    } else if (!pressure && diff !== 'Easy' && fightingInvaders >= 5 && fightingInvaders > localGuards * 1.5 && botK.gold >= 95 &&
        home.army.length < 21) {
      const depot = home.stocked.find((city) => city.food >= Math.max(34, city.foodExpense * 2) &&
        city.water >= Math.max(26, city.waterExpense * 2) && isLandConnected(state, city.x, city.z, threatened.x, threatened.z));
      const existing = state.units.length;
      if (depot && recruitKingdomSquad(state, botK.id, depot.id).ok) {
        const squad = state.units.slice(existing);
        for (const [index, unit] of squad.entries()) {
          const slot = getFormationSlot(threatened.x, threatened.z, index, squad.length, unit.role);
          unit.formationSlotX = unit.targetX = slot.x;
          unit.formationSlotZ = unit.targetZ = slot.z;
          unit.behaviorState = 'defending';
        }
        entitiesChanged = true;
        plan('Fortifying', `Sending relief to ${threatened.name}`, `${depot.name} trained a reserve squad to counter the larger army.`);
      }
    }
    const exposed = invaders.find((unit) => invaders.filter((other) => Math.hypot(other.x - unit.x, other.z - unit.z) < 16).length >= 3 &&
      !botCities.some((city) => Math.hypot(city.x - unit.x, city.z - unit.z) < 25) &&
      !botUnits.some((ally) => Math.hypot(ally.x - unit.x, ally.z - unit.z) < 14));
    const interception = pressure && !toast && ai.powerCooldown === 0 && chooseVisibleStrike(state, botK, invaders, [], visible);
    if (interception && castBotPower(interception.power, interception.x, interception.z)) {
      ai.powerCooldown = pressure!.castInterval;
      toast = `Rival God: ${interception.reason}`;
    } else if (!toast && diff !== 'Easy' && ai.powerCooldown === 0 && exposed && botK.essence >= 21 &&
        castBotPower('snow_cloud', exposed.x, exposed.z)) ai.powerCooldown = 3;
    return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
  }

  if (home.recovering) {
    const recovery = home.recoveryCity;
    const order = botK.militaryOrder;
    if (!recovery) {
      if (order?.type === 'rally') {
        clearMilitaryOrders(state, botK.id);
        entitiesChanged = true;
      }
      if (!toast) plan('Recovering', 'Waiting for a Safe Supply Route', 'The field army cannot reach a friendly settlement overland.');
      return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
    }
    if (botK.stance !== 'recover' || order?.targetX !== recovery.x || order?.targetZ !== recovery.z) {
      setKingdomStance(state, botK.id, 'recover', recovery.id);
      entitiesChanged = true;
    }
    if (!toast) plan('Recovering', 'Restocking and Resting the Army', `Regrouping at ${recovery.name} while the army or settlement stores recover.`);
    return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
  }

  const economic = state.victoryCondition === 'economic';
  const scientific = state.victoryCondition === 'technological';
  const pursuingVictory = economic || scientific;
  if (pursuingVictory || !atWar) {
    const stance = economic ? 'economic' : scientific ? 'research' : 'balanced';
    if (botK.stance !== stance) {
      setKingdomStance(state, botK.id, stance);
      entitiesChanged = true;
    }
    if (!toast) plan('Planning', economic ? 'Growing the Treasury' : scientific ? 'Racing for Technology' : 'Building Reserves',
      economic ? 'Saving and investing toward 1,600 gold.' : scientific ? 'Staffing academies and researching toward seven technologies.' :
        'A truce is in force. Maintaining reserves and honoring it.');
    return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
  }

  const minimumArmy = diff === 'Easy' ? 8 : diff === 'Normal' ? 7 : 6;
  let trainingDepot: City | undefined;
  if (pressure && !toast) {
    const visibleForce = estimateCampaignStrength(visibleEnemies);
    const goal = Math.min(pressure.armyLimit, Math.max(pressure.fieldArmy, Math.ceil(visibleForce * 1.16)));
    trainingDepot = muster(goal);
    if (!trainingDepot && !hostileCities.length && !botUnits.some((unit) => unit.role === 'scout') && botK.gold >= 85 && home.stocked.length) {
      castBotPower('spawn_scout', botCap.x, botCap.z);
    }
  }
  const ready = hasSuppliedArmy(home.army, minimumArmy);
  const standing = botK.militaryOrder;
  const failedRally = standing?.type === 'rally' && getBattleCommandSummary(state, botK.id)?.orderStatus === 'blocked';
  const objectives = failedRally ? hostileCities.filter((city) => city.x !== standing.targetX || city.z !== standing.targetZ)
    : hostileCities;
  const staging = ready && !toast ? home.stocked.filter((city) => hasSuppliedArmy(home.army.filter((unit) =>
    isLandConnected(state, unit.x, unit.z, city.x, city.z)), minimumArmy)) : [];
  const marchArmy = home.army.filter((unit) => unit.hp >= unit.maxHp * .6 && unit.supply >= 54 &&
    staging.some((city) => isLandConnected(state, unit.x, unit.z, city.x, city.z)));
  const assaultRatings = new Map(objectives.map((city) => [city.id, assessAssault(state, city, marchArmy, visibleEnemies, visible)]));
  const viableObjectives = objectives.filter((city) => assaultRatings.get(city.id)?.viable);
  const target = selectAssaultTarget(state, staging, viableObjectives);
  const fortified = !target && selectAssaultTarget(state, staging, objectives);
  if (failedRally && !target) {
    clearMilitaryOrders(state, botK.id);
    ai.raidCooldown = Math.max(ai.raidCooldown, 3);
    entitiesChanged = true;
  }
  if (target && (failedRally || ai.raidCooldown === 0 ||
      (standing?.type === 'rally' && standing.targetX === target.x && standing.targetZ === target.z))) {
    if (standing?.type !== 'rally' || standing.targetX !== target.x || standing.targetZ !== target.z || standing.status === 'blocked') {
      if (botK.stance !== 'attack') setKingdomStance(state, botK.id, 'attack');
      if (issueMilitaryOrder(state, botK.id, 'rally', target.x, target.z).ok) {
        ai.raidCooldown = pressure?.campaignInterval ?? (diff === 'Easy' ? 6 : 4);
        entitiesChanged = true;
        toast = `Rival army marching on ${target.name}.`;
      }
    }
    plan('Launching Raid', `Campaign against ${target.name}`, 'The army is supplied and scouts confirmed a reachable target.');
  } else if (target) {
    plan('Planning', 'Readying the Next Campaign', `Regrouping before marching on ${target.name}.`);
  } else if (fortified) {
    const force = assaultRatings.get(fortified.id)!;
    plan('Planning', `Reinforcing before ${fortified.name}`,
      `Scouts estimate ${(force.garrison + force.fortifications).toFixed(1)} defending strength against ${force.force.toFixed(1)} available. Waiting for favorable odds.`);
    const depot = staging.find((city) => city.food >= Math.max(36, city.foodExpense * 3) &&
      city.water >= Math.max(30, city.waterExpense * 3));
    if (!trainingDepot && depot && botK.gold >= 105 && home.army.length < (pressure?.armyLimit ?? minimumArmy * 3) && ai.raidCooldown === 0 &&
        recruitKingdomSquad(state, botK.id, depot.id).ok) {
      ai.raidCooldown = 2;
      entitiesChanged = true;
    }
    if (botK.militaryOrder?.type === 'rally' || botK.stance === 'attack') {
      setKingdomStance(state, botK.id, 'defend', (depot ?? staging[0])?.id);
      entitiesChanged = true;
    }
  } else if (!toast) {
    const existingMission = state.ships.find((ship) => ship.kingdomId === botK.id && ship.mission);
    const ports = ready ? objectives.filter((city) => visible(city.x, city.z))
      .sort((a, b) => Math.hypot(a.x - botCap.x, a.z - botCap.z) - Math.hypot(b.x - botCap.x, b.z - botCap.z)) : [];
    const scout = state.units.find((unit) => unit.kingdomId === botK.id && unit.hp > 0 &&
      unit.role === 'scout' && !unit.targetUnitId && !unit.retreating);
    let scouting = !!scout && Math.hypot(scout.x - scout.targetX, scout.z - scout.targetZ) > 12 && scout.behaviorState !== 'blocked';
    if (scout && !scouting && (!hostileCities.length || (ready && !target))) {
      const destination = planScoutDestination(state, scout);
      if (destination) {
        scout.targetX = destination.x;
        scout.targetZ = destination.z;
        scout.waypoints = [];
        scout.repathCooldown = 0;
        scouting = entitiesChanged = true;
      }
    }
    const island = state.template === 'Archipelago' || state.template === 'Ring Atoll' || state.template === 'Twin Realms';
    let navalTarget: City | undefined;
    let expedition: WorldBoxState['ships'][number] | undefined;
    if (ai.raidCooldown === 0 && !existingMission) {
      for (const port of ports.slice(0, 3)) {
        expedition = launchNavalExpedition(state, botK, home.stocked, port, visible);
        if (expedition) { navalTarget = port; break; }
      }
      if (!expedition && !hostileCities.length && (island || !scouting)) {
        expedition = launchNavalExpedition(state, botK, home.stocked, undefined, visible);
      }
    }
    if (expedition) {
      ai.raidCooldown = 7;
      entitiesChanged = true;
      addWorldEvent(state, 'War', navalTarget ? `${botK.name} launched a sea expedition toward ${navalTarget.name}.` :
        `${botK.name} dispatched a scout ship.`, {x: expedition.x, z: expedition.z});
    }
    if (expedition || existingMission) plan('Launching Raid', 'Naval Expedition', 'No suitable land campaign is available. Using a navigable coast instead.');
    else if (hostileCities.length === 0) plan('Planning', 'Scouting the Frontier', 'No enemy settlement is currently confirmed by scouts.');
    else if (trainingDepot) plan('Planning', 'Training a Field Reserve', `${trainingDepot.name} provisioned a new squad to keep up with the opposing army.`);
    else if (ready && scouting) plan('Planning', 'Scouting for a Crossing', 'Scouts are looking for another approach while the army holds.');
    else if (ready) plan('Planning', 'Preparing an Alternate Approach', 'No usable crossing or landing is available. Reviewing routes before committing troops.');
    else plan('Planning', 'Mustering a Supplied Army', 'Holding until enough troops are healthy and supplied for a campaign.');
    if (botK.stance !== 'defend' || failedRally) {
      // Keep a scout already moving when changing the army doctrine.
      const saved = scouting && scout ? {x: scout.targetX, z: scout.targetZ, waypoints: scout.waypoints} : undefined;
      setKingdomStance(state, botK.id, 'defend');
      if (scout && saved) {
        scout.targetX = saved.x;
        scout.targetZ = saved.z;
        scout.waypoints = saved.waypoints;
      }
      entitiesChanged = true;
    }
  }

  if (!toast && ai.powerCooldown === 0) {
    const strike = chooseVisibleStrike(state, botK, visibleEnemies, hostileCities, visible);
    if (strike && castBotPower(strike.power, strike.x, strike.z)) {
      ai.powerCooldown = pressure?.castInterval ?? 5;
      plan('Casting Power', POWER_SPECS[strike.power].label, strike.reason);
      toast = `Rival God: ${strike.reason}`;
    }
  }
  return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, toast};
}

/**
 * Multi-Stage Role-Differentiated Discovery Investigation (Section 62):
 * - Animals & children: only spot/mark location (`scoutedByKingdomIds`), zero claim.
 * - Ordinary workers: discover site (`+4` Knowledge, marks scouted).
 * - Soldiers/Heavies: secure site (`+8` Metal or `+3` Star-Iron, `+8` Knowledge).
 * - Scouts: full field survey (`+18` Knowledge, resource recovery & discount).
 * - Scholars: deep archival interpretation (`+35` Knowledge, active research boost, full rare & discount).
 */
function claimDiscoveryNode(
  state: WorldBoxState,
  k: Kingdom,
  unit: Unit,
  node: WorldBoxState['discoveries'][number],
): string | null {
  if (!isSentientCitizen(unit) || unit.role === 'child') {
    if (!node.scoutedByKingdomIds.includes(k.id)) {
      node.scoutedByKingdomIds.push(k.id);
    }
    return null;
  }
  if (node.claimedByKingdomId) return null;

  // Ordinary workers only spot/report the site rather than extracting/interpreting full secrets!
  if (unit.role === 'citizen' || unit.role === 'farmer' || unit.role === 'builder' || unit.role === 'miner') {
    if (!node.scoutedByKingdomIds.includes(k.id)) {
      node.scoutedByKingdomIds.push(k.id);
      k.knowledge += 4;
      addWorldEvent(state, 'Discovery', `${unit.name} (${k.name}) spotted ${node.label} — send Scouts or Scholars to investigate!`, {
        x: node.x,
        z: node.z,
      });
      return `${k.name} spotted ${node.label} (+4K) — send Scout/Scholar to investigate!`;
    }
    return null;
  }

  node.claimedByKingdomId = k.id;
  if (!k.discoveredNodes.includes(node.id)) k.discoveredNodes.push(node.id);
  const cap = Object.values(state.cities).find((c) => c.kingdomId === k.id);
  const roleLabel = unit.role === 'scholar' ? 'interpreted' : unit.role === 'scout' ? 'investigated' : 'secured';
  const roleMult = unit.role === 'scholar' ? 1.45 : unit.role === 'scout' ? 1.15 : 0.75;

  if (node.kind === 'ancient_ruin') {
    k.knowledge += Math.round(22 * roleMult);
    k.rareStock.arcaneCrystals += unit.role === 'scholar' ? 6 : 4;
  } else if (node.kind === 'star_vein') {
    k.rareStock.starIron += unit.role === 'soldier' || unit.role === 'heavy' ? 10 : 7;
    if (unit.role === 'scholar' || unit.role === 'scout') k.researchDiscountTechs.meteor_metallurgy = 0.25;
  } else if (node.kind === 'forgotten_workshop') {
    if (cap) cap.metal += Math.round(18 * roleMult);
    k.knowledge += Math.round(16 * roleMult);
    if (unit.role === 'scholar' || unit.role === 'scout') k.researchDiscountTechs.iron = 0.25;
  } else if (node.kind === 'ancient_archive') {
    k.knowledge += Math.round(32 * roleMult);
    if (unit.role === 'scholar') {
      k.researchDiscountTechs.sanitation = 0.25;
      k.researchDiscountTechs.arcane = 0.25;
      if (k.activeResearchId) k.researchProgress += 12;
    }
  } else if (node.kind === 'skywreck') {
    k.rareStock.xenotechParts += Math.round(10 * roleMult);
    if (unit.role === 'scholar' || unit.role === 'scout') k.researchDiscountTechs.xenotech = 0.25;
  } else if (node.kind === 'sacred_grove') {
    k.essence = Math.min(500, k.essence + Math.round(14 * roleMult));
    k.rareStock.arcaneCrystals += 4;
    if (unit.role === 'scholar' || unit.role === 'scout') {
      k.researchDiscountTechs.agronomy = 0.25;
      k.researchDiscountTechs.irrigation = 0.25;
    }
  }
  syncRareTotal(k);

  addWorldEvent(state, 'Discovery', `${unit.name} (${unit.role}, ${k.name}) ${roleLabel} ${node.label}!`, {
    x: node.x,
    z: node.z,
  });
  return `${k.name} (${unit.role}) ${roleLabel} ${node.label}!`;
}

export function getEnemyIntel(state: WorldBoxState, respectFog = false): EnemyIntelReport {
  const bId = state.botKingdomId;
  if (!bId) {
    return {
      totalActiveEnemies: 0,
      militaryCount: 0,
      civilianCount: 0,
      spottedMilitaryCount: 0,
      cityCount: 0,
      clusters: [],
      canSurrenderSoon: false,
      fogRestricted: false,
    };
  }
  const enemyCities = Object.values(state.cities).filter((c) => c.kingdomId === bId);
  const enemyUnits = state.units.filter((u) => u.kingdomId === bId && u.hp > 0);
  const military = enemyUnits.filter(isMilitaryUnit);
  const civilians = enemyUnits.length - military.length;

  const isSpotted = respectFog ? createPlayerVisibility(state) : () => true;

  const visibleMilitary = military.filter((u) => isSpotted(u.x, u.z));
  const visibleCities = enemyCities.filter((c) => isSpotted(c.x, c.z));

  const clusters: EnemyGroupCluster[] = [];
  for (const u of visibleMilitary) {
    const existing = clusters.find((cl) => Math.hypot(cl.x - u.x, cl.z - u.z) < 42);
    if (existing) {
      existing.x = (existing.x * existing.count + u.x) / (existing.count + 1);
      existing.z = (existing.z * existing.count + u.z) / (existing.count + 1);
      existing.count += 1;
      if (u.role === 'king' || u.traits.includes('Champion')) existing.hasCommander = true;
    } else {
      clusters.push({
        x: u.x,
        z: u.z,
        count: 1,
        label: u.role === 'king' ? 'Enemy Commander' : 'Enemy Force',
        hasCommander: u.role === 'king' || u.traits.includes('Champion'),
      });
    }
  }
  for (const c of visibleCities) {
    clusters.unshift({
      x: c.x,
      z: c.z,
      count: c.population,
      label: `${c.name} (City)`,
      hasCommander: true,
    });
  }

  if (respectFog) {
    return {
      totalActiveEnemies: null,
      militaryCount: null,
      civilianCount: null,
      spottedMilitaryCount: visibleMilitary.length,
      cityCount: visibleCities.length,
      clusters,
      canSurrenderSoon: enemyCities.length === 0 && visibleMilitary.length <= 5,
      fogRestricted: true,
    };
  }

  return {
    totalActiveEnemies: enemyUnits.length,
    militaryCount: military.length,
    civilianCount: civilians,
    spottedMilitaryCount: visibleMilitary.length,
    cityCount: enemyCities.length,
    clusters,
    canSurrenderSoon: enemyCities.length === 0 && military.length <= 5,
    fogRestricted: false,
  };
}

export function computeKingdomStatusSummary(
  state: WorldBoxState,
  k: Kingdom,
): {label: CivStatusLabel; tone: 'emerald' | 'sky' | 'amber' | 'rose'; summary: string} {
  const cities = Object.values(state.cities).filter((c) => c.kingdomId === k.id);
  if (cities.length === 0) {
    return {label: 'Collapsing', tone: 'rose', summary: 'No living settlements remain.'};
  }
  const pop = cities.reduce((s, c) => s + c.population, 0);
  const food = cities.reduce((s, c) => s + c.food, 0);
  const water = cities.reduce((s, c) => s + c.water, 0);
  const foodNet = cities.reduce((s, c) => s + (c.foodIncome - c.foodExpense), 0);
  const waterNet = cities.reduce((s, c) => s + (c.waterIncome - c.waterExpense), 0);
  const avgHealth = cities.reduce((s, c) => s + c.health, 0) / cities.length;
  const maxShortage = Math.max(0, ...cities.map((c) => c.shortageMonths ?? 0));
  const threat = state.units.some(
    (u) =>
      u.hp > 0 &&
      u.kingdomId &&
      k.relations[u.kingdomId] === 'war' &&
      cities.some((c) => Math.hypot(u.x - c.x, u.z - c.z) < 48),
  );

  if (pop <= 2 || maxShortage >= 3 || avgHealth < 35) {
    return {
      label: 'Collapsing',
      tone: 'rose',
      summary: `Severe population & supply loss (${pop} citizens, ${Math.round(food)} food, ${Math.round(water)} water).`,
    };
  }
  if (threat || food <= 2 || water <= 4) {
    return {
      label: 'In Danger',
      tone: 'rose',
      summary: threat
        ? 'Enemy forces are threatening your borders!'
        : `Critical ${food <= 2 ? 'Food' : 'Water'} emergency (${Math.round(food)} food, ${Math.round(water)} water).`,
    };
  }
  if (maxShortage > 0 && foodNet >= 0 && waterNet >= 0) {
    return {
      label: 'Recovering',
      tone: 'sky',
      summary: `Production stabilized (+${foodNet.toFixed(1)} food/mo) and rebuilding reserves.`,
    };
  }
  if (foodNet < -0.15 || waterNet < -0.25 || k.netGoldRate < -0.5) {
    return {
      label: 'Needs Attention',
      tone: 'amber',
      summary: `Running a monthly deficit (Food ${foodNet >= 0 ? '+' : ''}${foodNet.toFixed(1)}, Water ${waterNet >= 0 ? '+' : ''}${waterNet.toFixed(1)}).`,
    };
  }
  if (pop >= 14 && food >= 40 && water >= 40 && k.gold >= 120 && k.upgrades.length >= 2) {
    return {
      label: 'Thriving',
      tone: 'emerald',
      summary: `Prospering across ${cities.length} settlement(s) with strong reserves and tech.`,
    };
  }
  if (foodNet >= 0 && waterNet >= 0 && avgHealth >= 75) {
    return {
      label: 'Stable',
      tone: 'emerald',
      summary: `Balanced food (+${foodNet.toFixed(1)}/mo) and water (+${waterNet.toFixed(1)}/mo).`,
    };
  }
  return {
    label: 'Developing',
    tone: 'sky',
    summary: `Growing settlement (${pop} citizens, ${k.upgrades.length} techs).`,
  };
}

export function computeFarmYield(
  state: WorldBoxState,
  city: City | null,
  kingdom: Kingdom | null,
  fb: Building,
  assignedFarmers: number,
  localMoisture: number,
  season: WorldBoxState['season'],
): {food: number; cropCoverage: number} {
  const fIdx = fb.gz * GRID_SIZE + fb.gx;
  let cropCoverage = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = fb.gx + dx;
      const nz = fb.gz + dz;
      if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
        const idx = nz * GRID_SIZE + nx;
        if (state.crops[idx] > 0.1 && canGrowCrops(state, idx)) cropCoverage += 1;
      }
    }
  }
  if (assignedFarmers <= 0 || cropCoverage === 0 || !canGrowCrops(state, fIdx)) {
    return {food: 0, cropCoverage};
  }

  const drylandFloor = localMoisture >= 0.28 ? 0.35 : 0.15;
  const cityWater = city ? city.water : 100;
  const waterFactor =
    cityWater >= 12 ? 1.0 : drylandFloor + (1.0 - drylandFloor) * Math.max(0, cityWater / 12);
  const forestRatio = city && city.race === 'elf' ? countForestCoverAroundCity(state, city, 7) : 0;
  const elfFoodBonus = city && city.race === 'elf' ? 1 + forestRatio * 0.25 : 1.0;
  const seasonFarmMult =
    season === 'Winter' ? (kingdom?.upgrades.includes('irrigation') ? 0.68 : 0.48) : 1.0;

  const cropMult = 0.55 + (cropCoverage / 9) * 0.65;
  const bHere = state.biomes[fIdx];
  const rainZonesNearby = state.weatherZones.filter(
    (wz) => !wz.isSnow && Math.hypot(wz.x - fb.x, wz.z - fb.z) < 18,
  ).length;
  const rainMult = rainZonesNearby === 1 ? 1.45 : rainZonesNearby >= 2 ? 0.75 : 1.0;
  const soilFert = Math.max(0.15, state.fertility[fIdx] ?? 0.5);
  const biomeMult = bHere === BIOME_ENUM.snow || bHere === BIOME_ENUM.scorched ? 0.28
    : bHere === BIOME_ENUM.sand || bHere === BIOME_ENUM.desert ? 0.35 : 1;

  const agroFoodMult = kingdom?.upgrades.includes('agronomy') ? 1.45 : 1.0;
  const ecoCmdMult = kingdom?.stance === 'economic' ? 1.15 : 1.0;
  const creatorFarmMult = kingdom?.specialization === 'creator' ? 1.2 : 1.0;

  const food =
    (1.5 + assignedFarmers * 1.85) *
    cropMult *
    (0.45 + soilFert) *
    biomeMult *
    rainMult *
    seasonFarmMult *
    waterFactor *
    agroFoodMult *
    elfFoodBonus *
    ecoCmdMult *
    creatorFarmMult;

  return {food, cropCoverage};
}

export function getBuildingOperationalReport(
  state: WorldBoxState,
  b: Building,
): BuildingOperationalReport {
  const spec = BUILDING_SPECS[b.kind];
  const city = state.cities[b.cityId];
  const k = state.kingdoms[b.kingdomId];
  const cityUnits = state.units.filter((u) => u.cityId === b.cityId && u.hp > 0);
  const cityBlds = state.buildings.filter((x) => x.cityId === b.cityId && x.hp > 0);
  const missing: string[] = [];

  if (b.kind === 'farm') {
    const jobs = city ? settlementWork(state, city) : undefined;
    const workable = jobs?.sites.some((site) => site.role === 'farmer' && site.building.id === b.id);
    const assignedHere = jobs?.staff.get(b.id) ?? 0;
    const localMoisture = city ? measureLocalMoistureAroundCity(state, city, 5) : 0.45;
    const currentRes = computeFarmYield(state, city ?? null, k ?? null, b, assignedHere, localMoisture, state.season);
    if (city?.siege?.blockaded) {
      currentRes.food *= 0.58;
      missing.push('Blockade reduces harvests.');
    }
    const normalRes = computeFarmYield(state, city ?? null, k ?? null, b, assignedHere, localMoisture, 'Spring');
    const fert = Math.round((state.fertility[b.gz * GRID_SIZE + b.gx] ?? 0.5) * 100);
    const waterVal = city ? Math.round(city.water) : 0;
    if (!workable) missing.push('The farm needs cultivable soil and a clear entrance.');
    else if (assignedHere === 0) missing.push('Needs a farmer who can reach the field.');
    if (waterVal < 12) missing.push(`Low Water (${waterVal}; yields drop significantly)`);
    if (workable && currentRes.cropCoverage === 0) missing.push('Waiting for Farmers to sow wheat plots');
    if (fert < 35) missing.push(`Poor soil fertility (${fert}%)`);
    if (state.season === 'Winter') missing.push('Winter cold slows crop harvest');
    return {
      buildingId: b.id,
      kind: b.kind,
      label: spec.label,
      cityName: city?.name ?? 'Wild',
      purpose: spec.purpose,
      status:
        assignedHere === 0 || currentRes.cropCoverage === 0
          ? 'Idle'
          : city?.siege?.blockaded || waterVal < 12 || fert < 35 || state.season === 'Winter'
            ? 'Reduced'
            : 'Operational',
      outputSummary: `${state.season}: +${currentRes.food.toFixed(1)}/mo (Base +${normalRes.food.toFixed(1)}) · Soil ${fert}% · Crops ${currentRes.cropCoverage}/9`,
      workersSummary: `${assignedHere}/2 Farmers assigned`,
      missingRequirements: missing,
      aiActivity: assignedHere > 0 ? 'Tending & harvesting crops' : 'Awaiting available Farmers',
    };
  }

  if (b.kind === 'mine') {
    const jobs = city ? settlementWork(state, city) : undefined;
    const workable = jobs?.sites.some((site) => site.role === 'miner' && site.building.id === b.id);
    const assignedHere = jobs?.staff.get(b.id) ?? 0;
    const oreRem = countNearbyOre(state, b.gx, b.gz, 3);
    if (assignedHere === 0 && workable) missing.push('Needs a miner who can reach the entrance.');
    if (oreRem < 0.05) missing.push('Ore vein nearly depleted');
    const workshops = cityBlds.filter((x) => x.kind === 'workshop').length;
    if (workshops === 0) missing.push('Build a Workshop to smelt Ore into Metal armor');
    return {
      buildingId: b.id,
      kind: b.kind,
      label: spec.label,
      cityName: city?.name ?? 'Wild',
      purpose: spec.purpose,
      status: assignedHere === 0 ? 'Idle' : 'Operational',
      outputSummary: `Deposit remaining: ${oreRem.toFixed(2)} · City Ore: ${Math.round(city?.ore ?? 0)}`,
      workersSummary: `${assignedHere}/2 Miners assigned`,
      missingRequirements: missing,
      aiActivity: oreRem < .01 ? 'Deposit exhausted' : assignedHere > 0 ? 'Extracting Ore & Star-Iron' :
        workable ? 'Waiting for Miners' : 'Mine entrance is blocked',
    };
  }

  if (b.kind === 'academy') {
    const scholars = cityUnits.filter((u) => u.role === 'scholar').length;
    const activeTech = k?.activeResearchId ? TECH_REGISTRY[k.activeResearchId].label : 'None selected';
    if (scholars === 0) missing.push('No dedicated Scholars yet (Academy runs at base speed)');
    if (!k?.activeResearchId) missing.push('Open Tech Tree to select a research project');
    return {
      buildingId: b.id,
      kind: b.kind,
      label: spec.label,
      cityName: city?.name ?? 'Wild',
      purpose: spec.purpose,
      status: k?.activeResearchId ? 'Operational' : 'Idle',
      outputSummary: `Project: ${activeTech} · Know: ${Math.floor(k?.knowledge ?? 0)}K`,
      workersSummary: `${scholars} Scholar(s) in city`,
      missingRequirements: missing,
      aiActivity: k?.activeResearchId ? `Researching ${activeTech}` : 'Generating passive Knowledge',
    };
  }

  if (b.kind === 'barracks') {
    const soldiers = cityUnits.filter((u) => u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer').length;
    if ((k?.gold ?? 0) < 65) missing.push('Need 65 Gold to recruit a Squad');
    const food = k?.race === 'orc' ? 18 : 12;
    const water = k?.race === 'orc' ? 14 : 10;
    if ((city?.food ?? 0) < food) missing.push(`Need ${food} Food rations to levy troops`);
    if ((city?.water ?? 0) < water) missing.push(`Need ${water} Water to levy troops`);
    return {
      buildingId: b.id,
      kind: b.kind,
      label: spec.label,
      cityName: city?.name ?? 'Wild',
      purpose: spec.purpose,
      status: 'Operational',
      outputSummary: `+8 Housing · Squad cost: 65g, ${food} food, ${water} water`,
      workersSummary: `${soldiers} active soldiers supplied`,
      missingRequirements: missing,
      aiActivity: 'Resupplying garrison',
    };
  }

  return {
    buildingId: b.id,
    kind: b.kind,
    label: spec.label,
    cityName: city?.name ?? 'Wild',
    purpose: spec.purpose,
    status: b.hp > 0 ? 'Operational' : 'Idle',
    outputSummary: `HP ${Math.round(b.hp)}/${b.maxHp}`,
    workersSummary: `${city?.population ?? 0} citizens in ${city?.name ?? 'city'}`,
    missingRequirements: missing,
    aiActivity: 'Active in settlement',
  };
}

function campaignReadiness(unit: Unit): number {
  return isSiegeTroop(unit) ? 0.24 + 0.76 * Math.min(1, unit.supply / 82) : 1;
}

function settlementWork(state: WorldBoxState, city: City) {
  return planCityWork(state, city, state.units.filter((unit) => unit.cityId === city.id),
    state.buildings.filter((building) => building.cityId === city.id), indexBuildingFootprints(state.buildings));
}

export function getSettlementFarmStaff(state: WorldBoxState, city: City): number {
  const plan = settlementWork(state, city);
  return plan.sites.reduce((count, site) => count + (site.role === 'farmer' ? plan.staff.get(site.building.id) ?? 0 : 0), 0);
}

export type SettlementSupplyAction = 'fixShortages' | 'assignFarmers' | 'buildFarm' | 'buildCistern' | 'buyFood' | 'buyWater' | 'forage' | 'rain';

export function runSettlementSupplyAction(
  state: WorldBoxState, cityId: string, action: SettlementSupplyAction,
): StepResult {
  const result = (toast: string, changed = false, terrainDirty = false): StepResult =>
    ({toast, entitiesChanged: changed, terrainDirty, floraDirty: terrainDirty, soundCue: null});
  const city = Object.hasOwn(state.cities, cityId) ? state.cities[cityId] : undefined;
  if (!city || city.kingdomId !== state.playerKingdomId) return result('Select a settlement you manage.');
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') return result('The match has ended.');
  const residents = state.units.filter((unit) => unit.cityId === city.id && unit.kingdomId === city.kingdomId &&
    unit.hp > 0 && isSentientCitizen(unit));
  const kingdom = state.kingdoms[city.kingdomId];

  if (action === 'fixShortages') {
    if (city.siege?.blockaded) return result('The blockade prevents relief deliveries. Drive away the siege army to reopen supplies.');
    const startGold = kingdom.gold;
    const foodNeed = Math.max(4, city.foodExpense, residents.length * (city.race === 'orc' ? 0.74 : 0.55));
    const waterNeed = Math.max(3, city.waterExpense, residents.length * 0.22);
    const purchases: string[] = [];
    let terrainDirty = false;
    const build = (kind: 'buildFarm' | 'buildCistern') => {
      const change = runSettlementSupplyAction(state, cityId, kind);
      terrainDirty ||= change.terrainDirty;
      return change.entitiesChanged;
    };
    const granaries = () => state.buildings.filter((b) => b.cityId === city.id && b.kind === 'granary' && b.hp > 0).length;
    const imports = {food: 0, water: 0};
    const importRations = (resource: 'food' | 'water', target: number) => {
      let amount = Math.max(0, Math.floor(target - city[resource]));
      if (!amount) return;
      const cost = (quantity: number) => Math.max(quantity, Math.ceil(quoteMarketTrade(state, resource, 'buy', quantity).gold * 1.15));
      while (amount && cost(amount) > kingdom.gold) amount--;
      if (!amount) return;
      kingdom.gold -= cost(amount);
      state.market.demandMult[resource] = quoteMarketTrade(state, resource, 'buy', amount).nextDemand;
      city[resource] += amount;
      imports[resource] += amount;
    };
    const foodFirst = city.food / foodNeed < city.water / waterNeed;
    const order = foodFirst ? ['food', 'water'] as const : ['water', 'food'] as const;
    const monthlyNeed = {food: foodNeed, water: waterNeed};
    for (const resource of order) {
      importRations(resource, Math.ceil(monthlyNeed[resource] * .55));
    }

    const moisture = measureLocalMoistureAroundCity(state, city, 5);
    const workingCisterns = state.buildings.filter((b) => b.cityId === city.id && b.kind === 'granary' && b.hp > 0 &&
      floodDepth(state, b.gz * GRID_SIZE + b.gx) < 0.28).length;
    const cisternYield = getCityCisternContribution(state, city, moisture);
    const waterEstimate = (2 + moisture * 4.2 + countWaterNearCity(state, city, 9) * 7.2) *
      (kingdom.upgrades.includes('irrigation') ? 1.85 : 1) + workingCisterns * cisternYield;
    const cisternsNeeded = Math.min(4, Math.max(0, Math.ceil((waterNeed + 1 - waterEstimate) / cisternYield)));
    let cisterns = 0;
    while (cisterns < cisternsNeeded && build('buildCistern')) cisterns++;
    if (cisterns) purchases.push(`${cisterns} cistern${cisterns === 1 ? '' : 's'}`);

    const jobs = settlementWork(state, city);
    const farms = jobs.sites.filter((site) => site.role === 'farmer').map((site) => site.building);
    const foodEstimate = farms.reduce((sum, farm) => sum +
      computeFarmYield(state, city, kingdom, farm, jobs.staff.get(farm.id) ?? 0, moisture, state.season).food, 0);
    if (foodEstimate < foodNeed) {
      const staffedFarms = farms.filter((farm) => jobs.staff.has(farm.id)).length;
      const farmsNeeded = farms.length === 0 ? 1 : Math.min(2, Math.max(0, Math.ceil((foodNeed - foodEstimate) / 5) - (farms.length - staffedFarms)));
      let built = 0;
      while (built < farmsNeeded && build('buildFarm')) built++;
      if (built) purchases.push(`${built} farm${built === 1 ? '' : 's'}`);
      const staffed = runSettlementSupplyAction(state, cityId, 'assignFarmers');
      if (staffed.entitiesChanged && staffed.toast) purchases.push(staffed.toast.split(' in ')[0].toLowerCase());
      else if (!city.siege?.blockaded && (!kingdom.militaryOrder || kingdom.militaryOrder.type === 'none') && residents.length >= city.housingCap) {
        const reliefJobs = settlementWork(state, city);
        const garrison = residents.filter((unit) => isSiegeTroop(unit) && Math.hypot(unit.x - city.x, unit.z - city.z) < 22);
        const slots = Math.max(0, Math.min(4, garrison.length - 4));
        const reserves = garrison.filter((unit) => unit.role === 'soldier' && !unit.targetUnitId && !unit.retreating);
        let converted = 0;
        for (const unit of reserves) {
          if (converted >= slots) break;
          const job = reserveFarmVacancy(state, unit, reliefJobs);
          if (!job) continue;
          unit.role = 'farmer';
          unit.damage = 6;
          assignWorkRoute(unit, job);
          converted++;
        }
        if (converted) purchases.push(`${converted} reserve soldier${converted === 1 ? '' : 's'} reassigned to farms`);
      }
    }
    const storage = {food: getCityFoodCapacity(granaries()), water: getCityWaterCapacity(granaries())};
    for (const resource of order) {
      importRations(resource, Math.min(storage[resource], monthlyNeed[resource] * 1.5));
    }
    purchases.unshift(...order.filter((resource) => imports[resource] > 0)
      .map((resource) => `${imports[resource]} ${resource}`));
    if (!purchases.length) {
      const stillShort = city.food < foodNeed || city.water < waterNeed || city.foodIncome < foodNeed || city.waterIncome < waterNeed;
      return result(stillShort ? 'Relief needs more gold, reachable building sites, or available housing. Try the individual supply actions below.' :
        `${city.name} has enough food and water for now.`);
    }
    return result(`${city.name} received ${purchases.join(', ')}. Spent ${Math.round(startGold - kingdom.gold)} gold. Monthly rates update at the next harvest.`,
      true, terrainDirty);
  }

  if (action === 'assignFarmers') {
    const jobs = settlementWork(state, city);
    const farms = jobs.sites.filter((site) => site.role === 'farmer');
    if (!farms.length) return result('Build a farm with a clear entrance on reachable soil first.');
    const vacancies = farms.reduce((sum, farm) => sum + farm.capacity - (jobs.staff.get(farm.building.id) ?? 0), 0);
    if (vacancies <= 0) return result('All reachable farms are fully staffed. Build another farm to expand.');
    const roles: Unit['role'][] = ['citizen', 'builder', 'miner', 'scholar'];
    let assigned = 0;
    const available = residents.filter((unit) => roles.includes(unit.role) && !unit.retreating && unit.behaviorState !== 'evacuating')
      .sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role));
    for (const unit of available) {
      if (assigned >= vacancies) break;
      const job = reserveFarmVacancy(state, unit, jobs);
      if (!job) continue;
      unit.role = 'farmer';
      unit.targetUnitId = null;
      assignWorkRoute(unit, job);
      unit.behaviorState = 'moving';
      assigned++;
    }
    if (assigned > 0) {
      return result(`Assigned ${assigned} farmer${assigned === 1 ? '' : 's'} in ${city.name}. Harvest is counted monthly.`, true);
    }

    if (city.siege?.blockaded) return result('No reachable adult workers. The blockade prevents hiring farmers.');
    const beds = city.housingCap - residents.length;
    const fee = 20;
    const count = Math.min(6, beds, vacancies, Math.floor(kingdom.gold / fee));
    if (beds <= 0) return result('No reachable adult workers and housing is full. Build housing, or use relief deliveries to feed the settlement.');
    if (count <= 0) return result('No reachable adult workers. Hiring a farmer costs 20 gold per worker.');
    const rng = createSeededRng(state.rngState);
    for (const farm of farms) {
      for (let n = jobs.staff.get(farm.building.id) ?? 0; n < farm.capacity && assigned < count; n++) {
        const point = farm.gates.find((gate) => !jobs.claimed.has(gate));
        if (!point) break;
        jobs.claimed.add(point);
        const worker = createUnitEntity(state, city.race, point.x, point.z, 'farmer', city.kingdomId, city.id, rng.next);
        assignWorkRoute(worker, {building: farm.building, point});
        state.units.push(worker);
        assigned++;
      }
    }
    state.rngState = rng.state();
    kingdom.gold -= assigned * fee;
    syncCityDemographics(state);
    return result(`Hired ${assigned} farmer${assigned === 1 ? '' : 's'} in ${city.name} for ${assigned * fee} gold.`, assigned > 0);
  }

  if (action === 'buyFood' || action === 'buyWater') {
    const trade = tradeCityResource(state, city.kingdomId, city.id, action === 'buyFood' ? 'food' : 'water', 'buy',
      action === 'buyFood' ? 10 : 25);
    return result(trade.message, trade.ok);
  }
  if (action === 'forage') {
    const month = (state.year - 1) * 12 + state.month;
    if (city.siege?.blockaded) return result('The blockade prevents foraging outside the settlement.');
    if (city.lastForageMonth === month) return result('This settlement has already foraged this month.');
    const workers = residents.filter((unit) => ['citizen', 'builder', 'farmer'].includes(unit.role)).length;
    const cap = getCityFoodCapacity(state.buildings.filter((b) => b.cityId === city.id && b.kind === 'granary' && b.hp > 0).length);
    if (city.food >= cap) return result('Food storage is full.');
    const harvest = harvestNaturalForageAndFish(state, city, workers);
    if (!harvest.didAct) return result('Foraging needs adult workers and nearby woodland or fishing water.');
    city.food = Math.min(cap, city.food);
    city.lastForageMonth = month;
    return result(`${city.name} gathered ${harvest.foodGain} food.`, true, harvest.woodGain > 0);
  }
  if (action === 'rain') {
    if (state.weatherZones.some((zone) => !zone.isSnow && Math.hypot(zone.x - city.x, zone.z - city.z) < 28)) {
      return result('Rain is already supplying this settlement.');
    }
    return applyWorldBoxPower(state, 'rain_cloud', city.x, city.z, {sizeKey: 'M'});
  }

  const kind = action === 'buildFarm' ? 'farm' : 'granary';
  const friendly = Object.values(state.cities).filter((c) => c.kingdomId === city.kingdomId && c.id !== city.id);
  let best: {x: number; z: number; score: number} | undefined;
  for (const radius of [5, 9, 15, 23, 33, 44]) {
    for (let step = 0; step < 16; step++) {
      const angle = step * Math.PI / 8 + radius * 0.4;
      const x = city.x + Math.cos(angle) * radius, z = city.z + Math.sin(angle) * radius;
      const {gx, gz} = worldToGrid(x, z, state.worldSize);
      const tile = gz * GRID_SIZE + gx;
      const territory = state.territory[tile];
      if (state.mode === 'versus_bot' && state.matchPhase === 'setup' && state.setupZone[tile] !== 1) continue;
      if (!isSolidDrySite(state, x, z, 0.15) || floodDepth(state, tile) > 0.15 ||
          (territory !== 0 && Object.values(state.cities).some((c) => c.numericId === territory && c.kingdomId !== city.kingdomId)) ||
          friendly.some((c) => Math.hypot(c.x - x, c.z - z) <= radius) ||
          state.buildings.some((b) => b.hp > 0 && Math.hypot(b.x - x, b.z - z) <
            Math.max(2.6, buildingRadius(b) + buildingRadius({kind}) + 0.45)) ||
          !isLandConnected(state, city.x, city.z, x, z)) continue;
      const soil = state.biomes[tile];
      if (kind === 'farm' && (!canGrowCrops(state, tile) || state.fertility[tile] < 0.28 ||
          soil === BIOME_ENUM.sand || soil === BIOME_ENUM.scorched)) continue;
      const score = (kind === 'farm' ? state.fertility[tile] * 30 : 0) - radius * 0.3;
      if (!best || score > best.score) best = {x, z, score};
    }
  }
  if (!best) return result(`No suitable site near ${city.name}. Restore dry, connected ${kind === 'farm' ? 'fertile soil' : 'ground'} first.`);
  return applyWorldBoxPower(state, kind === 'farm' ? 'build_farm' : 'build_granary', best.x, best.z, {sizeKey: 'S'});
}

export function computeCivAlerts(state: WorldBoxState): CivAlert[] {
  const alerts: CivAlert[] = [];
  const pk = state.playerKingdomId ? state.kingdoms[state.playerKingdomId] : null;
  if (!pk) return alerts;

  const cities = Object.values(state.cities).filter((c) => c.kingdomId === pk.id);
  for (const c of cities) {
    const cFarms = state.buildings.filter((b) => isWorkableFarm(state, c, b)).length;
    const cFarmers = getSettlementFarmStaff(state, c);
    const cWater = Math.round(c.water);
    const netFood = c.foodIncome - c.foodExpense;
    const foodRunway =
      c.food <= 0.5 ? 0 : netFood >= -0.05 ? 99 : Math.max(0, Math.round(c.food / Math.abs(netFood)));

    if (c.food <= 4 || (c.foodIncome < c.foodExpense * 0.9 && (foodRunway < 18 || c.food < 25))) {
      const critical = c.food <= 4;
      const projectedOnly = !critical && foodRunway >= 8;
      const vacantPlots = Math.max(0, cFarms * 2 - cFarmers);
      const causeParts: string[] = [];
      if (cFarms === 0) causeParts.push('no reachable farms on workable soil');
      else if (vacantPlots > 0) causeParts.push(`${vacantPlots} open farm jobs (${cFarmers} assigned)`);
      if (cWater < 12) causeParts.push(`low Water (${cWater}) cutting farm yields`);
      if (state.season === 'Winter') causeParts.push('Winter cold reduces harvest');
      if (causeParts.length === 0) causeParts.push(`consumption (${c.foodExpense.toFixed(1)}/mo) exceeds harvest`);

      const suggestion =
        cWater < 12
          ? 'Build a Granary cistern, summon Rain, or research Irrigation to restore full Farm output.'
          : vacantPlots > 0
            ? 'Open Settlement supplies and select Assign farmers.'
            : cFarms === 0
              ? 'Build a Farm on fertile green soil so citizens can harvest food.'
              : 'Research Agronomy, buy Food at a Market, or expand to fertile soil via Found Colony.';

      alerts.push({
        id: `food-${c.id}`,
        settlementId: c.id,
        severity: critical ? 'critical' : 'warning',
        title: `${critical ? 'Food Famine' : projectedOnly ? 'Declining Food Reserve' : 'Food Shortage'} — ${c.name}`,
        detail: `Consumes ${c.foodExpense.toFixed(1)}/mo, produces ${c.foodIncome.toFixed(1)}/mo · Reserve ${Math.round(c.food)} (${foodRunway >= 99 ? 'stable' : `${foodRunway} mo left`}). Cause: ${causeParts.join('; ')}.`,
        suggestion,
        x: c.x,
        z: c.z,
      });
    }
    const netWater = c.waterIncome - c.waterExpense;
    const lowWater = c.water <= Math.max(14, c.waterExpense * 1.75);
    if (lowWater || netWater < -0.05) {
      const critical = c.water <= 5;
      const runway = netWater < -0.05 ? Math.max(0, Math.floor(c.water / -netWater)) : undefined;
      const cistern = getCityCisternContribution(state, c);
      const needed = Math.max(1, Math.ceil(-netWater / cistern));
      alerts.push({
        id: `water-${c.id}`,
        settlementId: c.id,
        severity: critical ? 'critical' : 'warning',
        title: `${critical ? 'Water Crisis' : lowWater ? 'Low Water Reserve' : 'Water Deficit'} — ${c.name}`,
        detail: `Water ${cWater} · +${c.waterIncome.toFixed(1)}/mo vs -${c.waterExpense.toFixed(1)}/mo (${runway === undefined ? 'reserves holding' : `${runway} mo of reserves`}).`,
        suggestion: netWater < -0.05
          ? `Build ${needed === 1 ? 'a cistern' : `${needed} cisterns`} (+${cistern.toFixed(1)} Water/mo each), research Irrigation, or open a Water supply road.`
          : 'Collect rainwater, import through a market, or open a Water supply road.',
        x: c.x,
        z: c.z,
      });
    }
    if (c.population >= c.housingCap) {
      alerts.push({
        id: `house-${c.id}`,
        severity: 'warning',
        title: `Housing Full — ${c.name}`,
        detail: `Living citizens ${c.population}/${c.housingCap} capacity.`,
        suggestion: 'Construct Barracks or accumulate 24 Wood for automatic Houses.',
        x: c.x,
        z: c.z,
      });
    }
    if (c.unrest >= 25) {
      alerts.push({
        id: `unrest-${c.id}`,
        severity: 'warning',
        title: `Civil Unrest (${Math.round(c.unrest)}%) — ${c.name}`,
        detail: `Health ${c.health}% · Tax: ${pk.taxRate} · War Exhaustion ${Math.round(pk.warExhaustion)}%`,
        suggestion: 'Lower Taxes, build a Sanctuary, or cast Blessing.',
        x: c.x,
        z: c.z,
      });
    }
    if (
      state.matchPhase === 'active' &&
      state.units.some((u) => u.kingdomId && pk.relations[u.kingdomId] === 'war' && Math.hypot(u.x - c.x, u.z - c.z) < 48)
    ) {
      alerts.push({
        id: `threat-${c.id}`,
        severity: 'critical',
        title: `Settlement Under Threat — ${c.name}`,
        detail: `Hostile forces spotted near ${c.name}!`,
        suggestion: 'Set Strategy to Defensive, build a Watchtower, or recruit a Squad.',
        x: c.x,
        z: c.z,
      });
    }
  }

  if (pk.netGoldRate < -0.2 && pk.gold < 40) {
    alerts.push({
      id: 'gold-deficit',
      severity: pk.gold < 10 ? 'critical' : 'warning',
      title: `Low Gold (${Math.floor(pk.gold)}g, ${pk.netGoldRate.toFixed(1)}/mo)`,
      detail: `Army upkeep is ${pk.econBreakdown.armyUpkeep.toFixed(1)}g/mo vs Tax ${pk.econBreakdown.taxIncome.toFixed(1)}g/mo.`,
      suggestion: 'Build a Market or staffed Ore Mine, sell surplus Ore/Wood, or switch Strategy to Defensive.',
      x: cities[0]?.x,
      z: cities[0]?.z,
    });
  }

  if (pk.essence < 10 && state.mode === 'versus_bot') {
    alerts.push({
      id: 'essence-low',
      severity: 'warning',
      title: `Low Divine Essence (${Math.floor(pk.essence)}e)`,
      detail: `Channeling +${pk.netEssenceRate.toFixed(2)}e/mo`,
      suggestion: 'Build Sanctuaries or send Scouts to claim Sacred Groves.',
      x: cities[0]?.x,
      z: cities[0]?.z,
    });
  }

  return alerts.slice(0, 8);
}

/** Monthly Civilization Development Tick. */
export function stepWorldSimulationTick(state: WorldBoxState): StepResult {
  let terrainDirty = false;
  let heightsDirty = false;
  let floraDirty = false;
  let entitiesChanged = false;
  let soundCue: StepResult['soundCue'] = null;
  let toast: string | null = null;

  const ws = state.worldSize || WORLD_SIZE;
  const rngObj = createSeededRng(state.rngState);
  const rng = rngObj.next;

  state.month += 1;
  if (state.month > 12) {
    state.month = 1;
    state.year += 1;
  }
  state.season =
    state.month <= 3
      ? 'Winter'
      : state.month <= 6
        ? 'Spring'
        : state.month <= 9
          ? 'Summer'
          : 'Autumn';

  const cityByNumericId = new Map<number, City>();
  const allCities = Object.values(state.cities);
  const citiesByKingdom = new Map<string, City[]>();
  for (const c of allCities) {
    cityByNumericId.set(c.numericId, c);
    let list = citiesByKingdom.get(c.kingdomId);
    if (!list) {
      list = [];
      citiesByKingdom.set(c.kingdomId, list);
    }
    list.push(c);
  }

  // 1. Fire spread & Firefighting adaptation
  for (let i = 0; i < state.fires.length; i++) {
    const f = state.fires[i];
    if (f <= 0) continue;
    if (state.trees[i] > 0) {
      state.trees[i] = 0;
      state.biomes[i] = BIOME_ENUM.scorched;
      state.fertility[i] = Math.min(1, state.fertility[i] + 0.12);
      terrainDirty = true;
      floraDirty = true;
    }
    if (state.crops[i] > 0) {
      state.crops[i] = 0;
      terrainDirty = true;
      floraDirty = true;
    }
    const terrCity = state.territory[i] > 0 ? cityByNumericId.get(state.territory[i]) : null;
    const ownerK = terrCity ? state.kingdoms[terrCity.kingdomId] : null;
    const spreadChance = ownerK?.upgrades.includes('firefighting') ? 0.05 : 0.16;
    if (rng() < spreadChance) {
      const gx = i % GRID_SIZE;
      const gz = Math.floor(i / GRID_SIZE);
      const nx = gx + Math.floor(rng() * 3) - 1;
      const nz = gz + Math.floor(rng() * 3) - 1;
      if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
        const nIdx = nz * GRID_SIZE + nx;
        if (state.heights[nIdx] > 0.1 && (state.trees[nIdx] > 0 || state.crops[nIdx] > 0)) {
          state.fires[nIdx] = 0.9;
        }
      }
    }
    state.fires[i] = Math.max(0, f - (ownerK?.upgrades.includes('firefighting') ? 0.28 : 0.16));
    if (state.fires[i] === 0) terrainDirty = true;
  }

  if (state.month === 6) {
    for (let k = 0; k < 45; k++) {
      const rIdx = Math.floor(rng() * state.biomes.length);
      if (state.biomes[rIdx] === BIOME_ENUM.scorched && state.fires[rIdx] === 0 && state.moisture[rIdx] > 0.4) {
        state.biomes[rIdx] = BIOME_ENUM.plains;
        terrainDirty = true;
      } else if (state.biomes[rIdx] === BIOME_ENUM.forest && state.trees[rIdx] === 0 && state.pollution[rIdx] < 0.3 && rng() < 0.25) {
        state.trees[rIdx] = 1;
        floraDirty = true;
      }
    }
  }

  const TICK_CELL = 40;
  const tickSpatial = new Map<number, Unit[]>();
  const unitsByCity = new Map<string, Unit[]>();
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;
    const cx = Math.floor((u.x + ws * 0.5) / TICK_CELL);
    const cz = Math.floor((u.z + ws * 0.5) / TICK_CELL);
    const key = cz * 256 + cx;
    let b = tickSpatial.get(key);
    if (!b) {
      b = [];
      tickSpatial.set(key, b);
    }
    b.push(u);

    if (u.cityId) {
      let cl = unitsByCity.get(u.cityId);
      if (!cl) {
        cl = [];
        unitsByCity.set(u.cityId, cl);
      }
      cl.push(u);
    }
  }

  const buildingsByCity = new Map<string, Building[]>();
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    let bl = buildingsByCity.get(b.cityId);
    if (!bl) {
      bl = [];
      buildingsByCity.set(b.cityId, bl);
    }
    bl.push(b);
  }

  let ownershipChanged = false;
  const workFootprints = indexBuildingFootprints(state.buildings);
  const workplaceByWorker = new Map<string, Workplace>();
  const villageStops = new Map<string, {x:number; z:number}[]>();
  function visitVillage(unit: Unit, city: City) {
    if ((unit.role === 'builder' || unit.role === 'citizen') && city.wood < 30) {
      let nearest = 32;
      let woodlot: {x:number; z:number} | undefined;
      for (let dz=-3;dz<=3;dz++) for (let dx=-3;dx<=3;dx++) {
        const gx=city.gx+dx,gz=city.gz+dz;
        if (gx<0||gz<0||gx>=GRID_SIZE||gz>=GRID_SIZE) continue;
        const tile=gz*GRID_SIZE+gx;
        if (!state.trees[tile] || state.fires[tile]>.15 || floodDepth(state,tile)>.3) continue;
        const tree=gridToWorld(gx,gz,ws), distance=Math.hypot(tree.x-unit.x,tree.z-unit.z);
        if (distance>=nearest||blockingBuilding(workFootprints,tree.x,tree.z,tree.x,tree.z)||
            !canReachWorkPoint(state,unit,tree)) continue;
        nearest=distance;woodlot=tree;
      }
      if (woodlot) {
        unit.targetX=woodlot.x;unit.targetZ=woodlot.z;
        unit.waypoints=[];unit.repathCooldown=0;
        return;
      }
    }
    let stops = villageStops.get(city.id);
    if (!stops) {
      stops = [];
      for (const b of buildingsByCity.get(city.id) ?? []) {
        if (b.kingdomId !== city.kingdomId || !['house','granary','campfire','market'].includes(b.kind)) continue;
        const tile = b.gz * GRID_SIZE + b.gx;
        if (state.fires[tile] > .15 || floodDepth(state,tile) > .3) continue;
        stops.push(...workplaceEntrances(state,b,workFootprints));
      }
      villageStops.set(city.id,stops);
    }
    let destination = {x:unit.x,z:unit.z};
    const start = Math.floor(rng() * stops.length);
    for (let i = 0; i < stops.length; i++) {
      const stop = stops[(start+i)%stops.length];
      if (Math.hypot(stop.x-unit.x,stop.z-unit.z) < 2 || !canReachWorkPoint(state,unit,stop)) continue;
      destination = stop;
      break;
    }
    unit.targetX=destination.x;unit.targetZ=destination.z;
    unit.waypoints=[];unit.repathCooldown=0;
  }
  for (const [cityId, residents] of unitsByCity) {
    const city = state.cities[cityId];
    if (!city) continue;
    const jobs = planCityWork(state, city, residents, buildingsByCity.get(cityId) ?? [], workFootprints);
    for (const [id, job] of jobs.byWorker) workplaceByWorker.set(id, job);
  }

  const queryNearbyUnits = (x: number, z: number, radius: number): Unit[] => {
    const rCells = Math.ceil(radius / TICK_CELL);
    const cx = Math.floor((x + ws * 0.5) / TICK_CELL);
    const cz = Math.floor((z + ws * 0.5) / TICK_CELL);
    const out: Unit[] = [];
    for (let dz = -rCells; dz <= rCells; dz++) {
      for (let dx = -rCells; dx <= rCells; dx++) {
        const bucket = tickSpatial.get((cz + dz) * 256 + (cx + dx));
        if (!bucket) continue;
        for (let bi = 0; bi < bucket.length; bi++) out.push(bucket[bi]);
      }
    }
    return out;
  };

  const warTargets = new Map<string, City | undefined>();
  const selectWarTarget = (kingdom: Kingdom) => {
    if (warTargets.has(kingdom.id)) return warTargets.get(kingdom.id);
    const visible = state.mode === 'versus_bot' && kingdom.id === state.botKingdomId
      ? createKingdomVisibility(state, kingdom.id) : () => true;
    const target = selectAssaultTarget(state, citiesByKingdom.get(kingdom.id) ?? [],
      allCities.filter((city) => kingdom.relations[city.kingdomId] === 'war' && visible(city.x, city.z)));
    warTargets.set(kingdom.id, target);
    return target;
  };

  // 2. Aging, supply, discovery, border control and work assignments
  const unclaimedDiscoveries = state.discoveries.filter((d) => !d.claimedByKingdomId);
  const depotBudgets = new Map(allCities.map((city) => [city.id, {
    food: Math.max(0, city.food - Math.max(6, city.foodExpense, city.population * 0.48)),
    water: Math.max(0, city.water - Math.max(6, city.waterExpense, city.population * 0.20)),
  }]));

  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;

    if (state.month === 1) {
      u.age += 1;
      if (u.role === 'child' && u.age >= 15) {
        u.role = rng() < 0.38 ? 'farmer' : rng() < 0.5 ? 'miner' : rng() < 0.45 ? 'soldier' : 'citizen';
        u.maxHp = Math.round(u.maxHp * 2.0);
        u.hp = u.maxHp;
        u.damage = u.role === 'soldier' ? 16 : 6;
      }
      if (u.kind !== 'dragon' && u.kind !== 'ufo' && u.kind !== 'skeleton' && u.age > u.maxAge && rng() < 0.35) {
        u.hp = 0;
        continue;
      }
    }

    const ug = worldToGrid(u.x, u.z, ws);
    const tileIdx = ug.gz * GRID_SIZE + ug.gx;
    const groundHere = sampleWorldHeight(state, u.x, u.z);
    const kOwner = u.kingdomId ? state.kingdoms[u.kingdomId] : null;
    const homeCity = u.cityId ? state.cities[u.cityId] : null;

    let exhaustedRations = false;
    if (kOwner && isSiegeTroop(u)) {
      const logistics = kOwner.upgrades.includes('logistics');
      const orc = u.kind === 'orc';
      const food = orc ? 1.05 : 0.72;
      const water = orc ? 0.52 : 0.38;
      const atHome = homeCity?.kingdomId === kOwner.id && !homeCity.siege?.blockaded &&
        homeCity.food >= 6 && homeCity.water >= 6 && Math.hypot(u.x - homeCity.x, u.z - homeCity.z) < 28 &&
        isLandConnected(state, u.x, u.z, homeCity.x, homeCity.z);
      let depot: City | undefined;
      let depotDistance = logistics ? 155 : 110;
      if (!atHome) for (const hub of citiesByKingdom.get(kOwner.id) ?? []) {
        const budget = depotBudgets.get(hub.id);
        if (!budget || hub.siege?.blockaded || budget.food < food || budget.water < water) continue;
        const distance = Math.hypot(u.x - hub.x, u.z - hub.z);
        if (distance < depotDistance && isLandConnected(state, u.x, u.z, hub.x, hub.z)) {
          depot = hub;
          depotDistance = distance;
        }
      }
      if (atHome || depot) {
        if (depot) {
          const budget = depotBudgets.get(depot.id)!;
          budget.food -= food;
          budget.water -= water;
          depot.food -= food;
          depot.water -= water;
        }
        u.supply = Math.min(100, u.supply + (logistics ? 28 : 18));
      } else {
        const drain = (logistics ? 7 : 12) + (orc ? 4 : 0);
        u.supply = Math.max(0, u.supply - drain);
        exhaustedRations = u.supply < 12;
        if (exhaustedRations) u.hp -= Math.max(3, Math.round(u.maxHp * (orc ? 0.12 : 0.09)));
        if (u.hp <= 0) continue;
      }
    }

    let refuge = homeCity;
    if (kOwner && isSiegeTroop(u) && (exhaustedRations || u.retreating || u.hp < u.maxHp * 0.24 || kOwner.stance === 'recover')) {
      const distance = (city: City) => Math.hypot(u.x - city.x, u.z - city.z);
      refuge = [...(citiesByKingdom.get(kOwner.id) ?? [])].filter((city) =>
        !city.siege?.blockaded && city.food >= 8 && city.water >= 10)
        .sort((a, b) => distance(a) - distance(b))
        .find((city) => isLandConnected(state, u.x, u.z, city.x, city.z)) ?? null;
    }

    if (u.hp < u.maxHp) {
      if (kOwner?.stance === 'recover' && refuge && Math.hypot(u.x - refuge.x, u.z - refuge.z) < 28) {
        u.hp = Math.min(u.maxHp, u.hp + 14);
      } else if (u.kind === 'elf' && state.biomes[tileIdx] === BIOME_ENUM.forest) {
        u.hp = Math.min(u.maxHp, u.hp + 5);
      }
    }

    if (
      refuge &&
      u.role !== 'king' &&
      u.kind !== 'skeleton' &&
      (exhaustedRations || u.hp < u.maxHp * 0.24) &&
      Math.hypot(u.x - refuge.x, u.z - refuge.z) > 22
    ) {
      u.retreating = true;
      u.retreatTimer = 10.0;
      u.targetUnitId = null;
      u.targetX = refuge.x;
      u.targetZ = refuge.z;
      u.behaviorState = 'retreating';
    } else if (u.retreating && u.supply >= 28 && u.hp > u.maxHp * 0.58 && kOwner?.stance !== 'recover') {
      u.retreating = false;
      u.retreatTimer = 0;
    }

    if (kOwner && unclaimedDiscoveries.length > 0) {
      for (const dn of unclaimedDiscoveries) {
        if (!dn.claimedByKingdomId && Math.hypot(dn.x - u.x, dn.z - u.z) < 10.5) {
          const msg = claimDiscoveryNode(state, kOwner, u, dn);
          if (msg) {
            toast = msg;
            entitiesChanged = true;
            soundCue = 'coin';
          }
          break;
        }
      }
    }

    if (
      state.matchPhase === 'active' &&
      kOwner &&
      isSiegeTroop(u) && u.supply >= 32 && !u.retreating &&
      groundHere > 0.1
    ) {
      const tileOwnerCity = cityByNumericId.get(state.territory[tileIdx]);
      const isEnemyTile = tileOwnerCity && kOwner.relations[tileOwnerCity.kingdomId] === 'war';
      const captureSourceCity = homeCity ?? (citiesByKingdom.get(kOwner.id)?.[0] ?? null);
      if (captureSourceCity && (isEnemyTile || state.territory[tileIdx] === 0)) {
        const nearLocal = queryNearbyUnits(u.x, u.z, 12);
        const rivalNear = nearLocal.some(
          (other) =>
            other.hp > 0 &&
            other.kingdomId &&
            kOwner.relations[other.kingdomId] === 'war' &&
            Math.hypot(other.x - u.x, other.z - u.z) < 5.5,
        );
        if (!rivalNear) {
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = ug.gx + dx;
              const nz = ug.gz + dz;
              if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
              const nIdx = nz * GRID_SIZE + nx;
              if (state.heights[nIdx] <= 0.05) continue;
              const nOwnerCity = cityByNumericId.get(state.territory[nIdx]);
              if (nOwnerCity && Math.hypot(nOwnerCity.gx - nx, nOwnerCity.gz - nz) <= 2) continue;
              if (state.territory[nIdx] === 0 || (nOwnerCity && kOwner.relations[nOwnerCity.kingdomId] === 'war')) {
                if (state.territory[nIdx] !== captureSourceCity.numericId) {
                  state.territory[nIdx] = captureSourceCity.numericId;
                  terrainDirty = true;
                }
              }
            }
          }
        }
      }

      const enemyTowerHere = state.buildings.find(
        (b) =>
          b.kind === 'tower' &&
          b.hp > 0 &&
          b.kingdomId !== kOwner.id &&
          kOwner.relations[b.kingdomId] === 'war' &&
          Math.hypot(b.x - u.x, b.z - u.z) < 4.5 &&
          (!state.cities[b.cityId] || Math.hypot(b.x - state.cities[b.cityId].x, b.z - state.cities[b.cityId].z) > 23),
      );
      if (enemyTowerHere) {
        const nearGuards = queryNearbyUnits(enemyTowerHere.x, enemyTowerHere.z, 10);
        const towerGuard = nearGuards.some(
          (d) => d.hp > 0 && d.kingdomId === enemyTowerHere.kingdomId && Math.hypot(d.x - enemyTowerHere.x, d.z - enemyTowerHere.z) < 6.0,
        );
        const supported = nearGuards.some((unit) => unit !== u && unit.hp > 0 && unit.kingdomId === kOwner.id &&
          isSiegeTroop(unit) && unit.supply >= 32 && !unit.retreating && Math.hypot(unit.x - enemyTowerHere.x, unit.z - enemyTowerHere.z) <= 9);
        if (captureSourceCity && !towerGuard && supported) {
          const prevOwnerName = state.kingdoms[enemyTowerHere.kingdomId]?.name ?? 'rivals';
          enemyTowerHere.kingdomId = kOwner.id;
          enemyTowerHere.cityId = captureSourceCity.id;
          ownershipChanged = true;
          addWorldEvent(state, 'War', `${kOwner.name} captured a Watchtower from ${prevOwnerName}!`, {x: enemyTowerHere.x, z: enemyTowerHere.z});
          toast = `${kOwner.name} captured an enemy Watchtower!`;
          entitiesChanged = true;
        }
      }


    }

    // Worker & Idle Routing (Farmers tend & sow wheat plots on their Farms!)
    if (u.behaviorState === 'evacuating') continue;
    const workerNeedsRoute = !isMilitaryUnit(u) && !u.retreating && u.behaviorState === 'blocked';
    const job = workplaceByWorker.get(u.id);
    if (!u.targetUnitId && !u.retreating) {
      if (job) assignWorkRoute(u, job);
      else delete u.workplaceId;
    }
    const atWork = job && Math.hypot(job.building.x - u.x, job.building.z - u.z) <= buildingRadius(job.building) + 2.3;
    if (homeCity && !u.targetUnitId && (atWork || workerNeedsRoute || Math.hypot(u.targetX - u.x, u.targetZ - u.z) < 2.2)) {
      if (workerNeedsRoute && !job) {
        u.waypoints = [];
        u.repathCooldown = 0;
        if (!isLandConnected(state, u.x, u.z, homeCity.x, homeCity.z)) {
          const nearby = findLocalBypassWaypoint(state, u.x, u.z, homeCity.x, homeCity.z);
          u.targetX = nearby?.x ?? u.x;
          u.targetZ = nearby?.z ?? u.z;
          continue;
        }
      }
      if (u.role === 'scout' && unclaimedDiscoveries.length > 0 && (kOwner?.stance === 'explore' || kOwner?.stance === 'balanced')) {
        const poi = unclaimedDiscoveries[Math.floor(rng() * unclaimedDiscoveries.length)];
        if (poi && isLandConnected(state, u.x, u.z, poi.x, poi.z)) {
          u.targetX = poi.x;
          u.targetZ = poi.z;
          continue;
        }
      }
      if (u.role === 'farmer') {
        if (job) {
          const anyFarm = job.building;
          if (Math.hypot(anyFarm.x - u.x, anyFarm.z - u.z) < 8.0) {
            u.actionTimer = 0.85;
            // Farmers actively sow & tend wheat plots around their Farm!
            for (let dz = -1; dz <= 1; dz++) {
              for (let dx = -1; dx <= 1; dx++) {
                const nx = anyFarm.gx + dx;
                const nz = anyFarm.gz + dz;
                if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
                  const ni = nz * GRID_SIZE + nx;
                  if (canGrowCrops(state, ni) && state.crops[ni] < 1.0) {
                    state.crops[ni] = Math.min(1.0, state.crops[ni] + 0.5);
                    floraDirty = true;
                  }
                }
              }
            }
          }
          assignWorkRoute(u, job);
        } else {
          visitVillage(u,homeCity);
        }
      } else if (u.role === 'miner') {
        if (job) {
          const anyMine = job.building;
          if (Math.hypot(anyMine.x - u.x, anyMine.z - u.z) <= Math.max(6, buildingRadius(anyMine) + 1.8)) {
            homeCity.stone += 1.2;
            if (u.kingdomId === state.playerKingdomId) soundCue ??= 'mining';
            u.actionTimer = 0.85;
          }
          assignWorkRoute(u, job);
        } else {
          visitVillage(u,homeCity);
        }
      } else if (u.role === 'scholar' && job) {
        if (atWork) u.actionTimer = 0.85;
        assignWorkRoute(u, job);
      } else if (u.role === 'builder' && job) {
        if (Math.hypot(u.x - job.point.x, u.z - job.point.z) < 1.35 && homeCity.wood >= 1 && job.building.hp < job.building.maxHp) {
          const restored = Math.min(18, job.building.maxHp - job.building.hp, Math.floor(homeCity.wood) * 6);
          homeCity.wood -= Math.ceil(restored / 6);
          job.building.hp += restored;
          u.heading = Math.atan2(job.building.x - u.x, job.building.z - u.z);
          u.actionTimer = .85;
          entitiesChanged = true;
        }
      } else if (u.role === 'builder' || u.role === 'citizen' || u.role === 'scholar') {
        const ecoBoost = kOwner?.stance === 'economic' ? 1.18 : 1.0;
        if (u.role !== 'scholar' && state.trees[tileIdx] > 0) {
          state.trees[tileIdx] = 0;
          homeCity.wood += 12 * ecoBoost;
          u.actionTimer = 0.8;
          terrainDirty = true;
          floraDirty = true;
        } else if (state.biomes[tileIdx] === BIOME_ENUM.forest) {
          homeCity.wood += 3.0 * ecoBoost;
        } else {
          homeCity.wood += 0.6 * ecoBoost;
        }
        visitVillage(u,homeCity);
      } else if (kOwner) {
        const ord = kOwner.militaryOrder;
        const warTarget = state.matchPhase === 'active' &&
          (kOwner.stance === 'attack' || kOwner.stance === 'balanced') &&
          ord?.type !== 'hold' && ord?.type !== 'rally' ? selectWarTarget(kOwner) : undefined;
        if (u.retreating) {
          u.targetX = refuge?.x ?? u.x;
          u.targetZ = refuge?.z ?? u.z;
        } else if (ord && (ord.type === 'hold' || ord.type === 'rally') && ord.targetX !== null && ord.targetZ !== null) {
          if (!u.orderReached) {
            u.targetX = u.formationSlotX ?? ord.targetX;
            u.targetZ = u.formationSlotZ ?? ord.targetZ;
          }
        } else if (ord?.type === 'defend_city' && u.formationSlotX != null && u.formationSlotZ != null) {
          u.targetX = u.formationSlotX;
          u.targetZ = u.formationSlotZ;
        } else if (warTarget && (kOwner.stance === 'attack' || (kOwner.stance === 'balanced' && rng() < 0.55))) {
          const backOffset = u.role === 'archer' ? (u.x < warTarget.x ? -8 : 8) : 0;
          u.targetX = warTarget.x + backOffset + (rng() - 0.5) * 8;
          u.targetZ = warTarget.z + (rng() - 0.5) * 8;
        } else {
          u.targetX = homeCity.x + (rng() - 0.5) * 16;
          u.targetZ = homeCity.z + (rng() - 0.5) * 16;
        }
      }
    } else if (!homeCity && !u.targetUnitId && Math.hypot(u.targetX - u.x, u.targetZ - u.z) < 2.0) {
      if (kOwner && state.matchPhase === 'active' && kOwner.stance === 'attack' && isSiegeTroop(u)) {
        const warTarget = selectWarTarget(kOwner);
        if (warTarget) {
          u.targetX = warTarget.x + (rng() - 0.5) * 8;
          u.targetZ = warTarget.z + (rng() - 0.5) * 8;
          continue;
        }
      }
      for (let tTry = 0; tTry < 5; tTry++) {
        const tx = Math.max(-ws * 0.46, Math.min(ws * 0.46, u.x + (rng() - 0.5) * 18));
        const tz = Math.max(-ws * 0.46, Math.min(ws * 0.46, u.z + (rng() - 0.5) * 18));
        if (sampleWorldHeight(state, tx, tz) > 0.15) {
          u.targetX = tx;
          u.targetZ = tz;
          break;
        }
      }
    }
  }

  state.units = state.units.filter((u) => u.hp > 0);
  state.buildings = state.buildings.filter((b) => b.hp > 0);
  if (cleanupOrphanedCitiesAndKingdoms(state)) terrainDirty = true;

  // Resolve every assault from the same month-end battlefield before transferring any allegiance.
  const siegeChecks = Object.values(state.cities).filter((city) =>
    city.siege || Object.values(state.kingdoms[city.kingdomId].relations).includes('war')).map((city) => {
    const hasResidents = (unitsByCity.get(city.id) ?? []).some((unit) =>
      unit.hp > 0 && unit.kingdomId === city.kingdomId && isSentientCitizen(unit) && !isSiegeTroop(unit));
    const siege = advanceCitySiege(state, city, queryNearbyUnits(city.x, city.z, OCCUPATION_RADIUS),
      buildingsByCity.get(city.id) ?? [], hasResidents);
    // In the final chapter the town council yields once the outer tower and garrison are gone.
    if (state.campaign?.chapter === 'citadel' && city.id === state.campaign.rivalId && siege?.blockaded &&
        siege.attackerId === state.playerKingdomId && siege.progress >= 65 && siege.defenders <= 1 && !campaignBreachTarget(state)) {
      siege.progress = 100;
    }
    return {city, siege};
  });
  const fallingCities = new Set(siegeChecks.filter(({siege}) => (siege?.progress ?? 0) >= 100).map(({city}) => city.id));
  for (const {city, siege} of siegeChecks) {
    const former = city.siege;
    if (siege) city.siege = siege;
    else delete city.siege;
    if (former || siege) entitiesChanged = true;
    if (siege?.blockaded && !former?.blockaded) {
      toast = `${city.name} is under siege!`;
      addWorldEvent(state, 'War', toast, {x: city.x, z: city.z, consequences: ['Trade and supply roads suspended']});
    } else if (former?.blockaded && !siege?.blockaded) {
      addWorldEvent(state, 'War', `The blockade of ${city.name} was lifted.`, {x: city.x, z: city.z});
    }
    if (!siege || siege.progress < 100) continue;
    const winner = state.kingdoms[siege.attackerId];
    const loser = state.kingdoms[city.kingdomId];
    const fallback = Object.values(state.cities).find((other) => !fallingCities.has(other.id) && other.kingdomId === loser.id);
    city.kingdomId = winner.id;
    city.color = winner.color;
    city.isCapital = !winner.capitalCityId;
    city.unrest = Math.max(city.unrest, 45);
    delete city.siege;
    if (city.isCapital) winner.capitalCityId = city.id;
    for (const building of state.buildings) {
      if (building.cityId === city.id) building.kingdomId = winner.id;
    }
    for (const unit of unitsByCity.get(city.id) ?? []) {
      if (unit.hp <= 0 || unit.kingdomId !== loser.id) continue;
      if (isSiegeTroop(unit)) {
        unit.cityId = fallback?.id ?? null;
        continue;
      }
      unit.targetUnitId = null;
      unit.pendingTargetId = null;
      unit.waypoints = [];
      if (Math.hypot(unit.x - city.x, unit.z - city.z) <= 36) {
        unit.kingdomId = winner.id;
        unit.targetX = city.x;
        unit.targetZ = city.z;
      } else {
        unit.cityId = fallback?.id ?? null;
        unit.targetX = fallback?.x ?? unit.x;
        unit.targetZ = fallback?.z ?? unit.z;
      }
    }
    state.territory[city.gz * GRID_SIZE + city.gx] = city.numericId;
    const loot = Math.min(35, loser.gold);
    loser.gold -= loot;
    winner.gold += loot;
    loser.warExhaustion = Math.min(100, loser.warExhaustion + (fallback ? 12 : 22));
    loser.brain.aiMemories.defeatCount++;
    state.battleReports.unshift({
      id: `br-${state.nextId++}`, year: state.year, title: `Fall of ${city.name}`,
      attackerName: winner.name, defenderName: loser.name, attackerForces: siege.attackers,
      defenderForces: siege.defenders, attackerLosses: 0, defenderLosses: 0,
      terrain: state.biomes[city.gz * GRID_SIZE + city.gx] === BIOME_ENUM.plains ? 'Plains' : 'Highlands',
      outcome: `${winner.name} captured ${city.name} after a siege`,
    });
    if (state.battleReports.length > 20) state.battleReports.length = 20;
    toast = `${winner.name} captured ${city.name}!`;
    addWorldEvent(state, 'War', toast, {x: city.x, z: city.z});
    terrainDirty = entitiesChanged = ownershipChanged = true;
  }

  // Rebuild ownership indices before calculating taxes, labor and supply for the new owners.
  if (ownershipChanged && cleanupOrphanedCitiesAndKingdoms(state)) terrainDirty = true;
  citiesByKingdom.clear();
  for (const city of Object.values(state.cities)) {
    const list = citiesByKingdom.get(city.kingdomId) ?? [];
    list.push(city);
    citiesByKingdom.set(city.kingdomId, list);
  }
  if (ownershipChanged) {
    unitsByCity.clear();
    buildingsByCity.clear();
    for (const unit of state.units) {
      if (!unit.cityId || unit.hp <= 0) continue;
      const list = unitsByCity.get(unit.cityId) ?? [];
      list.push(unit);
      unitsByCity.set(unit.cityId, list);
    }
    for (const building of state.buildings) {
      if (building.hp <= 0) continue;
      const list = buildingsByCity.get(building.cityId) ?? [];
      list.push(building);
      buildingsByCity.set(building.cityId, list);
    }
  }

  if (state.month % 3 === 0) {
    const sheep = state.units.filter((u) => u.kind === 'sheep');
    const wolves = state.units.filter((u) => u.kind === 'wolf' && u.kingdomId === null);
    if (sheep.length >= 2 && sheep.length < 80 && rng() < 0.32) {
      const parent = sheep[Math.floor(rng() * sheep.length)];
      if (sampleWorldHeight(state, parent.x + 1, parent.z + 1) > 0.1) {
        state.units.push(createUnitEntity(state, 'sheep', parent.x + 1, parent.z + 1, 'beast', null, null, rng));
        entitiesChanged = true;
      }
    }
    if (wolves.length < 18 && sheep.length > 50 && rng() < 0.25) {
      const s = sheep[Math.floor(rng() * sheep.length)];
      state.units.push(createUnitEntity(state, 'wolf', s.x + 8, s.z + 8, 'beast', null, null, rng));
      entitiesChanged = true;
    }
  }

  // 3. Authoritative City Economy, Water, Crop-Coupled Agriculture & Progressive Research
  for (const k of Object.values(state.kingdoms)) {
    k.netGoldRate = 0;
    k.netEssenceRate = 0;
    const atWar = state.matchPhase === 'active' && Object.values(k.relations).some((relation) => relation === 'war');
    const blockaded = (citiesByKingdom.get(k.id) ?? []).filter((city) => city.siege?.blockaded).length;
    k.warExhaustion = atWar ? Math.min(100, k.warExhaustion + 0.65 + blockaded * 1.8) : Math.max(0, k.warExhaustion - 1.2);
    k.econBreakdown = {
      taxIncome: 0,
      mineIncome: 0,
      marketIncome: 0,
      tradeIncome: 0,
      armyUpkeep: 0,
      buildingUpkeep: 0,
      researchUpkeep: 0,
    };
  }

  const cityList = Object.values(state.cities);
  const kingdomMorale = new Map<string, {sum: number; weight: number}>();
  for (let cIdx = 0; cIdx < cityList.length; cIdx++) {
    const city = cityList[cIdx];
    const allCityUnits = (unitsByCity.get(city.id) ?? []).filter((unit) => unit.hp > 0 && unit.cityId === city.id);
    const citySentients = allCityUnits.filter(isSentientCitizen);
    const cityBlds = (buildingsByCity.get(city.id) ?? []).filter((building) => building.hp > 0);
    city.population = citySentients.length;
    city.childrenCount = citySentients.filter((u) => u.role === 'child').length;

    const kingdom = state.kingdoms[city.kingdomId];
    const blockaded = city.siege?.blockaded === true;
    const houseCount = cityBlds.filter((b) => b.kind === 'house').length;
    const barracksCount = cityBlds.filter((b) => b.kind === 'barracks').length;
    const granaryCount = cityBlds.filter((b) => b.kind === 'granary').length;
    const jobs = planCityWork(state, city, citySentients, cityBlds, workFootprints);
    const workingFarms = jobs.sites.filter((site) => site.role === 'farmer').map((site) => site.building);
    const farmCount = workingFarms.length;
    const farmerCount = workingFarms.reduce((sum, farm) => sum + (jobs.staff.get(farm.id) ?? 0), 0);
    const minerCount = citySentients.filter((u) => u.role === 'miner').length;
    const scholarCount = citySentients.filter((u) => u.role === 'scholar').length;
    const civicWaterWorkers = citySentients.filter((u) => u.role === 'citizen' || u.role === 'builder').length;
    city.housingCap = 6 + houseCount * 10 + barracksCount * 8;

    const waterAccess = countWaterNearCity(state, city, 9);
    const localMoisture = measureLocalMoistureAroundCity(state, city, 5);
    const rainBonus = state.weatherZones.some((wz) => !wz.isSnow && Math.hypot(wz.x - city.x, wz.z - city.z) < 28)
      ? 6.0
      : 0;
    const irrigMult = kingdom?.upgrades.includes('irrigation') ? 1.85 : 1.0;
    const waterCap = getCityWaterCapacity(granaryCount);
    const workedFarms = workingFarms.filter((farm) => jobs.staff.has(farm.id)).length;
    const idleFarms = Math.max(0, farmCount - workedFarms);
    const groundwaterWells = 2.0 + localMoisture * 4.2 + Math.min(4, civicWaterWorkers + farmerCount * 0.5) * 0.45;
    const workingCisterns = cityBlds.filter((b) => b.kind === 'granary' && floodDepth(state, b.gz * GRID_SIZE + b.gx) < 0.28).length;
    const waterIncome = (groundwaterWells + waterAccess * 7.2 + rainBonus) * irrigMult * (blockaded ? 0.72 : 1) +
      workingCisterns * getCityCisternContribution(state, city, localMoisture);
    const waterExpense = city.population * 0.20 + workedFarms * 0.42 + idleFarms * 0.06;
    city.waterIncome = waterIncome;
    city.waterExpense = waterExpense;
    city.water = Math.max(0, Math.min(waterCap, city.water + waterIncome - waterExpense));

    let farmFoodIncome = 0;
    for (const fb of workingFarms) {
      const assigned = jobs.staff.get(fb.id) ?? 0;
      if (!assigned) continue;
      farmFoodIncome += computeFarmYield(
        state,
        city,
        kingdom ?? null,
        fb,
        assigned,
        localMoisture,
        state.season,
      ).food;
    }
    const totalFoodIncome = farmFoodIncome * (blockaded ? 0.58 : 1);

    let foodConsumption = 0;
    for (const cu of citySentients) {
      foodConsumption += computeUnitFoodNeed(cu, state.season);
    }
    if (city.food < city.population * 1.4 && totalFoodIncome < foodConsumption) {
      foodConsumption *= 0.88;
    }

    city.foodIncome = totalFoodIncome;
    city.foodExpense = foodConsumption;
    const foodCap = getCityFoodCapacity(granaryCount);
    city.food = Math.max(0, Math.min(foodCap, city.food + totalFoodIncome - foodConsumption));

    const nonChildSentients = citySentients.filter((u) => u.role !== 'child' && u.role !== 'king');
    if ((city.foodIncome < city.foodExpense * 1.08 || city.food < city.population * 2.0) && farmCount > 0) {
      const deficit = Math.max(0, city.foodExpense * 1.12 - city.foodIncome);
      const extraNeeded = deficit > 0 ? Math.min(4, Math.ceil(deficit / 2.2)) : 1;
      const targetFarmers = Math.min(nonChildSentients.length, Math.min(farmCount * 2, farmerCount + extraNeeded));
      let curF = farmerCount;
      for (const u of nonChildSentients) {
        if (curF >= targetFarmers) break;
        if ((u.role === 'citizen' || u.role === 'builder' || (u.role === 'miner' && deficit > 1.5) || (u.role === 'scholar' && city.food < 14)) &&
            !u.retreating && u.behaviorState !== 'evacuating') {
          const job = reserveFarmVacancy(state, u, jobs);
          if (!job) continue;
          u.role = 'farmer';
          assignWorkRoute(u, job);
          curF++;
        }
      }
      if (!blockaded && city.kingdomId !== state.playerKingdomId && curF < Math.min(2, nonChildSentients.length) && city.food < 8) {
        const reserves = nonChildSentients.filter((u) => u.role === 'soldier' || u.role === 'archer');
        if (reserves.length > 4) {
          for (const guard of reserves) {
            if (guard.retreating || guard.targetUnitId || Math.hypot(guard.x - city.x, guard.z - city.z) > 22) continue;
            const job = reserveFarmVacancy(state, guard, jobs);
            if (!job) continue;
            guard.role = 'farmer';
            guard.damage = 6;
            assignWorkRoute(guard, job);
            break;
          }
        }
      }
    } else if (city.food > city.population * 4.5 && city.foodIncome > city.foodExpense * 1.35 && farmerCount > Math.max(2, farmCount)) {
      const mineCount = cityBlds.filter((b) => b.kind === 'mine').length;
      const acadCount = cityBlds.filter((b) => b.kind === 'academy').length;
      const excessFarmer = citySentients.find((u) => u.role === 'farmer');
      if (excessFarmer && mineCount > 0 && minerCount < mineCount * 2) {
        excessFarmer.role = 'miner';
      } else if (excessFarmer && acadCount > 0 && scholarCount < acadCount) {
        excessFarmer.role = 'scholar';
      } else if (excessFarmer && civicWaterWorkers < 2) {
        excessFarmer.role = 'builder';
      }
    }

    if ((city.food <= 0 || city.water <= 0) && citySentients.length > 0) {
      city.shortageMonths = (city.shortageMonths ?? 0) + 1;
      const stage = city.shortageMonths;
      city.health = Math.max(15, city.health - (stage >= 3 ? 7 : 4));
      if (stage >= 2) {
        const dmg = stage >= 4 ? 6 : stage >= 3 ? 4 : 2;
        const hitProb = stage >= 3 ? 0.3 : 0.16;
        for (const u of citySentients) {
          if (u.kind !== 'skeleton' && rng() < hitProb) u.hp -= dmg;
        }
      }
    } else {
      city.shortageMonths = Math.max(0, (city.shortageMonths ?? 0) - 1);
      city.health = Math.min(100, city.health + (kingdom?.upgrades.includes('sanitation') ? 3 : 1));
    }

    if (kingdom) {
      const taxMult = kingdom.taxRate === 'low' ? 0.58 : kingdom.taxRate === 'high' ? 1.55 : 1.0;
      const ecoCmdMult = kingdom.stance === 'economic' ? 1.15 : 1.0;
      const raceMineBonus = RACE_SPECS[city.race].miningAffinity / 100;
      const agroMult = kingdom.upgrades.includes('agronomy') ? 1.2 : 1.0;
      const arcMult = kingdom.upgrades.includes('arcane') ? 1.5 : 1.0;
      const logiMult = kingdom.upgrades.includes('logistics') ? 0.75 : 1.0;

      let mineGoldIncome = 0;
      let oreExtracted = 0;
      let starIronExtracted = 0;
      for (const mb of cityBlds) {
        if (mb.kind !== 'mine') continue;
        const assigned = jobs.staff.get(mb.id) ?? 0;
        if (!assigned) continue;
        const want = (0.03 + assigned * 0.035) * raceMineBonus * ecoCmdMult;
        const {oreTaken, starIronTaken} = consumeNearbyMinerals(state, mb.gx, mb.gz, want, 3);
        oreExtracted += oreTaken;
        starIronExtracted += starIronTaken;
        const isHighland = mb.y > 1.8;
        mineGoldIncome += (oreTaken + starIronTaken * 1.5) * (isHighland ? 48 : 28);
        state.pollution[mb.gz * GRID_SIZE + mb.gx] = Math.min(1, state.pollution[mb.gz * GRID_SIZE + mb.gx] + (oreTaken + starIronTaken) * 0.14);
      }
      city.ore += oreExtracted * 10;
      if (starIronExtracted > 0) {
        kingdom.rareStock.starIron += starIronExtracted * 10;
        syncRareTotal(kingdom);
      }

      const workshops = cityBlds.filter((b) => b.kind === 'workshop').length;
      if (city.ore >= 1 && workshops > 0) {
        const smelt = Math.min(city.ore, workshops * 1.5);
        city.ore -= smelt;
        city.metal += smelt;
      }

      if (workshops > 0 && (kingdom.upgrades.includes('iron') || kingdom.upgrades.includes('meteor_metallurgy'))) {
        const unequippedIron = kingdom.upgrades.includes('iron')
          ? citySentients.filter(
              (u) => u.gearTier < 1 && (u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer' || u.role === 'king'),
            )
          : [];
        for (const u of unequippedIron.slice(0, workshops)) {
          if (city.metal < 3) break;
          city.metal -= 3;
          u.gearTier = 1;
          u.damage = Math.round(u.damage * 1.25);
          u.maxHp = Math.round(u.maxHp * 1.15);
          u.hp = Math.min(u.maxHp, u.hp + 15);
          u.armor += 3;
          kingdom.equippedMetalUnits += 1;
        }
        const unequippedStar = kingdom.upgrades.includes('meteor_metallurgy')
          ? citySentients.filter(
              (u) => u.gearTier < 2 && (u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer' || u.role === 'king'),
            )
          : [];
        for (const u of unequippedStar.slice(0, workshops)) {
          if (kingdom.rareStock.starIron < 2) break;
          kingdom.rareStock.starIron -= 2;
          syncRareTotal(kingdom);
          u.gearTier = 2;
          u.damage = Math.round(u.damage * 1.28);
          u.maxHp = Math.round(u.maxHp * 1.25);
          u.hp = Math.min(u.maxHp, u.hp + 25);
          u.armor += 4;
          kingdom.equippedStarIronUnits += 1;
        }
      }

      const markets = cityBlds.filter((b) => b.kind === 'market').length;
      const docks = cityBlds.filter((b) => b.kind === 'dock').length;
      const towers = cityBlds.filter((b) => b.kind === 'tower').length;
      const academies = cityBlds.filter((b) => b.kind === 'academy').length;
      const sanctuaries = cityBlds.filter((b) => b.kind === 'sanctuary').length;

      const allianceCount = Object.values(kingdom.relations).filter((r) => r === 'allied' || r === 'friendly').length;
      const marketProfit = (blockaded ? 0 : markets) * (0.95 + Math.min(1.5, city.population * 0.05) + (docks > 0 ? 0.75 : 0) + allianceCount * 0.65);

      const combatCount = citySentients.filter((u) => u.role === 'soldier' || u.role === 'heavy' || u.role === 'archer').length;
      const dragonCount = allCityUnits.filter((u) => u.kind === 'dragon' || u.kind === 'ufo').length;
      const stanceUpkeepMult =
        kingdom.stance === 'defend' || kingdom.stance === 'hold'
          ? 0.75
          : kingdom.stance === 'attack'
            ? 1.15
            : 1.0;

      const wartime = Object.values(kingdom.relations).includes('war') ? 1.15 : 1;
      const armyUpkeep = (combatCount * 0.24 + dragonCount * 1.4) * stanceUpkeepMult * logiMult * wartime;
      const buildingUpkeep = (towers * 0.35 + barracksCount * 0.2) * logiMult;
      const researchUpkeep = academies * 0.25;
      const upkeep = armyUpkeep + buildingUpkeep + researchUpkeep;

      const taxIncome = city.food > 0 ? city.population * 0.32 * taxMult * (blockaded ? 0.55 : 1) : 0;
      const goldGain = taxIncome + (mineGoldIncome + marketProfit) * agroMult - upkeep;

      const learnMult =
        (RACE_SPECS[city.race].learning / 100) *
        (kingdom.stance === 'research' ? 1.35 : 1.0) *
        (kingdom.specialization === 'architect' ? 1.15 : 1.0) *
        (kingdom.upgrades.includes('xenotech') ? 1.4 : 1.0);
      const knowGain = (0.35 + academies * 1.4 + scholarCount * 0.75) * learnMult;
      city.knowledge += knowGain;
      kingdom.knowledge += knowGain;

      if (kingdom.activeResearchId && (academies > 0 || scholarCount > 0)) {
        kingdom.researchProgress += knowGain * 0.95;
        if (kingdom.researchProgress >= kingdom.researchTarget) {
          completeTechResearch(state, kingdom, kingdom.activeResearchId);
        }
      }

      const essGain = ((city.isCapital ? 0.18 : 0.05) + sanctuaries * 0.45) * arcMult;
      if (sanctuaries > 0 && state.month % 6 === 0) {
        kingdom.rareStock.arcaneCrystals += sanctuaries;
        syncRareTotal(kingdom);
      }

      kingdom.netGoldRate += goldGain;
      kingdom.netEssenceRate += essGain;

      kingdom.econBreakdown.taxIncome += taxIncome;
      kingdom.econBreakdown.mineIncome += mineGoldIncome * agroMult;
      kingdom.econBreakdown.marketIncome += marketProfit * agroMult;
      kingdom.econBreakdown.armyUpkeep += armyUpkeep;
      kingdom.econBreakdown.buildingUpkeep += buildingUpkeep;
      kingdom.econBreakdown.researchUpkeep += researchUpkeep;

      const madResidents = citySentients.filter((u) =>
        u.traits.includes('Mad') && Math.hypot(u.x - city.x, u.z - city.z) < 40,
      );
      for (const unit of madResidents.splice(0, sanctuaries)) {
        unit.traits = unit.traits.filter((trait) => trait !== 'Mad');
        unit.targetUnitId = null;
      }
      city.unrest = Math.max(0, Math.min(100,
        city.unrest - (1.5 + sanctuaries) + (blockaded ? 6 : 0) + Math.min(12, madResidents.length * 2.5),
      ));
      const undeadResidents = allCityUnits.filter((u) =>
        u.kind === 'skeleton' && Math.hypot(u.x - city.x, u.z - city.z) < 40,
      ).length;
      const undeadFear = Math.min(24, Math.max(0, undeadResidents - sanctuaries * 2) * 4);
      const specMorale = kingdom.specialization === 'guardian' ? 10 : 0;
      const targetMorale =
        (kingdom.taxRate === 'low' ? 95 : kingdom.taxRate === 'high' ? 52 : 80) +
        specMorale +
        (city.food > city.population * 1.5 ? 6 : city.food <= 0 ? -28 : 0) +
        (city.water <= 5 ? -18 : 0) -
        city.unrest * 0.4 -
        undeadFear -
        kingdom.warExhaustion * 0.25;
      city.morale = Math.max(15, Math.min(100, city.morale + (targetMorale - city.morale) * 0.25));
      const weight = Math.max(1, city.population);
      const totals = kingdomMorale.get(kingdom.id) ?? {sum: 0, weight: 0};
      totals.sum += city.morale * weight;
      totals.weight += weight;
      kingdomMorale.set(kingdom.id, totals);

      if (kingdom.kingUnitId && !state.units.some((u) => u.id === kingdom.kingUnitId) && citySentients.length > 0) {
        const successor = citySentients.find((u) => u.role !== 'child') ?? citySentients[0];
        successor.role = 'king';
        successor.maxHp += 45;
        successor.hp = successor.maxHp;
        kingdom.kingUnitId = successor.id;
        addWorldEvent(state, 'Kingdom', `${successor.name} was crowned ruler of ${kingdom.name}.`, {x: city.x, z: city.z});
      }
    }

    if (city.wood >= 24 && state.month % 4 === 0) {
      const hasDock = cityBlds.some((b) => b.kind === 'dock');
      const nextKind: BuildingKind = !hasDock && cityBlds.length >= 6 ? 'dock' : 'house';
      if (nextKind === 'dock' || city.population >= city.housingCap * 0.78) {
        const spread = 4.5 + Math.sqrt(cityBlds.length) * 4.2;
        const ang = rng() * Math.PI * 2;
        const bx = Math.max(-ws * 0.44, Math.min(ws * 0.44, city.x + Math.cos(ang) * spread));
        const bz = Math.max(-ws * 0.44, Math.min(ws * 0.44, city.z + Math.sin(ang) * spread));
        const bg = worldToGrid(bx, bz, ws);
        const bh = state.heights[bg.gz * GRID_SIZE + bg.gx];
        const overlaps = state.buildings.some((b) => b.hp > 0 &&
          Math.hypot(b.x - bx, b.z - bz) < Math.max(2.8, buildingRadius(b) + buildingRadius({kind: nextKind}) + 0.45));
        if (!overlaps) {
          if (nextKind === 'dock' && bh < 0.2 && bh > -1.3) {
            city.wood -= 22;
            state.buildings.push({
              id: `bld-${state.nextId++}`,
              kind: 'dock',
              cityId: city.id,
              kingdomId: city.kingdomId,
              race: city.race,
              gx: bg.gx,
              gz: bg.gz,
              x: bx,
              y: 0.15,
              z: bz,
              level: 1,
              hp: 210,
              maxHp: 210,
            });
            if (!(state.mode === 'versus_bot' && city.kingdomId === state.botKingdomId) &&
                state.ships.filter((s) => s.kingdomId === city.kingdomId).length < 4) {
              state.ships.push({
                id: `shp-${state.nextId++}`,
                kingdomId: city.kingdomId,
                color: city.color,
                x: bx,
                z: bz,
                targetX: bx + (rng() - 0.5) * 80,
                targetZ: bz + (rng() - 0.5) * 80,
                heading: 0,
                passengers: kingdom?.upgrades.includes('fleet') ? 6 : 3,
                cargoGold: 12,
                race: city.race,
              });
            }
            entitiesChanged = true;
          } else if (nextKind === 'house' && isSolidDrySite(state, bx, bz, 0.22) && bh < 4.5) {
            city.wood -= 22;
            state.trees[bg.gz * GRID_SIZE + bg.gx] = 0;
            const maxHp = kingdom?.upgrades.includes('masonry') ? 280 : 190;
            state.buildings.push({
              id: `bld-${state.nextId++}`,
              kind: 'house',
              cityId: city.id,
              kingdomId: city.kingdomId,
              race: city.race,
              gx: bg.gx,
              gz: bg.gz,
              x: bx,
              y: sampleWorldHeight(state, bx, bz),
              z: bz,
              level: 1,
              hp: maxHp,
              maxHp,
            });
            entitiesChanged = true;
          }
        }
      }
    }

    const raceRepro = RACE_SPECS[city.race].reproduction / 100;
    const growthThreshold = kingdom?.taxRate === 'low' ? 20 : kingdom?.taxRate === 'high' ? 42 : 28;
    if (
      !blockaded &&
      city.food >= growthThreshold &&
      city.water >= 24 &&
      city.population < city.housingCap &&
      farmCount > 0 &&
      (city.foodIncome >= city.foodExpense * 0.9 || city.food >= city.population * 4) &&
      (city.waterIncome >= city.waterExpense * 0.85 || city.water >= 40) &&
      rng() < raceRepro
    ) {
      city.food -= 16;
      state.units.push(
        createUnitEntity(
          state,
          city.race,
          city.x + (rng() - 0.5) * 4,
          city.z + (rng() - 0.5) * 4,
          'child',
          city.kingdomId,
          city.id,
          rng,
          {isNewborn: true},
        ),
      );
      entitiesChanged = true;
    }
  }

  for (const [id, morale] of kingdomMorale) state.kingdoms[id].morale = Math.round(morale.sum / morale.weight);
  runSupplyRoutes(state);

  if (state.month === 12) {
    for (const k of Object.values(state.kingdoms)) {
      const kPop = (citiesByKingdom.get(k.id) ?? []).reduce((s, c) => s + c.population, 0);
      if (kPop > 0) {
        k.historyPop.push(kPop);
        k.historyGold.push(Math.round(Math.max(0, k.gold + k.netGoldRate)));
        if (k.historyPop.length > 30) k.historyPop.shift();
        if (k.historyGold.length > 30) k.historyGold.shift();
      }
    }
  }

  // 4. Independent Per-Civilization Strategic Controllers
  for (const kingdom of Object.values(state.kingdoms)) {
    const projectedGold = kingdom.gold + kingdom.netGoldRate;
    kingdom.gold = Math.max(0, projectedGold);
    kingdom.essence = Math.min(500, kingdom.essence + kingdom.netEssenceRate);
    if (projectedGold < 0) {
      kingdom.morale = Math.max(15, kingdom.morale - 5);
      for (const city of citiesByKingdom.get(kingdom.id) ?? []) city.morale = kingdom.morale;
    }
  }

  const civActionBridge: CivActionBridge = {
    buildAt: (st, k, city, kind, wx, wz) => {
      const housing = kind === 'house' ? BUILDING_SPECS.house : undefined;
      const cost = POWER_SPECS[`build_${kind}` as PowerId]?.goldCost ?? BUILDING_SPECS[kind].goldCost;
      if (k.gold < cost || (housing && (city.wood < housing.woodCost || city.stone < housing.stoneCost))) return false;
      if (!isSolidDrySite(st, wx, wz, 0.15)) return false;
      if (st.buildings.some((b) => b.hp > 0 &&
          Math.hypot(b.x - wx, b.z - wz) < Math.max(2.6, buildingRadius(b) + buildingRadius({kind}) + 0.45))) return false;
      const g = worldToGrid(wx, wz, st.worldSize || WORLD_SIZE);
      if (st.mode === 'versus_bot' && st.matchPhase === 'setup' && k.faction === 'bot') {
        if (st.setupZone[g.gz * GRID_SIZE + g.gx] !== 2) return false;
      }
      k.gold -= cost;
      if (housing) { city.wood -= housing.woodCost; city.stone -= housing.stoneCost; }
      st.trees[g.gz * GRID_SIZE + g.gx] = 0;
      if (kind === 'farm') {
        plantFarmPlots(st, g.gx, g.gz);
      }
      const maxHp = k.upgrades.includes('masonry') ? 320 : 220;
      st.buildings.push({
        id: `bld-${st.nextId++}`,
        kind,
        cityId: city.id,
        kingdomId: k.id,
        race: city.race,
        gx: g.gx,
        gz: g.gz,
        x: wx,
        y: sampleWorldHeight(st, wx, wz),
        z: wz,
        level: 1,
        hp: maxHp,
        maxHp,
        fireCooldown: 0,
        supplyLevel: 100,
      });
      entitiesChanged = true;
      terrainDirty = true;
      floraDirty = true;
      return true;
    },
    foundColonyAt: (st, k, wx, wz) => {
      if (k.gold < COLONY_GOLD_COST) return false;
      if (!isSolidDrySite(st, wx, wz, 0.2)) return false;
      const g = worldToGrid(wx, wz, st.worldSize || WORLD_SIZE);
      if (st.territory[g.gz * GRID_SIZE + g.gx] !== 0) return false;
      k.gold -= COLONY_GOLD_COST;
      const newCityId = `city-${st.nextId++}`;
      const numId = st.nextTerritoryId++;
      const cname = makeRaceName(k.race, rng);
      st.cities[newCityId] = {
        id: newCityId,
        numericId: numId,
        name: cname,
        kingdomId: k.id,
        race: k.race,
        color: k.color,
        gx: g.gx,
        gz: g.gz,
        x: wx,
        z: wz,
        wood: 45,
        stone: 25,
        ore: 0,
        metal: 5,
        food: 42,
        water: 100,
        waterIncome: 0,
        waterExpense: 0,
        gold: 20,
        knowledge: 0,
        population: 4,
        childrenCount: 0,
        housingCap: 16,
        morale: k.morale,
        health: 92,
        unrest: 5,
        foodIncome: 0,
        foodExpense: 0,
        isCapital: false,
        foundedAtMonth: (st.year - 1) * 12 + st.month,
        foundedYear: st.year,
      };
      for (let dz = -4; dz <= 4; dz++) {
        for (let dx = -4; dx <= 4; dx++) {
          const nx = g.gx + dx;
          const nz = g.gz + dz;
          if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
            const nIdx = nz * GRID_SIZE + nx;
            if (st.heights[nIdx] > -0.1 && st.territory[nIdx] === 0) st.territory[nIdx] = numId;
          }
        }
      }
      st.buildings.push({
        id: `bld-${st.nextId++}`,
        kind: 'farm',
        cityId: newCityId,
        kingdomId: k.id,
        race: k.race,
        gx: g.gx,
        gz: g.gz,
        x: wx,
        y: sampleWorldHeight(st, wx, wz),
        z: wz,
        level: 1,
        hp: 210,
        maxHp: 210,
      });
      plantFarmPlots(st, g.gx, g.gz);
      for (let i = 0; i < 4; i++) {
        const role = i < 2 ? 'farmer' : i === 2 ? 'heavy' : 'archer';
        st.units.push(createUnitEntity(st, k.race, wx + (rng() - 0.5) * 4, wz + (rng() - 0.5) * 4, role, k.id, newCityId, rng));
      }
      syncCityDemographics(st);
      addWorldEvent(st, 'Kingdom', `${k.name} founded agricultural colony ${cname}!`, {x: wx, z: wz});
      entitiesChanged = true;
      terrainDirty = true;
      floraDirty = true;
      return true;
    },
    recruitSquad: (st, kId, cityId) => recruitKingdomSquad(st, kId, cityId).ok,
    tradeResource: (st, kId, cId, res, act, amt) => tradeCityResource(st, kId, cId, res, act, amt).ok,
    canStartResearch: (st, kId, tId) => canStartKingdomResearch(st, kId, tId).ok,
    startResearch: (st, kId, tId) => buyKingdomUpgrade(st, kId, tId).ok,
    setDiplomacy: (st, kA, kB, rel) => {
      setKingdomDiplomacy(st, kA, kB, rel);
    },
    setStance: (st, kId, stance, defenseCityId) => setKingdomStance(st, kId, stance, defenseCityId),
    orderAttack: (st, k, city) => {
      if (!issueMilitaryOrder(st, k.id, 'rally', city.x, city.z).ok) return false;
      setKingdomStance(st, k.id, 'attack');
      return true;
    },
  };

  if (state.matchPhase === 'active' || state.mode === 'sandbox') {
    if (runAllCivilizationControllers(state, rng, civActionBridge)) {
      entitiesChanged = true;
    }
  }

  // 5. Rival God Divine AI (Preparation + War Powers)
  if (state.mode === 'versus_bot') {
    const botRes = runSmartBotAI(state, rng);
    if (botRes.terrainDirty) terrainDirty = true;
    if (botRes.heightsDirty) heightsDirty = true;
    if (botRes.floraDirty) floraDirty = true;
    if (botRes.entitiesChanged) entitiesChanged = true;
    if (botRes.toast) toast = botRes.toast;
  }

  // 6. Geopolitical Diplomacy (Simulation / Sandbox)
  const campaign = stepCampaignMonth(state, rng);
  if (campaign.wave && campaign.target && state.botKingdomId && state.playerKingdomId) {
    setKingdomDiplomacy(state, state.botKingdomId, state.playerKingdomId, 'war', 'The Gilden Crown moved on Reedwatch.');
    setKingdomStance(state, state.botKingdomId, 'attack');
    issueMilitaryOrder(state, state.botKingdomId, 'rally', campaign.target.x, campaign.target.z);
    toast = campaign.wave === 1 ? 'The Crown’s first column is marching on Reedwatch.' : 'Crown reinforcements crossed into the valley.';
    addWorldEvent(state, 'War', toast, {x: campaign.target.x, z: campaign.target.z});
    entitiesChanged = true;
  }
  if (campaign.announcement && campaign.target) {
    toast = campaign.announcement;
    addWorldEvent(state, 'War', toast, {x: campaign.target.x, z: campaign.target.z});
    entitiesChanged = true;
  }
  if (state.mode === 'sandbox' && (state.month === 4 || state.month === 10)) {
    const kingdomsList = Object.values(state.kingdoms).filter((k) => (citiesByKingdom.get(k.id)?.length ?? 0) > 0);
    for (let i = 0; i < kingdomsList.length; i++) {
      for (let j = i + 1; j < kingdomsList.length; j++) {
        const a = kingdomsList[i];
        const b = kingdomsList[j];
        const citiesA = citiesByKingdom.get(a.id) ?? [];
        const citiesB = citiesByKingdom.get(b.id) ?? [];
        const decision = chooseBorderDiplomacy(state, a, b, citiesA, citiesB);
        if (decision) {
          const message = decision.initiatorId === b.id
            ? setKingdomDiplomacy(state, b.id, a.id, decision.relation, decision.cause)
            : setKingdomDiplomacy(state, a.id, b.id, decision.relation, decision.cause);
          if (decision.relation === 'war' || decision.relation === 'suspicious') toast = message;
          entitiesChanged = true;
        }
      }
    }
  }

  if (state.mode === 'versus_bot' && state.matchPhase === 'setup' && state.year > 3) {
    state.matchOutcome = 'draw';
    state.outcomeReason = 'Preparation ended without two viable settlements. Try a rematch with a new starting site.';
    toast = state.outcomeReason;
    addWorldEvent(state, 'War', state.outcomeReason);
    entitiesChanged = true;
  }

  // 7. Authoritative commit enforces zero dead/negative-HP units, finite bounds, demographics & Victory/Defeat/Draw!
  if (commitWorldState(state)) entitiesChanged = true;

  const playerK = state.playerKingdomId ? state.kingdoms[state.playerKingdomId] : null;
  const totalVitality = state.units.length + state.buildings.length * 3 + Math.floor((playerK?.gold ?? 0) * 0.25);
  state.score = Math.max(state.score, Math.round(totalVitality * 10 + state.year * 5));

  state.rngState = rngObj.state();
  return {terrainDirty, heightsDirty, floraDirty, entitiesChanged, soundCue, toast};
}

export function maintainBattlePreview(state: WorldBoxState): void {
  if (!state.playerKingdomId || !state.botKingdomId) return;
  const rngObj = createSeededRng(state.rngState);
  const rng = rngObj.next;

  const pCity = Object.values(state.cities).find((c) => c.kingdomId === state.playerKingdomId);
  const bCity = Object.values(state.cities).find((c) => c.kingdomId === state.botKingdomId);
  if (!pCity || !bCity) return;

  const pUnits = state.units.filter((u) => u.kingdomId === state.playerKingdomId && u.hp > 0);
  const bUnits = state.units.filter((u) => u.kingdomId === state.botKingdomId && u.hp > 0);

  if (pUnits.length < 34) {
    for (let i = 0; i < 6; i++) {
      const role = i >= 4 ? 'archer' : i === 0 ? 'heavy' : 'soldier';
      const u = createUnitEntity(
        state,
        i % 3 === 0 ? 'elf' : 'human',
        -22 - rng() * 14,
        (rng() - 0.5) * 18,
        role,
        state.playerKingdomId,
        pCity.id,
        rng,
      );
      u.targetX = 12;
      u.targetZ = (rng() - 0.5) * 10;
      state.units.push(u);
    }
  }

  if (bUnits.length < 34) {
    for (let i = 0; i < 6; i++) {
      const role = i >= 4 ? 'archer' : i === 0 ? 'heavy' : 'soldier';
      const u = createUnitEntity(
        state,
        i % 4 === 0 ? 'dwarf' : 'orc',
        22 + rng() * 14,
        (rng() - 0.5) * 18,
        role,
        state.botKingdomId,
        bCity.id,
        rng,
      );
      u.targetX = -12;
      u.targetZ = (rng() - 0.5) * 10;
      state.units.push(u);
    }
  }

  if (!pUnits.some((u) => u.kind === 'dragon')) {
    const d = createUnitEntity(state, 'dragon', -24, -6, 'beast', state.playerKingdomId, pCity.id, rng);
    d.targetX = 12;
    d.targetZ = 4;
    state.units.push(d);
  }
  if (!bUnits.some((u) => u.kind === 'dragon')) {
    const d = createUnitEntity(state, 'dragon', 24, 6, 'beast', state.botKingdomId, bCity.id, rng);
    d.targetX = -12;
    d.targetZ = -4;
    state.units.push(d);
  }

  state.rngState = rngObj.state();
}

export type {BotDifficulty, BotDoctrine, StrategicCommand, TradableResource};
export {
  COMMAND_SPECS,
  hydrateSavedWorld,
  loadSavedBranchSlots,
  loadWorldBoxSnapshot,
  saveWorldBoxSnapshot,
  saveWorldBoxSnapshotAsync,
};
