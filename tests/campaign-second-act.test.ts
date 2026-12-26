import assert from 'node:assert/strict';
import test from 'node:test';
import type {WorldBoxState} from '../types';
import {SECOND_ACT, campaignMarketSite, launchCampaignLanding} from '../sim/campaignSecondAct';
import {CAMPAIGN_CHAPTERS, campaignObjectives, createCampaignWorld} from '../sim/storyCampaign';
import {hydrateSavedWorld, serializeWorldState} from '../sim/storage';
import {addSupplyRoute} from '../sim/supplyRoutes';
import {applyWorldBoxPower, buyKingdomUpgrade, issueMilitaryOrder, runSettlementSupplyAction, setKingdomDiplomacy,
  signCampaignAccord, stepWorldMotion, stepWorldSimulationTick, stepWorldTacticalTick, tradeCityResource} from '../sim/worldBoxSim';

function battleMonth(world: WorldBoxState) {
  for (let tick = 0; tick < 160 && world.matchOutcome === 'ongoing'; tick++) {
    stepWorldTacticalTick(world);
    stepWorldMotion(world, 0.05, 1);
  }
  if (world.matchOutcome === 'ongoing') stepWorldSimulationTick(world);
}

function setup(id: (typeof SECOND_ACT)[number]['id']) {
  const chapter = CAMPAIGN_CHAPTERS.findIndex((entry) => entry.id === id);
  const world = createCampaignWorld(id, Array(chapter).fill('engineering'));
  const c = world.campaign!;
  return {world, c, player: world.kingdoms[world.playerKingdomId!], home: world.cities[c.homeId],
    frontier: world.cities[c.frontierId!], target: world.cities[c.rivalId]};
}

test('old completed campaign checkpoints lead into the second act', () => {
  const previous = createCampaignWorld('river-breaks', ['supplies', 'engineering', 'supplies', 'engineering']);
  previous.matchOutcome = 'victory';
  const restored = hydrateSavedWorld(serializeWorldState(previous))!;
  assert.equal(restored.matchOutcome, 'victory');
  const next = CAMPAIGN_CHAPTERS[CAMPAIGN_CHAPTERS.findIndex((entry) => entry.id === restored.campaign!.chapter) + 1];
  assert.equal(next.id, 'salt-crossing');
  assert.equal(CAMPAIGN_CHAPTERS.length, 10);
});

test('Saltmere pays for a real voyage and records the landing after a reload', () => {
  const {world, player, home} = setup('salt-crossing');
  const gold = player.gold;
  const food = home.food;
  assert.ok(launchCampaignLanding(world).ok);
  assert.equal(player.gold, gold - 68);
  assert.equal(home.food, food - 14);
  assert.equal(launchCampaignLanding(world).ok, false);
  assert.equal(campaignObjectives(world)[0].value, 'At sea');
  const restored = hydrateSavedWorld(serializeWorldState(world))!;
  assert.ok(restored.ships.some((ship) => ship.mission));
  for (let i = 0; i < 5 && restored.matchOutcome === 'ongoing'; i++) battleMonth(restored);
  assert.equal(restored.matchOutcome, 'victory');
  assert.equal(restored.campaign?.expeditionLanded, true);
  assert.ok(restored.units.filter((unit) => unit.kingdomId === player.id && unit.cityId === null).length >= 4);
});

test('the academy chapter completes funded research and checks reserves', () => {
  const {world, player} = setup('winter-academy');
  assert.equal(world.template, 'Frozen North');
  assert.ok(buyKingdomUpgrade(world, player.id, 'irrigation').ok);
  assert.ok(buyKingdomUpgrade(world, player.id, 'sanitation', {queueIfBusy: true}).ok);
  assert.equal(world.matchOutcome, 'ongoing');
  for (let i = 0; i < 12 && world.matchOutcome === 'ongoing'; i++) stepWorldSimulationTick(world);
  assert.ok(player.upgrades.includes('sanitation') && player.upgrades.includes('irrigation'));
  assert.equal(world.matchOutcome, 'victory');
});

test('Ironmarket needs a working exchange and tracks net export proceeds', () => {
  const {world, c, player, home} = setup('guild-charter');
  assert.equal(tradeCityResource(world, player.id, home.id, 'ore', 'sell', 10).ok, false);
  const site = campaignMarketSite(world)!;
  assert.ok(applyWorldBoxPower(world, 'build_market', site.x, site.z, {sizeKey: 'S'}).entitiesChanged);
  const before = player.gold;
  assert.ok(tradeCityResource(world, player.id, home.id, 'wood', 'buy', 3).ok);
  assert.equal(c.exportGold, player.gold - before);
  assert.ok(tradeCityResource(world, player.id, home.id, 'ore', 'sell', 60).ok);
  assert.equal(c.exportGold, player.gold - before);
  assert.equal(world.matchOutcome, 'victory');
});

test('both allies and actual relief supplies are needed to sign the accord', () => {
  const {world, player, home, frontier, target} = setup('three-banners');
  const western = world.kingdoms[frontier.kingdomId];
  const eastern = world.kingdoms[target.kingdomId];
  assert.equal(western.relations[eastern.id], 'war');
  assert.equal(signCampaignAccord(world).ok, false);
  setKingdomDiplomacy(world, player.id, western.id, 'allied');
  assert.equal(signCampaignAccord(world).ok, false);
  setKingdomDiplomacy(world, player.id, eastern.id, 'allied');
  const [food, water, westFood, eastWater] = [home.food, home.water, frontier.food, target.water];
  assert.ok(signCampaignAccord(world).ok);
  assert.deepEqual([home.food, home.water, frontier.food, target.water], [food - 40, water - 20, westFood + 20, eastWater + 10]);
  assert.equal(western.relations[eastern.id], 'allied');
  assert.equal(world.matchOutcome, 'victory');
});

test('the two gates face separate companies and can survive with a stocked defense', () => {
  const {world, player, home, frontier} = setup('two-gates');
  assert.ok(addSupplyRoute(world, player.id, home.id, frontier.id, 'food').ok);
  assert.ok(issueMilitaryOrder(world, player.id, 'hold', frontier.x + 8, frontier.z).ok);
  for (const city of [home, frontier]) {
    assert.ok(runSettlementSupplyAction(world, city.id, 'buildFarm').entitiesChanged);
    assert.ok(runSettlementSupplyAction(world, city.id, 'assignFarmers').entitiesChanged);
  }
  for (let i = 0; i < 7; i++) battleMonth(world);
  assert.equal(world.matchOutcome, 'ongoing');
  assert.ok(world.events.some((event) => event.text.includes('approaching Southgate')));
  assert.ok(world.events.some((event) => event.text.includes('approaching Northgate')));
  assert.ok(tradeCityResource(world, player.id, home.id, 'food', 'buy', 25).ok);
  battleMonth(world);
  assert.equal(world.matchOutcome, 'victory');
  assert.equal(hydrateSavedWorld(serializeWorldState(world))!.campaign?.chapter, 'two-gates');
});
