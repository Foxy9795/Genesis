import assert from 'node:assert/strict';
import test from 'node:test';
import {createSeededRng} from '../sim/noise';
import {estimateBrushAction} from '../sim/pricing';
import {hydrateSavedWorld, saveWorldBoxSnapshotAsync, serializeWorldState} from '../sim/storage';
import {BIOME_ENUM, createUnitEntity, foundKingdomAtTile, generateWorldBoxWorld, GRID_SIZE, WORLD_SIZE_PRESETS, worldToGrid} from '../sim/worldBoxGen';
import {
  applyWorldBoxPower, computeFarmYield, getCityFoodCapacity, quoteMarketTrade, setKingdomTaxRate,
  stepWorldSimulationTick, stepWorldTacticalTick, tradeCityResource, triggerExplosion,
} from '../sim/worldBoxSim';
import type {BuildingKind} from '../types';

const rng = createSeededRng(76251).next;

test('starting farms use their actual tiles and crop coverage at four world scales', () => {
  for (const worldSizePreset of Object.keys(WORLD_SIZE_PRESETS)) {
    const w = generateWorldBoxWorld('Continents', 22601, 0, 1, 0, {genConfig: {worldSizePreset: worldSizePreset as never}});
    w.heights.fill(1.2);
    w.biomes.fill(BIOME_ENUM.plains);
    const city = foundKingdomAtTile(w, 182, 68, 'human', rng, {faction: 'player'})!;
    const farms = w.buildings.filter((b) => b.cityId === city.id && b.kind === 'farm');
    assert.equal(farms.length, 2);
    for (const farm of farms) {
      assert.deepEqual({gx: farm.gx, gz: farm.gz}, worldToGrid(farm.x, farm.z, w.worldSize));
      assert.equal(w.crops[farm.gz * GRID_SIZE + farm.gx], 1);
    }
  }
});

test('real farm yields respond to workers, water, winter and fully depleted soil', () => {
  const w = generateWorldBoxWorld('Continents', 88134, 0, 1, 1);
  const farm = w.buildings.find((b) => b.kind === 'farm')!;
  const city = w.cities[farm.cityId];
  const k = w.kingdoms[city.kingdomId];
  const tile = farm.gz * GRID_SIZE + farm.gx;
  w.biomes[tile] = BIOME_ENUM.plains;
  w.fertility[tile] = 0.8;
  city.water = 100;
  const rich = computeFarmYield(w, city, k, farm, 2, 0.6, 'Summer').food;
  assert.ok(rich > 0);
  assert.equal(computeFarmYield(w, city, k, farm, 0, 0.6, 'Summer').food, 0);
  const winter = computeFarmYield(w, city, k, farm, 2, 0.6, 'Winter').food;
  assert.ok(Math.abs(winter / rich - 0.48) < 1e-8);
  city.water = 0;
  assert.ok(computeFarmYield(w, city, k, farm, 2, 0.6, 'Summer').food < rich);
  city.water = 100;
  w.fertility[tile] = 0;
  const depleted = computeFarmYield(w, city, k, farm, 2, 0.6, 'Summer').food;
  w.fertility[tile] = 0.15;
  assert.ok(Math.abs(depleted - computeFarmYield(w, city, k, farm, 2, 0.6, 'Summer').food) < 1e-6);
});

test('market buys and sells transfer exact quoted resources and gold', () => {
  const w = generateWorldBoxWorld('Continents', 82004, 0, 1, 1);
  const c = Object.values(w.cities)[0];
  const k = w.kingdoms[c.kingdomId];
  w.buildings.push({...w.buildings[0], id: 'market-in-test', cityId: c.id, kingdomId: k.id, kind: 'market'});
  const wood = c.wood;
  const gold = k.gold;
  const buyCost = quoteMarketTrade(w, 'wood', 'buy', 5).gold;
  assert.ok(tradeCityResource(w, k.id, c.id, 'wood', 'buy', 5).ok);
  assert.equal(c.wood, wood + 5);
  assert.equal(k.gold, gold - buyCost);
  const proceeds = quoteMarketTrade(w, 'wood', 'sell', 5).gold;
  assert.ok(tradeCityResource(w, k.id, c.id, 'wood', 'sell', 5).ok);
  assert.equal(c.wood, wood);
  assert.equal(k.gold, gold - buyCost + proceeds);
  assert.equal(k.econBreakdown.tradeIncome, proceeds - buyCost);
  assert.equal(tradeCityResource(w, k.id, c.id, 'wood', 'sell', c.wood + 1).ok, false);
  assert.equal(c.wood, wood);
});

test('monthly multi-city treasury applies all revenue and expenses once', () => {
  for (const reverse of [false, true]) {
    const w = generateWorldBoxWorld('Continents', 21072, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
    w.matchPhase = 'setup';
    w.heights.fill(1.2);
    w.biomes.fill(BIOME_ENUM.plains);
    const id = w.playerKingdomId!;
    const k = w.kingdoms[id];
    const home = w.cities[k.capitalCityId!];
    const other = {...home, id: 'fixture-city', numericId: w.nextTerritoryId++, x: home.x + 60, isCapital: false};
    w.cities = reverse ? {[other.id]: other, ...w.cities} : {...w.cities, [other.id]: other};
    const base = w.buildings.find((b) => b.cityId === home.id)!;
    for (let i = 0; i < 20; i++) w.buildings.push({...base, id: 'upkeep-' + i, kind: 'tower', cityId: other.id, x: other.x});
    w.buildings.push({...base, id: 'temple-in-test', kind: 'sanctuary'});
    home.food = 150;
    other.food = 0;
    k.gold = 2;
    k.essence = 30;
    setKingdomTaxRate(w, id, 'high');
    stepWorldSimulationTick(w);
    assert.ok(k.econBreakdown.taxIncome > 0 && k.econBreakdown.buildingUpkeep >= 7 - 1e-8);
    assert.ok(Math.abs(k.gold - Math.max(0, 2 + k.netGoldRate)) < 1e-8);
    assert.ok(Math.abs(k.essence - (30 + k.netEssenceRate)) < 1e-8);
    assert.ok(k.netEssenceRate > 0.5);
  }
});

test('finite displayed brush prices match deductions and failed casts consume nothing', () => {
  const w = generateWorldBoxWorld('Continents', 16390, 0, 1, 1, {mode: 'sandbox', sandboxRules: {unlimitedResources: false}});
  const c = Object.values(w.cities)[0];
  w.playerKingdomId = c.kingdomId;
  const k = w.kingdoms[c.kingdomId];
  w.heights.fill(1.2);
  w.trees.fill(0);
  k.essence = 300;
  for (const sizeKey of ['S','M','L','XL','XXL'] as const) {
    const opts = {sizeKey, strength: 1.25};
    const before = k.essence;
    const quote = estimateBrushAction(w, 'raise_land', c.x, c.z, opts);
    assert.ok(quote.affordable);
    assert.ok(applyWorldBoxPower(w, 'raise_land', c.x, c.z, opts).heightsDirty);
    assert.equal(k.essence, before - quote.essenceCost);
  }
  const before = k.gold;
  const far = w.worldSize / 2 + 1;
  assert.equal(applyWorldBoxPower(w, 'build_farm', far, far, {sizeKey: 'S'}).entitiesChanged, false);
  assert.equal(k.gold, before);
  w.playerKingdomId = null;
  const center = w.heights[120 * GRID_SIZE + 120];
  const unfunded = applyWorldBoxPower(w, 'raise_land', 0, 0, {sizeKey: 'S'});
  assert.equal(unfunded.heightsDirty, undefined);
  assert.equal(w.heights[120 * GRID_SIZE + 120], center);
});

test('save reports failure if no persistence backend accepts the snapshot', async () => {
  const w = generateWorldBoxWorld('Continents', 11182, 0, 1, 1);
  const result = await saveWorldBoxSnapshotAsync(w, 'unavailable persistence');
  assert.equal(result.ok, false);
  assert.match(result.message, /unavailable or full/);
});

function sandboxWithRival() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  world.mode = 'sandbox';
  world.matchPhase = 'active';
  world.sandboxRules.unlimitedResources = false;
  world.heights.fill(1.2);
  world.biomes.fill(BIOME_ENUM.plains);
  const player = world.kingdoms[world.playerKingdomId!];
  const rival = world.kingdoms[world.botKingdomId!];
  player.essence = 400;
  const home = world.cities[player.capitalCityId!];
  const other = world.cities[rival.capitalCityId!];
  player.relations[rival.id] = rival.relations[player.id] = 'war';
  return {world, player, rival, home, other};
}

test('large round trips cannot mint gold and food overflow rejects the whole order', () => {
  const {world, player, home} = sandboxWithRival();
  world.buildings.push({...world.buildings.find((b) => b.cityId === home.id)!, id: 'market', kind: 'market'});
  world.market.demandMult.ore = 0.55;
  player.gold = 10_000;
  const ore = home.ore;
  assert.ok(tradeCityResource(world, player.id, home.id, 'ore', 'buy', 325).ok);
  assert.ok(tradeCityResource(world, player.id, home.id, 'ore', 'sell', 325).ok);
  assert.equal(home.ore, ore);
  assert.ok(player.gold < 10_000);
  const remainingGold = player.gold;
  const capacity = getCityFoodCapacity(world.buildings.filter((b) => b.cityId === home.id && b.kind === 'granary').length);
  home.food = capacity - 1;
  assert.equal(tradeCityResource(world, player.id, home.id, 'food', 'buy', 5).ok, false);
  assert.equal(home.food, capacity - 1);
  assert.equal(player.gold, remainingGold);
  assert.ok(tradeCityResource(world, player.id, home.id, 'food', 'buy', 1).ok);
  assert.equal(home.food, capacity);
});

test('legacy snapshots with partial market and treasury data still support trading', () => {
  const {world, player} = sandboxWithRival();
  const payload = serializeWorldState(world);
  payload.market = {history: null, demandMult: {food: 0.85, ore: 'broken'}};
  payload.kingdoms[player.id].econBreakdown = {taxIncome: 12};
  const save = hydrateSavedWorld(payload)!;
  assert.equal(save.market.demandMult.food, 0.85);
  assert.equal(save.market.demandMult.ore, 1);
  assert.ok(quoteMarketTrade(save, 'wood', 'buy', 5).gold > 0);
  assert.equal(save.kingdoms[player.id].econBreakdown.taxIncome, 12);
  assert.equal(save.kingdoms[player.id].econBreakdown.tradeIncome, 0);
});

test('workers replant later farms and bypass exhausted mines', () => {
  const {world, player, home} = sandboxWithRival();
  const base = world.buildings.find((b) => b.cityId === home.id)!;
  const workplace = (kind: BuildingKind, offset: number) => {
    const x = home.x + offset;
    const z = home.z;
    return {...base, ...worldToGrid(x, z, world.worldSize), x, z, kind, id: kind + offset};
  };
  const firstFarm = workplace('farm', -42);
  const secondFarm = workplace('farm', 42);
  const emptyMine = workplace('mine', -65);
  const producingMine = workplace('mine', 65);
  world.buildings = [base, firstFarm, secondFarm, emptyMine, producingMine];
  const cropTile = secondFarm.gz * GRID_SIZE + secondFarm.gx;
  world.crops.fill(0);
  world.ore.fill(0);
  world.starIron.fill(0);
  world.ore[producingMine.gz * GRID_SIZE + producingMine.gx] = 0.9;
  const farmers = [firstFarm, firstFarm, secondFarm, secondFarm].map(({x, z}) =>
    createUnitEntity(world, 'human', x, z, 'farmer', player.id, home.id, rng),
  );
  const miner = createUnitEntity(world, 'human', home.x, home.z, 'miner', player.id, home.id, rng);
  world.units = [...farmers, miner];
  stepWorldSimulationTick(world);
  assert.ok(world.crops[cropTile] > 0);
  assert.ok(Math.abs(miner.targetX - producingMine.x) < 3);
  assert.ok(player.econBreakdown.mineIncome > 0);
  assert.ok(Math.abs(home.waterExpense - (5 * 0.2 + 2 * 0.42)) < 1e-8);
});

test('Madness refreshes immediately, causes unrest and stops after Blessing', () => {
  const {world, player, home} = sandboxWithRival();
  const residents = world.units.filter((u) => u.cityId === home.id).slice(0, 5);
  assert.equal(residents.length, 5);
  for (const unit of residents) Object.assign(unit, {x: home.x, z: home.z});
  home.unrest = 0;
  assert.equal(applyWorldBoxPower(world, 'madness', home.x, home.z, {sizeKey: 'S'}).entitiesChanged, true);
  assert.ok(residents.every((u) => u.traits.includes('Mad')));
  const spent = player.essence;
  assert.equal(applyWorldBoxPower(world, 'madness', home.x, home.z, {sizeKey: 'S'}).entitiesChanged, false);
  assert.equal(player.essence, spent);
  stepWorldSimulationTick(world);
  assert.ok(home.unrest >= 8, String(home.unrest));
  assert.equal(applyWorldBoxPower(world, 'blessing', home.x, home.z, {sizeKey: 'S'}).entitiesChanged, true);
  assert.ok(residents.every((u) => u.traits.includes('Blessed') && !u.traits.includes('Mad')));
  const afterCure = home.unrest;
  stepWorldSimulationTick(world);
  assert.ok(home.unrest < afterCure);
});

test('divine Peace improves market output and morale, and Whisper War refreshes both steps', () => {
  const {world, player, rival, home, other} = sandboxWithRival();
  world.buildings.push({...world.buildings.find((b) => b.cityId === home.id)!, id: 'market', kind: 'market'});
  const baseline = structuredClone(world);
  player.morale = home.morale = 70;
  assert.equal(applyWorldBoxPower(world, 'friendship', home.x, home.z, {sizeKey: 'S'}).entitiesChanged, true);
  assert.equal(player.relations[rival.id], 'friendly');
  assert.equal(rival.relations[player.id], 'friendly');
  assert.equal(player.morale, 76);
  assert.equal(home.morale, 76);
  const essence = player.essence;
  assert.equal(applyWorldBoxPower(world, 'friendship', home.x, home.z, {sizeKey: 'S'}).entitiesChanged, false);
  assert.equal(player.essence, essence);
  stepWorldSimulationTick(world);
  stepWorldSimulationTick(baseline);
  assert.ok(player.econBreakdown.marketIncome > baseline.kingdoms[player.id].econBreakdown.marketIncome);
  assert.equal(applyWorldBoxPower(world, 'whisper_war', home.x, home.z, {sizeKey: 'S'}).entitiesChanged, true);
  assert.equal(world.whisperOriginKingdomId, player.id);
  assert.equal(applyWorldBoxPower(world, 'whisper_war', other.x, other.z, {sizeKey: 'S'}).entitiesChanged, true);
  assert.equal(world.whisperOriginKingdomId, null);
  assert.equal(player.relations[rival.id], 'war');
});

test('wild UFOs engage and shoot at nearby targets', () => {
  const {world, player, home} = sandboxWithRival();
  const ufo = createUnitEntity(world, 'ufo', home.x, home.z, 'beast', null, null, rng);
  const defender = createUnitEntity(world, 'human', home.x + 4, home.z, 'citizen', player.id, home.id, rng);
  world.units = [ufo, defender];
  let fired = false;
  for (let tick = 0; tick < 80 && !fired; tick++) {
    stepWorldTacticalTick(world);
    fired = world.projectiles.some((shot) => shot.shooterUnitId === ufo.id);
  }
  assert.ok(fired);
});

test('nearby allied skeletons reduce settlement morale', () => {
  const {world, player, home} = sandboxWithRival();
  const baseline = structuredClone(world);
  for (let i = 0; i < 5; i++) {
    world.units.push(createUnitEntity(world, 'skeleton', home.x, home.z, 'beast', player.id, home.id, rng));
  }
  stepWorldSimulationTick(world);
  stepWorldSimulationTick(baseline);
  assert.ok(home.morale < baseline.cities[home.id].morale);
});

test('overlapping blasts pay once for an enemy and nothing for allied units or livestock', () => {
  const {world, player, rival, home} = sandboxWithRival();
  const enemy = createUnitEntity(world, 'orc', home.x, home.z, 'soldier', rival.id, null, rng);
  const ally = createUnitEntity(world, 'human', home.x, home.z, 'soldier', player.id, home.id, rng);
  const sheep = createUnitEntity(world, 'sheep', home.x, home.z, 'beast', null, null, rng);
  world.units = [enemy, ally, sheep];
  for (const unit of world.units) unit.hp = 1;
  const startingGold = player.gold;
  for (let blast = 0; blast < 2; blast++) triggerExplosion(world, home.x, home.z, 4, 1, '#fff', false, player.id, false, false, 1, true);
  assert.ok(world.units.every((unit) => unit.hp <= 0));
  assert.equal(player.gold, startingGold + 4);
});
