import assert from 'node:assert/strict';
import test from 'node:test';
import {COMMAND_SPECS, POWER_SPECS} from '../sim/definitions';
import {cloneWorldState, runWhatIfComparison} from '../sim/forecast';
import {applyFloodZone} from '../sim/flooding';
import {createSeededRng} from '../sim/noise';
import {findNavPath, invalidateNavCache} from '../sim/pathfinding';
import {advanceSimulationExactMonths, advanceSimulationFixedStep, createSimScheduler} from '../sim/scheduler';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {BIOME_ENUM, createUnitEntity, generateWorldBoxWorld, GRID_SIZE, sampleRenderedTerrainHeight,
  sampleTerrainVertexHeight, sampleWorldHeight, WORLD_SIZE_PRESETS} from '../sim/worldBoxGen';
import {
  applyWorldBoxPower, buyKingdomUpgrade, cancelKingdomResearch, clearMilitaryOrders, commitWorldState,
  evaluateMatchOutcome, getBattleCommandSummary, issueMilitaryOrder, pauseKingdomResearch, removeHoldFlag, removeRallyFlag,
  setKingdomDiplomacy, setKingdomSpecialization, setKingdomStance, setKingdomTaxRate,
  startConquestBattlePhase, stepWorldMotion, stepWorldSimulationTick, stepWorldTacticalTick, tradeCityResource,
} from '../sim/worldBoxSim';
import type {MilitaryOrderType, StrategicCommand, WorldBoxState} from '../types';

const commands = Object.keys(COMMAND_SPECS) as StrategicCommand[];
const random = createSeededRng(45213).next;
function flat(seed = 42077, active = true) {
  const w = generateWorldBoxWorld('Continents', seed, 0, 1, 0, {mode: 'versus_bot', autoStartVersus: true});
  w.heights.fill(1.2);
  w.biomes.fill(BIOME_ENUM.plains);
  w.matchPhase = active ? 'active' : 'setup';
  return w;
}

test('landscape relief lifts highlands while keeping the simulation and shallow coastline fixed', () => {
  const world = flat();
  world.heights.fill(-0.25);
  assert.equal(sampleTerrainVertexHeight(world, 0, 0), -0.25);
  world.heights.fill(0.25);
  assert.equal(sampleRenderedTerrainHeight(world, 12, 17), 0.25);
  world.heights.fill(7);
  const peak = sampleTerrainVertexHeight(world, 0, 0);
  assert.ok(peak > 30);
  for (const segments of [128, 192, 256]) {
    assert.equal(sampleRenderedTerrainHeight(world, 12, 17, segments), peak);
  }
  assert.equal(sampleWorldHeight(world, 0, 0), 7);
});

test('81 doctrine transitions plus 2,048 seeded flag and command transitions', () => {
  const w = flat();
  const id = w.playerKingdomId!;
  const k = w.kingdoms[id];
  const city = Object.values(w.cities).find((c) => c.kingdomId === id)!;
  for (const from of commands) {
    for (const to of commands) {
      clearMilitaryOrders(w, id);
      setKingdomStance(w, id, from);
      setKingdomStance(w, id, to);
      assert.equal(k.stance, to);
      assert.equal(k.militaryOrder!.type, to === 'recover' ? 'retreat' : to === 'defend' ? 'defend_city' : 'none');
      assert.equal(k.rallyTargetX, null);
      assert.equal(k.holdTargetX, null);
    }
  }
  let expected: MilitaryOrderType = 'none';
  for (let i = 0; i < 2048; i++) {
    switch (Math.floor(random() * 5)) {
      case 0:
        assert.ok(issueMilitaryOrder(w, id, 'rally', city.x, city.z + random() * 10).ok);
        expected = 'rally';
        break;
      case 1:
        assert.ok(issueMilitaryOrder(w, id, 'hold', city.x, city.z - random() * 10).ok);
        expected = 'hold';
        break;
      case 2:
        if (expected === 'rally') assert.ok(removeRallyFlag(w, id).ok);
        else if (expected === 'hold') assert.ok(removeHoldFlag(w, id).ok);
        else clearMilitaryOrders(w, id);
        expected = 'none';
        break;
      default: {
        const doctrine = commands[Math.floor(random() * commands.length)];
        setKingdomStance(w, id, doctrine);
        expected = doctrine === 'recover' ? 'retreat' : doctrine === 'defend' ? 'defend_city'
          : expected === 'rally' || (expected === 'hold' && doctrine === 'hold') ? expected : 'none';
        break;
      }
    }
    assert.equal(k.militaryOrder!.type, expected);
    assert.equal(k.rallyTargetX !== null, expected === 'rally');
    assert.equal(k.holdTargetX !== null, expected === 'hold');
    if (i % 257 === 0) {
      const saved = hydrateSavedWorld(serializeWorldState(w));
      assert.ok(saved);
      assert.deepEqual(saved.kingdoms[id].militaryOrder, k.militaryOrder);
    }
  }
});

test('1,024 invalid commands are rejected transactionally', () => {
  const w = flat();
  const id = w.playerKingdomId!;
  const before = serializeWorldState(w);
  for (let i = 0; i < 1024; i++) {
    const bad = ['garbage', 'constructor', '__proto__', 'attack', 'retreat', 'none', 'defend_city'][i % 7];
    assert.equal(issueMilitaryOrder(w, id, bad as MilitaryOrderType, i, 9).ok, false);
    assert.equal(issueMilitaryOrder(w, id, 'rally', i % 2 === 0 ? Infinity : NaN, 9).ok, false);
    assert.equal(issueMilitaryOrder(w, '__proto__', 'hold', 0, 0).ok, false);
    setKingdomStance(w, id, 'constructor' as StrategicCommand);
  }
  assert.equal(setKingdomSpecialization(w, id, 'constructor' as never).ok, false);
  assert.equal(tradeCityResource(w, id, '__proto__', 'wood', 'sell', 2).ok, false);
  assert.equal(buyKingdomUpgrade(w, id, '__proto__' as never).ok, false);
  setKingdomTaxRate(w, id, 'constructor' as never);
  assert.equal(setKingdomDiplomacy(w, id, w.botKingdomId!, 'invalid' as never), '');
  for (const pid of Object.keys(POWER_SPECS)) {
    const bad = applyWorldBoxPower(w, pid as never, NaN, 0, {sizeKey: 'S'});
    assert.ok(bad.toast);
    assert.equal(bad.entitiesChanged, false);
  }
  assert.deepEqual(serializeWorldState(w), before);
});

test('a rally rejects flooded ground and explains an empty roster or blocked route', () => {
  const world = flat();
  const id = world.playerKingdomId!;
  const capital = world.cities[world.kingdoms[id].capitalCityId!];
  world.units = [];
  const waiting = issueMilitaryOrder(world, id, 'rally', capital.x, capital.z);
  assert.match(waiting.message, /Recruit troops/);
  assert.match(getBattleCommandSummary(world, id)!.problemNote!, /Waiting for troops/);
  const soldier = createUnitEntity(world, 'human', capital.x + 9, capital.z, 'soldier', id, capital.id, random);
  soldier.behaviorState = 'blocked';
  world.units.push(soldier);
  assert.equal(getBattleCommandSummary(world, id)?.orderStatus, 'blocked');
  assert.match(getBattleCommandSummary(world, id)!.problemNote!, /walkable route/);
  const previous = world.kingdoms[id].militaryOrder;
  applyFloodZone(world, {tiles: [capital.gz * GRID_SIZE + capital.gx], level: 2.7, timeLeft: 5, source: 'cast'});
  assert.equal(issueMilitaryOrder(world, id, 'hold', capital.x, capital.z).ok, false);
  assert.equal(world.kingdoms[id].militaryOrder, previous);
});

test('hold troops move to an open position and report arrival only after reaching it', () => {
  const w = flat();
  const id = w.playerKingdomId!;
  const building = w.buildings.find((item) => item.kingdomId === id)!;
  Object.assign(building, {kind: 'house', x: 0, z: 0});
  w.buildings = [building];
  const soldier = createUnitEntity(w, 'human', -20, 0, 'soldier', id, null, () => .42);
  w.units = [soldier];
  assert.equal(issueMilitaryOrder(w, id, 'hold', 0, 0).ok, true);
  assert.ok(Math.hypot(soldier.formationSlotX!, soldier.formationSlotZ!) > 2.3);
  assert.equal(getBattleCommandSummary(w, id)?.orderStatus, 'moving');
  for (let i = 0; i < 180; i++) stepWorldMotion(w, .05, 1);
  assert.equal(getBattleCommandSummary(w, id)?.orderStatus, 'holding');
  assert.ok(Math.hypot(soldier.x - soldier.formationSlotX!, soldier.z - soldier.formationSlotZ!) < 1);
});

test('flag roster tracks deaths and transfers, and arrivals have stable distinct positions', () => {
  const w = flat();
  const id = w.playerKingdomId!;
  const k = w.kingdoms[id];
  w.units = Array.from({length: 8}, (_, i) => createUnitEntity(w, 'human', i + 10, 0, 'soldier', id, null, random));
  w.mode = 'sandbox';
  assert.ok(issueMilitaryOrder(w, id, 'rally', 12, 4).ok);
  const prior = w.units.map((u) => u.id);
  w.units[0].hp = 0;
  w.units[1].kingdomId = null;
  const newUnit = createUnitEntity(w, 'human', 25, 3, 'archer', id, null, random);
  w.units.push(newUnit);
  commitWorldState(w);
  assert.deepEqual(k.militaryOrder!.assignedUnitIds, [...prior.slice(2), newUnit.id]);
  const military = w.units.filter((u) => u.kingdomId === id);
  for (let i = 0; i < 400; i++) {
    stepWorldTacticalTick(w);
    stepWorldMotion(w, 0.05, 1);
  }
  assert.equal(new Set(military.map((u) => u.formationSlotX + ',' + u.formationSlotZ)).size, 7);
  assert.ok(military.every((u) => u.orderReached));
  const settled = military.map((u) => [u.x, u.z]);
  for (let i = 0; i < 20; i++) stepWorldMotion(w, 0.05, 1);
  const drifts = military.map((u, i) => Math.hypot(u.x - settled[i][0], u.z - settled[i][1]));
  assert.ok(drifts.every((distance) => distance < .1), `Formation drifted ${drifts.join(', ')} metres.`);
});

test('eighteen mixed troops engage three scattered enemies and finish conquest', () => {
  const w = flat();
  const p = w.playerKingdomId!;
  const b = w.botKingdomId!;
  w.units = [];
  w.buildings = [];
  const playerCity = Object.values(w.cities).find((city) => city.kingdomId === p)!;
  const rivalCity = Object.values(w.cities).find((city) => city.kingdomId === b)!;
  setKingdomDiplomacy(w, p, b, 'war');
  for (let i = 0; i < 18; i++) {
    w.units.push(createUnitEntity(w, 'human', (i % 6) * 3 - 18, Math.floor(i / 6) * 4, ['soldier', 'archer', 'heavy'][i % 3] as never, p, playerCity.id, random));
  }
  for (const [x, z] of [[28, 4], [52, -6], [185, 0]]) {
    w.units.push(createUnitEntity(w, 'orc', x, z, 'soldier', b, rivalCity.id, random));
  }
  const rivalUnitIds = w.units.filter((unit) => unit.kingdomId === b).map((unit) => unit.id);
  let ticks = 0;
  while (w.matchOutcome === 'ongoing' && ticks++ < 2400) {
    stepWorldTacticalTick(w);
    stepWorldMotion(w, 0.05, 1);
  }
  assert.equal(w.matchOutcome, 'victory');
  assert.ok(ticks > 20 && ticks < 2400);
  assert.ok(rivalUnitIds.every((id) => !w.units.some((unit) => unit.id === id)));
  assert.equal(w.kingdoms[p].totalKills, 3);
  assert.equal(clearMilitaryOrders(w, p).ok, false);
});

test('battle initiation uses both founding dates, rejects scarcity, and resolves inactivity', () => {
  for (const initiator of ['player', 'bot'] as const) {
    const w = flat(14253, false);
    assert.equal(startConquestBattlePhase(w, initiator).ok, false);
    w.month += 4;
    const cities = Object.values(w.cities);
    cities.forEach((city) => { city.food = 40; city.water = 40; });
    cities[0].food = 0;
    assert.equal(startConquestBattlePhase(w, initiator).ok, false);
    cities[0].food = 40;
    assert.equal(startConquestBattlePhase(w, initiator).ok, true);
    assert.equal(w.kingdoms[w.playerKingdomId!].relations[w.botKingdomId!], 'war');
  }
  const absent = generateWorldBoxWorld('Archipelago', 42521, 0, 1, 0, {mode: 'versus_bot'});
  for (let i = 0; i < 36; i++) stepWorldSimulationTick(absent);
  assert.equal(absent.matchOutcome, 'draw');
});

test('science victory prioritizes technologies symmetrically before surplus knowledge', () => {
  const w = flat();
  w.victoryCondition = 'technological';
  const player = w.kingdoms[w.playerKingdomId!];
  const bot = w.kingdoms[w.botKingdomId!];
  player.upgrades = ['agronomy','irrigation','masonry','iron','fleet','firefighting','sanitation'];
  bot.upgrades = [...player.upgrades, 'meteor_metallurgy'];
  player.knowledge = 900;
  bot.knowledge = 20;
  assert.equal(evaluateMatchOutcome(w), true);
  assert.equal(w.matchOutcome, 'defeat');
});

test('funded research round-trips through a save and cannot refund twice', () => {
  const w = flat();
  const id = w.playerKingdomId!;
  w.kingdoms[id].gold = 1000;
  w.kingdoms[id].knowledge = 100;
  assert.ok(buyKingdomUpgrade(w, id, 'agronomy').ok);
  const costedGold = w.kingdoms[id].gold;
  assert.ok(pauseKingdomResearch(w, id).ok);
  const save = hydrateSavedWorld(serializeWorldState(w));
  assert.ok(save);
  assert.ok(buyKingdomUpgrade(save, id, 'agronomy').ok);
  assert.equal(save.kingdoms[id].gold, costedGold);
  assert.ok(cancelKingdomResearch(save, id, 'agronomy').ok);
  const afterRefund = save.kingdoms[id].gold;
  assert.equal(cancelKingdomResearch(save, id, 'agronomy').ok, false);
  assert.equal(save.kingdoms[id].gold, afterRefund);
});

test('same fixed-step replay across seven FPS caps, a split stall, and save continuation', () => {
  const original = flat();
  original.sandboxRules.monthDurationSec = 0.57;
  function run(w: WorldBoxState, frames: number[], speed = 1) {
    const scheduler = createSimScheduler();
    for (const elapsed of frames) advanceSimulationFixedStep(w, scheduler, elapsed, speed);
    return w;
  }
  const result = (w: WorldBoxState) => {
    const snapshot = serializeWorldState(w);
    delete snapshot.schedulerState;
    return snapshot;
  };
  const expected = result(run(cloneWorldState(original), Array(60).fill(1/60)));
  for (const fps of [15, 24, 30, 60, 90, 120, 144]) {
    assert.deepEqual(result(run(cloneWorldState(original), Array(fps).fill(1/fps))), expected);
  }
  const seconds = (n: number, fps: number) => Array(n * fps).fill(1/fps);
  const stalled = run(cloneWorldState(original), [1, ...seconds(1, 60)]);
  assert.deepEqual(result(stalled), result(run(cloneWorldState(original), seconds(2, 60))));
  const mid = run(cloneWorldState(original), [0.027, 0.61]);
  const loaded = hydrateSavedWorld(serializeWorldState(mid))!;
  assert.deepEqual(serializeWorldState(run(loaded, [0.13, 0.42])), serializeWorldState(run(mid, [0.13, 0.42])));
  const direct = cloneWorldState(original);
  assert.equal(advanceSimulationExactMonths(direct, 1).tacticalTicksRun, 12);
  assert.deepEqual(result(direct), result(run(cloneWorldState(original), [0.6])));
  const longStall = advanceSimulationFixedStep(cloneWorldState(original), createSimScheduler(), 90, 1);
  assert.ok(longStall.droppedSubsteps > 0 && longStall.tacticalStepsRun <= 16);
  for (const speed of [0, 0.25, 0.5, 1, 2, 4, 8, NaN]) {
    const w = run(cloneWorldState(original), seconds(2, 60), speed);
    assert.equal(w.tacticalTickCount - original.tacticalTickCount, Number.isFinite(speed) ? Math.round(speed * 40) : 0);
  }
});

test('forecast and saved snapshots leave live nested state alone', () => {
  const w = flat();
  w.mode = 'sandbox';
  w.sandboxRules.monthDurationSec = 0.57;
  const before = serializeWorldState(w);
  const clone = cloneWorldState(w);
  clone.heights[0] += 1;
  clone.kingdoms[w.playerKingdomId!].brain.forecast.diagnosedCause = 'no_farmers';
  const outcome = runWhatIfComparison(w, 'create_forest', 0, 0, 2, {grantExperimentResources: true});
  assert.ok(outcome.actionOk && outcome.grantedResources);
  assert.ok(outcome.tacticalTicksSimulated >= 22);
  assert.deepEqual(serializeWorldState(w), before);
  const malformed = serializeWorldState(w);
  malformed.units[0].hp = -1;
  assert.equal(hydrateSavedWorld(malformed), null);
});

test('navigation and physical ground height across the supported world sizes', () => {
  for (const worldSizePreset of Object.keys(WORLD_SIZE_PRESETS)) {
    const w = generateWorldBoxWorld('Continents', 11833, 0, 1, 0, {genConfig: {worldSizePreset: worldSizePreset as never}});
    w.heights.fill(1.2);
    w.biomes.fill(BIOME_ENUM.plains);
    for (let i = 0; i < 256; i++) {
      const x = (random() - 0.5) * w.worldSize * 0.75;
      const z = (random() - 0.5) * w.worldSize * 0.75;
      assert.equal(findNavPath(w, x, z, -x, -z).reachable, true);
      assert.ok(Math.abs(sampleWorldHeight(w, x, z) - 1.2) < 1e-5);
    }
    for (let z = 0; z < GRID_SIZE; z++) {
      for (let x = 104; x < 136; x++) w.heights[z * GRID_SIZE + x] = -2;
    }
    invalidateNavCache(w);
    assert.equal(findNavPath(w, -w.worldSize / 4, 0, w.worldSize / 4, 0).status, 'unreachable');
  }
});

test('dead targets clear weapon wind-up and an in-flight arrow respects a truce', () => {
  const w = flat();
  w.mode = 'sandbox';
  const p = w.playerKingdomId!;
  const b = w.botKingdomId!;
  const attacker = createUnitEntity(w, 'human', 0, 0, 'archer', p, null, random);
  const target = createUnitEntity(w, 'orc', 8, 0, 'soldier', b, null, random);
  target.damage = 0;
  w.units = [attacker, target];
  setKingdomDiplomacy(w, p, b, 'war');
  attacker.targetUnitId = 'dead-unit';
  attacker.pendingTargetId = 'dead-unit';
  attacker.windupTimer = 0.9;
  let ticks = 0;
  while (w.projectiles.length === 0 && ticks++ < 40) stepWorldTacticalTick(w);
  assert.equal(attacker.targetUnitId, target.id);
  assert.equal(w.projectiles.length, 1);
  assert.equal(target.hp, target.maxHp);
  setKingdomDiplomacy(w, p, b, 'peace');
  for (let i = 0; i < 100; i++) stepWorldTacticalTick(w);
  assert.equal(target.hp, target.maxHp);
  assert.equal(attacker.targetUnitId, null);
  assert.equal(w.projectiles.length, 0);
});

test('loading a V22 stale recovery order clears obsolete formation and retreat state', () => {
  const w = flat();
  const p = w.playerKingdomId!;
  setKingdomStance(w, p, 'recover');
  w.kingdoms[p].stance = 'attack';
  w.kingdoms[p].rallyTargetX = 8;
  w.kingdoms[p].rallyTargetZ = 12;
  const recovered = hydrateSavedWorld(serializeWorldState(w))!;
  assert.equal(recovered.kingdoms[p].militaryOrder!.type, 'none');
  assert.equal(recovered.kingdoms[p].rallyTargetX, null);
  assert.ok(recovered.units.filter((u) => u.kingdomId === p).every((u) => !u.retreating));
});

test('simultaneous meteor impacts reduce terrain and deposit minerals during the same step', () => {
  const w = flat();
  w.mode = 'sandbox';
  w.meteors = [-130, 130].map((x, i) => ({
    id: 'fixture-meteor-' + i, x, y: 0, z: 0, vx: 0, vy: -10, vz: 0,
    power: 26, casterKingdomId: null,
  }));
  const result = stepWorldMotion(w, 0.05, 1);
  assert.equal(w.meteors.length, 0);
  assert.equal(w.explosions.length, 2);
  assert.ok(result.heightsDirty && result.floraDirty && result.entitiesChanged);
  assert.ok(sampleWorldHeight(w, -130, 0) < 1.2 && sampleWorldHeight(w, 130, 0) < 1.2);
  assert.ok(w.starIron.some((v) => v > 0));
});
