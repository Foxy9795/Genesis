import type {BotDifficulty, City, Kingdom, PowerId, Unit, WorldBoxState} from '../types';
import {isSiegeTroop} from './campaign';
import {POWER_SPECS} from './definitions';
import {isLandConnected, isPointWalkable} from './pathfinding';
import {BIOME_ENUM, gridToWorld, GRID_SIZE, worldToGrid} from './worldBoxGen';

export interface RivalPower {
  power: PowerId;
  x: number;
  z: number;
  city?: City;
  reason: string;
  relief?: 'wildfire' | 'drought' | 'healing';
}

export const RIVAL_PRESSURE = {
  Hard: {fieldArmy: 10, armyLimit: 22, threatRadius: 55, castInterval: 4, campaignInterval: 3},
  Brutal: {fieldArmy: 13, armyLimit: 29, threatRadius: 64, castInterval: 3, campaignInterval: 2},
  Ascendant: {fieldArmy: 16, armyLimit: 36, threatRadius: 74, castInterval: 2, campaignInterval: 1},
} satisfies Partial<Record<BotDifficulty, Record<string, number>>>;

export function rivalPressure(difficulty: BotDifficulty) {
  return difficulty === 'Easy' || difficulty === 'Normal' ? undefined : RIVAL_PRESSURE[difficulty];
}

export function assessRivalHome(state: WorldBoxState, kingdom: Kingdom, cities: City[], units: Unit[]) {
  let fire: RivalPower | undefined;
  let firePriority = 0;
  let drought: City | undefined;
  let droughtPriority = -Infinity;
  let hurt: RivalPower | undefined;
  let urgency = 0;
  const coveredByRain = (x: number, z: number, radius: number) => state.weatherZones.some((zone) =>
    !zone.isSnow && Math.hypot(zone.x - x, zone.z - z) < radius);
  for (const city of cities) {
    const deficit = city.waterExpense - city.waterIncome;
    const runway = deficit > 0 ? city.water / deficit : Infinity;
    const priority = (14 - city.water) + Math.max(0, 3 - runway) * 4 + Math.min(4, city.population / 7);
    if ((city.water < 14 || runway < 2) && priority > droughtPriority && !coveredByRain(city.x, city.z, 16)) {
      drought = city;
      droughtPriority = priority;
    }
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const x = city.gx + dx, z = city.gz + dz;
        if (x < 0 || z < 0 || x >= GRID_SIZE || z >= GRID_SIZE) continue;
        const idx = z * GRID_SIZE + x;
        const flame = state.fires[idx];
        if (flame <= 0.25 || state.biomes[idx] === BIOME_ENUM.lava) continue;
        const point = gridToWorld(x, z, state.worldSize);
        const priority = flame * (5 - Math.hypot(dx, dz));
        if (!coveredByRain(point.x, point.z, 14) && priority > firePriority) {
          firePriority = priority;
          fire = {...point, city, power: 'rain_cloud', relief: 'wildfire', reason: `Protecting ${city.name} from wildfire.`};
        }
      }
    }
  }
  for (const unit of units) {
    if (unit.hp >= unit.maxHp * 0.65 && !unit.traits.includes('Mad')) continue;
    let score = 0;
    for (const ally of units) {
      if ((ally.x - unit.x) ** 2 + (ally.z - unit.z) ** 2 >= 81) continue;
      if (ally.traits.includes('Mad')) score += 2.5;
      else if (ally.hp < ally.maxHp * 0.65) score++;
    }
    if (score > urgency) {
      urgency = score;
      hurt = {x: unit.x, z: unit.z, power: 'blessing', relief: 'healing', reason: 'Treating a cluster of wounded or afflicted units.'};
    }
  }
  const rain = fire ?? (drought ? {
    x: drought.x, z: drought.z, city: drought, power: 'rain_cloud' as const, relief: 'drought' as const,
    reason: `Refilling water reserves at ${drought.name}.`,
  } : undefined);
  const response = rain && kingdom.essence >= POWER_SPECS.rain_cloud.essenceCost ? rain
    : urgency >= 2.5 && kingdom.essence >= POWER_SPECS.blessing.essenceCost ? hurt : undefined;
  const stocked = cities.filter((city) => !city.siege?.blockaded && city.food >= 18 && city.water >= 14 &&
    isPointWalkable(state, city.x, city.z));
  const army = units.filter(isSiegeTroop);
  const needsRecovery = army.filter((unit) => unit.hp < unit.maxHp * 0.6 || unit.supply < 54);
  const recovering = stocked.length === 0 || (army.length >= 4 && needsRecovery.length > army.length / 2);
  let recoveryCity: City | undefined;
  if (recovering) {
    const troops = needsRecovery.length ? needsRecovery : army;
    let best = -Infinity;
    for (const city of stocked.length ? stocked : cities) {
      const reachable = troops.filter((unit) => isLandConnected(state, unit.x, unit.z, city.x, city.z));
      if (troops.length && !reachable.length) continue;
      const averageDistance = reachable.reduce((sum, unit) => sum + Math.hypot(unit.x - city.x, unit.z - city.z), 0) /
        Math.max(1, reachable.length);
      const score = reachable.length * 120 + Math.min(55, city.food, city.water) - averageDistance * 0.14;
      if (score > best) { best = score; recoveryCity = city; }
    }
  }
  return {response, army, stocked, recoveryCity, recovering};
}

export function chooseVisibleStrike(
  state: WorldBoxState, kingdom: Kingdom, enemies: Unit[], cities: City[], visible: (x: number, z: number) => boolean,
): RivalPower | undefined {
  const difficulty = state.botDifficulty;
  if (difficulty === 'Easy') return;
  const reserve = difficulty === 'Normal' ? 24 : difficulty === 'Hard' ? 17 : 10;
  const canCast = (power: PowerId) => kingdom.essence - POWER_SPECS[power].essenceCost >= reserve;
  let strike: RivalPower | undefined;
  let best = 0;
  const clusteredTroops = enemies.filter((unit) => isSiegeTroop(unit) && visible(unit.x, unit.z));
  const own = state.units.filter((unit) => unit.kingdomId === kingdom.id && unit.hp > 0);
  const ownCities = Object.values(state.cities).filter((city) => city.kingdomId === kingdom.id);
  const collateral = (x: number, z: number, radius: number, townBuffer = 13) =>
    own.some((unit) => Math.hypot(unit.x - x, unit.z - z) <= radius) ||
    ownCities.some((city) => Math.hypot(city.x - x, city.z - z) < radius + townBuffer);
  if (canCast('lightning')) {
    for (const unit of clusteredTroops) {
      if (collateral(unit.x, unit.z, 8, 4)) continue;
      const cluster = clusteredTroops.filter((other) => Math.hypot(other.x - unit.x, other.z - unit.z) <= 5.2).length;
      if (cluster >= 3 && cluster > best) {
        best = cluster;
        strike = {x: unit.x, z: unit.z, power: 'lightning', reason: `Striking a visible group of ${cluster} enemy soldiers.`};
      }
    }
  }
  for (const city of cities) {
    if (!visible(city.x, city.z)) continue;
    const towers = state.buildings.filter((b) => b.cityId === city.id && b.kingdomId === city.kingdomId &&
      b.kind === 'tower' && b.hp > 0 && visible(b.x, b.z));
    if (canCast('bomb') && towers.length >= (difficulty === 'Normal' ? 2 : 1)) {
      const tower = towers.find((b) => !collateral(b.x, b.z, 17));
      if (tower && 4 + towers.length > best) {
        best = 4 + towers.length;
        strike = {x: tower.x, z: tower.z, city, power: 'bomb', reason: `Opening the approach to ${city.name} by targeting its watchtower.`};
      }
    }
    if ((difficulty === 'Brutal' || difficulty === 'Ascendant') && canCast('meteor') &&
        city.population >= 16 && !collateral(city.x, city.z, 30) && 6 + city.population / 20 > best) {
      best = 6 + city.population / 20;
      strike = {x: city.x, z: city.z, city, power: 'meteor', reason: `Disrupting the visible stronghold of ${city.name}.`};
    }
  }
  return strike;
}

export function planScoutDestination(state: WorldBoxState, scout: Unit): {x: number; z: number} | undefined {
  const size = state.worldSize;
  let best = -Infinity;
  let result: {x: number; z: number} | undefined;
  for (let i = 0; i < 20; i++) {
    const angle = 2 * Math.PI * i / 20;
    const x = scout.x + Math.cos(angle) * 105, z = scout.z + Math.sin(angle) * 105;
    if (Math.abs(x) > size * 0.45 || Math.abs(z) > size * 0.45 || !isPointWalkable(state, x, z) ||
        !isLandConnected(state, scout.x, scout.z, x, z)) continue;
    const {gx, gz} = worldToGrid(x, z, size);
    const front = state.setupZone[gz * GRID_SIZE + gx] === 1 ? 65 : 0;
    const discoveries = state.discoveries.some((site) => !site.scoutedByKingdomIds.includes(scout.kingdomId ?? '') &&
      Math.hypot(x - site.x, z - site.z) < 70) ? 29 : 0;
    const reversal = Math.hypot(x - scout.targetX, z - scout.targetZ) < 26 ? 70 : 0;
    const score = front + discoveries - reversal - Math.abs(x + size * 0.18) * 0.04 - Math.abs(z) * 0.016;
    if (score > best) { best = score; result = {x, z}; }
  }
  return result;
}

export function estimateCampaignStrength(units: readonly Unit[]): number {
  return units.reduce((total, unit) => {
    if (unit.hp <= 0 || unit.retreating || !isSiegeTroop(unit)) return total;
    const role = unit.role === 'heavy' ? 1.4 : unit.role === 'archer' ? 1.12 : 1;
    return total + role * unit.hp / Math.max(1, unit.maxHp) * (0.24 + 0.76 * Math.min(1, unit.supply / 82));
  }, 0);
}

export function assessAssault(
  state: WorldBoxState, objective: City, fieldArmy: readonly Unit[], observedEnemies: readonly Unit[],
  observed: (x: number, z: number) => boolean = () => true,
) {
  const defense = observedEnemies.filter((unit) => Math.hypot(unit.x - objective.x, unit.z - objective.z) <= 48 &&
    isLandConnected(state, unit.x, unit.z, objective.x, objective.z));
  const towers = state.buildings.filter((building) => building.hp > 0 && building.kind === 'tower' &&
    building.cityId === objective.id && building.kingdomId === objective.kingdomId && observed(building.x, building.z));
  const garrison = estimateCampaignStrength(defense);
  const fortifications = towers.reduce((total, tower) => total + 1.45 * tower.hp / Math.max(1, tower.maxHp), 0);
  const reinforcements = fieldArmy.filter((unit) => isLandConnected(state, unit.x, unit.z, objective.x, objective.z));
  const force = estimateCampaignStrength(reinforcements);
  const threshold = state.botDifficulty === 'Easy' || state.botDifficulty === 'Normal' ? 1.05 : .9;
  return {force, garrison, fortifications, viable: reinforcements.length >= 3 && force >= (garrison + fortifications) * threshold + .55};
}
