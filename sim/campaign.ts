import type {Building, City, CitySiege, DiplomaticRelation, Kingdom, Unit, WorldBoxState} from '../types';
import {isLandConnected, isSegmentWalkable} from './pathfinding';
import {planSupplyPath, supplyPathDistance} from './supplyRoutes';

export function selectAssaultTarget(
  state: WorldBoxState,
  strongholds: readonly City[],
  objectives: readonly City[],
): City | undefined {
  let selected: City | undefined;
  let best = Infinity;
  for (const objective of objectives) {
    let distance = Infinity;
    for (const base of strongholds) {
      if (base.food < 18 || base.water < 14 || base.siege?.blockaded) continue;
      const path = planSupplyPath(state, base, objective);
      if (path) distance = Math.min(distance, supplyPathDistance(path));
    }
    if (!Number.isFinite(distance)) continue;
    const towers = state.buildings.filter((building) => building.hp > 0 && building.kind === 'tower' &&
      building.cityId === objective.id && building.kingdomId === objective.kingdomId).length;
    const siege = objective.siege;
    const pastProgress = siege && strongholds.some((base) => base.kingdomId === siege.attackerId) ? siege.progress : 0;
    const score = distance + objective.population * 1.4 + towers * 54 - pastProgress * 1.2;
    if (score < best) {
      best = score;
      selected = objective;
    }
  }
  return selected;
}

export function hasSuppliedArmy(units: readonly Unit[], minimum: number): boolean {
  return units.filter((unit) => unit.hp >= unit.maxHp * 0.6 && unit.supply >= 54).length >= minimum;
}

export function chooseBorderDiplomacy(
  state: WorldBoxState, a: Kingdom, b: Kingdom, aCities: City[], bCities: City[],
): {relation: DiplomaticRelation; cause: string; initiatorId?: string} | null {
  const current = a.relations[b.id] ?? 'peace';
  if (current === 'war') {
    const exhausted = Math.max(a.warExhaustion, b.warExhaustion) >= 55;
    const foodCrisis = aCities.every((c) => c.food < 12 || c.water < 10) ||
      bCities.every((c) => c.food < 12 || c.water < 10);
    return exhausted || foodCrisis ? {relation: 'peace', cause: exhausted ? 'War exhaustion' : 'Supply crisis'} : null;
  }
  if (current === 'allied' || current === 'friendly') return null;
  const sharedBorder = aCities.some((left) => bCities.some((right) =>
    Math.hypot(left.x - right.x, left.z - right.z) < 175 &&
    isLandConnected(state, left.x, left.z, right.x, right.z)));
  const militarism = a.personality === 'Militaristic' || b.personality === 'Militaristic';
  const canPress = (kingdom: Kingdom, cities: City[]) => kingdom.personality === 'Militaristic' &&
    kingdom.gold >= 28 && kingdom.morale >= 57 && kingdom.warExhaustion < 32 &&
    cities.some((c) => c.food >= 24 && c.water >= 20) &&
    state.units.filter((unit) => unit.kingdomId === kingdom.id && unit.hp >= unit.maxHp * 0.6 && isSiegeTroop(unit) && unit.supply >= 54).length >= 4;
  const initiator = sharedBorder ? (canPress(a, aCities) ? a : canPress(b, bCities) ? b : null) : null;
  if (initiator) {
    return current === 'suspicious' ? {relation: 'war', cause: 'Border rivalry escalated after a warning', initiatorId: initiator.id}
      : {relation: 'suspicious', cause: 'Military buildup at a shared border'};
  }
  if (current === 'suspicious') return {relation: 'peace', cause: 'Border tensions cooled'};
  if (sharedBorder && !militarism && (a.personality === 'Commercial' || b.personality === 'Commercial')) {
    return {relation: 'friendly', cause: 'Shared commercial interest'};
  }
  return null;
}

const SIEGE_RADIUS = 23;
export const OCCUPATION_RADIUS = 33;

export function isSiegeTroop(unit: Unit): boolean {
  return unit.role === 'soldier' || unit.role === 'heavy' || unit.role === 'archer' || unit.role === 'king';
}

export function advanceCitySiege(
  state: WorldBoxState, city: City, nearby: readonly Unit[], buildings: readonly Building[],
  hasResidents = city.population > 0,
): CitySiege | undefined {
  const owner = state.kingdoms[city.kingdomId];
  if (!owner || state.matchPhase !== 'active') return;
  const forces = new Map<string, {count: number; strength: number}>();
  let defenders = 0;
  let defense = 0;
  const defendersPresent = nearby.some((unit) => unit.kingdomId && unit.hp > 0 && isSiegeTroop(unit) &&
    !unit.retreating && (unit.kingdomId === city.kingdomId || owner.relations[unit.kingdomId] === 'allied') &&
    Math.hypot(unit.x - city.x, unit.z - city.z) <= OCCUPATION_RADIUS &&
    isSegmentWalkable(state, city.x, city.z, unit.x, unit.z));
  const abandoned = !hasResidents && !defendersPresent;
  for (const unit of nearby) {
    if (!unit.kingdomId || unit.hp <= 0 || !isSiegeTroop(unit) ||
        Math.hypot(unit.x - city.x, unit.z - city.z) > (abandoned ? OCCUPATION_RADIUS : SIEGE_RADIUS)) continue;
    const defending = !unit.retreating && (unit.kingdomId === city.kingdomId || owner.relations[unit.kingdomId] === 'allied');
    const attacking = owner.relations[unit.kingdomId] === 'war' && unit.supply >= (abandoned ? 18 : 32) && !unit.retreating;
    if ((!defending && !attacking) || !isSegmentWalkable(state, city.x, city.z, unit.x, unit.z)) continue;
    const roleWeight = unit.role === 'heavy' ? 1.45 : unit.role === 'archer' ? 0.85 : 1;
    const strength = roleWeight * (unit.hp / Math.max(1, unit.maxHp)) * (0.5 + unit.supply / 200);
    if (defending) {
      defenders++;
      defense += strength;
    } else {
      const force = forces.get(unit.kingdomId) ?? {count: 0, strength: 0};
      force.count++;
      force.strength += strength;
      forces.set(unit.kingdomId, force);
    }
  }
  for (const building of buildings) {
    if (!abandoned && building.kind === 'tower' && building.kingdomId === city.kingdomId && building.hp > 0 &&
        Math.hypot(building.x - city.x, building.z - city.z) <= SIEGE_RADIUS) {
      defense += 1.6 * Math.min(1, building.hp / Math.max(1, building.maxHp));
    }
  }
  const ranked = [...forces].filter(([, force]) => force.count >= 2).sort(([a, left], [b, right]) =>
    right.strength - left.strength || a.localeCompare(b));
  const former = city.siege;
  const leading = ranked[0];
  if (!leading) {
    if (!former || owner.relations[former.attackerId] !== 'war' || former.progress <= 34) return;
    return {attackerId: former.attackerId, progress: former.progress - 34, attackers: 0, defenders, blockaded: false};
  }

  const [attackerId, force] = leading;
  const startingProgress = former?.attackerId === attackerId ? former.progress : 0;
  // A second army cannot capture with pressure accumulated by a different faction.
  const contested = ranked[1] && ranked[1][1].strength >= force.strength * 0.8;
  const advantage = force.strength - defense;
  const blockaded = !contested && (abandoned || advantage >= 0.65);
  const progress = blockaded
    ? Math.min(100, startingProgress + (abandoned ? 65 : Math.min(50, Math.round(24 + advantage * 6))))
    : Math.max(0, startingProgress - 20);
  return {attackerId, progress, attackers: force.count, defenders, blockaded};
}

export function isWildThreat(unit: Unit): boolean {
  return !unit.kingdomId && (unit.kind === 'wolf' || unit.kind === 'bear' || unit.kind === 'skeleton' ||
    unit.kind === 'dragon' || unit.kind === 'ufo');
}

export function findThreatenedCity(state: WorldBoxState, kingdom: Kingdom, cities: City[], militaryRadius = 55): City | undefined {
  const hostile = state.units.filter((unit) => unit.hp > 0 &&
    (isWildThreat(unit) || (unit.kingdomId && kingdom.relations[unit.kingdomId] === 'war' &&
      (unit.kind === 'dragon' || unit.kind === 'ufo' ||
        (isSiegeTroop(unit) && !unit.retreating && unit.supply >= 24)))));
  let target: City | undefined;
  let highest = 0;
  for (const city of cities) {
    let enemies = 0;
    let immediateThreat = false;
    for (const unit of hostile) {
      const airborne = unit.kind === 'dragon' || unit.kind === 'ufo';
      const radius = !unit.kingdomId ? (airborne ? 55 : 28) : militaryRadius;
      const distance = Math.hypot(unit.x - city.x, unit.z - city.z);
      if (distance < radius && (airborne || isLandConnected(state, unit.x, unit.z, city.x, city.z))) {
        enemies += airborne ? 3 : 1;
        immediateThreat ||= distance < 18 || isWildThreat(unit);
      }
    }
    const score = (enemies >= 2 || immediateThreat ? enemies : 0) +
      (city.siege?.blockaded ? 10 + city.siege.progress / 10 : 0);
    if (score > highest) {
      highest = score;
      target = city;
    }
  }
  return target;
}
