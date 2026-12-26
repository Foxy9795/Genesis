import assert from 'node:assert/strict';
import test from 'node:test';
import {addSupplyRoute, removeSupplyRoute, runSupplyRoutes} from '../sim/supplyRoutes';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {BIOME_ENUM, generateWorldBoxWorld, GRID_SIZE, worldToGrid} from '../sim/worldBoxGen';

function villages() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  world.mode = 'sandbox';
  world.heights.fill(1.1);
  world.biomes.fill(BIOME_ENUM.plains);
  const owner = world.playerKingdomId!;
  const capital = world.cities[world.kingdoms[owner].capitalCityId!];
  Object.assign(capital, {food: 71, water: 100, population: 10, x: -75, z: 0});
  const second = {...capital, id: 'second', name: 'Springford', x: 15, food: 1, water: 9};
  const third = {...capital, id: 'third', name: 'Meadowbank', x: 105, food: 1, water: 7};
  world.cities[second.id] = second;
  world.cities[third.id] = third;
  return {world, owner, capital, second, third};
}

test('monthly supply roads conserve cargo and protect a shared source reserve', () => {
  const {world, owner, capital, second, third} = villages();
  assert.ok(addSupplyRoute(world, owner, capital.id, second.id, 'food').ok);
  assert.ok(!addSupplyRoute(world, owner, third.id, second.id, 'food').ok);
  assert.ok(addSupplyRoute(world, owner, capital.id, third.id, 'food').ok);
  assert.ok(addSupplyRoute(world, owner, capital.id, second.id, 'water').ok);
  runSupplyRoutes(world);
  assert.deepEqual(world.supplyRoutes?.map((road) => road.delivered), [28, 13, 16]);
  assert.equal(capital.food, 30);
  assert.equal(capital.food + second.food + third.food, 73);
  assert.equal(capital.water + second.water + third.water, 116);
  runSupplyRoutes(world);
  assert.deepEqual(world.supplyRoutes?.map((road) => road.status), ['reserves-low', 'reserves-low', 'stocked']);
});

test('road stops when a river cuts it, resumes after repairs, and halts on capture', () => {
  const {world, owner, capital, second} = villages();
  assert.ok(addSupplyRoute(world, owner, capital.id, second.id, 'food').ok);
  const channel = worldToGrid(-30, 0, world.worldSize).gx;
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = channel - 1; x <= channel + 1; x++) world.heights[z * GRID_SIZE + x] = -3;
  }
  runSupplyRoutes(world);
  assert.equal(world.supplyRoutes?.[0].status, 'blocked');
  assert.equal(second.food, 1);
  world.heights.fill(1.1);
  runSupplyRoutes(world);
  assert.equal(second.food, 29);
  second.kingdomId = world.botKingdomId!;
  runSupplyRoutes(world);
  assert.equal(world.supplyRoutes?.[0].status, 'lost');
  assert.equal(capital.food, 43);
});

test('road orders survive checkpoint and forecast cloning and can only be closed by their owner', () => {
  const {world, owner, capital, second} = villages();
  assert.ok(addSupplyRoute(world, owner, capital.id, second.id, 'water').ok);
  const id = world.supplyRoutes![0].id;
  const clone = hydrateSavedWorld(serializeWorldState(world))!;
  assert.deepEqual(clone.supplyRoutes, world.supplyRoutes);
  removeSupplyRoute(clone, world.botKingdomId!, id);
  assert.equal(clone.supplyRoutes?.length, 1);
  removeSupplyRoute(clone, owner, id);
  assert.equal(clone.supplyRoutes?.length, 0);
  assert.equal(world.supplyRoutes?.length, 1);
  const malformed = serializeWorldState(world);
  malformed.supplyRoutes[0].path[0].x = Infinity;
  assert.deepEqual(hydrateSavedWorld(malformed)?.supplyRoutes, []);
});
