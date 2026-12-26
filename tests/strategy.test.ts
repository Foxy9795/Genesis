import assert from 'node:assert/strict';
import test from 'node:test';
import type {Building, City, Unit, WorldBoxState} from '../types';
import {advanceCitySiege} from '../sim/campaign';
import {estimateBrushAction} from '../sim/pricing';
import {computeKingdomForecast, stepCivilizationController, type CivActionBridge} from '../sim/civAi';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {addSupplyRoute} from '../sim/supplyRoutes';
import {BIOME_ENUM, createUnitEntity, generateWorldBoxWorld, GRID_SIZE, worldToGrid} from '../sim/worldBoxGen';
import {
  applyWorldBoxPower, getBuildingOperationalReport, issueMilitaryOrder, removeHoldFlag, setKingdomDiplomacy, setKingdomStance,
  stepWorldSimulationTick, stepWorldTacticalTick, tradeCityResource,
} from '../sim/worldBoxSim';

const rand = () => 0.42;
const noActions: CivActionBridge = {
  buildAt: () => false, foundColonyAt: () => false, recruitSquad: () => false, tradeResource: () => false,
  startResearch: () => false, canStartResearch: () => false, setDiplomacy: () => {}, setStance: () => {},
};

function fixture() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  world.mode = 'sandbox';
  world.month = 5;
  world.heights.fill(1.25);
  world.biomes.fill(BIOME_ENUM.plains);
  world.moisture.fill(0.5);
  world.fertility.fill(0.7);
  world.crops.fill(1);
  world.trees.fill(0);
  world.fires.fill(0);
  world.units = [];
  world.buildings = [];
  const owner = world.kingdoms[world.playerKingdomId!];
  const invader = world.kingdoms[world.botKingdomId!];
  const capital = world.cities[owner.capitalCityId!];
  const rival = world.cities[invader.capitalCityId!];
  const move = (city: City, x: number, z: number) =>
    Object.assign(city, {x, z, ...worldToGrid(x, z, world.worldSize), food: 120, water: 120, population: 3});
  move(capital, -95, 0);
  move(rival, 130, 0);
  const frontier = move({...capital, id: 'frontier', numericId: 80, name: 'Marchford', isCapital: false}, 0, 0);
  world.cities[frontier.id] = frontier;
  const unit = (city: City, role: Unit['role'], x = city.x, z = city.z) => {
    const u = createUnitEntity(world, city.race, x, z, role, city.kingdomId, city.id, rand);
    world.units.push(u);
    return u;
  };
  const building = (city: City, kind: Building['kind'], x = city.x, z = city.z) => {
    const b = {id: 'test-' + world.nextId++, kind, cityId: city.id, kingdomId: city.kingdomId, race: city.race,
      x, y: 1.25, z, ...worldToGrid(x, z, world.worldSize), level: 1, hp: 200, maxHp: 200};
    world.buildings.push(b);
    return b;
  };
  for (const city of [capital, frontier, rival]) {
    building(city, 'farm');
    unit(city, 'farmer');
    unit(city, 'farmer');
    unit(city, 'builder');
  }
  building(frontier, 'market', 0, 5);
  owner.gold = invader.gold = 0;
  return {world, owner, invader, capital, frontier, rival, unit, building};
}

test('sieges need a supported army on connected ground and defenders can push back', () => {
  const {world, frontier, rival, unit, building} = fixture();
  const lead = unit(rival, 'soldier', 8, 0);
  assert.equal(advanceCitySiege(world, frontier, [lead], []), undefined);
  const ally = unit(rival, 'heavy', 8, 2);
  const siege = advanceCitySiege(world, frontier, [lead, ally], [])!;
  assert.equal(siege.blockaded, true);
  assert.ok(siege.progress > 0 && siege.progress <= 50);
  frontier.siege = siege;
  const guard = unit(frontier, 'heavy', 0, 3);
  const tower = building(frontier, 'tower', 1, 6);
  const repelled = advanceCitySiege(world, frontier, [lead, ally, guard], [tower])!;
  assert.equal(repelled.blockaded, false);
  assert.ok(repelled.progress < siege.progress);

  ally.supply = 15;
  assert.equal(advanceCitySiege(world, frontier, [lead, ally], [])?.blockaded ?? false, false);
  const stone = worldToGrid(0, 0, world.worldSize);
  world.heights.fill(-3);
  world.heights[stone.gz * GRID_SIZE + stone.gx] = 1.25;
  ally.supply = 100;
  assert.equal(advanceCitySiege(world, frontier, [lead, ally], [])?.blockaded ?? false, false);
});

test('a battle-weary force can occupy an abandoned city through unmanned defenses', () => {
  const {world, frontier, rival, invader, unit, building} = fixture();
  world.units = world.units.filter((u) => u.cityId !== frontier.id);
  const tower = building(frontier, 'tower', 2, 5);
  for (let i = 0; i < 3; i++) unit(rival, 'soldier', 27, i).supply = 29;
  stepWorldSimulationTick(world);
  assert.equal(frontier.siege?.progress, 65);
  stepWorldSimulationTick(world);
  assert.equal(frontier.kingdomId, invader.id);
  assert.equal(tower.kingdomId, invader.id);
});

test('race deployment and preview both charge for rations, preventing repeated dry-depot orc summons', () => {
  const {world, capital, owner} = fixture();
  world.mode = 'versus_bot';
  world.territory.fill(0);
  owner.gold = 9000;
  capital.food = 60;
  capital.water = 40;
  const opts = {sizeKey: 'S', quantity: 10} as const;
  const before = world.units.length;
  assert.match(estimateBrushAction(world, 'spawn_orc', capital.x, capital.z, opts).summary, /60 food · 40 water/);
  assert.ok(applyWorldBoxPower(world, 'spawn_orc', capital.x, capital.z, opts).entitiesChanged);
  assert.equal(world.units.length, before + 10);
  assert.equal(capital.food, 0);
  assert.equal(capital.water, 0);
  const gold = owner.gold;
  assert.match(applyWorldBoxPower(world, 'spawn_orc', capital.x, capital.z, opts).toast ?? '', /needs 60 food and 40 water/);
  assert.equal(owner.gold, gold);
  assert.equal(world.units.length, before + 10);
});

test('a starved orc column takes attrition and cannot hold a siege by headcount', () => {
  const {world, frontier, rival, unit} = fixture();
  rival.food = rival.water = 0;
  const attackers = Array.from({length: 28}, (_, i) => {
    const attacker = unit(rival, 'heavy', 10, i % 5);
    attacker.kind = 'orc';
    attacker.supply = 28;
    return attacker;
  });
  stepWorldSimulationTick(world);
  stepWorldSimulationTick(world);
  assert.ok(attackers.every((troop) => troop.supply < 12 && troop.hp < troop.maxHp));
  assert.equal(frontier.siege?.blockaded ?? false, false);
});

test('a rally army goes after a hostile watchtower instead of immediately resetting to formation', () => {
  const {world, capital, frontier, rival, invader, unit, building} = fixture();
  world.units = world.units.filter((u) => u.cityId === capital.id || u.cityId === rival.id);
  const attacker = unit(rival, 'soldier', 16, 0);
  const tower = building(frontier, 'tower', 3, 4);
  assert.equal(issueMilitaryOrder(world, invader.id, 'rally', frontier.x, frontier.z).ok, true);
  stepWorldTacticalTick(world);
  assert.equal(attacker.targetX, tower.x);
  assert.equal(attacker.targetZ, tower.z);
  assert.equal(attacker.behaviorState, 'pursuing');
});

test('a siege disrupts supplies and market activity, persists, then yields to a relief force', () => {
  const {world, capital, frontier, owner, invader, rival, unit, building} = fixture();
  assert.ok(addSupplyRoute(world, owner.id, capital.id, frontier.id, 'food').ok);
  owner.gold = 120;
  frontier.food = 4;
  const aggressors = Array.from({length: 4}, (_, i) => unit(rival, 'soldier', 7, i));
  stepWorldSimulationTick(world);
  assert.equal(frontier.kingdomId, owner.id);
  assert.equal(frontier.siege?.blockaded, true);
  assert.equal(world.supplyRoutes![0].status, 'blockaded');
  const stock = frontier.food;
  const gold = owner.gold;
  assert.equal(tradeCityResource(world, owner.id, frontier.id, 'food', 'buy', 5).ok, false);
  assert.equal(frontier.food, stock);
  assert.equal(owner.gold, gold);
  assert.deepEqual(hydrateSavedWorld(serializeWorldState(world))!.cities[frontier.id].siege, frontier.siege);

  for (let i = 0; i < 5; i++) unit(frontier, 'heavy', 2, i);
  building(frontier, 'tower', 3, 3);
  const previous = frontier.siege!.progress;
  stepWorldSimulationTick(world);
  assert.equal(frontier.siege?.blockaded, false);
  assert.ok(frontier.siege!.progress < previous);
  assert.equal(world.supplyRoutes![0].status, 'delivered');
  setKingdomDiplomacy(world, owner.id, invader.id, 'peace');
  assert.equal(frontier.siege, undefined);
  assert.ok(aggressors.every((soldier) => soldier.kingdomId === invader.id));
});

test('occupation transfers the city and civilians only after sustained pressure', () => {
  const {world, frontier, capital, owner, rival, invader, unit} = fixture();
  const civilians = world.units.filter((u) => u.cityId === frontier.id);
  const remoteGuard = unit(frontier, 'heavy', -100, 5);
  const refugee = unit(frontier, 'farmer', -90, 14);
  for (let i = 0; i < 5; i++) unit(rival, 'heavy', 6, i);
  assert.ok(addSupplyRoute(world, owner.id, capital.id, frontier.id, 'water').ok);
  stepWorldSimulationTick(world);
  assert.equal(frontier.kingdomId, owner.id);
  assert.equal(frontier.siege?.progress, 50);
  stepWorldSimulationTick(world);
  assert.equal(frontier.kingdomId, invader.id);
  assert.equal(frontier.siege, undefined);
  assert.ok(civilians.every((u) => u.kingdomId === invader.id));
  assert.equal(remoteGuard.kingdomId, owner.id);
  assert.equal(remoteGuard.cityId, capital.id);
  assert.equal(refugee.kingdomId, owner.id);
  assert.equal(refugee.cityId, capital.id);
  assert.ok(world.buildings.filter((b) => b.cityId === frontier.id).every((b) => b.kingdomId === invader.id));
  assert.equal(world.supplyRoutes![0].status, 'lost');
  assert.equal(world.battleReports[0].attackerForces, 5);
  assert.ok(owner.warExhaustion >= 12);
});

test('AI defends the actual threatened town and a war declaration keeps explicit orders', () => {
  const {world, owner, invader, frontier, rival, unit} = fixture();
  setKingdomDiplomacy(world, owner.id, invader.id, 'peace');
  const defender = unit(frontier, 'heavy');
  assert.ok(issueMilitaryOrder(world, owner.id, 'hold', -14, 5).ok);
  setKingdomDiplomacy(world, invader.id, owner.id, 'war');
  assert.equal(owner.militaryOrder?.type, 'hold');
  for (let i = 0; i < 4; i++) unit(rival, 'soldier', 7, i);
  const actions: CivActionBridge = {
    ...noActions, setStance: (state, id, stance, target) => setKingdomStance(state, id, stance, target),
  };
  stepCivilizationController(world, owner, rand, actions);
  assert.equal(owner.militaryOrder?.type, 'hold');
  assert.ok(removeHoldFlag(world, owner.id).ok);
  stepCivilizationController(world, owner, rand, actions);
  assert.equal(owner.brain.planTargetCityId, frontier.id);
  assert.equal(owner.militaryOrder?.targetX, frontier.x);
  assert.equal(owner.militaryOrder?.targetZ, frontier.z);
  assert.ok(Math.hypot(defender.targetX - frontier.x, defender.targetZ - frontier.z) < 12);
});

test('local runways identify a net-deficit town and imports go directly to its market', () => {
  const {world, owner, capital, frontier} = fixture();
  owner.gold = 100;
  capital.food = 12;
  capital.foodIncome = 8;
  capital.foodExpense = 1;
  capital.waterIncome = 6;
  frontier.food = 34;
  frontier.foodIncome = 1;
  frontier.foodExpense = 19;
  frontier.waterIncome = 8;
  const units = world.units.filter((u) => u.kingdomId === owner.id);
  const forecast = computeKingdomForecast(world, owner, [capital, frontier], units);
  assert.equal(forecast.foodRunwayMonths, 1);
  const bought: string[] = [];
  stepCivilizationController(world, owner, rand, {...noActions,
    tradeResource: (_world, _id, cityId, resource, action) => {
      if (resource === 'food' && action === 'buy') bought.push(cityId);
      return true;
    },
  });
  assert.deepEqual(bought, [frontier.id]);
});

test('a hungry colony can build a farm even when its kingdom already has six farms', () => {
  const {world, owner, capital, frontier, building} = fixture();
  owner.gold = 105;
  capital.food = 12;
  capital.foodIncome = 15;
  capital.foodExpense = 6;
  frontier.food = 3;
  frontier.foodIncome = 0;
  frontier.foodExpense = 7;
  frontier.waterIncome = 10;
  world.buildings = world.buildings.filter((item) => item.cityId !== frontier.id || item.kind !== 'farm');
  for (let i = 1; i < 6; i++) building(capital, 'farm', capital.x - i * 5, capital.z);
  const farms: City[] = [];
  assert.ok(stepCivilizationController(world, owner, rand, {...noActions,
    buildAt: (_world, _owner, city, kind) => {
      if (kind !== 'farm') return false;
      farms.push(city);
      return true;
    },
  }));
  assert.deepEqual(farms.map((city) => city.id), [frontier.id]);
  assert.equal(owner.brain.planTargetCityId, frontier.id);
});

test('farm workers skip unusable soil and work the productive farm', () => {
  const {world, capital, building} = fixture();
  const unusable = world.buildings.find((b) => b.cityId === capital.id && b.kind === 'farm')!;
  world.biomes[unusable.gz * GRID_SIZE + unusable.gx] = BIOME_ENUM.gravel;
  const usable = building(capital, 'farm', capital.x + 17, capital.z);
  assert.equal(getBuildingOperationalReport(world, unusable).workersSummary, '0/2 Farmers assigned');
  assert.equal(getBuildingOperationalReport(world, usable).workersSummary, '2/2 Farmers assigned');
  stepWorldSimulationTick(world);
  assert.ok(capital.foodIncome > 2);
});
