import type {Building, CampaignChapter, CampaignReward, CampaignState, City, UnitRole, WorldBoxState} from '../types';
import {createSeededRng} from './noise';
import {applyFloodZone, floodDepth, planFlood} from './flooding';
import {invalidateNavCache, isSegmentWalkable} from './pathfinding';
import {addSupplyRoute, REEDWATCH_GRAIN_GOAL} from './supplyRoutes';
import {SECOND_ACT, accordPartners, configureSecondAct, getSecondActChapter, secondActObjectives, shapeSaltCrossing} from './campaignSecondAct';
import {BIOME_ENUM, createUnitEntity, foundKingdomAtTile, generateWorldBoxWorld, GRID_SIZE, gridToWorld, sampleWorldHeight, worldToGrid} from './worldBoxGen';

export const CAMPAIGN_NAME = 'The River Crown';
export const CAMPAIGN_CHAPTERS = [
  {id: 'first-harvest', title: 'The Empty Granaries', location: 'Alderhold',
    brief: 'The Crown broke the river trade. Its collectors took the seed grain, and the last well is running dry. The households of Alderhold have asked you to keep them through the next harvest.',
    hint: 'Open Treasury & supplies. Fix shortages buys emergency stocks. Assign farmers and build a cistern to keep them coming.',
    epilogue: 'Alderhold has grain to plant again. Downriver, Reedwatch sends word that its wagons have stopped. The two towns will need each other before the Crown returns.',
    commendation: 'Finish with at least 30 water in Alderhold.'},
  {id: 'supply-road', title: 'The Road to Reedwatch', location: 'Lower River Road',
    brief: 'Reedwatch guards the only wagon crossing to the eastern bank. Its farms were abandoned when the barges stopped coming. Send enough grain overland to keep the post open.',
    hint: 'Open the food road from Alderhold to Reedwatch. Grain leaves at month-end once Alderhold has a surplus and Reedwatch has room to store it. The Crown is at peace during this mission.',
    epilogue: 'The wagons have reached Reedwatch. The Crown saw them cross and now wants the ford back. The next dispatch you receive is a muster order.',
    commendation: 'Finish with at least 80 food in Alderhold and 26 in Reedwatch.'},
  {id: 'ford', title: 'Hold the Ford', location: 'Reedwatch Crossing',
    brief: 'The Crown moves on Reedwatch. Its first column will declare war in month two, and reinforcements arrive in month five. Hold the town and keep a fighting force supplied at the crossing.',
    hint: 'Use the Watchtower, Hold Point, and Treasury. Hold Reedwatch for eight months and lift any blockade before the campaign continues.',
    epilogue: 'The Crown has pulled its surviving column back to Gildenfast. Reedwatch still holds the crossing. Its road can supply one last campaign across the river.',
    commendation: 'Finish with 30 food and 25 water in Reedwatch, and four healthy, supplied troops nearby.'},
  {id: 'citadel', title: 'The Crown at Gildenfast', location: 'Eastern Bank',
    brief: 'Gildenfast, the Crown’s seat, stands at the head of the eastern road. Your veterans hold the far bank. Keep them supplied, defeat the citadel’s defenders, and occupy it while Alderhold stays in League hands.',
    hint: 'Send food from Alderhold to Reedwatch, then rally at Gildenfast. Breach the outer watchtower and rout the garrison to make the city surrender. Keep the city standing so it can be occupied.',
    epilogue: 'With Gildenfast occupied, the river road is open from Alderhold to the eastern hills. Reedwatch can send its wagons across without paying the Crown.',
    commendation: 'Keep Reedwatch and finish with at least six healthy, supplied troops near Gildenfast.'},
  {id: 'river-breaks', title: 'The River Breaks', location: 'The Reedwatch Causeway',
    brief: 'The first spring after the war has washed out the Reedwatch causeway. Gildenfast’s farms are ruined, and its wells are low. Reopen the road and get its households through the flood.',
    hint: 'Repair the causeway or raise the crossing with terrain tools. Once the flood recedes, the existing water road can deliver to Gildenfast. Restock food through Treasury & supplies.',
    epilogue: 'The wagons are crossing again. Gildenfast has clean water and planting grain. Downriver at Saltmere, the League’s shipwrights report that their beacon has gone dark.',
    commendation: 'Build a working Disaster Shelter and finish with at least 40 food and 32 water in Gildenfast.'},
  ...SECOND_ACT,
] as const satisfies ReadonlyArray<{id: CampaignChapter; title: string; location: string; brief: string; hint: string; epilogue: string; commendation: string}>;

export const CAMPAIGN_REWARDS: Record<CampaignReward, {title: string; description: string}> = {
  supplies: {title: 'Quartermasters', description: '+20 food and +12 water at the supply depot in every later chapter.'},
  engineering: {title: 'Engineers', description: '+45 gold to build and repair in every later chapter.'},
};

export function getCampaignChapter(chapter: CampaignChapter) {
  return CAMPAIGN_CHAPTERS.find((entry) => entry.id === chapter)!;
}

export const campaignMonth = (world: WorldBoxState) => (world.year - 1) * 12 + world.month;
export const CAUSEWAY_SITE = {x: 33, z: 24};
export const CAUSEWAY_REPAIR_COST = 45;
const CAUSEWAY_HEIGHT = 1.45;
const RELIEF_WATER_TARGET = 16;

export function readCampaignState(value: unknown): CampaignState | undefined {
  if (!value || typeof value !== 'object') return;
  const c = value as Partial<CampaignState>;
  const index = CAMPAIGN_CHAPTERS.findIndex(({id}) => id === c.chapter);
  const bounded = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= 1_200_000;
  const validId = (id: unknown) => typeof id === 'string' && /^city-\d+$/.test(id);
  if (index < 0 || !validId(c.homeId) || !validId(c.rivalId) ||
      (index === 0 ? c.frontierId !== null : !validId(c.frontierId)) ||
      ![c.startedMonth, c.lastMonth, c.stableMonths, c.deliveredFood].every(bounded) ||
      c.lastMonth! < c.startedMonth! || (c.chapter === 'river-breaks' && !bounded(c.deliveredWater)) ||
      (c.chapter === 'salt-crossing' && typeof c.expeditionLanded !== 'boolean') ||
      (c.chapter === 'guild-charter' && (!Number.isSafeInteger(c.exportGold) || Math.abs(c.exportGold!) > 1_200_000)) ||
      !Array.isArray(c.rewards) || c.rewards.length !== index ||
      c.rewards.some((choice) => choice !== 'supplies' && choice !== 'engineering') ||
      !Array.isArray(c.commendations) || c.commendations.some((id) => !CAMPAIGN_CHAPTERS.slice(0, index + 1).some((entry) => entry.id === id))) return;
  return {...c as CampaignState, rewards: [...c.rewards], commendations: [...new Set(c.commendations)]};
}

// The same authored valley is used throughout the story. Each chapter begins from its own setup.
function shapeRiverValley(world: WorldBoxState) {
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const {x, z} = gridToWorld(gx, gz, world.worldSize);
      const blend = Math.min(1, Math.max(0, (320 - Math.abs(x)) / 95), Math.max(0, (340 - Math.abs(z)) / 100));
      if (blend <= 0) continue;
      const idx = gz * GRID_SIZE + gx;
      const bank = Math.abs(x - (25 + Math.sin(z / 43) * 15));
      const channel = Math.max(0, 1 - bank / 18);
      const bridge = Math.max(0, Math.min(1, (28 - Math.abs(z - 24)) / 12));
      const floodplain = 1.38 + Math.sin(x / 46 + z / 33) * 0.12 + Math.cos(z / 37) * 0.13;
      const height = floodplain - 3.7 * channel * (1 - bridge);
      world.heights[idx] += (height - world.heights[idx]) * blend;
      if (blend < 0.55) continue;
      const wet = world.heights[idx] <= 0;
      world.biomes[idx] = wet ? (world.heights[idx] < -1.15 ? BIOME_ENUM.deep_ocean : BIOME_ENUM.shallow_water) : BIOME_ENUM.plains;
      world.fertility[idx] = wet ? 0.15 : 0.78;
      world.moisture[idx] = wet ? 1 : 0.61;
      if (Math.abs(z - 24) < 65 || bank < 25) world.trees[idx] = 0;
    }
  }
}

function placeBuilding(world: WorldBoxState, city: City, kind: Building['kind'], x: number, z: number) {
  const tile = worldToGrid(x, z, world.worldSize);
  world.buildings.push({id: `bld-${world.nextId++}`, cityId: city.id, kingdomId: city.kingdomId, race: city.race,
    kind, ...tile, x, z, y: sampleWorldHeight(world, x, z), hp: 220, maxHp: 220, level: 1, supplyLevel: 100, fireCooldown: 0});
}

function muster(world: WorldBoxState, city: City, roles: readonly UnitRole[], rng: () => number, x = city.x, z = city.z) {
  for (const [i, role] of roles.entries()) {
    world.units.push(createUnitEntity(world, city.race, x + (i % 4 - 1.5) * 2.9,
      z + (Math.floor(i / 4) - 0.5) * 2.7, role, city.kingdomId, city.id, rng));
  }
}

function reassignCampaignCity(world: WorldBoxState, city: City, home: City) {
  const oldOwner = city.kingdomId;
  city.kingdomId = home.kingdomId;
  city.color = home.color;
  city.isCapital = false;
  for (const building of world.buildings) if (building.cityId === city.id) building.kingdomId = home.kingdomId;
  for (const unit of world.units) if (unit.cityId === city.id) unit.kingdomId = home.kingdomId;
  delete world.kingdoms[home.kingdomId].relations[oldOwner];
  delete world.kingdoms[oldOwner];
}

function causewayTiles(world: WorldBoxState) {
  const west = worldToGrid(CAUSEWAY_SITE.x - 20, CAUSEWAY_SITE.z - 15, world.worldSize);
  const east = worldToGrid(CAUSEWAY_SITE.x + 20, CAUSEWAY_SITE.z + 15, world.worldSize);
  const tiles: number[] = [];
  for (let gz = west.gz; gz <= east.gz; gz++) {
    for (let gx = west.gx; gx <= east.gx; gx++) tiles.push(gz * GRID_SIZE + gx);
  }
  return tiles;
}

function causewayIsOpen(world: WorldBoxState) {
  const c = world.campaign;
  const west = c?.frontierId && world.cities[c.frontierId];
  const east = c && world.cities[c.rivalId];
  return !!west && !!east && isSegmentWalkable(world, west.x, west.z, east.x, east.z);
}

export function campaignCausewayNeedsRepair(world: WorldBoxState) {
  return world.campaign?.chapter === 'river-breaks' && !causewayIsOpen(world) &&
    causewayTiles(world).some((tile) => world.heights[tile] < CAUSEWAY_HEIGHT - 0.1);
}

export function repairCampaignCauseway(world: WorldBoxState): {ok: boolean; message: string} {
  const kingdom = world.playerKingdomId && world.kingdoms[world.playerKingdomId];
  if (!kingdom || world.campaign?.chapter !== 'river-breaks' || world.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'No campaign causeway needs repair.'};
  }
  const damaged = causewayTiles(world).filter((tile) => world.heights[tile] < CAUSEWAY_HEIGHT - 0.1);
  if (!campaignCausewayNeedsRepair(world)) return {ok: false, message: 'The causeway is already repaired.'};
  if (kingdom.gold < CAUSEWAY_REPAIR_COST) return {ok: false, message: `Repairing the causeway costs ${CAUSEWAY_REPAIR_COST} gold.`};
  kingdom.gold -= CAUSEWAY_REPAIR_COST;
  for (const tile of damaged) {
    world.heights[tile] = CAUSEWAY_HEIGHT;
    world.biomes[tile] = BIOME_ENUM.plains;
    world.trees[tile] = 0;
  }
  invalidateNavCache(world);
  return {ok: true, message: causewayIsOpen(world) ? 'Causeway rebuilt. The water road can deliver at month-end.' :
    'Causeway rebuilt. Water shipments resume once the flood recedes.'};
}

export type CampaignDifficulty = 'Normal' | 'Brutal';

export function campaignDifficulty(world: WorldBoxState): CampaignDifficulty {
  return world.botDifficulty === 'Brutal' ? 'Brutal' : 'Normal';
}

export function crownDiplomacy(world: WorldBoxState, kingdomId: string | null = world.playerKingdomId) {
  if (!world.campaign || !world.botKingdomId || !kingdomId || kingdomId !== world.playerKingdomId) return undefined;
  const crown = world.kingdoms[world.botKingdomId];
  if (!crown) return undefined;
  return {name: crown.name, atWar: world.kingdoms[kingdomId]?.relations[crown.id] === 'war'};
}

export function campaignGrainRoad(world: WorldBoxState) {
  const story = world.campaign;
  if (story?.chapter !== 'supply-road') return undefined;
  return world.supplyRoutes?.find((road) => road.kingdomId === world.playerKingdomId && road.cargo === 'food' &&
    road.from === story.homeId && road.to === story.frontierId);
}

export function openCampaignGrainRoad(world: WorldBoxState) {
  const story = world.campaign;
  if (story?.chapter !== 'supply-road' || !story.frontierId || !world.playerKingdomId) {
    return {ok: false, message: 'There is no Reedwatch grain order in this chapter.'};
  }
  return addSupplyRoute(world, world.playerKingdomId, story.homeId, story.frontierId, 'food');
}

export function createCampaignWorld(chapter: CampaignChapter, rewards: CampaignReward[] = [], commendations: CampaignChapter[] = [],
  difficulty: CampaignDifficulty = 'Normal'): WorldBoxState {
  const index = CAMPAIGN_CHAPTERS.findIndex(({id}) => id === chapter);
  const act = getSecondActChapter(chapter);
  const world = generateWorldBoxWorld(act?.terrain ?? 'Pangaea', act ? 72411 + index * 983 : 81467, 0, 1, 0, {mode: 'sandbox', botDifficulty: difficulty,
    sandboxRules: {unlimitedResources: false, monthDurationSec: 8}, genConfig: {worldSizePreset: 'Small'}});
  world.mode = 'versus_bot';
  world.name = `${CAMPAIGN_NAME} — ${getCampaignChapter(chapter).title}`;
  if (chapter === 'salt-crossing') shapeSaltCrossing(world);
  else shapeRiverValley(world);
  world.units = world.units.filter((u) => Math.abs(u.x) > 220 || Math.abs(u.z - 24) > 85);
  const rng = createSeededRng(world.rngState);
  const found = (x: number, label: string, race: 'human' | 'orc', faction: 'player' | 'bot' | 'neutral', z = 24) => {
    const {gx, gz} = worldToGrid(x, z, world.worldSize);
    const city = foundKingdomAtTile(world, gx, gz, race, rng.next, {faction})!;
    city.name = label;
    return city;
  };
  const home = found(chapter === 'salt-crossing' ? -106 : -132, chapter === 'salt-crossing' ? 'Saltmere' : chapter === 'winter-academy' ? 'Frostbridge' :
    chapter === 'guild-charter' ? 'Ironmarket' : chapter === 'two-gates' ? 'Southgate' : 'Alderhold', 'human', 'player');
  const rival = found(110, chapter === 'salt-crossing' ? 'Beacon Keep' : chapter === 'three-banners' ? 'Valewatch' :
    chapter === 'two-gates' ? 'Last Crown Camp' : 'Gildenfast', 'orc', 'bot');
  const frontier = index > 0 ? found(chapter === 'salt-crossing' ? -176 : -35,
    chapter === 'three-banners' ? 'Greybank' : chapter === 'two-gates' ? 'Northgate' : chapter === 'salt-crossing' ? 'West Haven' : 'Reedwatch',
    'human', 'neutral', chapter === 'two-gates' ? -37 : 24) : null;
  world.playerKingdomId = home.kingdomId;
  world.botKingdomId = rival.kingdomId;
  world.botPlannedRace = 'orc';
  const player = world.kingdoms[home.kingdomId];
  const enemy = world.kingdoms[rival.kingdomId];
  player.name = 'The River League';
  enemy.name = 'The Gilden Crown';
  const relation = chapter === 'citadel' ? 'war' : 'peace';
  player.relations[enemy.id] = enemy.relations[player.id] = relation;
  world.botAi.readinessPhase = relation === 'war' ? 'Active War' : 'Preparing Infrastructure';
  if (frontier && chapter !== 'three-banners') reassignCampaignCity(world, frontier, home);

  player.gold = (act?.gold ?? [160, 170, 295, 385, 260][index]) + rewards.filter((reward) => reward === 'engineering').length * 45 + commendations.length * 20;
  player.essence = act?.essence ?? [24, 35, 52, 70, 25][index];
  home.food = index === 0 ? 4 : 125;
  home.water = index === 0 ? 3 : 90;
  if (index === 0) {
    home.foodExpense = 7;
    home.waterExpense = 4;
    for (const u of world.units) if (u.cityId === home.id && u.role === 'farmer') u.role = 'citizen';
  }
  if (frontier) {
    frontier.food = index === 1 ? 3 : 68;
    frontier.water = index === 1 ? 19 : 58;
    if (!act) placeBuilding(world, home, 'granary', home.x - 13, home.z + 1);
    // The ruined farms create a genuine shortage the first caravan can fill.
    if (chapter === 'supply-road') {
      world.buildings = world.buildings.filter((b) => b.cityId !== frontier.id || b.kind !== 'farm');
    } else if (chapter === 'ford' || chapter === 'citadel') {
      placeBuilding(world, frontier, 'granary', frontier.x - 12, frontier.z + 2);
      placeBuilding(world, frontier, 'tower', frontier.x + 11, frontier.z - 4);
      const rosterStart = world.units.length;
      muster(world, frontier, chapter === 'ford' ? ['soldier', 'soldier', 'archer', 'heavy', 'soldier', 'archer', 'heavy'] :
        ['soldier', 'soldier', 'soldier', 'soldier', 'heavy', 'heavy', 'heavy', 'archer', 'archer', 'archer', 'archer', 'soldier'],
      rng.next, chapter === 'citadel' ? 63 : frontier.x - 9, chapter === 'citadel' ? 24 : frontier.z - 8);
      if (chapter === 'citadel') {
        for (const veteran of world.units.slice(rosterStart)) {
          veteran.armor += 2;
          veteran.damage = Math.round(veteran.damage * 1.08);
        }
      }
    }
  }
  if (chapter === 'river-breaks' && frontier) {
    reassignCampaignCity(world, rival, home);
    world.botKingdomId = null;
    frontier.water = 115;
    rival.food = 9;
    rival.water = 2;
    rival.foodExpense = 10;
    rival.waterExpense = 6;
    world.buildings = world.buildings.filter((b) => b.cityId !== rival.id || b.kind !== 'farm');
    placeBuilding(world, rival, 'market', rival.x + 12, rival.z + 1);
    muster(world, rival, ['citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'builder'], rng.next, rival.x + 10, rival.z - 8);
    addSupplyRoute(world, player.id, frontier.id, rival.id, 'water');
    const flood = planFlood(world, CAUSEWAY_SITE.x, CAUSEWAY_SITE.z, 49, 1.12, 'rain');
    if (flood) applyFloodZone(world, flood);
    for (const tile of causewayTiles(world)) {
      world.heights[tile] = -0.85;
      world.biomes[tile] = BIOME_ENUM.shallow_water;
      world.trees[tile] = 0;
      world.crops[tile] = 0;
      world.territory[tile] = 0;
    }
    invalidateNavCache(world);
    for (const route of world.supplyRoutes ?? []) route.status = 'blocked';
  }
  if (chapter === 'citadel') {
    frontier!.food += 40;
    home.food += 35;
    enemy.gold = 110;
    const tower = world.buildings.find((b) => b.cityId === rival.id && b.kind === 'tower');
    if (tower) {
      const x = rival.x + 16, z = rival.z - 12;
      Object.assign(tower, {x, z, y: sampleWorldHeight(world, x, z), ...worldToGrid(x, z, world.worldSize), hp: 106});
    }
    placeBuilding(world, rival, 'granary', rival.x + 12, rival.z + 3);
    muster(world, rival, ['soldier', 'archer', 'heavy'], rng.next, rival.x - 10, rival.z + 5);
    if (difficulty === 'Brutal') muster(world, rival, ['heavy', 'archer', 'archer', 'soldier'], rng.next, rival.x + 9, rival.z + 16);
    player.upgrades = ['agronomy', 'logistics'];
  }
  if (act && frontier) {
    if (chapter !== 'salt-crossing' && chapter !== 'two-gates') world.botKingdomId = null;
    configureSecondAct(world, act.id, home, frontier, rival,
      (city, building, dx, dz) => placeBuilding(world, city, building, city.x + dx, city.z + dz),
      (city, roles, x, z) => muster(world, city, roles, rng.next, x, z));
  }
  // Deliver a chosen grant to the supply depot in chapter two, so the caravan still has a recipient in need.
  const depot = index >= 2 && frontier && (!act || chapter === 'two-gates') ? frontier : home;
  const grants = rewards.filter((reward) => reward === 'supplies').length;
  depot.food += grants * 20;
  depot.water += grants * 12;
  const month = campaignMonth(world);
  world.campaign = {chapter, homeId: home.id, frontierId: frontier?.id ?? null, rivalId: rival.id, startedMonth: month,
    lastMonth: month, stableMonths: 0, deliveredFood: 0, rewards: [...rewards], commendations: [...commendations],
    ...(chapter === 'river-breaks' && {deliveredWater: 0}), ...(chapter === 'salt-crossing' && {expeditionLanded: false}),
    ...(chapter === 'guild-charter' && {exportGold: 0})};
  world.rngState = rng.state();
  world.events = [];
  return world;
}

export function campaignBreachTarget(world: WorldBoxState) {
  if (world.campaign?.chapter !== 'citadel') return;
  const city = world.cities[world.campaign.rivalId];
  if (!city || city.kingdomId === world.playerKingdomId) return;
  return world.buildings.find((b) => b.cityId === city.id && b.kingdomId === city.kingdomId && b.kind === 'tower' && b.hp > 0 &&
    b.x >= city.x + 13 && b.z <= city.z - 9);
}

function hasCistern(world: WorldBoxState, cityId: string) {
  return world.buildings.some((b) => b.cityId === cityId && b.kind === 'granary' && b.hp > 0 && floodDepth(world, b.gz * GRID_SIZE + b.gx) < 0.28);
}

function readyTroops(world: WorldBoxState, city?: City) {
  if (!city) return 0;
  return world.units.filter((u) => u.kingdomId === world.playerKingdomId && ['soldier', 'king', 'heavy', 'archer'].includes(u.role) &&
    !u.retreating && u.hp >= u.maxHp * 0.55 && u.supply >= 45 && Math.hypot(u.x - city.x, u.z - city.z) <= 42).length;
}

function hasReliefReserves(city?: City) {
  return !!city && city.food >= 20 && city.water >= 20;
}

export function campaignObjectives(world: WorldBoxState) {
  const c = world.campaign!;
  const act = getSecondActChapter(c.chapter);
  if (act) return secondActObjectives(world, act.id);
  const home = world.cities[c.homeId];
  const frontier = c.frontierId ? world.cities[c.frontierId] : undefined;
  const rival = world.cities[c.rivalId];
  const elapsed = campaignMonth(world) - c.startedMonth;
  const stocks = (city: City | undefined) => `${Math.floor(city?.food ?? 0)} food · ${Math.floor(city?.water ?? 0)} water`;
  if (c.chapter === 'first-harvest') {
    const cistern = hasCistern(world, c.homeId);
    return [{label: 'Build a working cistern in Alderhold', value: cistern ? 'Built' : '0/1 cistern', done: cistern},
      {label: 'Keep 16 food and 12 water for two consecutive months', value: `${c.stableMonths}/2 months`, done: c.stableMonths >= 2},
      {label: 'Alderhold reserves', value: stocks(home), done: Boolean(home && home.food >= 16 && home.water >= 12)}];
  }
  if (c.chapter === 'supply-road') return [{label: 'Deliver grain from Alderhold to Reedwatch', value: `${Math.min(c.deliveredFood, REEDWATCH_GRAIN_GOAL)}/${REEDWATCH_GRAIN_GOAL} food`, done: c.deliveredFood >= REEDWATCH_GRAIN_GOAL},
    {label: 'Leave Reedwatch with 14 food and 10 water', value: stocks(frontier), done: Boolean(frontier && frontier.food >= 14 && frontier.water >= 10)}];
  if (c.chapter === 'ford') {
    return [{label: 'Hold Reedwatch through eight months', value: `${Math.min(elapsed, 8)}/8 months`, done: elapsed >= 8},
      {label: 'Keep Reedwatch free of blockade', value: frontier?.siege?.blockaded ? 'Blockaded' : 'Clear', done: !!frontier && !frontier.siege?.blockaded}];
  }
  if (c.chapter === 'river-breaks') {
    const open = causewayIsOpen(world);
    const delivered = c.deliveredWater ?? 0;
    return [{label: 'Reopen the Reedwatch causeway', value: open ? 'Open' : campaignCausewayNeedsRepair(world) ? 'Washed out' : 'Flooded', done: open},
      {label: 'Deliver water from Reedwatch to Gildenfast', value: `${Math.min(delivered, RELIEF_WATER_TARGET)}/${RELIEF_WATER_TARGET} water`, done: delivered >= RELIEF_WATER_TARGET},
      {label: 'Keep 20 food and 20 water in Gildenfast for two months', value: `${c.stableMonths}/2 months · ${stocks(rival)}`, done: c.stableMonths >= 2}];
  }
  const held = rival?.kingdomId === world.playerKingdomId;
  return [{label: 'Occupy Gildenfast', value: held ? 'Captured' : `${rival?.siege?.attackerId === world.playerKingdomId ? rival.siege?.progress ?? 0 : 0}% occupation`, done: held},
    {label: 'Keep Alderhold under League control', value: home?.kingdomId === world.playerKingdomId ? 'Held' : 'Lost', done: home?.kingdomId === world.playerKingdomId}];
}

export function stepCampaignMonth(world: WorldBoxState, rng: () => number): {wave?: number; target?: City; announcement?: string} {
  const c = world.campaign;
  if (!c || world.matchOutcome !== 'ongoing' || c.lastMonth >= campaignMonth(world)) return {};
  c.lastMonth = campaignMonth(world);
  const home = world.cities[c.homeId];
  if (c.chapter === 'first-harvest') {
    c.stableMonths = home?.kingdomId === world.playerKingdomId && home.food >= 16 && home.water >= 12 &&
      hasCistern(world, c.homeId) ? c.stableMonths + 1 : 0;
  }
  if (c.chapter === 'supply-road') {
    c.deliveredFood += (world.supplyRoutes ?? []).filter((road) => road.kingdomId === world.playerKingdomId &&
      road.from === c.homeId && road.to === c.frontierId && road.cargo === 'food').reduce((sum, road) => sum + road.delivered, 0);
  }
  const age = c.lastMonth - c.startedMonth;
  const frontier = c.frontierId ? world.cities[c.frontierId] : undefined;
  const rival = world.cities[c.rivalId];
  if (c.chapter === 'river-breaks') {
    c.deliveredWater = (c.deliveredWater ?? 0) + (world.supplyRoutes ?? []).filter((road) => road.kingdomId === world.playerKingdomId &&
      road.from === c.frontierId && road.to === c.rivalId && road.cargo === 'water').reduce((sum, road) => sum + road.delivered, 0);
    c.stableMonths = c.deliveredWater >= RELIEF_WATER_TARGET && causewayIsOpen(world) && hasReliefReserves(rival) ? c.stableMonths + 1 : 0;
  }
  if (c.chapter === 'ford' && frontier && rival?.kingdomId === world.botKingdomId && (age === 2 || age === 5)) {
    const screen = age === 2 ? ['soldier', 'soldier', 'soldier', 'archer', 'archer', 'heavy'] as const :
      ['soldier', 'soldier', 'archer', 'heavy'] as const;
    const reserve = campaignDifficulty(world) === 'Brutal' ? ['heavy', 'archer', 'soldier'] as const : [];
    muster(world, rival, [...screen, ...reserve], rng, 63, 24);
    return {wave: age === 2 ? 1 : 2, target: frontier};
  }
  if (c.chapter === 'two-gates' && rival && rival.kingdomId === world.botKingdomId && (age === 2 || age === 4 || age === 6)) {
    const target = age === 4 ? home : frontier;
    if (target) {
      const force = age === 6 ? ['soldier', 'archer', 'heavy'] as const : ['soldier', 'soldier', 'archer', 'heavy'] as const;
      const start = world.units.length;
      const reserve = campaignDifficulty(world) === 'Brutal' ? ['heavy', 'archer', 'soldier'] as const : [];
      muster(world, rival, [...force, ...reserve], rng, target.x + 25, target.z + (age === 6 ? -13 : 9));
      for (const soldier of world.units.slice(start)) {
        soldier.targetX = target.x;
        soldier.targetZ = target.z;
      }
      return {target, announcement: `A Crown company is approaching ${target.name}.`};
    }
  }
  return {};
}

export function evaluateCampaignOutcome(world: WorldBoxState): boolean {
  const c = world.campaign;
  if (!c || world.matchOutcome !== 'ongoing') return false;
  const home = world.cities[c.homeId];
  const frontier = c.frontierId ? world.cities[c.frontierId] : undefined;
  const rival = world.cities[c.rivalId];
  const controls = (city: City | undefined) => !!city && city.kingdomId === world.playerKingdomId;
  const act = getSecondActChapter(c.chapter);
  const failure = !controls(home) ? `${home?.name ?? (act ? 'The League capital' : 'Alderhold')} has fallen. The League cannot continue without its capital.` :
    (c.chapter === 'supply-road' || c.chapter === 'ford' || c.chapter === 'river-breaks') && !controls(frontier) ? 'Reedwatch has fallen. The League lost control of the crossing.' :
      c.chapter === 'river-breaks' && !controls(rival) ? 'Gildenfast was lost before relief reached its households.' :
      c.chapter === 'citadel' && !rival ? 'Gildenfast was destroyed. The League needed to occupy the citadel.' :
      c.chapter === 'salt-crossing' && !rival ? 'The island beacon was destroyed before the expedition landed.' :
      c.chapter === 'three-banners' && !accordPartners(world) ? 'Both independent realms must survive to sign the accord.' :
      c.chapter === 'two-gates' && !controls(frontier) ? 'Northgate has fallen. Both gates were needed to hold the road.' : null;
  if (failure) {
    world.matchOutcome = 'defeat';
    world.outcomeReason = failure;
    return true;
  }
  if (c.chapter === 'first-harvest' && c.stableMonths < 2 || c.chapter === 'supply-road' && c.deliveredFood < REEDWATCH_GRAIN_GOAL ||
      c.chapter === 'ford' && c.lastMonth - c.startedMonth < 8 || c.chapter === 'citadel' && !controls(rival) ||
      c.chapter === 'river-breaks' && c.stableMonths < 2 || c.chapter === 'two-gates' && c.lastMonth - c.startedMonth < 8) return false;
  if (!campaignObjectives(world).every(({done}) => done)) return false;
  const earned = c.chapter === 'first-harvest' ? home.water >= 30 :
    c.chapter === 'supply-road' ? home.food >= 80 && (frontier?.food ?? 0) >= 26 :
      c.chapter === 'ford' ? (frontier?.food ?? 0) >= 30 && (frontier?.water ?? 0) >= 25 && readyTroops(world, frontier) >= 4 :
        c.chapter === 'river-breaks' ? rival.food >= 40 && rival.water >= 32 && world.buildings.some((b) =>
          b.cityId === rival.id && b.kind === 'shelter' && b.hp > 0 && floodDepth(world, b.gz * GRID_SIZE + b.gx) < 0.28) :
        c.chapter === 'salt-crossing' ? world.kingdoms[home.kingdomId].gold >= 160 :
        c.chapter === 'winter-academy' ? home.health >= 88 :
        c.chapter === 'guild-charter' ? home.food >= 45 && home.water >= 35 :
        c.chapter === 'three-banners' ? home.food >= 60 && home.water >= 45 :
        c.chapter === 'two-gates' ? readyTroops(world, home) >= 4 && readyTroops(world, frontier) >= 4 :
        controls(frontier) && readyTroops(world, rival) >= 6;
  if (earned && !c.commendations.includes(c.chapter)) c.commendations.push(c.chapter);
  world.matchOutcome = 'victory';
  world.outcomeReason = getCampaignChapter(c.chapter).epilogue;
  return true;
}
