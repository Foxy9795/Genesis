import assert from 'node:assert/strict';
import test from 'node:test';
import type {WorldBoxState} from '../types';
import {CAMPAIGN_CHAPTERS, CAUSEWAY_REPAIR_COST, campaignBreachTarget, campaignDifficulty, campaignObjectives, createCampaignWorld, openCampaignGrainRoad, repairCampaignCauseway, stepCampaignMonth} from '../sim/storyCampaign';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {addSupplyRoute} from '../sim/supplyRoutes';
import {applyWorldBoxPower, commitWorldState, getBattleCommandSummary, issueMilitaryOrder, recruitKingdomSquad, runSettlementSupplyAction,
  setKingdomStance, stepWorldMotion, stepWorldSimulationTick, stepWorldTacticalTick} from '../sim/worldBoxSim';

function battleMonth(world: WorldBoxState) {
  for (let tick = 0; tick < 160; tick++) {
    stepWorldTacticalTick(world);
    stepWorldMotion(world, 0.05, 1);
  }
  stepWorldSimulationTick(world);
}

function prepareSupply(world: WorldBoxState) {
  const {homeId, frontierId} = world.campaign!;
  assert.ok(addSupplyRoute(world, world.playerKingdomId!, homeId, frontierId!, 'food').ok);
  for (const cityId of [homeId, frontierId!]) {
    assert.ok(runSettlementSupplyAction(world, cityId, 'buildFarm').entitiesChanged);
    assert.ok(runSettlementSupplyAction(world, cityId, 'assignFarmers').entitiesChanged);
  }
}

test('Veteran campaign keeps its difficulty after reload and adds three troops to each ford wave', () => {
  function wave(difficulty: 'Normal' | 'Brutal') {
    const campaign = createCampaignWorld('ford', ['supplies', 'supplies'], [], difficulty);
    const reloaded = hydrateSavedWorld(serializeWorldState(campaign));
    assert.ok(reloaded);
    assert.equal(campaignDifficulty(reloaded), difficulty);
    const unitCount = reloaded.units.length;
    reloaded.month += 2;
    assert.equal(stepCampaignMonth(reloaded, () => .4).wave, 1);
    return reloaded.units.length - unitCount;
  }
  assert.equal(wave('Normal'), 6);
  assert.equal(wave('Brutal'), 9);
});

test('a Chapter 2 rally explains the truce and Reedwatch can receive its grain order above routine reserves', () => {
  const world = createCampaignWorld('supply-road', ['supplies']);
  const player = world.playerKingdomId!;
  const story = world.campaign!;
  const home = world.cities[story.homeId];
  const frontier = world.cities[story.frontierId!];
  const rival = world.cities[story.rivalId];
  const order = issueMilitaryOrder(world, player, 'rally', rival.x, rival.z);
  assert.ok(order.ok);
  assert.match(order.message, /hold fire.*at peace/);
  assert.match(getBattleCommandSummary(world, player)?.problemNote ?? '', /At peace/);
  home.food = 220;
  frontier.food = 130;
  assert.ok(openCampaignGrainRoad(world).ok);
  stepWorldSimulationTick(world);
  assert.equal(story.deliveredFood, 20);
  assert.equal(world.matchOutcome, 'victory');
});

test('the harvest and cargo chapters require real supplies and carry rewards into the next chapter', () => {
  const first = createCampaignWorld('first-harvest');
  const home = first.campaign!.homeId;
  assert.equal(campaignObjectives(first)[0].done, false);
  assert.ok(runSettlementSupplyAction(first, home, 'fixShortages').entitiesChanged);
  assert.equal(campaignObjectives(first)[0].done, true);
  for (let i = 0; i < 8 && first.matchOutcome === 'ongoing'; i++) stepWorldSimulationTick(first);
  assert.equal(first.matchOutcome, 'victory');
  const copy = hydrateSavedWorld(serializeWorldState(first))!;
  assert.deepEqual(copy.campaign, first.campaign);
  assert.equal(copy.matchOutcome, 'victory');

  const chapter = createCampaignWorld('supply-road', ['engineering'], copy.campaign!.commendations);
  const {homeId, frontierId} = chapter.campaign!;
  assert.equal(chapter.kingdoms[chapter.playerKingdomId!].gold, 170 + 45 + 20 * copy.campaign!.commendations.length);
  stepWorldSimulationTick(chapter);
  assert.equal(chapter.matchOutcome, 'ongoing');
  assert.equal(chapter.campaign!.deliveredFood, 0);
  assert.ok(addSupplyRoute(chapter, chapter.playerKingdomId!, homeId, frontierId!, 'food').ok);
  stepWorldSimulationTick(chapter);
  assert.equal(chapter.matchOutcome, 'victory');
  assert.ok(chapter.campaign!.deliveredFood >= 20);
});

test('the ford sends two timed waves and a stocked defense can win', () => {
  const world = createCampaignWorld('ford', ['supplies', 'supplies']);
  const playerId = world.playerKingdomId!;
  const rivalId = world.botKingdomId!;
  const frontier = world.cities[world.campaign!.frontierId!];
  prepareSupply(world);
  assert.ok(issueMilitaryOrder(world, playerId, 'hold', frontier.x + 12, frontier.z).ok);
  assert.equal(world.kingdoms[rivalId].relations[playerId], 'peace');
  for (let i = 1; i <= 8; i++) {
    battleMonth(world);
    if (i === 4) assert.ok(recruitKingdomSquad(world, playerId, frontier.id).ok);
  }
  assert.equal(world.kingdoms[rivalId].relations[playerId], 'war');
  assert.ok(world.events.some((event) => event.text.includes('first column')));
  assert.ok(world.events.some((event) => event.text.includes('reinforcements crossed')));
  assert.equal(world.matchOutcome, 'victory');
  assert.equal(frontier.kingdomId, playerId);
});

test('the finale finishes only after occupying Gildenfast and an intact capital is required', () => {
  const world = createCampaignWorld('citadel', ['supplies', 'engineering', 'supplies']);
  const playerId = world.playerKingdomId!;
  const fortress = world.cities[world.campaign!.rivalId];
  const outpost = world.campaign!.frontierId!;
  prepareSupply(world);
  const tower = campaignBreachTarget(world)!;
  const essence = world.kingdoms[playerId].essence;
  assert.ok(applyWorldBoxPower(world, 'bomb', tower.x, tower.z, {sizeKey: 'S'}).entitiesChanged);
  assert.equal(world.kingdoms[playerId].essence, essence - 22);
  assert.equal(campaignBreachTarget(world), undefined);
  assert.equal(world.matchOutcome, 'ongoing');
  assert.ok(recruitKingdomSquad(world, playerId, outpost).ok);
  setKingdomStance(world, playerId, 'attack');
  assert.ok(issueMilitaryOrder(world, playerId, 'rally', fortress.x, fortress.z).ok);
  for (let i = 0; i < 12 && world.matchOutcome === 'ongoing'; i++) battleMonth(world);
  assert.equal(world.matchOutcome, 'victory');
  assert.equal(world.cities[fortress.id].kingdomId, playerId);
  assert.equal(hydrateSavedWorld(serializeWorldState(world))!.matchOutcome, 'victory');
  const oldCheckpoint = hydrateSavedWorld(serializeWorldState(world))!;
  const next = CAMPAIGN_CHAPTERS[CAMPAIGN_CHAPTERS.findIndex(({id}) => id === oldCheckpoint.campaign?.chapter) + 1];
  assert.equal(next.id, 'river-breaks');

  const failed = createCampaignWorld('citadel', ['supplies', 'engineering', 'supplies']);
  delete failed.cities[failed.campaign!.homeId];
  commitWorldState(failed);
  assert.match(failed.outcomeReason ?? '', /Alderhold has fallen/);
  assert.equal(failed.matchOutcome, 'defeat');
});

test('the flood chapter needs an actual repair, water shipment, and two stocked months', () => {
  let world = createCampaignWorld('river-breaks', ['supplies', 'supplies', 'engineering', 'engineering']);
  assert.equal(world.floods.length, 1);
  const c = world.campaign!;
  assert.equal(world.cities[c.rivalId].kingdomId, world.playerKingdomId);
  assert.equal(campaignObjectives(world)[0].value, 'Washed out');
  assert.equal(world.supplyRoutes?.[0].status, 'blocked');
  const player = world.kingdoms[world.playerKingdomId!];
  const gold = player.gold;
  player.gold = CAUSEWAY_REPAIR_COST - 1;
  assert.equal(repairCampaignCauseway(world).ok, false);
  assert.equal(campaignObjectives(world)[0].value, 'Washed out');
  player.gold = gold;
  assert.ok(repairCampaignCauseway(world).ok);
  assert.equal(player.gold, gold - CAUSEWAY_REPAIR_COST);
  assert.equal(repairCampaignCauseway(world).ok, false);
  assert.equal(player.gold, gold - CAUSEWAY_REPAIR_COST);
  assert.equal(campaignObjectives(world)[0].value, 'Flooded');
  world = hydrateSavedWorld(serializeWorldState(world))!;
  assert.equal(campaignObjectives(world)[0].value, 'Flooded');
  for (const action of ['buildFarm', 'buyFood', 'buyFood', 'buyFood'] as const) {
    assert.ok(runSettlementSupplyAction(world, c.rivalId, action).entitiesChanged);
  }
  for (let i = 0; i < 3; i++) battleMonth(world);
  assert.equal(world.campaign!.deliveredWater, 0);
  assert.ok(world.floods.length > 0);
  assert.equal(world.matchOutcome, 'ongoing');
  battleMonth(world);
  assert.equal(world.floods.length, 0);
  assert.equal(world.supplyRoutes?.[0].status, 'delivered');
  assert.ok(world.campaign!.deliveredWater! >= 16);
  assert.equal(world.campaign!.stableMonths, 1);
  assert.equal(world.matchOutcome, 'ongoing');
  assert.ok(runSettlementSupplyAction(world, c.rivalId, 'buyFood').entitiesChanged);
  battleMonth(world);
  assert.equal(world.campaign!.stableMonths, 2);
  assert.equal(world.matchOutcome, 'victory');
});
