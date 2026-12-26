import assert from 'node:assert/strict';
import test from 'node:test';
import {floodDepth} from '../sim/flooding';
import {isPointWalkable, isSegmentWalkable} from '../sim/pathfinding';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {BIOME_ENUM, createUnitEntity, generateWorldBoxWorld, GRID_SIZE, gridToWorld} from '../sim/worldBoxGen';
import {applyWorldBoxPower, stepWorldTacticalTick} from '../sim/worldBoxSim';

function basin() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  world.mode = 'sandbox';
  world.sandboxRules.unlimitedResources = true;
  world.heights.fill(1);
  world.biomes.fill(BIOME_ENUM.plains);
  world.fires.fill(0);
  world.units = [];
  world.buildings = [];
  const col = 120;
  const row = 120;
  const tile = row * GRID_SIZE + col;
  const point = gridToWorld(col, row, world.worldSize);
  return {world, col, row, tile, point};
}

test('flood fills connected basins, preserves terrain, threatens ground units, and saves until drainage', () => {
  const {world, col, row, tile, point} = basin();
  for (let i = -9; i <= 9; i++) world.heights[(row + i) * GRID_SIZE + col + 1] = 5;
  world.crops[tile] = 1;
  world.fires[tile] = 1;
  const soldier = createUnitEntity(world, 'human', point.x, point.z, 'soldier', null, null, () => 0.5);
  const dragon = createUnitEntity(world, 'dragon', point.x, point.z, 'beast', null, null, () => 0.5);
  world.units.push(soldier, dragon);
  const health = [soldier.hp, dragon.hp];
  const result = applyWorldBoxPower(world, 'flood', point.x, point.z, {sizeKey: 'XL'});
  assert.equal(result.entitiesChanged, true);
  assert.ok(floodDepth(world, tile) > 0.7);
  assert.equal(floodDepth(world, tile + 2), 0);
  assert.equal(world.crops[tile], 0);
  assert.equal(world.fires[tile], 0);
  assert.equal(world.heights[tile], 1);
  assert.equal(isPointWalkable(world, point.x, point.z), false);
  const west = gridToWorld(col - 9, row, world.worldSize);
  assert.equal(isSegmentWalkable(world, west.x, west.z, point.x, point.z), false);
  for (let tick = 0; tick < 20; tick++) stepWorldTacticalTick(world);
  assert.ok(soldier.hp < health[0]);
  assert.equal(dragon.hp, health[1]);
  const saved = hydrateSavedWorld(serializeWorldState(world))!;
  assert.equal(floodDepth(saved, tile), floodDepth(world, tile));
  for (let tick = 0; tick < 100 && saved.floods.length; tick++) stepWorldTacticalTick(saved, 0.05, 8);
  assert.equal(saved.floods.length, 0);
  assert.equal(isPointWalkable(saved, point.x, point.z), true);
});

test('a coastal cyclone inundates adjacent low terrain', () => {
  const {world, point, tile} = basin();
  world.heights[tile] = 0;
  world.heights[tile + 1] = 0.31;
  applyWorldBoxPower(world, 'tornado', point.x, point.z, {sizeKey: 'M'});
  assert.ok(world.tornadoes.length > 0);
  assert.equal(world.floods[0]?.source, 'surge');
  assert.ok(floodDepth(world, tile + 1) > 0.6);
});

test('rain saturates low ground and invalid flood sites use no essence', () => {
  const {world, point, tile} = basin();
  world.moisture.fill(1);
  applyWorldBoxPower(world, 'rain_cloud', point.x, point.z, {sizeKey: 'M'});
  world.weatherZones[0].vx = world.weatherZones[0].vz = 0;
  world.weatherZones[0].life = 7.99;
  stepWorldTacticalTick(world);
  assert.equal(world.floods[0]?.source, 'rain');

  const invalid = basin().world;
  invalid.mode = 'versus_bot';
  invalid.heights[tile] = 8;
  const king = invalid.kingdoms[invalid.playerKingdomId!];
  king.essence = 100;
  const result = applyWorldBoxPower(invalid, 'flood', point.x, point.z, {sizeKey: 'M'});
  assert.equal(result.entitiesChanged, false);
  assert.equal(king.essence, 100);
});
