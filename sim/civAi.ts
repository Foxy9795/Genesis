import {indexBuildingFootprints} from './buildingFootprints';
import {assignWorkRoute, canReachWorkPoint, reserveFarmVacancy, isWorkableFarm, planCityWork} from './workplaces';
import type {
  BuildingKind,
  City,
  CivBrainState,
  CivCandidateOption,
  CivForecast,
  DiplomaticRelation,
  Kingdom,
  PowerId,
  TechId,
  TradableResource,
  Unit,
  WorldBoxState,
} from '../types';
import {BUILDING_SPECS, POWER_SPECS, TECH_REGISTRY} from './definitions';
import {findThreatenedCity, hasSuppliedArmy, isSiegeTroop, selectAssaultTarget} from './campaign';
import {isLandConnected, isSegmentWalkable} from './pathfinding';
import {addSupplyRoute, planSupplyPath, reserveTarget, routeCapacity, supplyPathDistance} from './supplyRoutes';
import {BIOME_ENUM, canGrowCrops, GRID_SIZE, sampleWorldHeight, WORLD_SIZE, worldToGrid} from './worldBoxGen';

export interface CivActionBridge {
  buildAt: (state: WorldBoxState, k: Kingdom, city: City, kind: BuildingKind, wx: number, wz: number) => boolean;
  foundColonyAt: (state: WorldBoxState, k: Kingdom, wx: number, wz: number) => boolean;
  recruitSquad: (state: WorldBoxState, kId: string, cityId?: string) => boolean;
  tradeResource: (
    state: WorldBoxState,
    kId: string,
    cityId: string,
    res: TradableResource,
    action: 'buy' | 'sell',
    amount: number,
  ) => boolean;
  startResearch: (state: WorldBoxState, kId: string, techId: TechId) => boolean;
  canStartResearch: (state: WorldBoxState, kId: string, techId: TechId) => boolean;
  setDiplomacy: (state: WorldBoxState, kA: string, kB: string, rel: DiplomaticRelation) => void;
  setStance: (state: WorldBoxState, kId: string, stance: Kingdom['stance'], defenseCityId?: string) => void;
  orderAttack?: (state: WorldBoxState, k: Kingdom, city: City) => boolean;
  castPower?: (state: WorldBoxState, pid: PowerId, wx: number, wz: number, rad: number, actor: 'player' | 'bot') => boolean;
}

function countOreAroundCity(state: WorldBoxState, city: City, radiusTiles = 10): number {
  let sum = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles; dz += 2) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx += 2) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      sum += state.ore[idx] + state.starIron[idx];
    }
  }
  return sum;
}

function measureLocalFertility(state: WorldBoxState, city: City, radiusTiles = 5): number {
  let fert = 0;
  let n = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles; dz += 2) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx += 2) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      if (state.heights[idx] > 0.15 && state.heights[idx] < 3.6 && canGrowCrops(state, idx)) {
        fert += state.fertility[idx];
        n++;
      }
    }
  }
  return n > 0 ? fert / n : 0;
}

function countNearbyWaterAndTrees(
  state: WorldBoxState,
  city: City,
  radiusTiles = 8,
): {waterTiles: number; treeTiles: number} {
  let waterTiles = 0;
  let treeTiles = 0;
  for (let dz = -radiusTiles; dz <= radiusTiles; dz += 2) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx += 2) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      if (state.heights[idx] <= 0.0) waterTiles++;
      if (state.trees[idx] > 0) treeTiles++;
    }
  }
  return {waterTiles, treeTiles};
}

export function harvestNaturalForageAndFish(
  state: WorldBoxState,
  city: City,
  workers: number,
): {foodGain: number; woodGain: number; didAct: boolean} {
  if (workers <= 0) return {foodGain: 0, woodGain: 0, didAct: false};
  let treesHarvested = 0;
  let waterTiles = 0;
  const maxHarvest = Math.min(3, Math.max(1, Math.floor(workers / 2)));

  for (let dz = -7; dz <= 7; dz++) {
    for (let dx = -7; dx <= 7; dx++) {
      const nx = city.gx + dx;
      const nz = city.gz + dz;
      if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;
      const idx = nz * GRID_SIZE + nx;
      if (state.heights[idx] <= 0.0) {
        waterTiles++;
      } else if (state.trees[idx] > 0 && treesHarvested < maxHarvest) {
        state.trees[idx] = 0;
        if (state.biomes[idx] === BIOME_ENUM.forest) state.biomes[idx] = BIOME_ENUM.plains;
        treesHarvested++;
      }
    }
  }

  const fishYield = waterTiles >= 4 ? Math.min(4.8, (waterTiles / 16) * workers * 0.95) : 0;
  const forageYield = treesHarvested * 4.4;
  const foodGain = Number((fishYield + forageYield).toFixed(2));
  const woodGain = treesHarvested * 6;
  if (foodGain > 0.2) {
    city.food += foodGain;
    city.wood += woodGain;
    return {foodGain, woodGain, didAct: true};
  }
  return {foodGain: 0, woodGain: 0, didAct: false};
}

function findFertileColonySite(state: WorldBoxState, origin: City, rng: () => number): {x: number; z: number} | null {
  const ws = state.worldSize || WORLD_SIZE;
  let best: {x: number; z: number; score: number} | null = null;
  for (let a = 0; a < 48; a++) {
    const ang = rng() * Math.PI * 2;
    const dist = 95 + rng() * 240;
    const wx = origin.x + Math.cos(ang) * dist;
    const wz = origin.z + Math.sin(ang) * dist;
    if (Math.abs(wx) > ws * 0.42 || Math.abs(wz) > ws * 0.42) continue;
    const {gx, gz} = worldToGrid(wx, wz, ws);
    const idx = gz * GRID_SIZE + gx;
    const h = state.heights[idx];
    if (h < 0.25 || h > 2.6 || state.territory[idx] !== 0) continue;
    const tooClose = Object.values(state.cities).some((c) => Math.hypot(c.x - wx, c.z - wz) < 85);
    if (tooClose) continue;
    const fert = state.fertility[idx];
    if (fert < 0.52) continue;
    if (!isLandConnected(state, origin.x, origin.z, wx, wz)) continue;
    const sc = fert * 100 - dist * 0.12;
    if (!best || sc > best.score) best = {x: wx, z: wz, score: sc};
  }
  return best ? {x: best.x, z: best.z} : null;
}

function findBuildingSpot(
  state: WorldBoxState,
  city: City,
  mode: 'fertile' | 'high' | 'ore' | 'farm',
  rng: () => number,
): {x: number; z: number} | null {
  const ws = state.worldSize || WORLD_SIZE;
  let best: {x: number; z: number; score: number} | null = null;
  for (let a = 0; a < 36; a++) {
    const ang = rng() * Math.PI * 2;
    const dist = (mode === 'ore' ? 6 : 4) + rng() * (mode === 'ore' ? 44 : 22);
    const bx = city.x + Math.cos(ang) * dist;
    const bz = city.z + Math.sin(ang) * dist;
    if (Math.abs(bx) > ws * 0.43 || Math.abs(bz) > ws * 0.43) continue;
    const h = sampleWorldHeight(state, bx, bz);
    if (h < 0.2 || h > 4.6) continue;
    if (state.buildings.some((b) => Math.hypot(b.x - bx, b.z - bz) < 2.8)) continue;
    const {gx, gz} = worldToGrid(bx, bz, ws);
    let oreNearby = 0;
    if (mode === 'ore') {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
            const idx = nz * GRID_SIZE + nx;
            oreNearby += state.ore[idx] + state.starIron[idx];
          }
        }
      }
      if (oreNearby < 0.08) continue;
    }
    const tile = gz * GRID_SIZE + gx;
    const fert = state.fertility[tile];
    if (mode === 'farm' && (fert < 0.28 || !canGrowCrops(state, tile))) continue;
    const sc = mode === 'ore' ? oreNearby * 30 + h * 2 : mode === 'high' ? h * 4 : fert * 12 - Math.abs(h - 1.2);
    if (!best || sc > best.score) best = {x: bx, z: bz, score: sc};
  }
  return best ? {x: best.x, z: best.z} : null;
}

function resourceRunway(stock: number, net: number): number {
  if (stock <= 0.5) return 0;
  return net >= -0.05 ? 99 : Math.min(99, Math.floor(stock / -net));
}

function mostUrgentCity(cities: City[], resource: 'food' | 'water'): City | undefined {
  const rate = resource === 'food'
    ? (city: City) => city.foodIncome - city.foodExpense
    : (city: City) => city.waterIncome - city.waterExpense;
  let target: City | undefined;
  let bestRunway = Infinity;
  for (const city of cities) {
    const runway = resourceRunway(city[resource], rate(city));
    if (runway < bestRunway || (runway === bestRunway && city[resource] < (target?.[resource] ?? Infinity))) {
      target = city;
      bestRunway = runway;
    }
  }
  return target;
}

export function computeKingdomForecast(
  state: WorldBoxState,
  k: Kingdom,
  cities: City[],
  units: Unit[],
  threatened: City | null | undefined = findThreatenedCity(state, k, cities),
): CivForecast {
  const foodCity = mostUrgentCity(cities, 'food');
  const waterCity = mostUrgentCity(cities, 'water');
  const foodRunwayMonths = foodCity ? resourceRunway(foodCity.food, foodCity.foodIncome - foodCity.foodExpense) : 0;
  const waterRunwayMonths = waterCity ? resourceRunway(waterCity.water, waterCity.waterIncome - waterCity.waterExpense) : 0;
  const farmCount = state.buildings.filter((b) => b.cityId === foodCity?.id && b.hp > 0 &&
    b.kind === 'farm' && canGrowCrops(state, b.gz * GRID_SIZE + b.gx)).length;
  const farmerCount = units.filter((u) => u.cityId === foodCity?.id && u.role === 'farmer').length;
  const localFert = foodCity ? measureLocalFertility(state, foodCity, 5) : 0.4;
  const oreRemaining = cities.reduce((s, c) => s + countOreAroundCity(state, c, 9), 0);
  const goldRunwayMonths =
    k.gold <= 0.5 && k.netGoldRate <= 0 ? 0 : k.netGoldRate >= -0.05 ? 99 : Math.max(0, Math.round(k.gold / Math.abs(k.netGoldRate)));
  const housingHeadroom = cities.reduce((sum, city) => sum + city.housingCap - city.population, 0);

  let diagnosedCause: CivForecast['diagnosedCause'] = 'healthy';
  if (threatened) diagnosedCause = 'military_threat';
  else if (waterRunwayMonths < 10 || (waterCity && waterCity.water <= 6)) diagnosedCause = 'water_scarcity';
  else if (foodRunwayMonths < 12 || (foodCity && foodCity.food <= 2)) {
    if (farmCount > 0 && farmerCount < farmCount * 2) diagnosedCause = 'no_farmers';
    else if (localFert < 0.35) diagnosedCause = 'poor_fertility';
    else diagnosedCause = 'insufficient_farmland';
  } else if (goldRunwayMonths < 8 && k.econBreakdown.armyUpkeep > k.econBreakdown.taxIncome) {
    diagnosedCause = 'overrecruitment';
  } else if (housingHeadroom <= 1) {
    diagnosedCause = 'housing_cap';
  } else if (oreRemaining < 0.4 && k.gold < 90) {
    diagnosedCause = 'mineral_depletion';
  }

  return {
    foodRunwayMonths,
    waterRunwayMonths,
    goldRunwayMonths,
    housingHeadroom,
    oreRemaining: Number(oreRemaining.toFixed(2)),
    diagnosedCause,
  };
}

interface PlanStageCheck {
  label: string;
  satisfied: () => boolean;
}

interface PlanTemplate {
  name: string;
  tier: CivBrainState['priorityTier'];
  stages: PlanStageCheck[];
  goalMetric: () => number;
}

interface FeasibleCandidate extends CivCandidateOption {
  feasible: boolean;
  planName: string;
  targetCityId?: string;
  execute: () => boolean;
}

/**
 * Computes current condition-gated stage index (never advances merely because an action ran!).
 */
function evaluatePlanStageIndex(tpl: PlanTemplate): number {
  let idx = 0;
  for (let i = 0; i < tpl.stages.length; i++) {
    if (tpl.stages[i].satisfied()) {
      idx = Math.min(tpl.stages.length - 1, i + 1);
    } else {
      break;
    }
  }
  return idx;
}

/**
 * Independent Multi-Stage Civilization AI Controller:
 * - Maintains persistent condition-gated multi-stage plans (`planSteps`, `planStepIndex`, `planRemainingMonths`).
 * - Evaluates bounded financial & labor lookahead before spending Gold/Workers on expansion or military.
 * - Dynamically prioritizes Farmers & Water security from nonessential workers (miners, scholars, surplus soldiers)
 *   before deficits spiral into population collapse.
 */
export function stepCivilizationController(
  state: WorldBoxState,
  k: Kingdom,
  rng: () => number,
  actions: CivActionBridge,
): boolean {
  const cities = Object.values(state.cities).filter((c) => c.kingdomId === k.id);
  if (cities.length === 0) return false;

  const currentAbsMonth = (state.year - 1) * 12 + state.month;
  const neediestFoodCity = mostUrgentCity(cities, 'food')!;
  const neediestWaterCity = mostUrgentCity(cities, 'water')!;
  const threatened = findThreatenedCity(state, k, cities);
  const autonomous = state.playerKingdomId !== k.id;
  const rival = state.mode === 'versus_bot' && state.botKingdomId === k.id;
  const goal = rival ? state.victoryCondition : 'conquest';
  const researchRace = goal === 'technological';
  const treasuryRace = goal === 'economic';
  const landRace = goal === 'territory';
  const explicitPlayerOrder = k.id === state.playerKingdomId &&
    (k.militaryOrder?.type === 'hold' || k.militaryOrder?.type === 'rally');
  const cap = cities.find((c) => c.isCapital) ?? cities[0];
  const kUnits = state.units.filter((u) => u.kingdomId === k.id && u.hp > 0);
  const kBlds = state.buildings.filter((b) => b.kingdomId === k.id && b.hp > 0);
  let mutated = false;

  // Existing roads ship first. A failed road can be bypassed by emergency relief.
  // Governors with stable donors can connect persistently short settlements.
  if (cities.length > 1) {
    for (const [cargo, receiver] of [['food', neediestFoodCity], ['water', neediestWaterCity]] as const) {
      if (receiver.siege?.blockaded) continue;
      const routes = (state.supplyRoutes ?? []).filter((route) => route.to === receiver.id &&
        route.cargo === cargo && route.kingdomId === k.id && route.status !== 'lost');
      if (routes.some((route) => ['waiting', 'stocked', 'delivered'].includes(route.status))) continue;
      const net = cargo === 'food' ? receiver.foodIncome - receiver.foodExpense : receiver.waterIncome - receiver.waterExpense;
      const emergencyLimit = cargo === 'food' ? 18 : 20;
      if (receiver[cargo] >= emergencyLimit && (net >= -0.5 || receiver[cargo] >= reserveTarget(receiver, cargo))) continue;
      let shipment: {donor: City; amount: number; rating: number} | undefined;
      for (const donor of cities) {
        if (donor.id === receiver.id || donor.siege?.blockaded || donor[cargo] - reserveTarget(donor, cargo) < 3) continue;
        const path = planSupplyPath(state, donor, receiver);
        if (!path) continue;
        const amount = Math.floor(Math.min(routeCapacity({path}), emergencyLimit - receiver[cargo], donor[cargo] - reserveTarget(donor, cargo)));
        const rating = Math.max(0, amount) * 4 - supplyPathDistance(path) * 0.04;
        if (!shipment || rating > shipment.rating) shipment = {donor, amount, rating};
      }
      if (!shipment) continue;
      if (shipment.amount > 0) {
        shipment.donor[cargo] -= shipment.amount;
        receiver[cargo] += shipment.amount;
        mutated = true;
      }
      if (autonomous && net < -0.5 && routes.length === 0 &&
          addSupplyRoute(state, k.id, shipment.donor.id, receiver.id, cargo).ok) mutated = true;
    }

    const distressed = neediestWaterCity.water <= 2 ? neediestWaterCity
      : neediestFoodCity.food <= 1 ? neediestFoodCity : undefined;
    if (autonomous && distressed && !distressed.siege?.blockaded) {
      const refuge = cities.filter((city) => city.id !== distressed.id && !city.siege?.blockaded &&
        city.food > 42 && city.water > 30 && city.population < city.housingCap)
        .sort((a, b) => Math.hypot(a.x - distressed.x, a.z - distressed.z) - Math.hypot(b.x - distressed.x, b.z - distressed.z))
        .find((city) => planSupplyPath(state, distressed, city));
      const migrant = refuge && kUnits.find((unit) => unit.cityId === distressed.id && !unit.retreating &&
        !unit.targetUnitId && unit.behaviorState !== 'evacuating' &&
        ['citizen', 'builder', 'farmer', 'miner', 'scholar'].includes(unit.role) && canReachWorkPoint(state, unit, refuge));
      if (refuge && migrant) {
        migrant.cityId = refuge.id;
        delete migrant.workplaceId;
        migrant.targetX = refuge.x;
        migrant.targetZ = refuge.z;
        migrant.waypoints = [];
        migrant.repathCooldown = 0;
        migrant.behaviorState = 'moving';
        mutated = true;
      }
    }
  }

  const forecast = computeKingdomForecast(state, k, cities, kUnits, threatened ?? null);
  const brain: CivBrainState = k.brain;
  if (!brain.failedActions) brain.failedActions = {};
  brain.forecast = forecast;
  brain.lastEvaluatedMonth = state.month;

  if (neediestFoodCity.food <= 2 && state.month % 3 === 0) {
    brain.aiMemories.famineCount += 1;
    if (k.taxRate === 'high') k.taxRate = 'normal';
  }
  if (neediestWaterCity.water <= 8 && state.month % 3 === 0) {
    brain.aiMemories.droughtCount += 1;
  }

  if (forecast.foodRunwayMonths <= 8 || forecast.waterRunwayMonths <= 8 || neediestFoodCity.food <= 4 || neediestWaterCity.water <= 6) {
    brain.priorityTier = 'Survival';
  } else if (forecast.diagnosedCause === 'military_threat') {
    brain.priorityTier = 'Security';
  } else if (forecast.foodRunwayMonths < 16 || forecast.waterRunwayMonths < 14 || forecast.goldRunwayMonths < 12) {
    brain.priorityTier = 'Infrastructure';
  } else if (k.gold > 140 && k.knowledge > 20) {
    brain.priorityTier = 'Growth';
  } else {
    brain.priorityTier = 'Dominance';
  }

  const workableFarms = kBlds.filter((b) => b.kind === 'farm' && state.cities[b.cityId] && isWorkableFarm(state, state.cities[b.cityId], b));
  const farms = workableFarms.length;
  const granaries = kBlds.filter((b) => b.kind === 'granary').length;
  const mines = kBlds.filter((b) => b.kind === 'mine').length;
  const markets = kBlds.filter((b) => b.kind === 'market').length;
  const academies = kBlds.filter((b) => b.kind === 'academy').length;
  const workshops = kBlds.filter((b) => b.kind === 'workshop').length;
  const towers = kBlds.filter((b) => b.kind === 'tower').length;
  const sanctuaries = kBlds.filter((b) => b.kind === 'sanctuary').length;
  const combatUnits = kUnits.filter(isSiegeTroop);
  const farmers = kUnits.filter((u) => u.role === 'farmer');
  const miners = kUnits.filter((u) => u.role === 'miner');
  const scholars = kUnits.filter((u) => u.role === 'scholar');
  const buildersAndCitizens = kUnits.filter((u) => u.role === 'citizen' || u.role === 'builder');
  const targetCity = forecast.foodRunwayMonths < 20 || neediestFoodCity.food < 20 ? neediestFoodCity : cap;
  const localFert = measureLocalFertility(state, targetCity, 5);
  const {waterTiles, treeTiles} = countNearbyWaterAndTrees(state, targetCity, 8);
  const currentFoodNet = cities.reduce((s, c) => s + (c.foodIncome - c.foodExpense), 0);
  const currentWaterNet = cities.reduce((s, c) => s + (c.waterIncome - c.waterExpense), 0);

  // Workers eligible to switch to farming during shortages (prioritizes non-combat first, then surplus guards)
  const localWork = planCityWork(state, targetCity, kUnits.filter((unit) => unit.cityId === targetCity.id),
    kBlds.filter((building) => building.cityId === targetCity.id), indexBuildingFootprints(state.buildings));
  const localFarmCount = localWork.sites.filter((site) => site.role === 'farmer').length;
  const localFarmers = farmers.filter((unit) => localWork.byWorker.has(unit.id));
  const localForagers = localFarmers.length + buildersAndCitizens.filter((unit) => unit.cityId === targetCity.id).length;
  const localFoodNet = targetCity.foodIncome - targetCity.foodExpense;
  const convertibleToFarmer = kUnits.filter(
    (u) => u.cityId === targetCity.id && !u.retreating && u.behaviorState !== 'evacuating' && (
      u.role === 'citizen' ||
      u.role === 'builder' ||
      u.role === 'miner' ||
      (u.role === 'scholar' && neediestFoodCity.food < 14) ||
      ((u.role === 'soldier' || u.role === 'archer') &&
        !threatened && !Object.values(k.relations).includes('war') &&
        (neediestFoodCity.food < 12 || combatUnits.length > 2))),
  );

  const failPenalty = (actionName: string): number => {
    const rec = brain.failedActions[actionName];
    if (!rec || rec.cooldownUntilTick <= currentAbsMonth) return 0;
    return 48 + Math.min(3, rec.count) * 12;
  };

  // True condition-gated multi-stage plans (stageIndex reflects REAL verified progress!)
  const adultPop = kUnits.filter((u) => u.role !== 'child').length;
  const planTemplates: Record<string, PlanTemplate> = {
    'Food Security Recovery': {
      name: 'Food Security Recovery',
      tier: 'Survival',
      stages: [
        {label: 'Diagnose shortage & labor', satisfied: () => forecast.diagnosedCause !== 'healthy'},
        {
          label: 'Staff active Farms with Farmers',
          satisfied: () => farmers.length >= Math.min(adultPop, Math.max(1, farms)),
        },
        {
          label: 'Secure Water & Fertility',
          satisfied: () => neediestWaterCity.water >= 14 && currentWaterNet >= -0.4,
        },
        {
          label: 'Achieve net positive Food production',
          satisfied: () => currentFoodNet >= 0,
        },
        {
          label: 'Rebuild safe Food buffer',
          satisfied: () => forecast.foodRunwayMonths >= 18 && neediestFoodCity.food >= 28,
        },
      ],
      goalMetric: () => Number(currentFoodNet.toFixed(1)),
    },
    'Water & Irrigation Security': {
      name: 'Water & Irrigation Security',
      tier: 'Survival',
      stages: [
        {label: 'Add Granary water cistern', satisfied: () => granaries >= cities.length},
        {
          label: 'Research Irrigation',
          satisfied: () => k.upgrades.includes('irrigation'),
        },
        {
          label: 'Stabilize net Water balance',
          satisfied: () => currentWaterNet >= 0 && neediestWaterCity.water >= 28,
        },
      ],
      goalMetric: () => Math.round(neediestWaterCity.water),
    },
    'Defense & Fortification': {
      name: 'Defense & Fortification',
      tier: 'Security',
      stages: [
        {label: 'Rally defenders', satisfied: () => combatUnits.length >= 4},
        {label: 'Erect perimeter Watchtower', satisfied: () => towers >= cities.length},
        {label: 'Forge Armor & stabilize border', satisfied: () => forecast.diagnosedCause !== 'military_threat'},
      ],
      goalMetric: () => combatUnits.length + towers * 2,
    },
    'Economic & Science Expansion': {
      name: 'Economic & Science Expansion',
      tier: 'Growth',
      stages: [
        {label: 'Operate Farms & Mines', satisfied: () => farms >= 2 && mines >= 1},
        {label: 'Establish Market & Academy', satisfied: () => markets >= 1 && academies >= 1},
        {label: 'Advance Technology & Gear', satisfied: () => k.upgrades.length >= 3},
      ],
      goalMetric: () => k.upgrades.length * 10 + markets + mines,
    },
  };

  if (brain.planRemainingMonths > 0) {
    brain.planRemainingMonths -= 1;
  }

  // Bounded financial lookahead: protect survival reserve before discretionary spending
  const safeGoldFloor = treasuryRace && k.gold > 1300 ? 1230
    : forecast.foodRunwayMonths < 12 || forecast.waterRunwayMonths < 12 ? 55 : 25;
  const candidates: FeasibleCandidate[] = [];

  if (autonomous) {
    const exposed = cities.find((city) => {
      const tile = city.gz * GRID_SIZE + city.gx;
      return state.fires[tile] > 0.3 || state.tornadoes.some((storm) => Math.hypot(storm.x - city.x, storm.z - city.z) < 36) ||
        state.meteors.some((meteor) => Math.hypot(meteor.x - city.x, meteor.z - city.z) < 32);
    });
    if (exposed) {
      const safety = findBuildingSpot(state, exposed, 'fertile', rng);
      const evacuees = kUnits.filter((unit) => unit.cityId === exposed.id && !isSiegeTroop(unit) &&
        Math.hypot(unit.x - exposed.x, unit.z - exposed.z) < 22);
      const refuge = evacuees.length > 0 ? Array.from({length: 12}, (_, i) => {
        const angle = Math.PI * i / 6;
        return {x: exposed.x + Math.cos(angle) * 40, z: exposed.z + Math.sin(angle) * 40};
      }).find((point) => {
        const cell = worldToGrid(point.x, point.z, state.worldSize);
        return state.fires[cell.gz * GRID_SIZE + cell.gx] < 0.1 &&
          state.tornadoes.every((storm) => Math.hypot(storm.x - point.x, storm.z - point.z) > 31) &&
          isSegmentWalkable(state, exposed.x, exposed.z, point.x, point.z);
      }) : undefined;
      if (refuge) {
        candidates.push({
          action: 'Evacuate the Disaster Zone', utilityScore: 126, reason: `Move civilians out of danger at ${exposed.name}.`,
          feasible: true, planName: 'Defense & Fortification', targetCityId: exposed.id,
          execute: () => {
            for (const [index, unit] of evacuees.entries()) {
              unit.targetX = refuge.x + index % 3 * 0.65; unit.targetZ = refuge.z + Math.floor(index / 3) * 0.65;
              unit.targetUnitId = null; unit.waypoints = []; unit.repathCooldown = 0;
            }
            return true;
          },
        });
      } else if (safety && k.gold >= POWER_SPECS.build_shelter.goldCost + 20 &&
          !kBlds.some((building) => building.cityId === exposed.id && building.kind === 'shelter')) {
        candidates.push({
          action: 'Build a Disaster Shelter', utilityScore: 108, reason: `Protect residents of ${exposed.name} from repeated hazards.`,
          feasible: true, planName: 'Defense & Fortification', targetCityId: exposed.id,
          execute: () => actions.buildAt(state, k, exposed, 'shelter', safety.x, safety.z),
        });
      }
    }

    const severePowers = rival ? (state.botAi.observedPlayerPowers.meteor ?? 0) +
      (state.botAi.observedPlayerPowers.volcano ?? 0) + (state.botAi.observedPlayerPowers.bomb ?? 0) +
      (state.botAi.observedPlayerPowers.tornado ?? 0) : 0;
    if (!exposed && severePowers >= 2 && !cap.siege?.blockaded &&
        k.gold >= POWER_SPECS.build_shelter.goldCost + safeGoldFloor &&
        !kBlds.some((building) => building.cityId === cap.id && building.kind === 'shelter')) {
      const shelter = findBuildingSpot(state, cap, 'fertile', rng);
      if (shelter) candidates.push({
        action: 'Prepare a Disaster Shelter', utilityScore: 86,
        reason: 'Scouts observed repeated destructive powers near rival territory.',
        feasible: true, planName: 'Defense & Fortification', targetCityId: cap.id,
        execute: () => actions.buildAt(state, k, cap, 'shelter', shelter.x, shelter.z),
      });
    }

    const crowded = cities.find((city) => !city.siege?.blockaded && city.housingCap - city.population <= 2 &&
      city.food >= 32 && city.water >= 26 && city.wood >= BUILDING_SPECS.house.woodCost &&
      city.stone >= BUILDING_SPECS.house.stoneCost);
    if (crowded && k.gold >= safeGoldFloor + BUILDING_SPECS.house.goldCost) {
      const spot = findBuildingSpot(state, crowded, 'fertile', rng);
      if (spot) candidates.push({
        action: 'Expand Housing', utilityScore: 88, reason: `${crowded.name} is approaching its housing limit.`,
        feasible: true, planName: 'Economic & Science Expansion', targetCityId: crowded.id,
        execute: () => actions.buildAt(state, k, crowded, 'house', spot.x, spot.z),
      });
    }

    if (researchRace && academies > 0 && scholars.length < Math.min(academies + 1, 4) &&
        forecast.foodRunwayMonths >= 10 && forecast.waterRunwayMonths >= 10) {
      const school = kBlds.find((building) => building.kind === 'academy' && !state.cities[building.cityId]?.siege?.blockaded);
      const volunteer = school && buildersAndCitizens.find((unit) => unit.cityId === school.cityId);
      if (volunteer) candidates.push({
        action: 'Train Scholars', utilityScore: 98, reason: 'Increase monthly research without spending the treasury.',
        feasible: true, planName: 'Economic & Science Expansion', targetCityId: school?.cityId,
        execute: () => { volunteer.role = 'scholar'; volunteer.targetX = school!.x; volunteer.targetZ = school!.z; return true; },
      });
    }
  }

  // 1. Reallocate existing workers to Farming (0 Gold cost, highest survival priority!)
  const desiredFarmers = Math.min(localFarmers.length + convertibleToFarmer.length, localFarmCount * 2);
  const needMoreFarmers = localFarmers.length < desiredFarmers &&
    (localFoodNet < 0.2 || targetCity.food < 16 || forecast.foodRunwayMonths < 16) &&
    convertibleToFarmer.length > 0;
  if (needMoreFarmers) {
    candidates.push({
      action: 'Assign Workers to Farming',
      utilityScore: (forecast.diagnosedCause === 'no_farmers' ? 105 : 96) - failPenalty('Assign Workers to Farming'),
      reason: `${targetCity.name} needs Farmers (${localFarmers.length}/${desiredFarmers} assigned; net ${localFoodNet >= 0 ? '+' : ''}${localFoodNet.toFixed(1)}/mo).`,
      feasible: true,
      planName: 'Food Security Recovery',
      execute: () => {
        let assigned = 0;
        for (const worker of convertibleToFarmer) {
          if (assigned >= Math.min(2, desiredFarmers - localFarmers.length)) break;
          const job = reserveFarmVacancy(state, worker, localWork);
          if (!job) continue;
          worker.role = 'farmer';
          worker.damage = 6;
          worker.targetUnitId = null;
          assignWorkRoute(worker, job);
          assigned++;
        }
        return assigned > 0;
      },
    });
  }

  // 2. Legitimate Natural Foraging & Coastal Fishing (0 Gold emergency rations from real terrain)
  if (
    (neediestFoodCity.food < 16 || forecast.foodRunwayMonths <= 6) &&
    (treeTiles >= 2 || waterTiles >= 4) &&
    !targetCity.siege?.blockaded && localForagers > 0
  ) {
    candidates.push({
      action: 'Forage Woodland & Fish Waters',
      utilityScore: 98 - failPenalty('Forage Woodland & Fish Waters'),
      reason: `Harvesting nearby woodland (${treeTiles}) & coastal waters (${waterTiles}) for rations.`,
      feasible: true,
      planName: 'Food Security Recovery',
      execute: () => harvestNaturalForageAndFish(state, targetCity, localForagers).didAct,
    });
  }

  // 3. Liquidate Surplus Stock at Market when Food/Treasury is Low (never sells vital food!)
  if ((neediestFoodCity.food <= 8 || forecast.foodRunwayMonths <= 6 || k.gold < 35) &&
      !cap.siege?.blockaded && kBlds.some((building) => building.kind === 'market' && building.cityId === cap.id)) {
    const sellRes: TradableResource | null =
      cap.ore >= 6 ? 'ore' : cap.metal >= 6 ? 'metal' : cap.wood >= 16 ? 'wood' : cap.stone >= 12 ? 'stone' : null;
    if (sellRes) {
      candidates.push({
        action: 'Sell Surplus Stock for Food Funds',
        utilityScore: 94 - failPenalty('Sell Surplus Stock for Food Funds'),
        reason: `Selling surplus ${sellRes} at Market to fund food imports & upkeep.`,
        feasible: true,
        planName: 'Food Security Recovery',
        execute: () => actions.tradeResource(state, k.id, cap.id, sellRes, 'sell', Math.min(10, Math.floor(cap[sellRes]))),
      });
    }
  }

  // 4. Construct Farm ONLY if existing farms are staffed and soil/water can support another farm!
  const unstaffedFarmsExist = localFarmers.length < localFarmCount;
  const farmLimit = Math.max(6, Math.ceil(targetCity.population / 7));
  if ((forecast.foodRunwayMonths < 20 || neediestFoodCity.food < 24 || currentFoodNet < 0.4) &&
      !unstaffedFarmsExist && localFarmCount < farmLimit) {
    const farmSpot = k.gold >= POWER_SPECS.build_farm.goldCost ? findBuildingSpot(state, targetCity, 'farm', rng) : null;
    const waterSupportsFarm = targetCity.water >= 14 || targetCity.waterIncome - targetCity.waterExpense >= 0.4;
    const farmFeasible = !targetCity.siege?.blockaded && localFert >= 0.28 && farmSpot !== null && waterSupportsFarm && (localFarmers.length > localFarmCount || convertibleToFarmer.length > 0);
    candidates.push({
      action: 'Construct Farm',
      utilityScore: 89 + (brain.aiMemories.famineCount > 0 ? 7 : 0) - failPenalty('Construct Farm'),
      reason: farmFeasible
        ? `Food runway ${forecast.foodRunwayMonths} mo; expanding onto ${Math.round(localFert * 100)}% fertile soil.`
        : `Skipping Farm (${!waterSupportsFarm ? 'secure Water first' : k.gold < 30 ? 'need 30g' : localFert < 0.28 ? 'poor soil' : 'no valid site'}).`,
      feasible: farmFeasible,
      planName: 'Food Security Recovery',
      targetCityId: targetCity.id,
      execute: () => {
        if (!farmSpot) return false;
        if (!actions.buildAt(state, k, targetCity, 'farm', farmSpot.x, farmSpot.z)) return false;
        if (localFarmers.length <= localFarmCount && convertibleToFarmer[0]) {
          convertibleToFarmer[0].role = 'farmer';
        }
        return true;
      },
    });

    const colSite = !threatened && k.gold >= 100 + safeGoldFloor ? findFertileColonySite(state, cap, rng) : null;
    candidates.push({
      action: 'Found Agricultural Colony',
      utilityScore: (localFert < 0.38 ? 86 : 62) - failPenalty('Found Agricultural Colony'),
      reason: colSite
        ? `Expand to fertile basin (${Math.round(localFert * 100)}% local fert) for sustainable food.`
        : `Requires ${100 + safeGoldFloor}g and open fertile valley.`,
      feasible: colSite !== null,
      planName: 'Food Security Recovery',
      execute: () => (colSite ? actions.foundColonyAt(state, k, colSite.x, colSite.z) : false),
    });

  }

  if ((forecast.foodRunwayMonths <= 6 || neediestFoodCity.food < 16) && !neediestFoodCity.siege?.blockaded &&
      k.gold >= 24 && kBlds.some((building) => building.cityId === neediestFoodCity.id && building.kind === 'market')) {
    candidates.push({
      action: 'Import Emergency Food',
      utilityScore: 95 + (neediestFoodCity.food <= 2 ? 12 : 0) - failPenalty('Import Emergency Food'),
      reason: `${neediestFoodCity.name} has ${Math.floor(neediestFoodCity.food)} food and a functioning market.`,
      feasible: true,
      planName: 'Food Security Recovery',
      targetCityId: neediestFoodCity.id,
      execute: () => {
        const ok = actions.tradeResource(state, k.id, neediestFoodCity.id, 'food', 'buy', 12);
        if (ok) brain.aiMemories.profitableTrades += 1;
        return ok;
      },
    });
  }

  // 5. Water Scarcity Response: Granary Cistern OR Irrigation Research (respecting gold lookahead!)
  if (forecast.waterRunwayMonths < 14 || neediestWaterCity.water < 24 || currentWaterNet < 0) {
    const localWaterNet = neediestWaterCity.waterIncome - neediestWaterCity.waterExpense;
    const localCisterns = kBlds.filter((building) => building.kind === 'granary' && building.cityId === neediestWaterCity.id).length;
    if (!neediestWaterCity.siege?.blockaded &&
        (localCisterns === 0 || (localWaterNet < -0.25 && localCisterns < Math.max(2, Math.ceil(neediestWaterCity.population / 15)))) &&
        k.gold >= POWER_SPECS.build_granary.goldCost) {
      const spot = findBuildingSpot(state, neediestWaterCity, 'fertile', rng);
      candidates.push({
        action: 'Build Granary & Water Cistern',
        utilityScore: 93 + (brain.aiMemories.droughtCount > 0 ? 5 : 0) - failPenalty('Build Granary & Water Cistern'),
        reason: `Water at ${Math.round(neediestWaterCity.water)} (${localWaterNet >= 0 ? '+' : ''}${localWaterNet.toFixed(1)}/mo); building Cistern.`,
        feasible: spot !== null,
        planName: 'Water & Irrigation Security',
        targetCityId: neediestWaterCity.id,
        execute: () => (spot ? actions.buildAt(state, k, neediestWaterCity, 'granary', spot.x, spot.z) : false),
      });
    }
    if (!k.upgrades.includes('irrigation') && !k.activeResearchId) {
      const canIrrig = actions.canStartResearch(state, k.id, 'irrigation');
      const canAgro = !k.upgrades.includes('agronomy') && actions.canStartResearch(state, k.id, 'agronomy');
      if (canIrrig || canAgro) {
        const targetTech: TechId = canIrrig ? 'irrigation' : 'agronomy';
        const techCost = TECH_REGISTRY[targetTech].goldCost;
        const affordableSafe = k.gold - techCost >= 20;
        candidates.push({
          action: `Research ${TECH_REGISTRY[targetTech].label}`,
          utilityScore: 88 - failPenalty(`Research ${TECH_REGISTRY[targetTech].label}`),
          reason: affordableSafe
            ? `Water runway ${forecast.waterRunwayMonths} mo; researching ${TECH_REGISTRY[targetTech].label}.`
            : `Delaying ${TECH_REGISTRY[targetTech].label} to preserve essential gold reserve.`,
          feasible: affordableSafe,
          planName: 'Water & Irrigation Security',
          execute: () => actions.startResearch(state, k.id, targetTech),
        });
      }
    }
  }

  // 6. Over-recruitment / Deficit Relief (strictly skips if no excess soldiers exist!)
  const demobCandidates = combatUnits.filter((u) => u.role === 'soldier' || u.role === 'archer');
  if (!threatened && !explicitPlayerOrder && (forecast.diagnosedCause === 'overrecruitment' || (k.gold < 22 && k.netGoldRate < -0.4)) &&
      combatUnits.length > 3 && demobCandidates.length > 0) {
    candidates.push({
      action: 'Demobilize Excess Soldiers & Ration',
      utilityScore: 95 - failPenalty('Demobilize Excess Soldiers & Ration'),
      reason: `Treasury deficit (${k.netGoldRate.toFixed(1)}g/mo); reassigning ${Math.min(2, demobCandidates.length)} soldiers to production.`,
      feasible: true,
      planName: 'Economic & Science Expansion',
      execute: () => {
        if (k.stance !== 'recover') actions.setStance(state, k.id, 'recover');
        for (const s of demobCandidates.slice(0, 2)) {
          s.role = farmers.length < desiredFarmers ? 'farmer' : 'miner';
          s.damage = 6;
        }
        return true;
      },
    });
  }

  if (threatened) {
    const order = k.militaryOrder;
    const reposition = !explicitPlayerOrder &&
      (order?.type !== 'defend_city' || order.targetX !== threatened.x || order.targetZ !== threatened.z);
    const towerSpot = k.gold >= POWER_SPECS.build_tower.goldCost + 20 &&
      kBlds.filter((building) => building.kind === 'tower' && building.cityId === threatened.id).length < 3
      ? findBuildingSpot(state, threatened, 'high', rng) : null;
    const muster = [threatened, cap].find((city) => !city.siege?.blockaded &&
      city.food >= 24 && city.water >= 19 && isLandConnected(state, city.x, city.z, threatened.x, threatened.z));
    const canRecruit = !!muster && k.gold >= 65 + safeGoldFloor && farmers.length >= 2 && combatUnits.length < 16;
    candidates.push({
      action: 'Fortify Watchtower & Rally Defense',
      utilityScore: (threatened.siege?.blockaded ? 125 : 100) - failPenalty('Fortify Watchtower & Rally Defense'),
      reason: `Hostile forces threaten ${threatened.name}.`,
      feasible: reposition || towerSpot !== null || canRecruit,
      planName: 'Defense & Fortification',
      targetCityId: threatened.id,
      execute: () => {
        const built = towerSpot ? actions.buildAt(state, k, threatened, 'tower', towerSpot.x, towerSpot.z) : false;
        const recruited = !built && canRecruit && actions.recruitSquad(state, k.id, muster.id);
        if (reposition || (recruited && !explicitPlayerOrder)) actions.setStance(state, k.id, 'defend', threatened.id);
        return reposition || built || recruited;
      },
    });
  }

  // 8. Long-Term Infrastructure, Economy & Progressive Research (with bounded lookahead!)
  if (forecast.foodRunwayMonths > 14 && granaries === 0 && farms >= 1 && k.gold >= POWER_SPECS.build_granary.goldCost + safeGoldFloor) {
    const spot = findBuildingSpot(state, cap, 'fertile', rng);
    candidates.push({
      action: 'Build Granary Buffer',
      utilityScore: 68 + brain.aiMemories.famineCount * 8 - failPenalty('Build Granary Buffer'),
      reason: `Store surplus food & water against winter and famine.`,
      feasible: spot !== null,
      planName: 'Economic & Science Expansion',
      execute: () => (spot ? actions.buildAt(state, k, cap, 'granary', spot.x, spot.z) : false),
    });
  }

  if (mines < cities.length * 2 && forecast.oreRemaining > 0.2 &&
      k.gold >= POWER_SPECS.build_mine.goldCost + Math.max(20, safeGoldFloor)) {
    const spot = findBuildingSpot(state, cap, 'ore', rng);
    candidates.push({
      action: 'Build Ore Mine',
      utilityScore: 64 + (treasuryRace ? 17 : 0) + (k.personality === 'Commercial' || k.race === 'dwarf' ? 16 : 0) - failPenalty('Build Ore Mine'),
      reason: `Extract local mineral deposits (${forecast.oreRemaining}).`,
      feasible: spot !== null,
      planName: 'Economic & Science Expansion',
      execute: () => {
        if (spot && actions.buildAt(state, k, cap, 'mine', spot.x, spot.z)) {
          if (miners.length === 0 && buildersAndCitizens[0]) buildersAndCitizens[0].role = 'miner';
          brain.aiMemories.mineralFindCount += 1;
          return true;
        }
        return false;
      },
    });
  }

  const marketCity = cities.find((city) => !city.siege?.blockaded &&
    !kBlds.some((building) => building.cityId === city.id && building.kind === 'market'));
  if (marketCity && k.gold >= POWER_SPECS.build_market.goldCost + Math.max(20, safeGoldFloor)) {
    const spot = findBuildingSpot(state, marketCity, 'fertile', rng);
    candidates.push({
      action: 'Build Trade Market',
      utilityScore: 66 + (treasuryRace ? 27 : 0) + (k.personality === 'Commercial' ? 18 : 0) - failPenalty('Build Trade Market'),
      reason: `Unlock resource trading and steady market gold revenue.`,
      feasible: spot !== null,
      planName: 'Economic & Science Expansion',
      targetCityId: marketCity.id,
      execute: () => (spot ? actions.buildAt(state, k, marketCity, 'market', spot.x, spot.z) : false),
    });
  }

  const academyCity = cities.find((city) => !city.siege?.blockaded &&
    !kBlds.some((building) => building.cityId === city.id && building.kind === 'academy')) ??
    (researchRace && academies < 2 && !cap.siege?.blockaded ? cap : undefined);
  if (academyCity && academies < (researchRace ? 2 : 1) && !treasuryRace &&
      k.gold >= POWER_SPECS.build_academy.goldCost + safeGoldFloor) {
    const spot = findBuildingSpot(state, academyCity, 'fertile', rng);
    candidates.push({
      action: 'Establish Academy',
      utilityScore: 62 + (researchRace ? 26 : 0) + (k.personality === 'Scientific' || k.race === 'human' ? 20 : 0) - failPenalty('Establish Academy'),
      reason: `Train Scholars and enable progressive research.`,
      feasible: spot !== null,
      planName: 'Economic & Science Expansion',
      targetCityId: academyCity.id,
      execute: () => (spot ? actions.buildAt(state, k, academyCity, 'academy', spot.x, spot.z) : false),
    });
  }

  if (workshops === 0 && mines >= 1 && k.gold >= POWER_SPECS.build_workshop.goldCost + safeGoldFloor) {
    const spot = findBuildingSpot(state, cap, 'fertile', rng);
    candidates.push({
      action: 'Build Workshop',
      utilityScore: 61 - failPenalty('Build Workshop'),
      reason: `Smelt Ore into Metal & forge Iron/Star-Iron armor.`,
      feasible: spot !== null,
      planName: 'Economic & Science Expansion',
      execute: () => (spot ? actions.buildAt(state, k, cap, 'workshop', spot.x, spot.z) : false),
    });
  }

  if (sanctuaries === 0 && k.gold >= POWER_SPECS.build_sanctuary.goldCost + safeGoldFloor && k.morale < 92) {
    const spot = findBuildingSpot(state, cap, 'high', rng);
    candidates.push({
      action: 'Build Sanctuary',
      utilityScore: 58 - failPenalty('Build Sanctuary'),
      reason: `Channel Divine Essence and stabilize citizen morale.`,
      feasible: spot !== null,
      planName: 'Economic & Science Expansion',
      execute: () => (spot ? actions.buildAt(state, k, cap, 'sanctuary', spot.x, spot.z) : false),
    });
  }

  if (!k.activeResearchId && (academies > 0 || scholars.length > 0)) {
    const techOrder: TechId[] = forecast.waterRunwayMonths < 14
      ? ['irrigation', 'agronomy', 'sanitation', 'iron', 'masonry']
      : researchRace ? ['agronomy', 'iron', 'irrigation', 'masonry', 'fleet', 'sanitation', 'logistics']
      : treasuryRace ? ['agronomy', 'logistics', 'irrigation']
      : ['agronomy', 'iron', 'masonry', 'logistics', 'irrigation', 'sanitation', 'fleet'];
    if (!treasuryRace) {
      for (const tech of Object.keys(TECH_REGISTRY) as TechId[]) {
        if (!techOrder.includes(tech)) techOrder.push(tech);
      }
    }
    const feasibleTech = techOrder.find(
      (tid) =>
        !k.upgrades.includes(tid) &&
        actions.canStartResearch(state, k.id, tid) &&
        k.gold - TECH_REGISTRY[tid].goldCost >= safeGoldFloor,
    );
    if (feasibleTech) {
      candidates.push({
        action: 'Queue Progressive Research',
        utilityScore: 69 + (researchRace ? 42 : 0) + (k.personality === 'Scientific' ? 16 : 0) - failPenalty('Queue Progressive Research'),
        reason: `Start researching ${TECH_REGISTRY[feasibleTech].label} (${Math.floor(k.knowledge)}K available).`,
        feasible: true,
        planName: 'Economic & Science Expansion',
        execute: () => actions.startResearch(state, k.id, feasibleTech),
      });
    }
  }

  if (
    forecast.foodRunwayMonths >= 16 &&
    forecast.waterRunwayMonths >= 14 &&
    !treasuryRace && !researchRace && k.gold >= 95 + safeGoldFloor &&
    cap.food >= 30 &&
    cap.water >= 23 &&
    !cap.siege?.blockaded &&
    combatUnits.length < 12
  ) {
    candidates.push({
      action: 'Muster Coordinated Squad',
      utilityScore: 56 + (k.personality === 'Militaristic' ? 20 : 0) - failPenalty('Muster Coordinated Squad'),
      reason: `Sustainable food & treasury surpluses allow expanding military readiness.`,
      feasible: true,
      planName: 'Defense & Fortification',
      execute: () => actions.recruitSquad(state, k.id, cap.id),
    });
  }

  if (autonomous && landRace && !threatened && cities.length < 16 && cap.food >= 34 && cap.water >= 28 &&
      forecast.foodRunwayMonths >= 9 && forecast.waterRunwayMonths >= 8 && k.gold >= 100 + safeGoldFloor) {
    const frontier = [...cities].filter((city) => !city.siege?.blockaded && city.food >= 28 && city.water >= 22)
      .sort((a, b) => Math.hypot(b.x - cap.x, b.z - cap.z) - Math.hypot(a.x - cap.x, a.z - cap.z))[0] ?? cap;
    const site = findFertileColonySite(state, frontier, rng);
    if (site) candidates.push({
      action: 'Claim a New Frontier', utilityScore: 107, reason: 'Expand the realm toward territorial victory.',
      feasible: true, planName: 'Economic & Science Expansion',
      execute: () => actions.foundColonyAt(state, k, site.x, site.z),
    });
  }

  if (autonomous && state.mode === 'sandbox' && !threatened && actions.orderAttack &&
      k.militaryOrder?.type !== 'rally' && hasSuppliedArmy(combatUnits, 5) &&
      forecast.foodRunwayMonths >= 8 && forecast.waterRunwayMonths >= 8 && k.warExhaustion < 52) {
    const enemy = selectAssaultTarget(state, cities, Object.values(state.cities).filter((city) => k.relations[city.kingdomId] === 'war'));
    if (enemy) candidates.push({
      action: 'Begin a Ground Campaign', utilityScore: 83, reason: `The army can reach ${enemy.name} from a stocked settlement.`,
      feasible: true, planName: 'Defense & Fortification',
      execute: () => actions.orderAttack!(state, k, enemy),
    });
  }

  if (k.warExhaustion > 55 && Object.values(k.relations).some((r) => r === 'war') && state.mode === 'sandbox') {
    candidates.push({
      action: 'Negotiate Peace Treaty',
      utilityScore: 80 - failPenalty('Negotiate Peace Treaty'),
      reason: `War exhaustion (${Math.round(k.warExhaustion)}%) threatens stability.`,
      feasible: true,
      planName: 'Defense & Fortification',
      execute: () => {
        for (const [otherId, rel] of Object.entries(k.relations)) {
          if (rel === 'war') {
            actions.setDiplomacy(state, k.id, otherId, 'peace');
            return true;
          }
        }
        return false;
      },
    });
  }

  candidates.sort((a, b) => b.utilityScore - a.utilityScore);
  brain.alternativesConsidered = candidates
    .slice(0, 4)
    .map(({action, utilityScore, reason}) => ({action, utilityScore, reason}));

  const feasibleList = candidates.filter((c) => c.feasible);
  let executedCandidate: FeasibleCandidate | null = null;
  for (const cand of feasibleList) {
    if (cand.execute()) {
      executedCandidate = cand;
      delete brain.failedActions[cand.action];
      mutated = true;
      break;
    } else {
      const prev = brain.failedActions[cand.action];
      brain.failedActions[cand.action] = {
        count: Math.min(3, (prev?.count ?? 0) + 1),
        cooldownUntilTick: currentAbsMonth + 3,
        reason: cand.reason,
      };
    }
  }

  if (executedCandidate) {
    brain.objective = executedCandidate.action;
    brain.chosenReason = executedCandidate.reason;
    const selectedCity = state.cities[executedCandidate.targetCityId ?? targetCity.id] ?? targetCity;
    brain.planTargetCityId = selectedCity.id;
    const tpl = planTemplates[executedCandidate.planName] ?? planTemplates['Economic & Science Expansion'];
    brain.activePlan = tpl.name;
    brain.planSteps = tpl.stages.map((s) => s.label);
    brain.planStepIndex = evaluatePlanStageIndex(tpl);
    brain.planRemainingMonths = brain.priorityTier === 'Survival' || brain.priorityTier === 'Security' ? 3 : 5;
    brain.planGoalMetric = tpl.goalMetric();
    brain.planLastOutcome = `Executed ${executedCandidate.action} at ${selectedCity.name} (Stage ${brain.planStepIndex + 1}/${brain.planSteps.length}).`;
  } else {
    const fallbackTpl =
      brain.priorityTier === 'Survival'
        ? planTemplates['Food Security Recovery']
        : brain.priorityTier === 'Security'
          ? planTemplates['Defense & Fortification']
          : planTemplates['Economic & Science Expansion'];
    brain.activePlan = fallbackTpl.name;
    brain.planSteps = fallbackTpl.stages.map((s) => s.label);
    brain.planStepIndex = evaluatePlanStageIndex(fallbackTpl);
    brain.planTargetCityId = targetCity.id;
    if (candidates.length > 0) {
      brain.objective = `Stabilize (${forecast.diagnosedCause})`;
      brain.chosenReason = `Awaiting resources/prerequisites (${candidates[0].reason}).`;
      brain.planLastOutcome = 'Accumulating reserves for next verified stage.';
    } else {
      brain.objective = 'Maintain Reserves';
      brain.chosenReason = 'No urgent or affordable change this month.';
      brain.planLastOutcome = 'Maintaining the current settlement plan.';
    }
  }

  return mutated;
}

/**
 * Runs independent civilization AI controllers for all living Kingdoms.
 */
export function runAllCivilizationControllers(
  state: WorldBoxState,
  rng: () => number,
  actions: CivActionBridge,
): boolean {
  let mutated = false;
  const settlements = Object.values(state.cities);
  const kingdoms = Object.values(state.kingdoms).filter((k) =>
    settlements.some((c) => c.kingdomId === k.id),
  );

  for (let i = 0; i < kingdoms.length; i++) {
    const k = kingdoms[i];
    const urgent =
      k.brain.priorityTier === 'Survival' ||
      k.brain.priorityTier === 'Security' ||
      settlements.some((city) => city.kingdomId === k.id && (city.siege?.blockaded || city.food < 10 || city.water < 12)) ||
      kingdoms.length <= 6 ||
      i % 2 === state.month % 2;
    if (!urgent) continue;

    if (state.mode === 'versus_bot' && k.id === state.playerKingdomId) {
      // Player retains major strategic agency while internal settlement logistics & worker balancing run cleanly
      const pCities = settlements.filter((c) => c.kingdomId === k.id);
      const pUnits = state.units.filter((u) => u.kingdomId === k.id && u.hp > 0);
      k.brain.forecast = computeKingdomForecast(state, k, pCities, pUnits);
      k.brain.lastEvaluatedMonth = state.month;
      continue;
    }

    if (stepCivilizationController(state, k, rng, actions)) {
      mutated = true;
    }
  }

  return mutated;
}
