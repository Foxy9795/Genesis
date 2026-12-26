import assert from 'node:assert/strict';
import test from 'node:test';
import {buildingRadius} from '../sim/buildingFootprints';
import {getCityCisternContribution, getSettlementFarmStaff, applyWorldBoxPower, computeCivAlerts, runSettlementSupplyAction, stepWorldMotion, stepWorldSimulationTick, stepWorldTacticalTick} from '../sim/worldBoxSim';
import {invalidateNavCache, isPointWalkable} from '../sim/pathfinding';
import {planCityWork} from '../sim/workplaces';
import {indexBuildingFootprints} from '../sim/buildingFootprints';
import {BIOME_ENUM, createUnitEntity, generateWorldBoxWorld, GRID_SIZE, gridToWorld, worldToGrid} from '../sim/worldBoxGen';

function setup() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  const kingdom = world.kingdoms[world.playerKingdomId!];
  const city = world.cities[kingdom.capitalCityId!];
  world.heights.fill(1);
  world.trees.fill(0);
  world.biomes.fill(BIOME_ENUM.plains);
  world.fertility.fill(0.83);
  world.fires.fill(0);
  kingdom.gold = 240;
  kingdom.essence = 240;
  city.food = 0;
  city.water = 0;
  return {world, kingdom, city};
}

test('farm crews reserve different work positions, including workers assigned together from supplies', () => {
  const {world, kingdom, city} = setup();
  const farm = world.buildings.find(b => b.cityId === city.id && b.kind === 'farm')!;
  world.buildings = [farm];
  world.units = ['first','second'].map((id) => ({
    ...createUnitEntity(world,'human',farm.x + 6,farm.z,'citizen',kingdom.id,city.id,() => .42), id,
  }));
  runSettlementSupplyAction(world,city.id,'assignFarmers');
  const [a,b] = world.units;
  assert.equal(a.workplaceId,farm.id);
  assert.equal(b.workplaceId,farm.id);
  assert.ok(Math.hypot(a.targetX-b.targetX,a.targetZ-b.targetZ)>1.5);
  const plan = planCityWork(world,city,world.units,world.buildings,indexBuildingFootprints(world.buildings));
  assert.notDeepEqual(plan.byWorker.get(a.id)?.point,plan.byWorker.get(b.id)?.point);
});

test('a builder travels to a damaged house before spending local timber to repair it', () => {
  const {world, kingdom, city} = setup();
  const house = world.buildings.find(b => b.cityId===city.id && b.kind==='house')!;
  world.buildings=[house];
  const worker=createUnitEntity(world,'human',house.x+18,house.z,'builder',kingdom.id,city.id,()=>.42);
  world.units=[...world.units.filter(u=>u.role==='king'),worker];
  city.food=city.water=150;
  city.wood=10;
  house.hp=house.maxHp-32;
  stepWorldSimulationTick(world);
  assert.equal(worker.workplaceId,house.id);
  assert.equal(house.hp,house.maxHp-32);
  const timber=city.wood;
  for(let i=0;i<260;i++)stepWorldMotion(world,.05,1);
  assert.ok(Math.hypot(worker.x-worker.targetX,worker.z-worker.targetZ)<1.35,
    `Builder stopped ${Math.hypot(worker.x-worker.targetX,worker.z-worker.targetZ)}m away (${worker.role}, ${worker.behaviorState})`);
  stepWorldSimulationTick(world);
  assert.equal(house.hp,house.maxHp-14,`Job ${worker.workplaceId}, role ${worker.role}, timber ${timber}, blockade ${city.siege?.blockaded}`);
  assert.equal(city.wood,timber-3);
  world.fires[house.gz*GRID_SIZE+house.gx]=1;
  const plan=planCityWork(world,city,[worker],[house],indexBuildingFootprints([house]));
  assert.equal(plan.byWorker.has(worker.id),false);
});

test('an unarmed child flees a raider without pursuing them', () => {
  const {world, kingdom, city}=setup();
  const rival=world.kingdoms[world.botKingdomId!];
  kingdom.relations[rival.id]=rival.relations[kingdom.id]='war';
  const child=createUnitEntity(world,'human',city.x+24,city.z,'child',kingdom.id,city.id,()=>.42);
  child.damage=0;
  const raider=createUnitEntity(world,'orc',child.x+7,child.z,'soldier',rival.id,rival.capitalCityId,()=>.43);
  world.units=[child,raider];
  for(let i=0;i<9;i++)stepWorldTacticalTick(world);
  assert.equal(child.behaviorState,'evacuating');
  assert.equal(child.targetUnitId,null);
});

test('famine actions staff local farms, preserve soldiers, and yield a harvest', () => {
  const {world, kingdom, city} = setup();
  const residents = world.units.filter((unit) => unit.cityId === city.id);
  for (const unit of residents) if (unit.role === 'farmer') unit.role = 'citizen';
  const army = residents.filter((unit) => unit.role === 'soldier');
  assert.equal(getSettlementFarmStaff(world, city), 0);
  assert.ok(computeCivAlerts(world).some((alert) => alert.id === 'food-' + city.id && alert.settlementId === city.id));
  assert.match(runSettlementSupplyAction(world, city.id, 'assignFarmers').toast ?? '', /Assigned [1-9]/);
  assert.ok(getSettlementFarmStaff(world, city) > 0);
  assert.ok(army.every((unit) => unit.role === 'soldier'));
  runSettlementSupplyAction(world, city.id, 'rain');
  stepWorldSimulationTick(world);
  assert.ok(city.foodIncome > 0);
  const rival = Object.values(world.cities).find((c) => c.kingdomId !== kingdom.id)!;
  assert.equal(runSettlementSupplyAction(world, rival.id, 'assignFarmers').entitiesChanged, false);
});

test('staffing uses an open farm gate and excludes farms behind a new river', () => {
  const {world, kingdom, city} = setup();
  const base = world.buildings.find((building) => building.cityId === city.id)!;
  const farm = (id: string, offset: number) => ({
    ...base, id, kind: 'farm' as const, x: city.x + offset, z: city.z,
    ...worldToGrid(city.x + offset, city.z, world.worldSize),
  });
  const near = farm('west-fields', -24);
  const far = farm('east-fields', 115);
  world.buildings = [near, far];
  const worker = createUnitEntity(world, 'human', city.x, city.z, 'citizen', kingdom.id, city.id, () => 0.42);
  world.units = [worker];
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = city.gx + 4; x <= city.gx + 12; x++) {
      const i = z * GRID_SIZE + x;
      world.heights[i] = -2;
      world.biomes[i] = BIOME_ENUM.deep_ocean;
    }
  }
  invalidateNavCache(world);
  assert.equal(runSettlementSupplyAction(world, city.id, 'assignFarmers').entitiesChanged, true);
  assert.equal(worker.workplaceId, near.id);
  assert.ok(Math.hypot(worker.targetX - near.x, worker.targetZ - near.z) > buildingRadius(near));
  assert.equal(getSettlementFarmStaff(world, city), 1);
  near.hp = 0;
  assert.equal(getSettlementFarmStaff(world, city), 0);
  assert.match(runSettlementSupplyAction(world, city.id, 'assignFarmers').toast ?? '', /clear entrance/);
});

test('farmers flee a nearby raider and return to their own farm after danger passes', () => {
  const {world, kingdom, city} = setup();
  const rival = world.kingdoms[world.botKingdomId!];
  kingdom.relations[rival.id] = rival.relations[kingdom.id] = 'war';
  const building = world.buildings.find((item) => item.cityId === city.id && item.kind === 'farm')!;
  const worker = createUnitEntity(world, 'human', building.x + 3, building.z, 'farmer', kingdom.id, city.id, () => 0.42);
  worker.workplaceId = building.id;
  const raider = createUnitEntity(world, 'orc', worker.x + 7, worker.z, 'soldier', rival.id, rival.capitalCityId, () => 0.42);
  world.units = [worker, raider];
  for (let i = 0; i < 8; i++) stepWorldTacticalTick(world);
  assert.equal(worker.behaviorState, 'evacuating');
  assert.equal(worker.targetUnitId, null);
  assert.ok(Math.hypot(worker.targetX - raider.x, worker.targetZ - raider.z) > 14);
  assert.equal(getSettlementFarmStaff(world, city), 0);
  world.units = [worker];
  for (let i = 0; i < 66; i++) stepWorldTacticalTick(world);
  assert.notEqual(worker.behaviorState, 'evacuating');
  assert.equal(worker.workplaceId, building.id);
  assert.ok(getSettlementFarmStaff(world, city) > 0);
});

test('a washed-out refuge does not turn an evacuating farmer back into active labor', () => {
  const {world, kingdom, city} = setup();
  const worker = createUnitEntity(world, 'human', city.x, city.z, 'farmer', kingdom.id, city.id, () => 0.42);
  worker.behaviorState = 'evacuating';
  worker.retreatTimer = 2.4;
  worker.targetX = city.x + 40;
  worker.targetZ = city.z;
  world.units = [worker];
  world.mode = 'sandbox';
  world.sandboxRules.unlimitedResources = true;
  assert.ok(applyWorldBoxPower(world, 'deep_ocean', worker.targetX, worker.targetZ, {sizeKey: 'M'}).heightsDirty);
  stepWorldMotion(world, .05, 1);
  assert.equal(worker.behaviorState, 'evacuating');
  assert.equal(getSettlementFarmStaff(world, city), 0);
});

test('a cash-limited relief plan funds a cistern and delivers rations for both shortages', () => {
  const {world, kingdom, city} = setup();
  kingdom.gold = 92;
  city.foodExpense = 8;
  city.waterExpense = 16;
  world.buildings = world.buildings.filter((building) => building.cityId !== city.id || building.kind !== 'granary');
  const relief = runSettlementSupplyAction(world, city.id, 'fixShortages');
  assert.match(relief.toast ?? '', /cistern/);
  assert.ok(city.food > 0 && city.water > 0);
  assert.ok(kingdom.gold >= 0 && kingdom.gold < 92);
});

test('wealthy cities can resolve empty stores and vacant farm jobs through one relief action', () => {
  const {world, kingdom, city} = setup();
  kingdom.gold = 9000;
  city.foodExpense = 29;
  city.waterExpense = 19;
  for (const unit of world.units.filter((u) => u.cityId === city.id && u.role !== 'king')) unit.role = 'child';
  city.housingCap = 50;
  const granaries = () => world.buildings.filter((b) => b.cityId === city.id && b.kind === 'granary').length;
  const before = granaries();
  const relief = runSettlementSupplyAction(world, city.id, 'fixShortages');
  assert.ok(relief.entitiesChanged);
  assert.match(relief.toast ?? '', /hired [1-6] farmers?.*Spent [1-9]/);
  assert.ok(city.food >= 40 && city.water >= 25);
  assert.ok(getSettlementFarmStaff(world, city) >= 1);
  assert.ok(granaries() > before);
  assert.ok(kingdom.gold < 9000);
  const cisterns = granaries();
  runSettlementSupplyAction(world, city.id, 'fixShortages');
  assert.equal(granaries(), cisterns, 'a second click accounts for cisterns just built');
  stepWorldSimulationTick(world);
  assert.ok(city.food > 0 && city.water > 0 && city.waterIncome > 9 && city.foodIncome > 0);
  city.siege = {attackerId: world.botKingdomId!, progress: 20, attackers: 4, defenders: 0, blockaded: true};
  assert.match(runSettlementSupplyAction(world, city.id, 'fixShortages').toast ?? '', /blockade/);
});

test('collect rain immediately, cap repeat collection, and build a working cistern', () => {
  const {world, city, kingdom} = setup();
  assert.match(runSettlementSupplyAction(world, city.id, 'rain').toast ?? '', /Rain collected/);
  assert.equal(city.water, 12);
  const essence = kingdom.essence;
  assert.equal(runSettlementSupplyAction(world, city.id, 'rain').entitiesChanged, false);
  assert.equal(kingdom.essence, essence);
  const gold = kingdom.gold;
  assert.match(runSettlementSupplyAction(world, city.id, 'buildCistern').toast ?? '', /Built Granary/);
  assert.equal(kingdom.gold, gold - 45);
  assert.ok(world.buildings.some((b) => b.cityId === city.id && b.kind === 'granary'));
  const before = city.water;
  stepWorldSimulationTick(world);
  assert.ok(city.waterIncome > 0 && city.water > before);
});

test('a citizen escapes submerged ground and abandons an unusable civilian destination', () => {
  const {world} = setup();
  world.mode = 'sandbox';
  world.sandboxRules.unlimitedResources = true;
  const actor = createUnitEntity(world, 'human', 4, 4, 'citizen', null, null, () => 0.42);
  world.units = [actor];
  actor.targetX = 4;
  actor.targetZ = 4;
  actor.waypoints = [{x: 4, z: 4}];
  actor.repathCooldown = 600;
  assert.ok(applyWorldBoxPower(world, 'deep_ocean', 4, 4, {sizeKey: 'M'}).heightsDirty);
  assert.ok(!isPointWalkable(world, 4, 4));
  for (let i = 0; i < 460; i++) stepWorldMotion(world, 0.05, 4);
  assert.ok(isPointWalkable(world, actor.x, actor.z));
  assert.ok(isPointWalkable(world, actor.targetX, actor.targetZ));
  assert.ok(Math.hypot(actor.x - 4, actor.z - 4) > 14);
});

test('terrain edits invalidate a stale route without discarding the reachable destination', () => {
  const {world} = setup();
  world.mode = 'sandbox';
  world.sandboxRules.unlimitedResources = true;
  const actor = createUnitEntity(world, 'human', -20, 0, 'soldier', null, null, () => 0.42);
  world.units = [actor];
  actor.targetX = 95; actor.targetZ = 0;
  actor.waypoints = [{x: 35, z: 0}];
  actor.repathCooldown = 100;
  applyWorldBoxPower(world, 'deep_ocean', 35, 0, {sizeKey: 'S'});
  stepWorldMotion(world, 0.05, 1);
  assert.ok(!actor.waypoints.some((p) => p.x === 35 && p.z === 0));
  assert.equal(actor.targetX, 95);
  const {gx, gz} = worldToGrid(35, 0, world.worldSize);
  assert.ok(world.heights[gz * GRID_SIZE + gx] < 0);
  assert.ok(isPointWalkable(world, gridToWorld(gx + 5, gz, world.worldSize).x, 0));
});

test('large reserves with a negative water balance report their actual runway and can buy water', () => {
  const {world, city, kingdom} = setup();
  city.water = 170;
  city.waterIncome = 10.8;
  city.waterExpense = 13.4;
  const alert = computeCivAlerts(world).find((item) => item.id === 'water-' + city.id)!;
  assert.match(alert.title, /Water Deficit/);
  assert.match(alert.detail, /65 mo of reserves/);
  assert.match(alert.suggestion, /Build a cistern/);
  assert.ok(getCityCisternContribution(world, city) > 4);
  city.water = 100;
  const building = world.buildings.find((item) => item.cityId === city.id)!;
  world.buildings.push({...building, id: 'water-market', kind: 'market'});
  const gold = kingdom.gold;
  assert.equal(runSettlementSupplyAction(world, city.id, 'buyWater').entitiesChanged, true);
  assert.equal(city.water, 125);
  assert.ok(kingdom.gold < gold);
  const price = kingdom.gold;
  assert.equal(runSettlementSupplyAction(world, city.id, 'buyWater').entitiesChanged, false);
  assert.equal(kingdom.gold, price);
  assert.equal(city.water, 125);
});

test('a worker with a legacy destination inside a farm moves to a reachable entrance', () => {
  const {world, city, kingdom} = setup();
  const farm = world.buildings.find((item) => item.cityId === city.id && item.kind === 'farm')!;
  const position = {x: farm.x + buildingRadius(farm) + 0.8, z: farm.z};
  const worker = createUnitEntity(world, 'human', position.x, position.z, 'farmer', kingdom.id, city.id, () => 0.42);
  worker.targetX = farm.x;
  worker.targetZ = farm.z;
  world.units = world.units.filter((unit) => unit.cityId !== city.id || unit.role !== 'farmer');
  world.units.push(worker);
  city.water = 65;
  stepWorldSimulationTick(world);
  assert.ok(Math.hypot(worker.targetX - farm.x, worker.targetZ - farm.z) > buildingRadius(farm));
  assert.ok(worker.actionTimer > 0);
});
