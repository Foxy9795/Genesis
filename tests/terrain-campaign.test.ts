import assert from 'node:assert/strict';
import test from 'node:test';
import type {City, WorldBoxState} from '../types';
import {chooseBorderDiplomacy, hasSuppliedArmy, selectAssaultTarget} from '../sim/campaign';
import {stepCivilizationController, type CivActionBridge} from '../sim/civAi';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {invalidateNavCache} from '../sim/pathfinding';
import {
  BIOME_ENUM, canGrowCrops, createUnitEntity, generateWorldBoxWorld, gridToWorld, GRID_SIZE,
  sampleGroundSupport, sampleRenderedTerrainHeight, worldToGrid,
} from '../sim/worldBoxGen';
import {applyWorldBoxPower, issueMilitaryOrder, setKingdomDiplomacy, stepWorldSimulationTick} from '../sim/worldBoxSim';

function flat(): WorldBoxState {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  world.heights.fill(1.25);
  world.biomes.fill(BIOME_ENUM.plains);
  world.moisture.fill(0.42);
  world.fertility.fill(0.66);
  world.trees.fill(0);
  return world;
}

function moveCity(world: WorldBoxState, city: City, x: number, z: number): City {
  Object.assign(city, {x, z}, worldToGrid(x, z, world.worldSize));
  return city;
}

function cutLand(world: WorldBoxState) {
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 118; x <= 121; x++) world.heights[z * GRID_SIZE + x] = -3;
  }
  invalidateNavCache(world);
}

test('terrain brushes reconcile elevation, foliage, moisture and crop eligibility', () => {
  const world = flat();
  world.mode = 'sandbox';
  world.sandboxRules.unlimitedResources = true;
  const gx = 120;
  const gz = 120;
  const tile = gz * GRID_SIZE + gx;
  const position = gridToWorld(gx, gz, world.worldSize);
  const paint = (power: Parameters<typeof applyWorldBoxPower>[1]) =>
    applyWorldBoxPower(world, power, position.x, position.z, {sizeKey: 'S', strength: 1.65, density: 'dense'});

  assert.ok(paint('plant_wheat').floraDirty);
  assert.ok(world.crops[tile] > 0);
  assert.ok(paint('forest_soil').floraDirty);
  assert.equal(world.biomes[tile], BIOME_ENUM.forest);
  assert.equal(world.crops[tile], 0);
  assert.ok(world.moisture[tile] >= 0.72);

  assert.ok(paint('gravel_soil').terrainDirty);
  assert.equal(world.heights[tile], 1.25);
  assert.equal(world.biomes[tile], BIOME_ENUM.gravel);
  assert.equal(hydrateSavedWorld(serializeWorldState(world))?.biomes[tile], BIOME_ENUM.gravel);
  assert.ok(world.fertility[tile] < 0.25);
  assert.equal(canGrowCrops(world, tile), false);
  assert.equal(paint('plant_wheat').terrainDirty, false);

  assert.ok(paint('plains').floraDirty);
  assert.equal(world.biomes[tile], BIOME_ENUM.plains);
  assert.ok(world.fertility[tile] >= 0.75);
  assert.ok(paint('plant_wheat').terrainDirty);
  assert.ok(paint('sand').terrainDirty);
  assert.equal(world.biomes[tile], BIOME_ENUM.sand);
  assert.ok(world.moisture[tile] < 0.33);
  assert.equal(world.crops[tile], 0);
  assert.ok(paint('raise_land').heightsDirty);
  assert.equal(world.biomes[tile], BIOME_ENUM.sand);

  world.heights[tile + 1] = -1;
  assert.ok(paint('flatten_land').heightsDirty);
  assert.ok(world.heights[tile + 1] > 0.15);
  assert.equal(world.biomes[tile + 1], BIOME_ENUM.plains);

  world.trees[tile] = 1;
  world.crops[tile] = 1;
  world.fires[tile] = 1;
  world.territory[tile] = 7;
  assert.ok(paint('deep_ocean').heightsDirty);
  assert.deepEqual([world.trees[tile], world.crops[tile], world.fires[tile], world.territory[tile]], [0, 0, 0, 0]);
  assert.equal(world.biomes[tile], BIOME_ENUM.deep_ocean);
  assert.equal(canGrowCrops(world, tile), false);
});

test('figure support follows the uphill edge of the rendered ground at every mesh detail level', () => {
  const world = flat();
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) world.heights[z * GRID_SIZE + x] = x < 120 ? 2 : 4;
  }
  for (const segments of [128, 192, 256]) {
    const center = sampleRenderedTerrainHeight(world, 0, 0, segments);
    assert.equal(sampleGroundSupport(world, 0, 0, 0, 0, segments), center);
    assert.ok(sampleGroundSupport(world, 0, 0, 0, 0.7, segments) > center);
  }
});

test('campaigns choose reachable objectives and require healthy troops and stocked bases', () => {
  const world = flat();
  const bot = world.kingdoms[world.botKingdomId!];
  const player = world.kingdoms[world.playerKingdomId!];
  const base = moveCity(world, world.cities[bot.capitalCityId!], -65, 0);
  const acrossWater = moveCity(world, world.cities[player.capitalCityId!], 65, 0);
  const reachable = moveCity(world, {...acrossWater, id: 'western-fort'}, -230, 0);
  base.food = base.water = 100;
  const unit = createUnitEntity(world, 'orc', base.x, base.z, 'soldier', bot.id, base.id, () => 0.5);
  assert.ok(hasSuppliedArmy([unit], 1));
  unit.supply = 20;
  assert.equal(hasSuppliedArmy([unit], 1), false);
  cutLand(world);
  assert.equal(selectAssaultTarget(world, [base], [acrossWater, reachable])?.id, reachable.id);
  base.water = 10;
  assert.equal(selectAssaultTarget(world, [base], [reachable]), undefined);
});

test('border buildup escalates after a warning and an exhausted kingdom can end the war', () => {
  const world = flat();
  world.mode = 'sandbox';
  const militarist = world.kingdoms[world.botKingdomId!];
  const neighbor = world.kingdoms[world.playerKingdomId!];
  const left = moveCity(world, world.cities[militarist.capitalCityId!], -65, 0);
  const right = moveCity(world, world.cities[neighbor.capitalCityId!], 65, 0);
  militarist.personality = 'Militaristic';
  militarist.gold = 100;
  militarist.morale = 80;
  militarist.warExhaustion = 0;
  left.food = left.water = right.food = right.water = 80;
  world.units = Array.from({length: 6}, () =>
    createUnitEntity(world, 'orc', left.x, left.z, 'soldier', militarist.id, left.id, () => 0.5));
  setKingdomDiplomacy(world, neighbor.id, militarist.id, 'peace');
  const decide = () => chooseBorderDiplomacy(world, neighbor, militarist, [right], [left]);
  const warning = decide();
  assert.equal(warning?.relation, 'suspicious');
  setKingdomDiplomacy(world, neighbor.id, militarist.id, warning!.relation, warning!.cause);
  const declaration = decide();
  assert.equal(declaration?.relation, 'war');
  assert.equal(declaration?.initiatorId, militarist.id);
  setKingdomDiplomacy(world, militarist.id, neighbor.id, declaration!.relation, declaration!.cause);
  assert.ok(issueMilitaryOrder(world, militarist.id, 'rally', right.x, right.z).ok);
  militarist.warExhaustion = 60;
  const ceasefire = decide();
  assert.equal(ceasefire?.cause, 'War exhaustion');
  setKingdomDiplomacy(world, neighbor.id, militarist.id, ceasefire!.relation, ceasefire!.cause);
  assert.equal(militarist.militaryOrder?.type, 'none');
  assert.equal(militarist.stance, 'balanced');
  cutLand(world);
  assert.equal(decide(), null);
});

test('Rival God honors a truce even with an attack trigger and enough essence', () => {
  const world = flat();
  const rival = world.kingdoms[world.botKingdomId!];
  setKingdomDiplomacy(world, world.playerKingdomId!, rival.id, 'peace');
  world.month = 3;
  rival.essence = 400;
  world.botAi.powerCooldown = 0;
  world.botAi.observedPlayerPowers.build_tower = 10;
  stepWorldSimulationTick(world);
  assert.equal(world.month, 4);
  assert.equal(rival.relations[world.playerKingdomId!], 'peace');
  assert.equal(world.botAi.activeStrategy, 'Building Reserves');
  assert.equal(world.botAi.powerCooldown, 0);
  assert.notEqual(rival.militaryOrder?.type, 'rally');
});

test('civilization aid crosses connected land and conserves reserves, even when the sender has a dock', () => {
  const world = flat();
  world.mode = 'sandbox';
  const kingdom = world.kingdoms[world.botKingdomId!];
  const sender = moveCity(world, world.cities[kingdom.capitalCityId!], -65, 10);
  const receiver = moveCity(world, {...sender, id: 'outpost', isCapital: false}, 65, 10);
  world.cities[receiver.id] = receiver;
  sender.food = sender.water = 130;
  receiver.food = receiver.water = 0;
  const building = world.buildings.find((b) => b.cityId === sender.id)!;
  world.buildings.push({...building, kind: 'dock', id: 'home-dock'});
  const actions: CivActionBridge = {
    buildAt: () => false, foundColonyAt: () => false, recruitSquad: () => false, tradeResource: () => false,
    startResearch: () => false, canStartResearch: () => false, setDiplomacy: () => {}, setStance: () => {},
  };
  cutLand(world);
  stepCivilizationController(world, kingdom, () => 0.8, actions);
  assert.deepEqual([sender.food, sender.water], [130, 130]);
  assert.equal(receiver.water, 0);
  receiver.food = 0;

  world.heights.fill(1.25);
  invalidateNavCache(world);
  stepCivilizationController(world, kingdom, () => 0.8, actions);
  assert.deepEqual([receiver.food, receiver.water], [18, 20]);
  assert.equal(sender.food + receiver.food, 130);
  assert.equal(sender.water + receiver.water, 130);
});
