import {readFloods} from './flooding';
import {readMapLandmarks} from './worldMap';
import {readNavalMission} from './navalCampaign';
import {readSupplyRoutes} from './supplyRoutes';
import {readCampaignState} from './storyCampaign';
import type {
  BotDifficulty,
  CreatureKind,
  MilitaryOrderStatus,
  MilitaryOrderType,
  RaceType,
  ResearchProjectStatus,
  SavedBranchSlot,
  UnitBehaviorState,
  UnitRole,
  VictoryConditionType,
  WorldBoxState,
  WorldSizePreset,
} from '../types';
import {RESOURCE_BASE_PRICES, TECH_REGISTRY} from './definitions';
import {BIOME_ENUM, GRID_SIZE} from './worldBoxGen';

const WORLDBOX_SAVE_KEY = 'genesis_worldbox_branches_v8';
const CAMPAIGN_SAVE_KEY = 'genesis_river_crown_checkpoint';
const IDB_NAME = 'genesis_engine_saves_db';
const IDB_STORE = 'branches';
const VALID_WORLD_SIZE_PRESETS = new Set<WorldSizePreset>(['Small', 'Standard', 'Large', 'Huge']);
const VALID_RACES = new Set<RaceType>(['human', 'elf', 'dwarf', 'orc']);
const VALID_CREATURE_KINDS = new Set<CreatureKind>([
  'human', 'elf', 'dwarf', 'orc', 'sheep', 'wolf', 'bear', 'dragon', 'ufo', 'skeleton',
]);
const VALID_UNIT_ROLES = new Set<UnitRole>([
  'child', 'citizen', 'farmer', 'builder', 'soldier', 'heavy', 'archer', 'scout', 'king', 'beast', 'miner', 'scholar',
]);
const VALID_MATCH_OUTCOMES = new Set(['ongoing', 'victory', 'defeat', 'draw']);
const VALID_BOT_DIFFICULTIES = new Set<BotDifficulty>(['Easy', 'Normal', 'Hard', 'Brutal', 'Ascendant']);
const VALID_VICTORY_CONDITIONS = new Set<VictoryConditionType>(['conquest', 'territory', 'economic', 'technological']);
const VALID_PROJECT_STATUSES = new Set<ResearchProjectStatus>(['queued', 'active', 'paused', 'completed', 'cancelled']);
const VALID_ORDER_TYPES = new Set<MilitaryOrderType>(['none', 'rally', 'hold', 'attack', 'defend_city', 'retreat']);
const VALID_ORDER_STATUSES = new Set<MilitaryOrderStatus>(['none', 'moving', 'reached', 'holding', 'engaging', 'blocked', 'cancelled']);
const VALID_BEHAVIOR_STATES = new Set<UnitBehaviorState>([
  'idle', 'moving', 'rallying', 'holding', 'pursuing', 'attacking', 'defending', 'retreating', 'recovering', 'regrouping', 'repathing', 'blocked',
  'evacuating',
]);

export function validateFiniteNumber(v: unknown, min = -Infinity, max = Infinity): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

/** Deep-clones plain JSON-compatible objects & arrays so no mutable reference is ever shared. */
export function deepClonePlain<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    const out = new Array(val.length);
    for (let i = 0; i < val.length; i++) out[i] = deepClonePlain(val[i]);
    return out as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (k !== '__proto__') out[k] = deepClonePlain(v);
  }
  return out as T;
}

function validateFloatArray(
  arr: unknown,
  expectedLen: number,
  min = -Infinity,
  max = Infinity,
): Float32Array | null {
  if (!Array.isArray(arr) || arr.length !== expectedLen) return null;
  const out = new Float32Array(expectedLen);
  for (let i = 0; i < expectedLen; i++) {
    const v = arr[i];
    if (!validateFiniteNumber(v, min, max)) return null;
    out[i] = v;
  }
  return out;
}

function validateInt16Array(arr: unknown, expectedLen: number): Int16Array | null {
  if (!Array.isArray(arr) || arr.length !== expectedLen) return null;
  const out = new Int16Array(expectedLen);
  for (let i = 0; i < expectedLen; i++) {
    const v = arr[i];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < -32768 || v > 32767) return null;
    out[i] = v;
  }
  return out;
}

function validateUint8Array(arr: unknown, expectedLen: number, min = 0, max = 255): Uint8Array | null {
  if (!Array.isArray(arr) || arr.length !== expectedLen) return null;
  const out = new Uint8Array(expectedLen);
  for (let i = 0; i < expectedLen; i++) {
    const v = arr[i];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return null;
    out[i] = v;
  }
  return out;
}

/**
 * Strict, tamper-resistant save & clone validator (Sections 4, 66, 67):
 * - Deep-clones all nested objects & arrays (zero shared references!).
 * - Rejects wrong array lengths (heights, biomes, ore, starIron, fertility, etc.).
 * - Rejects negative deposits, negative gold/essence/food/water, non-finite unit coords,
 *   duplicate entity IDs, dangling ownership references, invalid brains, and invalid world settings.
 * - Preserves mid-combat unit state (`windupTimer`, `pendingTargetId`, `blockTimer`, `repathCooldown`, etc.).
 */
export function hydrateSavedWorld(parsed: any): WorldBoxState | null {
  try {
    if (!parsed || typeof parsed !== 'object') return null;
    const expectedLen = GRID_SIZE * GRID_SIZE;

    if (!validateFiniteNumber(parsed.seed) || !validateFiniteNumber(parsed.year, 1, 100000)) {
      return null;
    }
    if (!validateFiniteNumber(parsed.month, 1, 12)) return null;
    if (parsed.matchPhase !== undefined && parsed.matchPhase !== 'setup' && parsed.matchPhase !== 'active') {
      return null;
    }
    if (parsed.mode !== undefined && parsed.mode !== 'sandbox' && parsed.mode !== 'versus_bot') {
      return null;
    }
    if (parsed.matchOutcome !== undefined && !VALID_MATCH_OUTCOMES.has(parsed.matchOutcome)) {
      return null;
    }
    if (parsed.botDifficulty !== undefined && !VALID_BOT_DIFFICULTIES.has(parsed.botDifficulty)) {
      return null;
    }
    if (parsed.victoryCondition !== undefined && !VALID_VICTORY_CONDITIONS.has(parsed.victoryCondition)) {
      return null;
    }
    if (
      parsed.rngState !== undefined &&
      (!validateFiniteNumber(parsed.rngState) || !Number.isInteger(parsed.rngState))
    ) {
      return null;
    }
    if (
      parsed.nextId !== undefined &&
      (!validateFiniteNumber(parsed.nextId, 1, 1e9) || !Number.isInteger(parsed.nextId))
    ) {
      return null;
    }
    if (
      parsed.nextTerritoryId !== undefined &&
      (!validateFiniteNumber(parsed.nextTerritoryId, 1, 32767) || !Number.isInteger(parsed.nextTerritoryId))
    ) {
      return null;
    }
    if (!validateFiniteNumber(parsed.worldSize ?? 2280, 800, 6000)) {
      return null;
    }
    if (
      parsed.genConfig?.worldSizePreset !== undefined &&
      !VALID_WORLD_SIZE_PRESETS.has(parsed.genConfig.worldSizePreset)
    ) {
      return null;
    }
    if (parsed.sandboxRules) {
      if (
        !validateFiniteNumber(parsed.sandboxRules.monthDurationSec, 0.25, 30) ||
        !validateFiniteNumber(parsed.sandboxRules.disasterIntensity, 0.1, 5) ||
        !validateFiniteNumber(parsed.sandboxRules.spawnCount, 1, 100)
      ) {
        return null;
      }
    }
    if (parsed.schedulerState !== undefined) {
      if (
        !parsed.schedulerState ||
        typeof parsed.schedulerState !== 'object' ||
        !validateFiniteNumber(parsed.schedulerState.tacticalAccumMs, 0, 10000) ||
        !validateFiniteNumber(parsed.schedulerState.monthAccumMs, 0, 120000) ||
        !validateFiniteNumber(parsed.schedulerState.stallBacklogMs ?? 0, 0, 60000)
      ) {
        return null;
      }
    }

    const heights = validateFloatArray(parsed.heights, expectedLen, -20, 40);
    const biomes = validateUint8Array(parsed.biomes, expectedLen, 0, BIOME_ENUM.gravel);
    const trees = validateUint8Array(parsed.trees, expectedLen, 0, 5);
    const crops = validateFloatArray(parsed.crops, expectedLen, 0, 5);
    const fires = validateFloatArray(parsed.fires, expectedLen, 0, 5);
    const territory = validateInt16Array(parsed.territory, expectedLen);
    const setupZone = validateUint8Array(parsed.setupZone, expectedLen, 0, 2);
    const moisture = validateFloatArray(parsed.moisture, expectedLen, 0, 2);
    const fertility = validateFloatArray(parsed.fertility, expectedLen, 0, 2);
    const ore = validateFloatArray(parsed.ore, expectedLen, 0, 5);
    const starIron =
      parsed.starIron !== undefined
        ? validateFloatArray(parsed.starIron, expectedLen, 0, 5)
        : new Float32Array(expectedLen);
    const pollution = validateFloatArray(parsed.pollution, expectedLen, 0, 5);

    if (
      !heights ||
      !biomes ||
      !trees ||
      !crops ||
      !fires ||
      !territory ||
      !setupZone ||
      !moisture ||
      !fertility ||
      !ore ||
      !starIron ||
      !pollution
    ) {
      return null;
    }

    if (!parsed.kingdoms || typeof parsed.kingdoms !== 'object' || Array.isArray(parsed.kingdoms)) return null;
    const kingdoms: WorldBoxState['kingdoms'] = {};
    for (const [kid, rawKv] of Object.entries(parsed.kingdoms as Record<string, any>)) {
      if (!rawKv || typeof rawKv !== 'object' || Object.hasOwn(Object.prototype, kid)) return null;
      const kv = deepClonePlain(rawKv);
      if (!VALID_RACES.has(kv.race)) return null;
      if (
        !validateFiniteNumber(kv.gold, 0, 1e9) ||
        !validateFiniteNumber(kv.essence, 0, 1e7) ||
        !validateFiniteNumber(kv.knowledge ?? 0, 0, 1e9)
      ) {
        return null;
      }
      if (kv.activeResearchId !== null && kv.activeResearchId !== undefined && !Object.hasOwn(TECH_REGISTRY, kv.activeResearchId)) {
        return null;
      }
      if (kv.upgrades !== undefined) {
        if (!Array.isArray(kv.upgrades) || kv.upgrades.some((t: any) => typeof t !== 'string' || !Object.hasOwn(TECH_REGISTRY, t))) {
          return null;
        }
      }
      if (kv.researchQueue !== undefined) {
        if (!Array.isArray(kv.researchQueue) || kv.researchQueue.some((t: any) => typeof t !== 'string' || !Object.hasOwn(TECH_REGISTRY, t))) {
          return null;
        }
      }
      if (kv.pausedResearch !== undefined) {
        if (!kv.pausedResearch || typeof kv.pausedResearch !== 'object' || Array.isArray(kv.pausedResearch)) return null;
        for (const [tid, prog] of Object.entries(kv.pausedResearch)) {
          if (!Object.hasOwn(TECH_REGISTRY, tid) || !validateFiniteNumber(prog, 0, 1e6)) return null;
        }
      }
      if (kv.researchProjects !== undefined) {
        if (!kv.researchProjects || typeof kv.researchProjects !== 'object' || Array.isArray(kv.researchProjects)) return null;
        for (const [tid, proj] of Object.entries(kv.researchProjects as Record<string, any>)) {
          if (
            !Object.hasOwn(TECH_REGISTRY, tid) ||
            !proj ||
            typeof proj !== 'object' ||
            !VALID_PROJECT_STATUSES.has(proj.status) ||
            !validateFiniteNumber(proj.progress, 0, 1e6) ||
            !validateFiniteNumber(proj.target, 0, 1e6)
          ) {
            return null;
          }
        }
      }
      const stock = kv.rareStock ?? {
        starIron: Number(kv.rareMaterials) || 0,
        dragonScales: 0,
        xenotechParts: 0,
        arcaneCrystals: 0,
      };
      if (
        !validateFiniteNumber(stock.starIron, 0) ||
        !validateFiniteNumber(stock.dragonScales, 0) ||
        !validateFiniteNumber(stock.xenotechParts, 0) ||
        !validateFiniteNumber(stock.arcaneCrystals, 0)
      ) {
        return null;
      }
      // Validate AI brain strictly: reject empty {} or malformed non-object brain
      if (kv.brain !== undefined) {
        if (
          !kv.brain ||
          typeof kv.brain !== 'object' ||
          typeof kv.brain.objective !== 'string' ||
          !kv.brain.forecast ||
          typeof kv.brain.forecast !== 'object'
        ) {
          return null;
        }
      }
      kingdoms[kid] = {
        ...kv,
        personality: kv.personality ?? 'Expansionist',
        specialization: kv.specialization ?? 'none',
        brain: kv.brain ?? {
          objective: 'Stabilize & Develop',
          priorityTier: 'Infrastructure',
          activePlan: 'Maintain Economy & Defenses',
          planSteps: ['Balance Food & Water', 'Support Economy'],
          planStepIndex: 0,
          planRemainingMonths: 4,
          planTargetCityId: null,
          chosenReason: 'Migrated civilization state.',
          alternativesConsidered: [],
          failedActions: {},
          forecast: {
            foodRunwayMonths: 24,
            waterRunwayMonths: 24,
            goldRunwayMonths: 24,
            housingHeadroom: 8,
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
        activeResearchId: kv.activeResearchId ?? null,
        researchProgress: validateFiniteNumber(kv.researchProgress, 0) ? kv.researchProgress : 0,
        researchTarget: validateFiniteNumber(kv.researchTarget, 0) ? kv.researchTarget : 0,
        researchQueue: Array.isArray(kv.researchQueue) ? kv.researchQueue : [],
        pausedResearch: kv.pausedResearch && typeof kv.pausedResearch === 'object' ? kv.pausedResearch : {},
        researchProjects: kv.researchProjects && typeof kv.researchProjects === 'object' ? kv.researchProjects : {},
        equippedMetalUnits: validateFiniteNumber(kv.equippedMetalUnits, 0) ? kv.equippedMetalUnits : 0,
        equippedStarIronUnits: validateFiniteNumber(kv.equippedStarIronUnits, 0) ? kv.equippedStarIronUnits : 0,
        knowledge: kv.knowledge ?? 0,
        rareStock: stock,
        rareMaterials: stock.starIron + stock.dragonScales + stock.xenotechParts + stock.arcaneCrystals,
        stability: validateFiniteNumber(kv.stability, 0, 100) ? kv.stability : 85,
        warExhaustion: validateFiniteNumber(kv.warExhaustion, 0, 100) ? kv.warExhaustion : 0,
        militaryOrder:
          kv.militaryOrder && typeof kv.militaryOrder === 'object'
            ? {
                id: typeof kv.militaryOrder.id === 'string' ? kv.militaryOrder.id : `ord-${kid}`,
                type: VALID_ORDER_TYPES.has(kv.militaryOrder.type) ? kv.militaryOrder.type : 'none',
                targetX: validateFiniteNumber(kv.militaryOrder.targetX) ? kv.militaryOrder.targetX : null,
                targetZ: validateFiniteNumber(kv.militaryOrder.targetZ) ? kv.militaryOrder.targetZ : null,
                status: VALID_ORDER_STATUSES.has(kv.militaryOrder.status) ? kv.militaryOrder.status : 'none',
                assignedUnitIds: Array.isArray(kv.militaryOrder.assignedUnitIds) ? kv.militaryOrder.assignedUnitIds : [],
                issuedMonth: validateFiniteNumber(kv.militaryOrder.issuedMonth, 0) ? kv.militaryOrder.issuedMonth : 0,
                blockedCount: validateFiniteNumber(kv.militaryOrder.blockedCount, 0) ? kv.militaryOrder.blockedCount : 0,
                statusNote: typeof kv.militaryOrder.statusNote === 'string' ? kv.militaryOrder.statusNote : undefined,
              }
            : {
                id: `ord-${kid}`,
                type: kv.rallyTargetX !== null && kv.rallyTargetX !== undefined ? 'rally' : kv.holdTargetX !== null && kv.holdTargetX !== undefined ? 'hold' : 'none',
                targetX: validateFiniteNumber(kv.rallyTargetX) ? kv.rallyTargetX : validateFiniteNumber(kv.holdTargetX) ? kv.holdTargetX : null,
                targetZ: validateFiniteNumber(kv.rallyTargetZ) ? kv.rallyTargetZ : validateFiniteNumber(kv.holdTargetZ) ? kv.holdTargetZ : null,
                status: kv.rallyTargetX !== null || kv.holdTargetX !== null ? 'moving' : 'none',
                assignedUnitIds: [],
                issuedMonth: 0,
                blockedCount: 0,
              },
        rallyTargetX: validateFiniteNumber(kv.rallyTargetX) ? kv.rallyTargetX : null,
        rallyTargetZ: validateFiniteNumber(kv.rallyTargetZ) ? kv.rallyTargetZ : null,
        holdTargetX: validateFiniteNumber(kv.holdTargetX) ? kv.holdTargetX : null,
        holdTargetZ: validateFiniteNumber(kv.holdTargetZ) ? kv.holdTargetZ : null,
        memories: Array.isArray(kv.memories) ? kv.memories : [],
        divineAttitude: kv.divineAttitude ?? {trust: 60, fear: 10, gratitude: 55, ecologicalCare: 50},
        totalLosses: validateFiniteNumber(kv.totalLosses, 0) ? kv.totalLosses : 0,
        historyPop: Array.isArray(kv.historyPop) ? kv.historyPop : [],
        historyGold: Array.isArray(kv.historyGold) ? kv.historyGold : [],
        econBreakdown: {
          taxIncome: validateFiniteNumber(kv.econBreakdown?.taxIncome) ? kv.econBreakdown.taxIncome : 0,
          mineIncome: validateFiniteNumber(kv.econBreakdown?.mineIncome) ? kv.econBreakdown.mineIncome : 0,
          marketIncome: validateFiniteNumber(kv.econBreakdown?.marketIncome) ? kv.econBreakdown.marketIncome : 0,
          tradeIncome: validateFiniteNumber(kv.econBreakdown?.tradeIncome) ? kv.econBreakdown.tradeIncome : 0,
          armyUpkeep: validateFiniteNumber(kv.econBreakdown?.armyUpkeep) ? kv.econBreakdown.armyUpkeep : 0,
          buildingUpkeep: validateFiniteNumber(kv.econBreakdown?.buildingUpkeep) ? kv.econBreakdown.buildingUpkeep : 0,
          researchUpkeep: validateFiniteNumber(kv.econBreakdown?.researchUpkeep) ? kv.econBreakdown.researchUpkeep : 0,
        },
        discoveredNodes: Array.isArray(kv.discoveredNodes) ? kv.discoveredNodes : [],
        researchDiscountTechs: kv.researchDiscountTechs ?? {},
        netGoldRate: validateFiniteNumber(kv.netGoldRate) ? kv.netGoldRate : 0,
        netEssenceRate: validateFiniteNumber(kv.netEssenceRate) ? kv.netEssenceRate : 0,
      };
      if (!kingdoms[kid].brain.failedActions) kingdoms[kid].brain.failedActions = {};
    }

    if (!parsed.cities || typeof parsed.cities !== 'object' || Array.isArray(parsed.cities)) return null;
    const cities: WorldBoxState['cities'] = {};
    for (const [cid, rawC] of Object.entries(parsed.cities as Record<string, any>)) {
      if (!rawC || typeof rawC !== 'object' || Object.hasOwn(Object.prototype, cid)) return null;
      const c = deepClonePlain(rawC);
      if (!Object.hasOwn(kingdoms, c.kingdomId)) return null;
      if (!validateFiniteNumber(c.x) || !validateFiniteNumber(c.z)) return null;
      if (!validateFiniteNumber(c.food, 0, 1e8) || !validateFiniteNumber(c.water ?? 100, 0, 1e8)) {
        return null;
      }
      const siege = c.siege;
      cities[cid] = {
        ...c,
        siege: siege && typeof siege.attackerId === 'string' && Object.hasOwn(kingdoms, siege.attackerId) &&
          kingdoms[c.kingdomId].relations[siege.attackerId] === 'war' && validateFiniteNumber(siege.progress, 0, 99) &&
          Number.isSafeInteger(siege.attackers) && validateFiniteNumber(siege.attackers, 0) &&
          Number.isSafeInteger(siege.defenders) && validateFiniteNumber(siege.defenders, 0) && typeof siege.blockaded === 'boolean' ?
          {attackerId: siege.attackerId, progress: siege.progress, attackers: siege.attackers, defenders: siege.defenders,
            blockaded: siege.blockaded && siege.attackers >= 2} : undefined,
        foundedAtMonth: Number.isInteger(c.foundedAtMonth) && c.foundedAtMonth >= 1 &&
          c.foundedAtMonth <= (parsed.year - 1) * 12 + parsed.month ? c.foundedAtMonth : undefined,
        ore: validateFiniteNumber(c.ore, 0) ? c.ore : 0,
        metal: validateFiniteNumber(c.metal, 0) ? c.metal : 5,
        water: validateFiniteNumber(c.water, 0) ? c.water : 100,
        waterIncome: validateFiniteNumber(c.waterIncome, 0) ? c.waterIncome : 0,
        waterExpense: validateFiniteNumber(c.waterExpense, 0) ? c.waterExpense : 0,
        knowledge: validateFiniteNumber(c.knowledge, 0) ? c.knowledge : 0,
        childrenCount: validateFiniteNumber(c.childrenCount, 0) ? c.childrenCount : 0,
        health: validateFiniteNumber(c.health, 0, 100) ? c.health : 90,
        unrest: validateFiniteNumber(c.unrest, 0, 100) ? c.unrest : 0,
        foodIncome: validateFiniteNumber(c.foodIncome, 0) ? c.foodIncome : 0,
        foodExpense: validateFiniteNumber(c.foodExpense, 0) ? c.foodExpense : 0,
        housingCap: validateFiniteNumber(c.housingCap, 0) ? c.housingCap : 22,
      };
    }

    if (!Array.isArray(parsed.units)) return null;
    const seenUnitIds = new Set<string>();
    const units: WorldBoxState['units'] = [];
    for (const rawU of parsed.units) {
      if (!rawU || typeof rawU !== 'object' || typeof rawU.id !== 'string' || seenUnitIds.has(rawU.id)) {
        return null;
      }
      seenUnitIds.add(rawU.id);
      if (!VALID_CREATURE_KINDS.has(rawU.kind) || !VALID_UNIT_ROLES.has(rawU.role)) {
        return null;
      }
      if (
        !validateFiniteNumber(rawU.x) ||
        !validateFiniteNumber(rawU.y) ||
        !validateFiniteNumber(rawU.z) ||
        !validateFiniteNumber(rawU.hp, 0.0001) ||
        !validateFiniteNumber(rawU.maxHp, 1)
      ) {
        return null;
      }
      if (rawU.kingdomId !== null && rawU.kingdomId !== undefined && !Object.hasOwn(kingdoms, rawU.kingdomId)) {
        return null;
      }
      if (rawU.cityId !== null && rawU.cityId !== undefined && !Object.hasOwn(cities, rawU.cityId)) {
        return null;
      }
      const u = deepClonePlain(rawU);
      units.push({
        ...u,
        armor: validateFiniteNumber(u.armor, 0) ? u.armor : 2,
        gearTier: u.gearTier === 1 || u.gearTier === 2 ? u.gearTier : 0,
        supply: validateFiniteNumber(u.supply, 0, 100) ? u.supply : 100,
        intelligence: validateFiniteNumber(u.intelligence, 0) ? u.intelligence : 1.0,
        hunger: validateFiniteNumber(u.hunger, 0) ? u.hunger : 0,
        lifeEvents: Array.isArray(u.lifeEvents) ? u.lifeEvents : [],
        attackRange: validateFiniteNumber(u.attackRange, 0.5) ? u.attackRange : u.role === 'archer' ? 11.5 : 2.6,
        maxAge: validateFiniteNumber(u.maxAge, 1) ? u.maxAge : 85,
        targetUnitId: u.targetUnitId ?? null,
        workplaceId: typeof u.workplaceId === 'string' ? u.workplaceId : undefined,
        waypoints: Array.isArray(u.waypoints) ? u.waypoints : [],
        repathCooldown: validateFiniteNumber(u.repathCooldown, 0) ? u.repathCooldown : 0,
        steerBias: typeof u.steerBias === 'number' ? u.steerBias : 1,
        stuckTicks: validateFiniteNumber(u.stuckTicks, 0) ? u.stuckTicks : 0,
        lastProgressDist: validateFiniteNumber(u.lastProgressDist, 0) ? u.lastProgressDist : 0,
        attackCooldown: validateFiniteNumber(u.attackCooldown, 0) ? u.attackCooldown : 0,
        windupTimer: validateFiniteNumber(u.windupTimer, 0) ? u.windupTimer : 0,
        pendingTargetId: u.pendingTargetId ?? null,
        actionTimer: validateFiniteNumber(u.actionTimer, 0) ? u.actionTimer : 0,
        hitFlashTimer: validateFiniteNumber(u.hitFlashTimer, 0) ? u.hitFlashTimer : 0,
        blockTimer: validateFiniteNumber(u.blockTimer, 0) ? u.blockTimer : 0,
        retreating: Boolean(u.retreating),
        retreatTimer: validateFiniteNumber(u.retreatTimer, 0) ? u.retreatTimer : 0,
        orderReached: Boolean(u.orderReached),
        formationSlotX: validateFiniteNumber(u.formationSlotX) ? u.formationSlotX : null,
        formationSlotZ: validateFiniteNumber(u.formationSlotZ) ? u.formationSlotZ : null,
        behaviorState: VALID_BEHAVIOR_STATES.has(u.behaviorState) ? u.behaviorState : 'idle',
      });
    }

    for (const k of Object.values(kingdoms)) {
      const order = k.militaryOrder;
      if (!order) continue;
      const limit = (parsed.worldSize ?? 2280) * 0.49;
      const isFlag = order.type === 'rally' || order.type === 'hold';
      const stale = (order.type === 'retreat' && k.stance !== 'recover') ||
        (order.type === 'defend_city' && k.stance !== 'defend') ||
        (isFlag && (!validateFiniteNumber(order.targetX, -limit, limit) ||
                    !validateFiniteNumber(order.targetZ, -limit, limit)));
      if (stale) {
        k.militaryOrder = {
          ...order, type: 'none', targetX: null, targetZ: null, status: 'cancelled',
          assignedUnitIds: [], blockedCount: 0, statusNote: 'Obsolete order cleared on load',
        };
        for (const unit of units) {
          if (unit.kingdomId !== k.id) continue;
          unit.formationSlotX = null;
          unit.formationSlotZ = null;
          unit.orderReached = false;
          if (!unit.targetUnitId) {
            unit.waypoints = [];
            unit.targetX = unit.x;
            unit.targetZ = unit.z;
          }
          if (order.type === 'retreat' && unit.hp >= unit.maxHp * 0.28) {
            unit.retreating = false;
            unit.retreatTimer = 0;
            if (unit.behaviorState === 'retreating') unit.behaviorState = 'idle';
          }
        }
      }
      k.rallyTargetX = !stale && order.type === 'rally' ? order.targetX : null;
      k.rallyTargetZ = !stale && order.type === 'rally' ? order.targetZ : null;
      k.holdTargetX = !stale && order.type === 'hold' ? order.targetX : null;
      k.holdTargetZ = !stale && order.type === 'hold' ? order.targetZ : null;
    }

    if (!Array.isArray(parsed.buildings)) return null;
    const seenBldIds = new Set<string>();
    const buildings: WorldBoxState['buildings'] = [];
    for (const rawB of parsed.buildings) {
      if (!rawB || typeof rawB !== 'object' || typeof rawB.id !== 'string' || seenBldIds.has(rawB.id)) {
        return null;
      }
      seenBldIds.add(rawB.id);
      if (!rawB.kingdomId || !kingdoms[rawB.kingdomId] || !rawB.cityId || !cities[rawB.cityId]) {
        return null;
      }
      if (!validateFiniteNumber(rawB.x) || !validateFiniteNumber(rawB.z) || !validateFiniteNumber(rawB.hp, 0)) {
        return null;
      }
      buildings.push(deepClonePlain(rawB));
    }

    return {
      ...deepClonePlain(parsed),
      ...(parsed.mapLandmarks === undefined ? {} : {mapLandmarks: readMapLandmarks(parsed.mapLandmarks, parsed.worldSize ?? 2280)}),
      ...(parsed.supplyRoutes === undefined ? {} : {supplyRoutes: readSupplyRoutes(parsed.supplyRoutes, parsed.worldSize ?? 2280)}),
      mode: parsed.mode ?? 'sandbox',
      victoryCondition: parsed.victoryCondition ?? 'conquest',
      matchPhase: parsed.matchPhase ?? 'active',
      season: parsed.season ?? 'Spring',
      simTimeSec: validateFiniteNumber(parsed.simTimeSec, 0) ? parsed.simTimeSec : 0,
      simTimeMs: validateFiniteNumber(parsed.simTimeMs, 0) ? parsed.simTimeMs : Math.round((parsed.simTimeSec ?? 0) * 1000),
      tacticalTickCount: validateFiniteNumber(parsed.tacticalTickCount, 0) ? parsed.tacticalTickCount : 0,
      schedulerState: parsed.schedulerState
        ? {
            tacticalAccumMs: parsed.schedulerState.tacticalAccumMs,
            monthAccumMs: parsed.schedulerState.monthAccumMs,
            stallBacklogMs: parsed.schedulerState.stallBacklogMs ?? 0,
          }
        : {tacticalAccumMs: 0, monthAccumMs: 0, stallBacklogMs: 0},
      botPlannedRace: parsed.botPlannedRace ?? 'orc',
      sandboxRules: {
        unlimitedResources: parsed.sandboxRules?.unlimitedResources ?? parsed.mode === 'sandbox',
        freeCivCheats: Boolean(parsed.sandboxRules?.freeCivCheats),
        spawnCount: parsed.sandboxRules?.spawnCount ?? 1,
        monthDurationSec: parsed.sandboxRules?.monthDurationSec ?? 5.0,
        disasterIntensity: parsed.sandboxRules?.disasterIntensity ?? 1.0,
      },
      worldSize: validateFiniteNumber(parsed.worldSize, 800, 6000) ? parsed.worldSize : 2280,
      campaign: parsed.mode === 'versus_bot' ? readCampaignState(parsed.campaign) : undefined,
      conquestLoadout: ['balanced', 'agrarian', 'mining', 'commerce'].includes(parsed.conquestLoadout?.economy) &&
        ['standard', 'weapons', 'defense'].includes(parsed.conquestLoadout?.muster)
        ? {economy: parsed.conquestLoadout.economy, muster: parsed.conquestLoadout.muster}
        : undefined,
      genConfig: {
        worldSizePreset: parsed.genConfig?.worldSizePreset ?? 'Standard',
        landCoverage: parsed.genConfig?.landCoverage ?? 1,
        mountainCoverage: parsed.genConfig?.mountainCoverage ?? 1,
        riverFrequency: parsed.genConfig?.riverFrequency ?? 1,
        forestCoverage: parsed.genConfig?.forestCoverage ?? 1,
        fertilityScale: parsed.genConfig?.fertilityScale ?? 1,
        resourceAbundance: parsed.genConfig?.resourceAbundance ?? 1,
      },
      kingdoms,
      cities,
      units,
      buildings,
      ships: Array.isArray(parsed.ships) ? deepClonePlain(parsed.ships).flatMap((ship: WorldBoxState['ships'][number]) => {
        if (!ship || !Object.hasOwn(kingdoms, ship.kingdomId) ||
            !validateFiniteNumber(ship.x) || !validateFiniteNumber(ship.z)) return [];
        if (ship.mission === undefined) return [ship];
        const mission = readNavalMission(ship.mission, parsed.worldSize ?? 2280);
        return mission && Number.isSafeInteger(ship.passengers) && ship.passengers >= 1 && ship.passengers <= 6
          ? [{...ship, mission}] : [];
      }) : [],
      discoveries: Array.isArray(parsed.discoveries) ? deepClonePlain(parsed.discoveries) : [],
      market: {
        demandMult: Object.fromEntries(Object.keys(RESOURCE_BASE_PRICES).map((resource) => {
          const demand = parsed.market?.demandMult?.[resource];
          return [resource, validateFiniteNumber(demand, 0.55, 1.85) ? demand : 1];
        })) as WorldBoxState['market']['demandMult'],
        history: Array.isArray(parsed.market?.history) ? deepClonePlain(parsed.market.history) : [],
      },
      battleReports: Array.isArray(parsed.battleReports) ? deepClonePlain(parsed.battleReports) : [],
      events: Array.isArray(parsed.events) ? deepClonePlain(parsed.events) : [],
      botAi: deepClonePlain(parsed.botAi),
      powerCooldowns: deepClonePlain(parsed.powerCooldowns ?? {}),
      botPowerCooldowns: deepClonePlain(parsed.botPowerCooldowns ?? {}),
      projectiles: Array.isArray(parsed.projectiles) ? deepClonePlain(parsed.projectiles) : [],
      weatherZones: Array.isArray(parsed.weatherZones) ? deepClonePlain(parsed.weatherZones) : [],
      tornadoes: Array.isArray(parsed.tornadoes) ? deepClonePlain(parsed.tornadoes) : [],
      floods: readFloods(parsed.floods),
      meteors: Array.isArray(parsed.meteors) ? deepClonePlain(parsed.meteors) : [],
      explosions: Array.isArray(parsed.explosions) ? deepClonePlain(parsed.explosions) : [],
      lightnings: Array.isArray(parsed.lightnings) ? deepClonePlain(parsed.lightnings) : [],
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
    } as WorldBoxState;
  } catch {
    return null;
  }
}

export function serializeWorldState(state: WorldBoxState): any {
  const clonedMeta = deepClonePlain({
    ...state,
    heights: undefined,
    biomes: undefined,
    trees: undefined,
    crops: undefined,
    fires: undefined,
    territory: undefined,
    setupZone: undefined,
    moisture: undefined,
    fertility: undefined,
    ore: undefined,
    starIron: undefined,
    pollution: undefined,
  });
  return {
    ...clonedMeta,
    heights: Array.from(state.heights),
    biomes: Array.from(state.biomes),
    trees: Array.from(state.trees),
    crops: Array.from(state.crops),
    fires: Array.from(state.fires),
    territory: Array.from(state.territory),
    setupZone: Array.from(state.setupZone),
    moisture: Array.from(state.moisture),
    fertility: Array.from(state.fertility),
    ore: Array.from(state.ore),
    starIron: Array.from(state.starIron),
    pollution: Array.from(state.pollution),
  };
}

function openSavesDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, {keyPath: 'slotId'});
        }
      };
      let blocked = false;
      req.onblocked = () => {
        blocked = true;
        resolve(null);
      };
      req.onsuccess = () => {
        if (blocked) req.result.close();
        else resolve(req.result);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function loadSavedBranchSlots(): SavedBranchSlot[] {
  try {
    const raw = localStorage.getItem(WORLDBOX_SAVE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function loadSavedBranchSlotsAsync(): Promise<SavedBranchSlot[]> {
  const db = await openSavesDb();
  if (!db) return loadSavedBranchSlots();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as SavedBranchSlot[]) : [];
        db.close();
        const byId = new Map(rows.filter((slot) => slot.slotId !== CAMPAIGN_SAVE_KEY).map((slot) => [slot.slotId, slot]));
        for (const slot of loadSavedBranchSlots()) {
          const stored = byId.get(slot.slotId);
          if (!stored || (slot.savedAtMs ?? 0) >= (stored.savedAtMs ?? 0)) byId.set(slot.slotId, slot);
        }
        resolve([...byId.values()].sort((a, b) => (b.savedAtMs ?? 0) - (a.savedAtMs ?? 0)));
      };
      req.onerror = () => {
        db.close();
        resolve(loadSavedBranchSlots());
      };
    } catch {
      db.close();
      resolve(loadSavedBranchSlots());
    }
  });
}

/**
 * Honest asynchronous save: verifies roundtrip integrity FIRST, writes transactionally to IndexedDB
 * and/or localStorage, and returns `{ok: false}` if NEITHER storage backend confirms durability!
 */
export async function saveWorldBoxSnapshotAsync(
  state: WorldBoxState,
  branchLabel = 'Prime Timeline',
  campaignCheckpoint = false,
): Promise<{ok: boolean; message: string}> {
  try {
    const serialized = serializeWorldState(state);
    const validated = hydrateSavedWorld(serialized);
    if (!validated || (campaignCheckpoint && !validated.campaign)) {
      return {ok: false, message: 'Save integrity validation failed; existing saves untouched.'};
    }
    const slotId = campaignCheckpoint ? CAMPAIGN_SAVE_KEY : `${state.seed}-${branchLabel}`;
    const entry: SavedBranchSlot = {
      slotId,
      name: state.name,
      branchLabel,
      savedAtMs: Date.now(),
      savedAt: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
      year: state.year,
      mode: state.mode,
      population: state.units.filter((u) => u.kingdomId !== null).length,
      data: serialized,
    };

    let idbOk = false;
    const db = await openSavesDb();
    if (db) {
      idbOk = await new Promise<boolean>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(entry);
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => {
            db.close();
            resolve(false);
          };
          tx.onabort = () => {
            db.close();
            resolve(false);
          };
        } catch {
          db.close();
          resolve(false);
        }
      });
    }

    let lsOk = false;
    try {
      if (campaignCheckpoint) localStorage.setItem(CAMPAIGN_SAVE_KEY, JSON.stringify(entry));
      else {
        const slots = loadSavedBranchSlots();
        const idx = slots.findIndex((s) => s.slotId === slotId);
        if (idx >= 0) slots.splice(idx, 1);
        slots.unshift(entry);
        localStorage.setItem(WORLDBOX_SAVE_KEY, JSON.stringify(slots.slice(0, 4)));
      }
      lsOk = true;
    } catch {
      lsOk = false;
    }

    if (!idbOk && !lsOk) {
      return {
        ok: false,
        message: 'Save failed: browser storage (IndexedDB & localStorage) is unavailable or full.',
      };
    }
    return {
      ok: true,
      message: `Saved "${entry.name} — ${branchLabel}" (Year ${entry.year})${idbOk ? ' [Durable IDB]' : ' [Local]'}`,
    };
  } catch {
    return {ok: false, message: 'Unable to serialize or store world snapshot.'};
  }
}

export async function loadCampaignCheckpoint(): Promise<WorldBoxState | null> {
  let local: SavedBranchSlot | undefined;
  try {
    const raw = localStorage.getItem(CAMPAIGN_SAVE_KEY);
    if (raw) local = JSON.parse(raw);
  } catch { /* IndexedDB may still have the checkpoint. */ }
  const db = await openSavesDb();
  const stored = db ? await new Promise<SavedBranchSlot | undefined>((resolve) => {
    try {
      const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(CAMPAIGN_SAVE_KEY);
      request.onsuccess = () => { db.close(); resolve(request.result); };
      request.onerror = () => { db.close(); resolve(undefined); };
    } catch {
      db.close();
      resolve(undefined);
    }
  }) : undefined;
  const candidates = [stored, local].filter((slot): slot is SavedBranchSlot => Boolean(slot))
    .sort((a, b) => (b.savedAtMs ?? 0) - (a.savedAtMs ?? 0));
  for (const slot of candidates) {
    const world = hydrateSavedWorld(slot.data);
    if (world?.campaign) return world;
  }
  return null;
}

/**
 * Synchronous save helper: verifies roundtrip + checks actual `localStorage.setItem` durability!
 * Never reports success if storage write fails.
 */
export function saveWorldBoxSnapshot(
  state: WorldBoxState,
  branchLabel = 'Prime Timeline',
): {ok: boolean; message: string} {
  try {
    const serialized = serializeWorldState(state);
    if (!hydrateSavedWorld(serialized)) {
      return {ok: false, message: 'Save integrity check failed; existing saves untouched.'};
    }
    const slotId = `${state.seed}-${branchLabel}`;
    const entry: SavedBranchSlot = {
      slotId,
      name: state.name,
      branchLabel,
      savedAtMs: Date.now(),
      savedAt: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
      year: state.year,
      mode: state.mode,
      population: state.units.filter((u) => u.kingdomId !== null).length,
      data: serialized,
    };

    const slots = loadSavedBranchSlots();
    const idx = slots.findIndex((s) => s.slotId === slotId);
    if (idx >= 0) slots.splice(idx, 1);
    slots.unshift(entry);
    localStorage.setItem(WORLDBOX_SAVE_KEY, JSON.stringify(slots.slice(0, 4)));

    // Also mirror asynchronously to IndexedDB when available
    openSavesDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(entry);
        tx.oncomplete = () => db.close();
      } catch {
        db.close();
      }
    });

    return {ok: true, message: `Saved "${state.name} — ${branchLabel}" (Year ${state.year})`};
  } catch {
    return {
      ok: false,
      message: 'Save failed: storage quota exceeded or browser storage unavailable.',
    };
  }
}

export function loadWorldBoxSnapshot(): WorldBoxState | null {
  const slots = loadSavedBranchSlots();
  if (slots.length === 0) return null;
  return hydrateSavedWorld(slots[0].data);
}

export async function loadLatestWorldBoxSnapshot(): Promise<WorldBoxState | null> {
  const slots = await loadSavedBranchSlotsAsync();
  for (const slot of slots) {
    const world = hydrateSavedWorld(slot.data);
    if (world) return world;
  }
  return null;
}
