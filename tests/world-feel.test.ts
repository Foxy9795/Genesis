import {fitFoundation} from '../components/foundationFit';
import assert from 'node:assert/strict';
import test from 'node:test';
import type {Building} from '../types';
import {buildingRadius, buildingScale} from '../sim/buildingFootprints';
import {createDraftConquest, MUSTER_DURATION_MS, RIVAL_READY_MS, type ConquestDraft} from '../sim/conquestDraft';
import {BIOME_ENUM, createBattlePreviewWorld, createUnitEntity, foundKingdomAtTile, generateWorldBoxWorld, GRID_SIZE, worldToGrid} from '../sim/worldBoxGen';
import {applyWorldBoxPower, stepWorldMotion, stepWorldSimulationTick, stepWorldTacticalTick} from '../sim/worldBoxSim';

function clearWorld() {
  const world = generateWorldBoxWorld('Continents', 42077, 0, 1, 0, {mode: 'sandbox'});
  world.heights.fill(1.25);
  world.biomes.fill(BIOME_ENUM.plains);
  world.trees.fill(0);
  world.fires.fill(0);
  return world;
}

test('foundations hold a level floor above uphill ground and reach down on a slope', () => {
  const flat = fitFoundation(() => 4, 0, 0, 2, 1, false);
  assert.equal(flat.seat, 4);
  assert.equal(flat.points.length, 8);
  const slope = fitFoundation((x, z) => 4 + x * .5 + z * .2, 0, 0, 2, 1, false);
  assert.ok(slope.points.every((corner) => corner.height <= slope.seat + .10001));
  assert.ok(slope.points.some((corner) => corner.height < slope.seat - 1.9));
  assert.equal(fitFoundation(() => 4, 0, 0, 1, 1, true).points.length, 12);
});

test('starting towns and the title battle leave clearance between structures', () => {
  const flat = clearWorld();
  const {gx, gz} = worldToGrid(0, 0, flat.worldSize);
  const city = foundKingdomAtTile(flat, gx, gz, 'human', () => 0.42, {faction: 'player'});
  assert.ok(city);
  assert.equal(flat.buildings.filter((b) => b.kind === 'house').length, 2);
  assert.equal(flat.buildings.filter((b) => b.kind === 'farm').length, 2);
  assert.equal(flat.buildings.filter((b) => b.kind === 'tower').length, 1);

  for (const {buildings} of [flat, createBattlePreviewWorld()]) {
    buildings.forEach((a, i) => {
      for (const b of buildings.slice(i + 1)) {
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= buildingRadius(a) + buildingRadius(b) + 0.45,
          `${a.kind} and ${b.kind} overlap`);
      }
    });
  }
});

test('people walk around a full-size house and continue to their destination', () => {
  const world = clearWorld();
  const building: Building = {
    id: 'lane-obstacle', kind: 'house', cityId: 'town', kingdomId: 'town-owner', race: 'human',
    x: 0, z: 0, y: 1.25, ...worldToGrid(0, 0, world.worldSize), level: 1, hp: 200, maxHp: 200,
  };
  world.buildings = [building];
  const walker = createUnitEntity(world, 'human', -9, 0, 'soldier', null, null, () => 0.42);
  world.units = [walker];
  walker.targetX = 9;
  let excursion = 0;
  assert.equal(buildingScale('house'), 2.4);
  for (let i = 0; i < 320; i++) {
    stepWorldMotion(world, 0.05, 1);
    excursion = Math.max(excursion, Math.abs(walker.z));
    assert.ok(Math.hypot(walker.x, walker.z) >= buildingRadius(building) + 0.27);
  }
  assert.ok(excursion > buildingRadius(building));
  assert.ok(walker.x > 8.5 && Math.abs(walker.z) < 0.5);
});

test('walkers leave a three-sided courtyard without circling, clipping walls or piling up at the exit', () => {
  const world=clearWorld();
  world.buildings=[[-4,0],[0,0],[4,0],[-4,4],[4,4]].map(([x,z],i)=>({
    id:'wall'+i,kind:'house',cityId:'town',kingdomId:'realm',race:'human',x,z,y:1,
    ...worldToGrid(x,z,world.worldSize),level:1,hp:200,maxHp:200,
  }));
  world.units=Array.from({length:6},(_,i)=>{
    const worker=createUnitEntity(world,'human',0,6,'citizen',null,null,()=>.42);
    worker.id='walker'+i;worker.targetX=i*1.8-4.5;worker.targetZ=-12;
    return worker;
  });
  for(let t=0;t<800;t++) {
    stepWorldMotion(world,.05,1);
    for(const u of world.units)for(const b of world.buildings) {
      assert.ok(Math.hypot(u.x-b.x,u.z-b.z)>=buildingRadius(b)+.27);
    }
  }
  for(const u of world.units) {
    assert.ok(Math.hypot(u.x-u.targetX,u.z-u.targetZ)<.6,`${u.id} failed to leave the courtyard`);
    assert.equal(u.state,'idle');
  }
});

test('earthquake is lethal at the epicenter and spares flying units and distant ground units', () => {
  const world = clearWorld();
  const ground = createUnitEntity(world, 'human', 0, 0, 'citizen', null, null, () => 0.43);
  const distant = createUnitEntity(world, 'human', -120, 0, 'citizen', null, null, () => 0.43);
  const dragon = createUnitEntity(world, 'dragon', 0, 0, 'beast', null, null, () => 0.43);
  world.units = [ground, distant, dragon];
  const result = applyWorldBoxPower(world, 'earthquake', 0, 0, {sizeKey: 'M'});
  assert.match(result.toast ?? '', /killed 1 ground/);
  assert.equal(world.units.find((unit) => unit.id === ground.id), undefined);
  assert.equal(distant.hp, distant.maxHp);
  assert.equal(dragon.hp, dragon.maxHp);
});

test('tornado pulls and hurts units and clears vegetation; volcano ignites lava and ruins the field', () => {
  const world = clearWorld();
  const {gx, gz} = worldToGrid(0, 0, world.worldSize);
  const plot = gz * GRID_SIZE + gx;
  world.trees[plot] = 1;
  world.crops[plot] = 1;
  const walker = createUnitEntity(world, 'human', 6, 0, 'citizen', null, null, () => 0.43);
  world.units = [walker];
  const result = applyWorldBoxPower(world, 'tornado', 0, 0, {sizeKey: 'M'});
  assert.ok(result.entitiesChanged);
  const storm = world.tornadoes[0];
  storm.vx = 0;
  storm.vz = 0;
  for (let i = 0; i < 10; i++) {
    stepWorldTacticalTick(world);
    stepWorldMotion(world, 0.05, 1);
  }
  assert.ok(walker.hp < walker.maxHp && walker.x < 5.8 && Math.abs(walker.z) > 0.05);
  assert.equal(world.trees[plot], 0);
  assert.equal(world.crops[plot], 0);
  const victim = createUnitEntity(world, 'human', 0, 0, 'citizen', null, null, () => 0.43);
  world.units.push(victim);
  world.crops[plot] = 1;
  applyWorldBoxPower(world, 'volcano', 0, 0, {sizeKey: 'M'});
  assert.equal(world.biomes[plot], BIOME_ENUM.lava);
  assert.equal(world.crops[plot], 0);
  assert.equal(world.fires[plot], 1);
  assert.ok(victim.hp < victim.maxHp);
});

test('fire burns structures during tactical time and destroys crops as the month advances', () => {
  const world = clearWorld();
  const spot = worldToGrid(0, 0, world.worldSize);
  const index = spot.gz * GRID_SIZE + spot.gx;
  world.trees[index] = 1;
  world.crops[index] = 1;
  const home: Building = {
    id: 'exposed-home', cityId: 'farmstead', kingdomId: 'wild', race: 'human', kind: 'house',
    x: 0, z: 0, y: 1.25, ...spot, level: 1, hp: 200, maxHp: 200,
  };
  world.buildings = [home];
  assert.ok(applyWorldBoxPower(world, 'fire', 0, 0, {sizeKey: 'S'}).floraDirty);
  assert.equal(world.fires[index], 1);
  const startHP = home.hp;
  stepWorldTacticalTick(world);
  assert.ok(home.hp < startHP);
  stepWorldSimulationTick(world);
  assert.equal(world.trees[index], 0);
  assert.equal(world.crops[index], 0);
});

test('new Sandbox civilizations are neutral and draft choices affect the starting state', () => {
  const sandbox = generateWorldBoxWorld('Continents', 42077, 0, 1, 2, {mode: 'sandbox'});
  assert.equal(sandbox.playerKingdomId, null);
  assert.equal(Object.keys(sandbox.kingdoms).length, 2);
  assert.ok(Object.values(sandbox.kingdoms).every((kingdom) => kingdom.faction === 'neutral'));
  const blank = clearWorld();
  assert.ok(applyWorldBoxPower(blank, 'spawn_human', 0, 0, {sizeKey: 'M'}).entitiesChanged);
  assert.equal(blank.playerKingdomId, null);
  assert.equal(Object.values(blank.kingdoms)[0].faction, 'neutral');
  const base: ConquestDraft = {
    terrain: 'Pangaea', race: 'elf', economy: 'balanced', muster: 'standard', difficulty: 'Hard', victory: 'economic',
  };
  const standard = createDraftConquest(base, 42077)!;
  const ready = createDraftConquest({...base, economy: 'agrarian', muster: 'weapons'}, 42077)!;
  assert.equal(ready.worldSize, standard.worldSize);
  assert.equal(ready.template, 'Pangaea');
  assert.equal(ready.matchPhase, 'active');
  assert.equal(ready.victoryCondition, 'economic');
  const player = ready.kingdoms[ready.playerKingdomId!];
  const before = standard.kingdoms[standard.playerKingdomId!];
  assert.equal(player.race, 'elf');
  assert.equal(player.relations[ready.botKingdomId!], 'war');
  assert.equal(ready.cities[player.capitalCityId!].food, standard.cities[before.capitalCityId!].food + 46);
  assert.equal(player.gold, before.gold - 56);
  const guard = (world: typeof ready) => world.units.find((unit) => unit.kingdomId === world.playerKingdomId && unit.role === 'heavy')!;
  assert.ok(guard(ready).damage > guard(standard).damage);
  const forts = createDraftConquest({...base, muster: 'defense'}, 42077)!;
  assert.equal(guard(forts).armor, guard(standard).armor + 3);
  assert.equal(MUSTER_DURATION_MS, 45_000);
  assert.ok(RIVAL_READY_MS < MUSTER_DURATION_MS);
});
