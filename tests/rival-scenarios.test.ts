import assert from 'node:assert/strict';
import test from 'node:test';
import type {City, WorldBoxState} from '../types';
import {createDraftConquest} from '../sim/conquestDraft';
import {isNavalWater, launchNavalExpedition} from '../sim/navalCampaign';
import {invalidateNavCache} from '../sim/pathfinding';
import {assessAssault, assessRivalHome, chooseVisibleStrike} from '../sim/rivalStrategy';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {createKingdomVisibility} from '../sim/visibility';
import {BIOME_ENUM, createUnitEntity, generateWorldBoxWorld, GRID_SIZE, gridToWorld, worldToGrid} from '../sim/worldBoxGen';
import {commitWorldState, recruitKingdomSquad, setKingdomDiplomacy, stepWorldMotion, stepWorldSimulationTick} from '../sim/worldBoxSim';

const rnd = () => 0.42;

function fixture() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  world.heights.fill(1.3);
  world.biomes.fill(BIOME_ENUM.plains);
  world.trees.fill(0);
  world.moisture.fill(0.48);
  world.fertility.fill(0.75);
  world.fires.fill(0);
  world.discoveries = [];
  const bot = world.kingdoms[world.botKingdomId!];
  const player = world.kingdoms[world.playerKingdomId!];
  const rivalHome = world.cities[bot.capitalCityId!];
  const playerHome = world.cities[player.capitalCityId!];
  bot.essence = 110;
  bot.gold = 410;
  bot.personality = 'Scientific';
  const relocate = (city: City, x: number, z: number) => {
    const dx = x - city.x, dz = z - city.z;
    Object.assign(city, {x, z, ...worldToGrid(x, z, world.worldSize), food: 105, water: 105});
    for (const building of world.buildings.filter((item) => item.cityId === city.id)) {
      building.x += dx; building.z += dz;
      Object.assign(building, worldToGrid(building.x, building.z, world.worldSize));
    }
    for (const unit of world.units.filter((item) => item.cityId === city.id)) {
      unit.x += dx; unit.z += dz;
      unit.waypoints = [];
      unit.targetX = unit.x; unit.targetZ = unit.z;
    }
  };
  relocate(rivalHome, 0, 0);
  relocate(playerHome, -330, 0);
  world.botAi.powerCooldown = 0;
  return {world, bot, player, rivalHome, playerHome, relocate};
}

test('relief seeks the next uncovered town and keeps its drought status after rainfall', () => {
  const {world, bot, rivalHome} = fixture();
  const frontier = {...rivalHome, id: 'drought-frontier', numericId: 281, isCapital: false, name: 'Drybank', x: 175, z: 0,
    ...worldToGrid(175, 0, world.worldSize), water: 8};
  rivalHome.water = 2;
  world.cities[frontier.id] = frontier;
  const hall = world.buildings.find((building) => building.cityId === rivalHome.id)!;
  world.buildings.push({...hall, id: 'drought-town-hall', cityId: frontier.id,
    x: frontier.x, z: frontier.z, gx: frontier.gx, gz: frontier.gz});
  world.weatherZones.push({id: 'rain-at-capital', x: rivalHome.x, z: rivalHome.z, vx: 0, vz: 0, life: 0, maxLife: 30});
  const relief = assessRivalHome(world, bot, [rivalHome, frontier], []);
  assert.equal(relief.response?.city?.id, frontier.id);
  assert.equal(relief.response?.relief, 'drought');
  stepWorldSimulationTick(world);
  assert.ok(world.cities[frontier.id]);
  assert.ok(world.weatherZones.some((zone) => Math.hypot(zone.x-frontier.x, zone.z-frontier.z) < 1),
    JSON.stringify({water: frontier.water, zones: world.weatherZones, strategy: world.botAi.activeStrategy, outcome: world.matchOutcome}));
  assert.ok(frontier.water >= 14, JSON.stringify({water: frontier.water, strategy: world.botAi.activeStrategy}));
  assert.equal(world.botAi.activeStrategy, 'Relieving Drought');
});

test('an injured, undersupplied army waits for reinforcements against a defended objective', () => {
  const {world, bot, player, playerHome, rivalHome} = fixture();
  const army = Array.from({length: 8}, (_, i) => createUnitEntity(world, 'human',
    rivalHome.x + i, rivalHome.z, 'soldier', bot.id, rivalHome.id, rnd));
  const defenders = Array.from({length: 4}, (_, i) => createUnitEntity(world, 'human',
    playerHome.x + i, playerHome.z, 'heavy', player.id, playerHome.id, rnd));
  const result = assessAssault(world, playerHome, army, defenders);
  assert.ok(result.viable && result.garrison > 4);
  for (const unit of army) {
    unit.supply = 35;
    unit.hp = unit.maxHp * .55;
  }
  const depleted = assessAssault(world, playerHome, army, defenders);
  assert.equal(depleted.viable, false);
  assert.ok(depleted.force < depleted.garrison);
  const river = worldToGrid(-160, 0, world.worldSize).gx;
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = river - 4; x <= river + 4; x++) world.heights[z * GRID_SIZE + x] = -2;
  }
  invalidateNavCache(world);
  assert.equal(assessAssault(world, playerHome, army, defenders).force, 0);
});

test('recruitment can use a supplied frontier and never spends from a blockaded capital', () => {
  const {world, bot, player, rivalHome} = fixture();
  rivalHome.siege = {attackerId: player.id, progress: 18, blockaded: true, attackers: 4, defenders: 0};
  const frontier = {...rivalHome, id: 'muster-frontier', name: 'Musterfield', x: 175, z: 0,
    ...worldToGrid(175, 0, world.worldSize), siege: undefined};
  world.cities[frontier.id] = frontier;
  const gold = bot.gold, supplies = frontier.food, water = frontier.water, capitalFood = rivalHome.food;
  assert.equal(recruitKingdomSquad(world, bot.id, rivalHome.id).ok, false);
  assert.equal(bot.gold, gold);
  assert.equal(recruitKingdomSquad(world, bot.id).ok, true);
  assert.equal(bot.gold, gold - 65);
  assert.equal(rivalHome.food, capitalFood);
  assert.equal(frontier.food, supplies - (bot.race === 'orc' ? 18 : 12));
  assert.equal(frontier.water, water - (bot.race === 'orc' ? 14 : 10));
  assert.equal(world.units.filter((unit) => unit.cityId === frontier.id).length, 4);
});

test('offensive power targets require current sight and avoid friendly collateral', () => {
  const {world, bot, player, playerHome, rivalHome} = fixture();
  world.botDifficulty = 'Hard';
  const location = {x: -242, z: 146};
  const troops = Array.from({length: 4}, (_, i) => createUnitEntity(world, 'human',
    location.x + i, location.z, 'soldier', player.id, playerHome.id, rnd));
  world.units.push(...troops);
  assert.equal(chooseVisibleStrike(world, bot, troops, [playerHome], createKingdomVisibility(world, bot.id)), undefined);
  const scout = createUnitEntity(world, bot.race, -215, 140, 'scout', bot.id, rivalHome.id, rnd);
  world.units.push(scout);
  assert.equal(chooseVisibleStrike(world, bot, troops, [playerHome], createKingdomVisibility(world, bot.id))?.power, 'lightning');
  scout.x = location.x + 4; scout.z = location.z + 2;
  assert.equal(chooseVisibleStrike(world, bot, troops, [playerHome], createKingdomVisibility(world, bot.id)), undefined);
});

test('Ascendant intercepts a clustered rush beyond Normal response range without blessing the attackers', () => {
  for (const difficulty of ['Normal', 'Ascendant'] as const) {
    const {world, bot, player, playerHome, rivalHome} = fixture();
    world.botDifficulty = difficulty;
    const raiders = Array.from({length: 6}, (_, i) => createUnitEntity(world, 'orc',
      rivalHome.x - 62, rivalHome.z + i * .6, 'heavy', player.id, playerHome.id, rnd));
    world.units.push(...raiders);
    const before = bot.essence;
    stepWorldSimulationTick(world);
    assert.equal(world.botAi.activeStrategy.includes(rivalHome.name), difficulty === 'Ascendant');
    assert.equal(world.lightnings.length, 1);
    assert.equal(world.botAi.powerCooldown, difficulty === 'Ascendant' ? 2 : 5);
    assert.ok(bot.essence < before);
    assert.ok(raiders.every((unit) => !unit.traits.includes('Blessed')));
  }
});

test('Ascendant pays to keep a larger army while refusing a levy during shortages', () => {
  const run = (difficulty: 'Normal' | 'Ascendant', stores: number) => {
    const {world, bot, rivalHome} = fixture();
    world.botDifficulty = difficulty;
    rivalHome.food = rivalHome.water = stores;
    const prior = new Set(world.units.map((unit) => unit.id));
    stepWorldSimulationTick(world);
    return world.units.filter((unit) => unit.kingdomId === bot.id && !prior.has(unit.id) && unit.role === 'heavy').length;
  };
  assert.equal(run('Normal', 105), 0);
  assert.equal(run('Ascendant', 105), 1);
  assert.equal(run('Ascendant', 6), 0);
});

test('rival defends an endangered settlement even when the match is a race for gold', () => {
  const {world, bot, player, playerHome, rivalHome} = fixture();
  world.victoryCondition = 'economic';
  const frontier = {...rivalHome, id: 'rival-frontier', numericId: 180, name: 'Watchfield', gx: 120, gz: 134,
    x: 0, z: 132, isCapital: false, population: 0};
  world.cities[frontier.id] = frontier;
  world.buildings.push({...world.buildings.find((b) => b.cityId === rivalHome.id)!, id: 'frontier-camp',
    x: frontier.x, z: frontier.z, cityId: frontier.id, gx: frontier.gx, gz: frontier.gz});
  for (let i = 0; i < 5; i++) world.units.push(createUnitEntity(world, 'human', 8, 129 + i, 'heavy', player.id, playerHome.id, rnd));
  stepWorldSimulationTick(world);
  assert.match(world.botAi.activeStrategy, /Watchfield/);
  assert.deepEqual([bot.militaryOrder?.targetX, bot.militaryOrder?.targetZ], [frontier.x, frontier.z]);
  assert.equal(bot.militaryOrder?.type, 'defend_city');
});

test('rival fights wildfire during a truce and resumes its intended victory plan afterwards', () => {
  const {world, bot, player, rivalHome} = fixture();
  world.victoryCondition = 'technological';
  setKingdomDiplomacy(world, player.id, bot.id, 'peace');
  world.fires[rivalHome.gz * GRID_SIZE + rivalHome.gx] = 1;
  stepWorldSimulationTick(world);
  assert.ok(world.weatherZones.some((zone) => !zone.isSnow && Math.hypot(zone.x - rivalHome.x, zone.z - rivalHome.z) < 18));
  assert.equal(world.botAi.activeStrategy, 'Extinguishing Wildfire');
  assert.equal(bot.relations[player.id], 'peace');
  world.fires.fill(0);
  stepWorldSimulationTick(world);
  assert.equal(world.botAi.activeStrategy, 'Racing for Technology');
  const hasResearch = () => bot.activeResearchId || bot.upgrades.length ||
    world.buildings.some((building) => building.kingdomId === bot.id && building.kind === 'academy');
  for (let turn = 0; turn < 6 && !hasResearch(); turn++) stepWorldSimulationTick(world);
  assert.ok(hasResearch(), JSON.stringify({goal: bot.brain?.objective, alternatives: bot.brain?.alternativesConsidered,
    knowledge: bot.knowledge, gold: bot.gold, food: rivalHome.food, water: rivalHome.water}));
});

test('the rival defends against a wild airborne threat while peace holds', () => {
  const {world, bot, player, rivalHome} = fixture();
  setKingdomDiplomacy(world, player.id, bot.id, 'peace');
  world.units.push(createUnitEntity(world, 'ufo', rivalHome.x + 24, rivalHome.z + 3, 'soldier', null, null, rnd));
  stepWorldSimulationTick(world);
  assert.equal(world.botAi.activeStrategy, `Defending ${rivalHome.name}`);
  assert.equal(bot.relations[player.id], 'peace');
  assert.equal(bot.militaryOrder?.type, 'defend_city');
});

test('left without sight of the enemy, the rival scouts and does not aim a campaign or spell at the hidden city', () => {
  const {world, bot, playerHome} = fixture();
  world.botDifficulty = 'Ascendant';
  stepWorldSimulationTick(world);
  assert.equal(world.botAi.activeStrategy, 'Scouting the Frontier');
  assert.notEqual(bot.militaryOrder?.targetX, playerHome.x);
  assert.equal(world.meteors.length, 0);
  assert.ok(world.units.some((unit) => unit.role === 'scout' && unit.kingdomId === bot.id &&
    Math.hypot(unit.x - unit.targetX, unit.z - unit.targetZ) > 70));
});

test('a stocked attacking rival rallies on a confirmed land objective', () => {
  const {world, bot, playerHome, rivalHome, relocate} = fixture();
  relocate(playerHome, -106, 0);
  world.botAi.powerCooldown = 9;
  world.botAi.raidCooldown = 2;
  for (let i = 0; i < 8; i++) {
    world.units.push(createUnitEntity(world, bot.race, rivalHome.x + 4, rivalHome.z + i, 'heavy',
      bot.id, rivalHome.id, rnd));
  }
  stepWorldSimulationTick(world);
  assert.equal(world.botAi.activeStrategy, 'Readying the Next Campaign');
  stepWorldSimulationTick(world);
  assert.equal(world.botAi.activeStrategy, `Campaign against ${playerHome.name}`);
  assert.equal(bot.militaryOrder?.type, 'rally');
  assert.deepEqual([bot.militaryOrder?.targetX, bot.militaryOrder?.targetZ], [playerHome.x, playerHome.z]);
});

function seaFixture() {
  const result = fixture();
  const {world, rivalHome, playerHome, relocate} = result;
  relocate(rivalHome, 122, 0);
  relocate(playerHome, -112, 0);
  world.heights.fill(-3);
  world.biomes.fill(BIOME_ENUM.deep_ocean);
  // Two inhabited islands and a rock bar across their direct water approach.
  for (let row = 0; row < GRID_SIZE; row++) {
    for (let col = 0; col < GRID_SIZE; col++) {
      const point = gridToWorld(col, row, world.worldSize);
      if ((Math.abs(point.z) < 70 && (Math.abs(point.x - 122) < 47 || Math.abs(point.x + 112) < 49)) ||
          (Math.abs(point.x) < 20 && Math.abs(point.z) < 30)) {
        const index = row * GRID_SIZE + col;
        world.heights[index] = 1.3;
        world.biomes[index] = BIOME_ENUM.plains;
      } else if (Math.abs(point.z) < 79 &&
          (Math.abs(point.x - 122) < 56 || Math.abs(point.x + 112) < 58)) {
        world.heights[row * GRID_SIZE + col] = -0.1;
      }
    }
  }
  rivalHome.food = rivalHome.water = rivalHome.wood = 120;
  return result;
}

test('an undersupplied rival regroups at the same-island town and leaves an unreachable depot alone', () => {
  const {world, bot, rivalHome, playerHome} = seaFixture();
  const isolated = {...rivalHome, id: 'island-depot', name: 'Island Depot', x: playerHome.x, z: playerHome.z,
    ...worldToGrid(playerHome.x, playerHome.z, world.worldSize), food: 160, water: 160};
  world.cities[isolated.id] = isolated;
  rivalHome.food = 34; rivalHome.water = 36;
  const stranded = Array.from({length: 8}, (_, index) => {
    const troop = createUnitEntity(world, bot.race, rivalHome.x, rivalHome.z + index, 'heavy', bot.id, isolated.id, rnd);
    troop.hp *= 0.4;
    troop.supply = 17;
    return troop;
  });
  world.units.push(...stranded);
  const assessment = assessRivalHome(world, bot, [rivalHome, isolated], stranded);
  assert.equal(assessment.recovering, true);
  assert.equal(assessment.recoveryCity?.id, rivalHome.id);
});

test('legacy boats patrol connected water even when a saved target was on land', () => {
  const {world, bot} = seaFixture();
  const ship = {id: 'legacy-boat', kingdomId: bot.id, color: bot.color, race: bot.race,
    x: 54, z: -60, targetX: 122, targetZ: 0, heading: 0, passengers: 0, cargoGold: 0};
  world.ships.push(ship);
  assert.ok(isNavalWater(world, ship.x, ship.z));
  for (let i = 0; i < 100; i++) {
    stepWorldMotion(world, 0.05, 1);
    assert.ok(isNavalWater(world, ship.x, ship.z));
  }
  assert.ok(Math.hypot(ship.x - 54, ship.z + 60) > 8);
});

test('a ship reroutes around a newly blocked channel without losing passengers', () => {
  const {world, bot, playerHome} = seaFixture();
  const spot = worldToGrid(54, -60, world.worldSize);
  const origin = gridToWorld(spot.gx, spot.gz, world.worldSize);
  const blocker = spot.gz * GRID_SIZE + spot.gx - 2;
  world.heights[blocker] = 1.7;
  world.biomes[blocker] = BIOME_ENUM.plains;
  const ship = {id: 'detour-boat', kingdomId: bot.id, color: bot.color, race: bot.race,
    ...origin, targetX: -90, targetZ: origin.z, heading: 0, passengers: 4, cargoGold: 0,
    mission: {waypoints: [{x: -90, z: origin.z}], landing: {x: -100, z: -54}, targetCityId: playerHome.id}};
  world.ships.push(ship);
  for (let i = 0; i < 145; i++) stepWorldMotion(world, 0.05, 1);
  assert.ok(world.ships.includes(ship));
  assert.equal(ship.passengers, 4);
  assert.ok(ship.mission);
  assert.notDeepEqual(ship.mission.waypoints, [{x: -90, z: origin.z}]);
});
test('one distant or retreating invader cannot lock the rival into fortifying', () => {
  const {world, bot, player, playerHome, rivalHome} = fixture();
  world.units = world.units.filter((unit) => unit.kingdomId !== player.id);
  const straggler = createUnitEntity(world, 'human', rivalHome.x + 42, rivalHome.z, 'heavy', player.id, playerHome.id, rnd);
  world.units.push(straggler);
  stepWorldSimulationTick(world);
  assert.equal(world.botAi.activeStrategy, 'Scouting the Frontier');
  assert.notEqual(bot.militaryOrder?.type, 'rally');
  straggler.x = rivalHome.x + 12;
  straggler.retreating = true;
  straggler.hp = 4;
  stepWorldSimulationTick(world);
  assert.notEqual(world.botAi.activeStrategy, `Defending ${rivalHome.name}`);
});

test('paid naval raids find a route around land and survive a checkpoint in transit', () => {
  const {world, bot, rivalHome, playerHome} = seaFixture();
  const gold = bot.gold;
  const ship = launchNavalExpedition(world, bot, [rivalHome], playerHome, () => true)!;
  assert.ok(ship?.mission);
  assert.equal(bot.gold, gold - 68);
  assert.equal(rivalHome.food, 106);
  assert.equal(rivalHome.wood, 100);
  assert.ok(ship.mission!.waypoints.some((point) => Math.abs(point.z) >= 30));
  assert.equal(launchNavalExpedition(world, bot, [rivalHome], playerHome, () => true), undefined);
  const loaded = hydrateSavedWorld(serializeWorldState(world))!;
  assert.deepEqual(loaded.ships[0].mission, ship.mission);
  const previous = loaded.units.length;
  for (let frame = 0; frame < 1100 && loaded.ships.length; frame++) {
    stepWorldMotion(loaded, 0.05, 1);
    for (const vessel of loaded.ships) assert.ok(isNavalWater(loaded, vessel.x, vessel.z));
  }
  assert.equal(loaded.ships.length, 0);
  assert.equal(loaded.units.length, previous + 4, JSON.stringify(loaded.events.slice(0, 4)));
  assert.match(loaded.events[0].text, /landed an expedition/);
});

test('a truce cancels an expedition without landing hostile soldiers', () => {
  const {world, bot, player, rivalHome, playerHome} = seaFixture();
  assert.ok(launchNavalExpedition(world, bot, [rivalHome], playerHome, () => true));
  const count = world.units.length;
  setKingdomDiplomacy(world, player.id, bot.id, 'peace');
  stepWorldMotion(world, 0.05, 1);
  assert.equal(world.ships.length, 0);
  assert.equal(world.units.length, count);
});

test('a recovering rival with its army afloat does not forfeit while a viable expedition remains', () => {
  const {world, bot, rivalHome, playerHome} = seaFixture();
  assert.ok(launchNavalExpedition(world, bot, [rivalHome], playerHome, () => true));
  world.units = world.units.filter((unit) => unit.kingdomId !== bot.id);
  world.buildings = world.buildings.filter((building) => building.kingdomId !== bot.id);
  delete world.cities[rivalHome.id];
  commitWorldState(world);
  assert.equal(world.ships.length, 1);
  assert.equal(world.matchOutcome, 'ongoing');
});

test('rival strategy remains valid across all 140 map, difficulty, and victory combinations', () => {
  const templates = ['Continents', 'Archipelago', 'Pangaea', 'Ring Atoll', 'Twin Realms', 'Frozen North', 'Volcanic Caldera'] as const;
  const difficulties = ['Easy', 'Normal', 'Hard', 'Brutal', 'Ascendant'] as const;
  const victories = ['conquest', 'economic', 'technological', 'territory'] as const;
  for (const terrain of templates) {
    for (const difficulty of difficulties) {
      for (const victory of victories) {
        const scenario = `${terrain} / ${difficulty} / ${victory}`;
        const world = createDraftConquest({terrain, difficulty, victory, economy: 'balanced', muster: 'standard', race: 'human'}, 42077);
        assert.ok(world, scenario);
        for (let turn = 0; turn < 3; turn++) {
          stepWorldSimulationTick(world);
          stepWorldMotion(world, 0.05, 1);
        }
        assert.ok(world.botAi.activeStrategy.length > 0, scenario);
        const bot = world.kingdoms[world.botKingdomId!];
        assert.ok(Number.isFinite(bot.gold) && bot.gold >= 0 && Number.isFinite(bot.essence) && bot.essence >= 0, scenario);
        for (const city of Object.values(world.cities)) assert.ok(city.food >= 0 && city.water >= 0, scenario);
      }
    }
  }
});
