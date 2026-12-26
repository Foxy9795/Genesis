import type {Building, CampaignChapter, City, UnitRole, WorldBoxState} from '../types';
import {launchNavalExpedition} from './navalCampaign';
import {BIOME_ENUM, GRID_SIZE, gridToWorld} from './worldBoxGen';

export const SECOND_ACT = [
  {id: 'salt-crossing', title: 'The Salt Crossing', location: 'Saltmere Channel', terrain: 'Archipelago', gold: 210, essence: 28,
    brief: 'An island watchpost has seized the League’s beacon. Load a ship at Saltmere and land a party below the beacon before winter closes the route.',
    hint: 'Launch from the briefing. Saltmere needs 20 wood, 36 food, and 23 water in stock. A crossing spends 68 gold, 20 wood, and 14 food.',
    epilogue: 'The landing party reaches the far shore. The League can guide its ships by the beacon again.',
    commendation: 'Finish with at least 160 gold in the League treasury.'},
  {id: 'winter-academy', title: 'The Winter Academy', location: 'Frostbridge Highlands', terrain: 'Frozen North', gold: 235, essence: 40,
    brief: 'Winter has closed the passes around Frostbridge. The academy has enough notes to begin work on cleaner water and healthier wards.',
    hint: 'Use the Tech Tree to finish Irrigation & Levees and Medical Sanitation. Keep Frostbridge stocked while the academy works.',
    epilogue: 'The academy opens its wards and publishes plans for winter waterworks. The other valleys ask for copies.',
    commendation: 'Raise Frostbridge’s health to at least 88 before finishing both projects.'},
  {id: 'guild-charter', title: 'The Guild Charter', location: 'Ironmarket Basin', terrain: 'Volcanic Caldera', gold: 130, essence: 30,
    brief: 'Ironmarket needs proof that local trade can pay for roads and stores. Its guild will sign the charter once the exports turn a profit.',
    hint: 'Build a market in Ironmarket, then sell ore, wood, or metal. Imports of those goods count against the contract. Keep at least 25 food and 20 water in town.',
    epilogue: 'The guild counts the proceeds and signs the charter. Mining revenue can now support the League’s frontier.',
    commendation: 'Finish with at least 45 food and 35 water in Ironmarket.'},
  {id: 'three-banners', title: 'The Three Banners', location: 'The Marches', terrain: 'Continents', gold: 180, essence: 35,
    brief: 'Greybank and Valewatch still fight over the old border. The League can mediate if both towns agree to the alliance and receive enough supplies to stop raiding.',
    hint: 'In Civs & AI, choose Ally for both realms. Then return here to sign the accord. The relief convoy takes 40 food and 20 water from the capital.',
    epilogue: 'The three banners fly together. The border towns lay down their arms and reopen the road.',
    commendation: 'Keep at least 60 food and 45 water at the capital after funding the convoy.'},
  {id: 'two-gates', title: 'The Siege of Two Gates', location: 'The Western Approaches', terrain: 'Pangaea', gold: 360, essence: 68,
    brief: 'The last Crown column has split. One company will march on Southgate and the other on Northgate. Lose either and the road to the League’s towns is open.',
    hint: 'Hold both gates for eight months. Relieve any blockade and finish with 60 food and 50 water across the two towns. Southgate has a market for emergency food.',
    epilogue: 'Both gates are still standing when the last column withdraws. The League can defend its towns without rebuilding the old Crown.',
    commendation: 'Finish with at least four healthy, supplied troops near each gate.'},
] as const;

export type SecondActChapter = (typeof SECOND_ACT)[number]['id'];
export const EXPORT_TARGET = 95;

export function getSecondActChapter(id: CampaignChapter) {
  return SECOND_ACT.find((entry) => entry.id === id);
}

export function shapeSaltCrossing(world: WorldBoxState) {
  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const {x, z} = gridToWorld(gx, gz, world.worldSize);
      if (Math.abs(x) > 265 || Math.abs(z - 24) > 120) continue;
      const distance = Math.min(Math.hypot((x + 132) / 77, (z - 24) / 91), Math.hypot((x - 110) / 68, (z - 24) / 86));
      const height = Math.max(-3.3, Math.min(1.6, (1 - distance) * 9.5));
      const tile = gz * GRID_SIZE + gx;
      world.heights[tile] = height;
      world.biomes[tile] = height < -1.1 ? BIOME_ENUM.deep_ocean : height <= 0 ? BIOME_ENUM.shallow_water : BIOME_ENUM.plains;
      world.moisture[tile] = height > 0 ? 0.55 : 1;
      world.fertility[tile] = height > 0 ? 0.72 : 0.1;
      world.trees[tile] = 0;
    }
  }
}

export function configureSecondAct(world: WorldBoxState, chapter: SecondActChapter, home: City, frontier: City, rival: City,
  place: (city: City, kind: Building['kind'], dx: number, dz: number) => void,
  muster: (city: City, roles: readonly UnitRole[], x?: number, z?: number) => void) {
  const league = world.kingdoms[home.kingdomId];
  const crown = world.kingdoms[rival.kingdomId];
  const port = world.kingdoms[frontier.kingdomId];
  home.food = 118;
  home.water = 92;
  place(home, 'granary', -13, 0);
  if (chapter === 'salt-crossing') {
    league.relations[crown.id] = crown.relations[league.id] = 'war';
    home.wood = 46;
    home.food = 88;
    crown.gold = 35;
    return;
  }
  if (chapter === 'winter-academy') {
    world.month = 10;
    world.season = 'Winter';
    home.health = 72;
    league.upgrades = ['agronomy'];
    league.knowledge = 60;
    place(home, 'academy', 13, 1);
    muster(home, ['scholar', 'scholar'], home.x + 9, home.z - 7);
    return;
  }
  if (chapter === 'guild-charter') {
    place(home, 'mine', -14, -8);
    home.ore = 76;
    home.wood = 58;
    home.metal = 14;
    return;
  }
  if (chapter === 'three-banners') {
    league.relations[port.id] = port.relations[league.id] = 'suspicious';
    league.relations[crown.id] = crown.relations[league.id] = 'suspicious';
    port.relations[crown.id] = crown.relations[port.id] = 'war';
    port.name = 'Free Houses of Greybank';
    crown.name = 'Valewatch Council';
    frontier.food = rival.food = 34;
    frontier.water = rival.water = 31;
    return;
  }
  league.relations[crown.id] = crown.relations[league.id] = 'war';
  crown.gold = 100;
  home.food = 146;
  place(home, 'tower', 13, -5);
  place(home, 'market', 13, 4);
  place(frontier, 'tower', 12, -6);
  place(frontier, 'granary', -13, 0);
  frontier.food = 112;
  frontier.water = 76;
  for (const city of [home, frontier]) {
    muster(city, ['soldier', 'soldier', 'archer', 'archer', 'heavy', 'heavy'], city.x - 10, city.z - 7);
  }
}

export function launchCampaignLanding(world: WorldBoxState) {
  const c = world.campaign;
  const owner = world.playerKingdomId && world.kingdoms[world.playerKingdomId];
  if (!c || c.chapter !== 'salt-crossing' || c.expeditionLanded || world.matchOutcome !== 'ongoing' || !owner) {
    return {ok: false, message: 'No landing is needed right now.'};
  }
  const home = world.cities[c.homeId];
  const target = world.cities[c.rivalId];
  if (!home || !target || owner.relations[target.kingdomId] !== 'war') return {ok: false, message: 'The beacon landing requires two standing ports at war.'};
  const ship = launchNavalExpedition(world, owner, [home], target, () => true);
  return ship ? {ok: true, message: 'The landing party sailed from Saltmere.'} :
    {ok: false, message: 'Saltmere needs an open sea route, 103 gold in reserve, 20 wood, 36 food, and 23 water. Only one expedition can sail at a time.'};
}

export function accordPartners(world: WorldBoxState) {
  const c = world.campaign;
  const home = c && world.cities[c.homeId];
  const first = c?.frontierId ? world.cities[c.frontierId] : undefined;
  const second = c && world.cities[c.rivalId];
  const league = home && world.kingdoms[home.kingdomId];
  if (!home || !first || !second || !league || !world.kingdoms[first.kingdomId] || !world.kingdoms[second.kingdomId] ||
      new Set([home.kingdomId, first.kingdomId, second.kingdomId]).size !== 3) return;
  const allied = [first, second].filter((city) => league.relations[city.kingdomId] === 'allied').length;
  const peaceful = world.kingdoms[first.kingdomId].relations[second.kingdomId] === 'allied';
  return {home, first, second, allied, peaceful};
}

export function campaignMarketSite(world: WorldBoxState) {
  const c = world.campaign;
  const city = c?.chapter === 'guild-charter' ? world.cities[c.homeId] : undefined;
  if (!city || world.buildings.some((b) => b.cityId === city.id && b.kind === 'market' && b.hp > 0)) return;
  return {x: city.x + 13, z: city.z + 1};
}

export function secondActObjectives(world: WorldBoxState, chapter: SecondActChapter) {
  const c = world.campaign!;
  const home = world.cities[c.homeId];
  const frontier = c.frontierId ? world.cities[c.frontierId] : undefined;
  const player = world.playerKingdomId ? world.kingdoms[world.playerKingdomId] : undefined;
  if (chapter === 'salt-crossing') {
    const atSea = world.ships.some((ship) => ship.kingdomId === world.playerKingdomId && ship.mission);
    return [{label: 'Land the expedition below the beacon', value: c.expeditionLanded ? 'Landed' : atSea ? 'At sea' : 'In port', done: Boolean(c.expeditionLanded)}];
  }
  if (chapter === 'winter-academy') {
    const research = ([['irrigation', 'Research Irrigation & Levees'], ['sanitation', 'Research Medical Sanitation']] as const).map(([tech, label]) => {
      const done = Boolean(player?.upgrades.includes(tech));
      return {label, done, value: done ? 'Complete' : player?.activeResearchId === tech ? 'Researching' : 'Pending'};
    });
    return [...research, {label: 'Keep 15 food and 20 water at Frostbridge',
      value: `${Math.floor(home?.food ?? 0)} food · ${Math.floor(home?.water ?? 0)} water`, done: Boolean(home && home.food >= 15 && home.water >= 20)}];
  }
  if (chapter === 'guild-charter') {
    return [{label: 'Earn net export revenue at Ironmarket', value: `${c.exportGold ?? 0}/${EXPORT_TARGET} gold`, done: (c.exportGold ?? 0) >= EXPORT_TARGET},
      {label: 'Keep 25 food and 20 water at Ironmarket', value: `${Math.floor(home?.food ?? 0)} food · ${Math.floor(home?.water ?? 0)} water`,
        done: Boolean(home && home.food >= 25 && home.water >= 20)}];
  }
  if (chapter === 'three-banners') {
    const accord = accordPartners(world);
    return [{label: 'Ally with Greybank and Valewatch', value: `${accord?.allied ?? 0}/2 allies`, done: accord?.allied === 2},
      {label: 'Sign the relief accord', value: accord?.peaceful ? 'Signed' : 'Unsigned', done: Boolean(accord?.peaceful)}];
  }
  const age = c.lastMonth - c.startedMonth;
  const safe = Boolean(home && frontier && !home.siege?.blockaded && !frontier.siege?.blockaded);
  const food = (home?.food ?? 0) + (frontier?.food ?? 0);
  const water = (home?.water ?? 0) + (frontier?.water ?? 0);
  return [{label: 'Hold Southgate and Northgate for eight months', value: `${Math.min(age, 8)}/8 months`, done: age >= 8},
    {label: 'Clear both gates of blockades', value: safe ? 'Clear' : 'Under siege', done: safe},
    {label: 'Keep combined reserves of 60 food and 50 water', value: `${Math.floor(food)} food · ${Math.floor(water)} water`, done: food >= 60 && water >= 50}];
}
