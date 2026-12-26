import type {
  BuildingKind,
  CreatureKind,
  DivineSpecialization,
  PowerId,
  RaceType,
  RareResourceStock,
  StrategicCommand,
  TechId,
  TradableResource,
  UnitTrait,
} from '../types';

export interface RaceSpec {
  id: RaceType;
  label: string;
  color: string;
  skin: string;
  uniqueAbility: string;
  abilityDesc: string;
  strength: number;
  learning: number;
  foodConsumption: number;
  perception: number;
  agility: number;
  durability: number;
  farmingAffinity: number;
  miningAffinity: number;
  reproduction: number;
  baseHp: number;
  baseDamage: number;
  baseSpeed: number;
  maxAge: number;
  strengths: string[];
  weaknesses: string[];
  prefixes: string[];
  suffixes: string[];
}

export const RACE_SPECS: Record<RaceType, RaceSpec> = {
  human: {
    id: 'human',
    label: 'Humans',
    color: '#2563eb',
    skin: '#f3c6a5',
    uniqueAbility: 'Adaptive Ingenuity',
    abilityDesc: 'Learns +25% faster when surviving crises & trade, lowering adaptation research time.',
    strength: 110,
    learning: 125,
    foodConsumption: 100,
    perception: 100,
    agility: 105,
    durability: 105,
    farmingAffinity: 110,
    miningAffinity: 100,
    reproduction: 100,
    baseHp: 105,
    baseDamage: 15,
    baseSpeed: 2.9,
    maxAge: 78,
    strengths: ['+25% Research Speed', 'Flexible Logistics & Trade', 'Balanced Military'],
    weaknesses: ['Moderate Food Needs', 'Shorter Lifespan', 'Unrest on High Taxes'],
    prefixes: ['Val', 'Aethel', 'Cor', 'Oakh', 'Sun', 'West', 'Bri', 'High'],
    suffixes: ['ia', 'gard', 'haven', 'ford', 'reach', 'vale', 'stead', 'port'],
  },
  elf: {
    id: 'elf',
    label: 'Elves',
    color: '#10b981',
    skin: '#fde6d2',
    uniqueAbility: 'Symbiosis',
    abilityDesc: 'Healthy forests grant +25% food efficiency, +35% concealment defense, and natural healing.',
    strength: 85,
    learning: 110,
    foodConsumption: 75,
    perception: 150,
    agility: 135,
    durability: 85,
    farmingAffinity: 135,
    miningAffinity: 75,
    reproduction: 60,
    baseHp: 90,
    baseDamage: 16,
    baseSpeed: 3.4,
    maxAge: 145,
    strengths: ['-25% Food Consumption', 'Superior Archery & Scouting', 'Long Lifespan'],
    weaknesses: ['-40% Birth Rate', 'Low Mining Output', 'Vulnerable if Forests Burn'],
    prefixes: ['Syl', 'Loth', 'Elen', 'Thal', 'Ael', 'Vyr', 'Lum', 'Mir'],
    suffixes: ['ari', 'iel', 'wood', 'glade', 'indor', 'leaf', 'mist', 'spire'],
  },
  dwarf: {
    id: 'dwarf',
    label: 'Dwarves',
    color: '#d97706',
    skin: '#e8b896',
    uniqueAbility: 'Deep Earth Mastery',
    abilityDesc: '+60% Mining & Ore smelting yield; discovers concealed veins in mountains & craters.',
    strength: 125,
    learning: 110,
    foodConsumption: 105,
    perception: 110,
    agility: 75,
    durability: 150,
    farmingAffinity: 85,
    miningAffinity: 160,
    reproduction: 75,
    baseHp: 155,
    baseDamage: 19,
    baseSpeed: 2.35,
    maxAge: 118,
    strengths: ['+60% Mining Yield', '+50% Durability & Armor', 'Master Fortifications'],
    weaknesses: ['Slow Movement (-25%)', 'High Mineral Dependency', 'Mining Pollution Risk'],
    prefixes: ['Khaz', 'Iron', 'Thor', 'Stone', 'Dur', 'Grim', 'Anvil', 'Deep'],
    suffixes: ['hold', 'helm', 'delve', 'forge', 'peak', 'crag', 'vault', 'hammer'],
  },
  orc: {
    id: 'orc',
    label: 'Orcs',
    color: '#dc2626',
    skin: '#6e9448',
    uniqueAbility: 'Trial by Adversity',
    abilityDesc: 'Combat & harsh terrain forge Veteran grit and rapid mobilization, but require +25% food.',
    strength: 150,
    learning: 100,
    foodConsumption: 125,
    perception: 105,
    agility: 110,
    durability: 135,
    farmingAffinity: 100,
    miningAffinity: 105,
    reproduction: 115,
    baseHp: 142,
    baseDamage: 22,
    baseSpeed: 3.0,
    maxAge: 68,
    strengths: ['+50% Physical Strength', 'Fastest Mobilization', 'Capped Combat Grit'],
    weaknesses: ['+25% Food Consumption', 'Higher Army Supply Drain', 'Shorter Lifespan'],
    prefixes: ['Grom', 'Krag', 'Skar', 'Zug', 'Drok', 'Blood', 'Ash', 'Maw'],
    suffixes: ['fang', 'rock', 'tooth', 'camp', 'roar', 'bash', 'gore', 'hold'],
  },
};

export interface TraitSpec {
  id: UnitTrait;
  desc: string;
  hpMult: number;
  dmgMult: number;
  speedMult: number;
  foodMult: number;
  learningMult: number;
}

export const TRAIT_SPECS: Record<UnitTrait, TraitSpec> = {
  Giant: {id: 'Giant', desc: '+35% HP & +25% Damage, but requires +40% Food.', hpMult: 1.35, dmgMult: 1.25, speedMult: 0.95, foodMult: 1.4, learningMult: 1.0},
  Fast: {id: 'Fast', desc: '+26% Agility & movement speed.', hpMult: 1.0, dmgMult: 1.0, speedMult: 1.26, foodMult: 1.1, learningMult: 1.0},
  Wise: {id: 'Wise', desc: '+45% Knowledge & Research contribution.', hpMult: 1.0, dmgMult: 1.0, speedMult: 1.0, foodMult: 1.0, learningMult: 1.45},
  Blessed: {id: 'Blessed', desc: 'Divine vitality: +20% HP & +25% Damage.', hpMult: 1.2, dmgMult: 1.25, speedMult: 1.05, foodMult: 0.9, learningMult: 1.1},
  Veteran: {id: 'Veteran', desc: 'Battle-hardened: +20% Damage & higher morale grit.', hpMult: 1.15, dmgMult: 1.2, speedMult: 1.05, foodMult: 1.05, learningMult: 1.05},
  Fireproof: {id: 'Fireproof', desc: 'Resists 85% of fire & magma heat (still takes blast force).', hpMult: 1.05, dmgMult: 1.0, speedMult: 1.0, foodMult: 1.0, learningMult: 1.0},
  Tough: {id: 'Tough', desc: '+25% Physical Durability.', hpMult: 1.25, dmgMult: 1.05, speedMult: 0.96, foodMult: 1.05, learningMult: 1.0},
  Mad: {id: 'Mad', desc: 'Attacks all nearby units indiscriminately and causes social unrest.', hpMult: 1.0, dmgMult: 1.15, speedMult: 1.15, foodMult: 1.0, learningMult: 0.3},
  Champion: {id: 'Champion', desc: 'Elite hero commander: +110% HP, +80% Damage, +50% Upkeep.', hpMult: 2.1, dmgMult: 1.8, speedMult: 1.1, foodMult: 1.5, learningMult: 1.15},
};

export interface CreatureSpec {
  id: CreatureKind;
  label: string;
  role: string;
  diet: string;
  abilities: string;
  counters: string;
  hp: number;
  damage: number;
  speed: number;
}

export const CREATURE_SPECS: Record<CreatureKind, CreatureSpec> = {
  human: {id: 'human', label: 'Human', role: 'Adaptive Citizen / Soldier', diet: 'Omnivore (0.36 Food/mo)', abilities: 'Adaptive Ingenuity & Shield Infantry', counters: 'Famine, High Taxes', hp: 105, damage: 15, speed: 2.9},
  elf: {id: 'elf', label: 'Elf', role: 'Forest Ranger / Archer', diet: 'Light (0.27 Food/mo)', abilities: 'Forest Symbiosis, Stealth & Longbow Kiting', counters: 'Deforestation, Heavy Siege', hp: 90, damage: 16, speed: 3.4},
  dwarf: {id: 'dwarf', label: 'Dwarf', role: 'Deep Miner / Heavy Guard', diet: 'Hearty (0.38 Food/mo)', abilities: 'Deep Earth Mastery & Heavy Shield Wall', counters: 'Long-range Kiting, Swamps', hp: 155, damage: 19, speed: 2.35},
  orc: {id: 'orc', label: 'Orc', role: 'Raider / Berserker', diet: 'Heavy (0.45 Food/mo)', abilities: 'Trial by Adversity', counters: 'Supply Starvation, Discipline', hp: 142, damage: 22, speed: 3.0},
  sheep: {id: 'sheep', label: 'Sheep', role: 'Grazing Herbivore (Livestock)', diet: 'Grassland Biomass', abilities: 'Supports Wool/Food economy; overgrazes if unchecked', counters: 'Wolves, Bears', hp: 45, damage: 0, speed: 1.9},
  wolf: {id: 'wolf', label: 'Wolf', role: 'Pack Predator', diet: 'Sheep & Weak Prey', abilities: 'Controls herbivore overpopulation; raids when hungry', counters: 'Soldiers, Watchtowers', hp: 95, damage: 17, speed: 3.6},
  bear: {id: 'bear', label: 'Bear', role: 'Territorial Apex Beast', diet: 'Forager & Hunter', abilities: 'Defends wilderness against reckless deforestation', counters: 'Archers, Coordinated Squads', hp: 210, damage: 27, speed: 2.5},
  dragon: {id: 'dragon', label: 'Dragon', role: 'Immortal Apex Aerial Tyrant', diet: 'Carnivore / Flame (Never Despawns)', abilities: 'Never despawns; 1650 HP & splash fire breath; drops Dragon Scales on death', counters: 'Dragonbane Ballistics, Towers, Massed Archers', hp: 1650, damage: 88, speed: 5.8},
  ufo: {id: 'ufo', label: 'UFO Scout', role: 'Immortal Orbital Observer', diet: 'Energy (Never Despawns)', abilities: 'Never despawns; surveys cities & fires plasma; drops Xenotech Parts on defeat', counters: 'Concentrated Fire & Arcane Defenses', hp: 820, damage: 52, speed: 5.4},
  skeleton: {id: 'skeleton', label: 'Skeleton', role: 'Undead Raider', diet: 'Dark Essence (No Food)', abilities: 'Immune to hunger & fear; drains morale', counters: 'Divine Blessing, Sanctuaries, Fire', hp: 85, damage: 16, speed: 2.6},
};

export interface BuildingSpec {
  kind: BuildingKind;
  label: string;
  woodCost: number;
  stoneCost: number;
  goldCost: number;
  upkeepGold: number;
  purpose: string;
  dependencies: string;
}

export const BUILDING_SPECS: Record<BuildingKind, BuildingSpec> = {
  campfire: {kind: 'campfire', label: 'Campfire', woodCost: 10, stoneCost: 0, goldCost: 0, upkeepGold: 0, purpose: 'Settlement anchor & early warmth', dependencies: 'Dry land'},
  house: {kind: 'house', label: 'House', woodCost: 22, stoneCost: 6, goldCost: 15, upkeepGold: 0, purpose: '+10 Housing Capacity & family growth', dependencies: 'Food & Timber'},
  farm: {kind: 'farm', label: 'Farm', woodCost: 16, stoneCost: 4, goldCost: 30, upkeepGold: 0.1, purpose: 'Produces Food when staffed by Farmers (irrigated by Water; rainfed fallback if dry)', dependencies: 'Farmers, Soil Fertility & Water'},
  granary: {kind: 'granary', label: 'Granary', woodCost: 26, stoneCost: 14, goldCost: 45, upkeepGold: 0.15, purpose: '+600 Food Storage, +180 Water Cistern & Moisture Retention', dependencies: 'Dry land'},
  mine: {kind: 'mine', label: 'Mine', woodCost: 22, stoneCost: 10, goldCost: 50, upkeepGold: 0.2, purpose: 'Extracts finite Ore & Star-Iron with assigned Miners (smelt at Workshop)', dependencies: 'Miners & Nearby Ore/Star-Iron Deposit'},
  market: {kind: 'market', label: 'Market', woodCost: 28, stoneCost: 15, goldCost: 70, upkeepGold: 0.2, purpose: 'Enables resource trading & converts surplus goods into Gold', dependencies: 'Population & Trade Partners'},
  barracks: {kind: 'barracks', label: 'Barracks', woodCost: 30, stoneCost: 22, goldCost: 75, upkeepGold: 0.4, purpose: '+8 Housing, Supply hub & trains Heavy/Archers/Scouts', dependencies: 'Recruits & Metal'},
  dock: {kind: 'dock', label: 'Harbor Dock', woodCost: 32, stoneCost: 14, goldCost: 65, upkeepGold: 0.3, purpose: 'Builds Ships for maritime trade & coastal landings', dependencies: 'Coastal Water'},
  tower: {kind: 'tower', label: 'Watchtower', woodCost: 18, stoneCost: 28, goldCost: 65, upkeepGold: 0.35, purpose: 'Fires defensive bolts at 20Hz tactical speed (High ground +35% range)', dependencies: 'Supply & Upkeep'},
  academy: {kind: 'academy', label: 'Academy', woodCost: 28, stoneCost: 32, goldCost: 90, upkeepGold: 0.5, purpose: 'Generates Knowledge & drives Progressive Research', dependencies: 'Scholars & Stability'},
  workshop: {kind: 'workshop', label: 'Workshop', woodCost: 26, stoneCost: 24, goldCost: 80, upkeepGold: 0.4, purpose: 'Smelts Ore & Star-Iron and equips military units', dependencies: 'Ore/Star-Iron & Builders'},
  sanctuary: {kind: 'sanctuary', label: 'Sanctuary', woodCost: 24, stoneCost: 30, goldCost: 110, upkeepGold: 0.4, purpose: 'Channels Divine Essence (+0.45/mo) & restores Morale', dependencies: 'Stone & Stability'},
  shelter: {kind: 'shelter', label: 'Disaster Shelter', woodCost: 24, stoneCost: 34, goldCost: 75, upkeepGold: 0.2, purpose: 'Protects citizens from Meteors, Volcanoes & Tornadoes', dependencies: 'Stone Masonry'},
};

export interface TechDef {
  id: TechId;
  label: string;
  branch: 'Economy' | 'Military' | 'Science' | 'Adaptation';
  knowledgeCost: number;
  goldCost: number;
  researchPoints: number; // Progressive work points accumulated by Scholars & Academies
  prereqs?: TechId[];
  rareReq?: Partial<RareResourceStock>;
  catalyst?: string;
  desc: string;
}

export const TECH_REGISTRY: Record<TechId, TechDef> = {
  agronomy: {id: 'agronomy', label: 'Agronomy', branch: 'Economy', knowledgeCost: 18, goldCost: 75, researchPoints: 18, desc: '+45% Farm Food yield & Granary efficiency.'},
  irrigation: {id: 'irrigation', label: 'Irrigation & Levees', branch: 'Adaptation', knowledgeCost: 24, goldCost: 85, researchPoints: 24, prereqs: ['agronomy'], catalyst: 'Drought or Flood memory', desc: 'Doubles Water collection, protects Farms in drought & prevents washouts.'},
  iron: {id: 'iron', label: 'Iron Forging', branch: 'Military', knowledgeCost: 22, goldCost: 90, researchPoints: 24, desc: 'Workshops forge Metal into Iron Arms (+30% Damage, +15% HP, +3 Armor).'},
  masonry: {id: 'masonry', label: 'Stone Masonry', branch: 'Military', knowledgeCost: 24, goldCost: 95, researchPoints: 26, desc: '+45% Building HP, Shelters & +25% Tower Range.'},
  fleet: {id: 'fleet', label: 'Maritime Navigation', branch: 'Economy', knowledgeCost: 26, goldCost: 100, researchPoints: 28, prereqs: ['agronomy'], desc: 'Docks launch larger War & Trade Galleons across oceans.'},
  sanitation: {id: 'sanitation', label: 'Medical Sanitation', branch: 'Science', knowledgeCost: 28, goldCost: 95, researchPoints: 28, desc: '+20 City Health, lower famine/water deaths & pollution resistance.'},
  logistics: {id: 'logistics', label: 'Supply Logistics', branch: 'Military', knowledgeCost: 30, goldCost: 110, researchPoints: 30, prereqs: ['iron'], desc: '-25% Army Upkeep, faster supply recovery & +15% endurance.'},
  firefighting: {id: 'firefighting', label: 'Firebreaks & Brigades', branch: 'Adaptation', knowledgeCost: 24, goldCost: 85, researchPoints: 22, catalyst: 'Wildfire memory', desc: 'Reduces fire spread by 65% and speeds forest recovery.'},
  arcane: {id: 'arcane', label: 'Arcane Sanctuaries', branch: 'Science', knowledgeCost: 38, goldCost: 130, researchPoints: 36, rareReq: {arcaneCrystals: 6}, desc: '+50% Sanctuary Essence channeling & Arcane Crystal arms.'},
  meteor_metallurgy: {id: 'meteor_metallurgy', label: 'Star-Iron Metallurgy', branch: 'Adaptation', knowledgeCost: 42, goldCost: 145, researchPoints: 40, prereqs: ['iron'], rareReq: {starIron: 8}, catalyst: 'Mined Meteor Star-Iron', desc: 'Workshops forge Celestial Armor (+35% Soldier HP & Damage).'},
  dragonbane: {id: 'dragonbane', label: 'Dragonbane Ballistics', branch: 'Adaptation', knowledgeCost: 44, goldCost: 150, researchPoints: 42, prereqs: ['masonry'], rareReq: {dragonScales: 8}, catalyst: 'Harvested Dragon Scales', desc: 'Towers & Archers deal 2.2x damage to Dragons & Flyers.'},
  xenotech: {id: 'xenotech', label: 'Xenotech Optics', branch: 'Science', knowledgeCost: 52, goldCost: 165, researchPoints: 48, prereqs: ['arcane'], rareReq: {xenotechParts: 10}, catalyst: 'Salvaged UFO / Skywreck Parts', desc: '+40% Research Speed & precision Watchtower beams.'},
};

export interface DivineSpecDef {
  id: DivineSpecialization;
  label: string;
  bonus: string;
  tradeoff: string;
}

export const DIVINE_SPECIALIZATIONS: Record<DivineSpecialization, DivineSpecDef> = {
  none: {id: 'none', label: 'Balanced Pantheon', bonus: 'No specialized skew; full flexibility.', tradeoff: 'No specialized cost discounts.'},
  creator: {id: 'creator', label: 'Creator of Life', bonus: '-25% Essence on Flora, Rain, Plains & Forests; +20% Farm fertility boost.', tradeoff: '+25% Essence cost on Bombs, Meteors & Antimatter.'},
  guardian: {id: 'guardian', label: 'Shield Guardian', bonus: '-25% Essence on Blessing & Shelters; +15% City Morale & faster healing.', tradeoff: '+20% Essence cost on offensive disasters.'},
  destroyer: {id: 'destroyer', label: 'Cataclysm Destroyer', bonus: '-20% Essence on Meteors, Bombs & Quakes; +15% blast radius.', tradeoff: '+25% Essence cost on Rain, Forests & Blessing.'},
  architect: {id: 'architect', label: 'Grand Architect', bonus: '-15% Gold on Towers, Academies, Workshops & Mines; +15% Research Speed.', tradeoff: '+15% Essence cost on summoned Beasts/Dragons.'},
  elementalist: {id: 'elementalist', label: 'Storm Elementalist', bonus: '-25% Essence on Rain, Snow, Lightning, Tornado & Volcano.', tradeoff: '+15% Gold cost on heavy fortifications.'},
};

export interface CommandSpec {
  id: StrategicCommand;
  label: string;
  desc: string;
  effect: string;
}

export const COMMAND_SPECS: Record<StrategicCommand, CommandSpec> = {
  balanced: {id: 'balanced', label: 'Balanced', desc: 'Balances farms, mines, research & defense.', effect: 'Normal upkeep; dynamic border defense & raids'},
  attack: {id: 'attack', label: 'Aggressive', desc: 'Pressures rival cities & military targets.', effect: '+12% attack grit; higher army upkeep (+15%)'},
  defend: {id: 'defend', label: 'Defensive', desc: 'Guards cities, walls & key border passes.', effect: '+20% home defense; -25% army upkeep'},
  economic: {id: 'economic', label: 'Economic', desc: 'Prioritizes farms, mines, workshops & market trades.', effect: '+18% civil gathering & automatic surplus trade'},
  research: {id: 'research', label: 'Research', desc: 'Shifts citizens toward Academies & discoveries.', effect: '+35% Knowledge rate; slightly slower drafts'},
  explore: {id: 'explore', label: 'Explore', desc: 'Sends Scouts to ancient ruins & undiscovered POIs.', effect: 'Scouts investigate map Discoveries & reveal enemies'},
  recover: {id: 'recover', label: 'Recover', desc: 'Pulls battered forces back to heal & secure food/water.', effect: '+60% HP recovery near cities; avoids reckless fights'},
  hold: {id: 'hold', label: 'Hold Position', desc: 'Anchors troops at your Hold Banner or capital.', effect: 'Shield walls lock down chosen strategic choke'},
  secure: {id: 'secure', label: 'Secure Ore', desc: 'Prioritizes guarding mineral veins & Star-Iron craters.', effect: 'Garrisons Mines & Meteor Star-Iron craters'},
};

export const RESOURCE_BASE_PRICES: Record<TradableResource, number> = {
  food: 1.4,
  water: 0.95,
  wood: 1.2,
  stone: 1.8,
  ore: 3.2,
  metal: 5.5,
  starIron: 13.5,
};

export type PowerControlKind =
  | 'single'
  | 'building'
  | 'terrain_area'
  | 'forest_area'
  | 'discrete_tree'
  | 'discrete_spawn'
  | 'weather_area'
  | 'disaster_area';

export interface PowerSpec {
  id: PowerId;
  label: string;
  controlKind: PowerControlKind;
  goldCost: number;
  essenceCost: number;
  cooldownSec: number;
  desc: string;
  immediateEffect: string;
  delayedEffect: string;
  counterplay: string;
}

export const POWER_SPECS: Record<PowerId, PowerSpec> = {
  inspect: {id: 'inspect', label: 'Inspect', controlKind: 'single', goldCost: 0, essenceCost: 0, cooldownSec: 0, desc: 'Inspect units, deposits, cities & tiles.', immediateEffect: 'Opens live simulation dossier', delayedEffect: 'None', counterplay: 'None'},
  rally_flag: {id: 'rally_flag', label: 'Rally Flag', controlKind: 'single', goldCost: 0, essenceCost: 0, cooldownSec: 0, desc: 'Direct Dominion armies to march on target.', immediateEffect: 'Sets strategic military waypoint', delayedEffect: 'Shifts troops & supply lines', counterplay: 'Stretches logistics if far from cities'},
  hold_flag: {id: 'hold_flag', label: 'Hold Point', controlKind: 'single', goldCost: 0, essenceCost: 0, cooldownSec: 0, desc: 'Anchor a defensive line or mountain pass.', immediateEffect: 'Sets Hold Position perimeter', delayedEffect: 'Heavy Infantry shield the choke point', counterplay: 'Vulnerable to flanking & artillery'},
  found_colony: {id: 'found_colony', label: 'Found Colony', controlKind: 'single', goldCost: 100, essenceCost: 0, cooldownSec: 0, desc: 'Establish a new friendly settlement on unoccupied dry land (100g).', immediateEffect: 'Founds new City + Farm + 4 Settlers', delayedEffect: 'Expands borders & food production', counterplay: 'Requires 100g & clear dry land'},
  spawn_bot_rival: {id: 'spawn_bot_rival', label: 'Spawn Bot', controlKind: 'single', goldCost: 0, essenceCost: 0, cooldownSec: 0, desc: 'Place the Rival God fortress on land.', immediateEffect: 'Establishes Crimson Bot Kingdom', delayedEffect: 'Bot scouts, builds, counters & attacks', counterplay: 'Prepare economy & border defenses'},
  build_tower: {id: 'build_tower', label: 'Tower', controlKind: 'building', goldCost: 65, essenceCost: 0, cooldownSec: 0, desc: 'Defensive Watchtower (capturable if unguarded!).', immediateEffect: 'Fires defensive bolts at 20Hz tactical rate', delayedEffect: 'Requires 0.35g/mo upkeep; enemies can capture it', counterplay: 'Protect supply & flank routes'},
  build_mine: {id: 'build_mine', label: 'Ore Mine', controlKind: 'building', goldCost: 50, essenceCost: 0, cooldownSec: 0, desc: 'Extracts finite Ore & Star-Iron with assigned Miners.', immediateEffect: 'Requires nearby Ore or Star-Iron deposit', delayedEffect: 'Depletes deposit over time; adds minor pollution', counterplay: 'Mountain & Meteor crater deposits yield highest'},
  build_market: {id: 'build_market', label: 'Market', controlKind: 'building', goldCost: 70, essenceCost: 0, cooldownSec: 0, desc: 'Generates Gold & enables surplus resource trading.', immediateEffect: 'Opens city trade hub', delayedEffect: 'Profits scale with population & peace', counterplay: 'War & blockades disrupt trade'},
  build_barracks: {id: 'build_barracks', label: 'Barracks', controlKind: 'building', goldCost: 75, essenceCost: 0, cooldownSec: 0, desc: '+8 Housing, Supply hub & trains Heavy/Archers/Scouts.', immediateEffect: 'Expands military capacity & logistics', delayedEffect: 'Increases army upkeep if over-drafted', counterplay: 'Balance against Farms & Mines'},
  build_farm: {id: 'build_farm', label: 'Farm', controlKind: 'building', goldCost: 30, essenceCost: 0, cooldownSec: 0, desc: 'Produces Food ONLY with Farmers & Water.', immediateEffect: 'Plants wheat plots around barn', delayedEffect: 'Requires active Farmer labor & Water supply', counterplay: 'Research Agronomy & Irrigation'},
  build_granary: {id: 'build_granary', label: 'Granary', controlKind: 'building', goldCost: 45, essenceCost: 0, cooldownSec: 0, desc: 'Stores surplus Food & Water against winter & drought.', immediateEffect: 'Expands food & water reserve buffer', delayedEffect: 'Prevents famine & thirst during sieges', counterplay: 'Needs Farms to fill'},
  build_academy: {id: 'build_academy', label: 'Academy', controlKind: 'building', goldCost: 90, essenceCost: 0, cooldownSec: 0, desc: 'Generates Knowledge & drives Progressive Research.', immediateEffect: 'Trains Scholars & speeds active Research', delayedEffect: 'Unlocks Iron, Masonry, Sanitation & Xenotech', counterplay: 'Requires stable fed population'},
  build_workshop: {id: 'build_workshop', label: 'Workshop', controlKind: 'building', goldCost: 80, essenceCost: 0, cooldownSec: 0, desc: 'Refines Ore/Star-Iron & equips soldiers with arms.', immediateEffect: 'Smelts Metal & distributes gear upgrades', delayedEffect: 'Equips squads progressively as Metal stocks allow', counterplay: 'Depends on Mine Ore & Workers'},
  build_sanctuary: {id: 'build_sanctuary', label: 'Sanctuary', controlKind: 'building', goldCost: 110, essenceCost: 0, cooldownSec: 0, desc: 'Channels scarce Divine Essence (+0.45/mo) & Morale.', immediateEffect: 'Boosts Essence channeling & Arcane Crystal focus', delayedEffect: 'Stabilizes unrest & counters Undead', counterplay: 'Priority target for raiders'},
  build_shelter: {id: 'build_shelter', label: 'Shelter', controlKind: 'building', goldCost: 75, essenceCost: 0, cooldownSec: 0, desc: 'Protects citizens from Meteors, Volcanoes & Tornadoes.', immediateEffect: 'Reduces local disaster casualties 60%', delayedEffect: 'Aids rapid post-disaster recovery', counterplay: 'Costs stone & gold upkeep'},
  spawn_heavy: {id: 'spawn_heavy', label: 'Heavy Guard', controlKind: 'discrete_spawn', goldCost: 65, essenceCost: 0, cooldownSec: 0, desc: 'Deploy armored shield-bearing Heavy Infantry in friendly territory.', immediateEffect: 'Deploys high-armor frontline defender', delayedEffect: 'Slow marcher; shields ranged allies', counterplay: 'Kite with Archers or terrain'},
  spawn_scout: {id: 'spawn_scout', label: 'Scout', controlKind: 'discrete_spawn', goldCost: 35, essenceCost: 0, cooldownSec: 0, desc: 'Fast recon explorer seeking Ruins & enemy camps.', immediateEffect: 'Deploys high-speed scout in friendly land', delayedEffect: 'Investigates Discoveries & spots enemies in Fog of War', counterplay: 'Fragile in melee combat'},
  spawn_champion: {id: 'spawn_champion', label: 'Champion', controlKind: 'discrete_spawn', goldCost: 120, essenceCost: 16, cooldownSec: 0, desc: 'Summon an elite Hero Champion commander in friendly territory.', immediateEffect: 'Deploys high-HP commander boosting nearby morale', delayedEffect: 'Consumes extra food & upkeep', counterplay: 'Focus fire with Archers'},
  raise_land: {id: 'raise_land', label: 'Raise', controlKind: 'terrain_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Uplift crust elevation to sculpt hills & land bridges.', immediateEffect: 'Raises terrain elevation across brush area', delayedEffect: 'Can connect islands or expose dry land', counterplay: 'Also opens invasion routes'},
  lower_land: {id: 'lower_land', label: 'Lower', controlKind: 'terrain_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Lower crust elevation toward basins or coastal water.', immediateEffect: 'Lowers terrain elevation across brush area', delayedEffect: 'Submerges buildings if dropped below sea', counterplay: 'Creates defensive moats'},
  flatten_land: {id: 'flatten_land', label: 'Flatten', controlKind: 'terrain_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Level uneven hills & cliffs toward center elevation for building.', immediateEffect: 'Smooths & levels terrain slope within brush', delayedEffect: 'Creates buildable settlement plateaus', counterplay: 'Removes natural cliff cover'},
  mountain: {id: 'mountain', label: 'Mountain', controlKind: 'terrain_area', goldCost: 0, essenceCost: 8, cooldownSec: 0, desc: 'Raise rocky peaks & expose Ore deposits.', immediateEffect: 'Creates high-ground barriers & Ore veins', delayedEffect: 'Boosts Mine yield & Tower range', counterplay: 'Isolates trade & supply routes'},
  shallow_water: {id: 'shallow_water', label: 'Shallows', controlKind: 'terrain_area', goldCost: 0, essenceCost: 5, cooldownSec: 0, desc: 'Carve rivers & coastal shallows.', immediateEffect: 'Carves water channels & irrigates nearby soil', delayedEffect: 'Slows wading troops (+35% damage taken)', counterplay: 'Ships can cross'},
  deep_ocean: {id: 'deep_ocean', label: 'Ocean', controlKind: 'terrain_area', goldCost: 0, essenceCost: 8, cooldownSec: 0, desc: 'Carve deep abyssal ocean.', immediateEffect: 'Creates impassable sea barrier', delayedEffect: 'Forces naval Dock strategy', counterplay: 'Sinks coastal infrastructure'},
  vortex: {id: 'vortex', label: 'Vortex', controlKind: 'terrain_area', goldCost: 0, essenceCost: 14, cooldownSec: 0, desc: 'Swirl terrain & scatter formations.', immediateEffect: 'Scrambles elevations', delayedEffect: 'Disrupts roads & borders', counterplay: 'Can trap your own units'},
  sponge: {id: 'sponge', label: 'Sponge', controlKind: 'terrain_area', goldCost: 0, essenceCost: 8, cooldownSec: 0, desc: 'Cleanse fires, pollution & ruins.', immediateEffect: 'Removes hazards & scorched tiles', delayedEffect: 'Restores baseline terrain', counterplay: 'Clears buildings in brush'},
  plains: {id: 'plains', label: 'Meadow Soil', controlKind: 'terrain_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Restore fertile meadow soil & moisture without altering height.', immediateEffect: 'Increases soil fertility & moisture', delayedEffect: 'Ideal for high-yield Farms', counterplay: 'Exposed to rapid army charges'},
  gravel_soil: {id: 'gravel_soil', label: 'Gravel Soil', controlKind: 'terrain_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Cover dry ground in exposed stone without changing its elevation.', immediateEffect: 'Clears trees and crops, lowers soil moisture', delayedEffect: 'Poor farm soil', counterplay: 'Restore with Meadow Soil'},
  sand: {id: 'sand', label: 'Sand', controlKind: 'terrain_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Paint arid sand & beaches.', immediateEffect: 'Lowers fertility & moisture', delayedEffect: 'Slows agriculture', counterplay: 'Requires Irrigation'},
  forest_soil: {id: 'forest_soil', label: 'Create Forest', controlKind: 'forest_area', goldCost: 0, essenceCost: 4, cooldownSec: 0, desc: 'Generate a full ecological forest region scaled by Size & Density.', immediateEffect: 'Populates coherent multi-tree woodland & boosts moisture', delayedEffect: 'Grants timber, wildlife habitat & Elf Symbiosis', counterplay: 'Fuel for wildfires'},
  plant_trees: {id: 'plant_trees', label: 'Plant Tree', controlKind: 'discrete_tree', goldCost: 0, essenceCost: 2, cooldownSec: 0, desc: 'Plant exact Quantity of individual trees on suitable dry ground.', immediateEffect: 'Places exact requested tree count', delayedEffect: 'Adds local timber & shade', counterplay: 'Slower than Create Forest for large woods'},
  plant_wheat: {id: 'plant_wheat', label: 'Wheat', controlKind: 'terrain_area', goldCost: 10, essenceCost: 0, cooldownSec: 0, desc: 'Sow golden agricultural crops across dry ground.', immediateEffect: 'Creates harvestable crop tiles', delayedEffect: 'Needs Farmers & Water to harvest', counterplay: 'Burns or freezes easily'},
  rain_cloud: {id: 'rain_cloud', label: 'Rain', controlKind: 'weather_area', goldCost: 0, essenceCost: 7, cooldownSec: 0, desc: 'Water crops, replenish Water & extinguish fires.', immediateEffect: 'Douses fires, refills Water & boosts Farm yields', delayedEffect: 'Excess rain causes flooding & erosion', counterplay: 'Helps nearby enemies too'},
  snow_cloud: {id: 'snow_cloud', label: 'Snow', controlKind: 'weather_area', goldCost: 0, essenceCost: 8, cooldownSec: 0, desc: 'Blanket land in freezing snow.', immediateEffect: 'Slows marching armies 32%', delayedEffect: 'Reduces Farm output & raises winter food needs', counterplay: 'Melts into moisture'},
  lightning: {id: 'lightning', label: 'Lightning', controlKind: 'disaster_area', goldCost: 0, essenceCost: 14, cooldownSec: 0, desc: 'Strike lightning bolt.', immediateEffect: 'Blast damage & wildfire risk', delayedEffect: 'Can bless survivors & inspire study', counterplay: 'Can ignite your own woods'},
  flood: {id: 'flood', label: 'Flood', controlKind: 'disaster_area', goldCost: 0, essenceCost: 24, cooldownSec: 4, desc: 'Inundate a connected lowland basin.', immediateEffect: 'Douses fire, washes away crops, and closes deep crossings', delayedEffect: 'Water recedes and the terrain drains', counterplay: 'Move uphill or build above the flood line'},
  tornado: {id: 'tornado', label: 'Tornado', controlKind: 'disaster_area', goldCost: 0, essenceCost: 26, cooldownSec: 0, desc: 'Unleash wandering 3D cyclone.', immediateEffect: 'Pulls and injures ground units, uproots trees, and damages buildings', delayedEffect: 'Drives Disaster Shelter & Masonry adaptation', counterplay: 'Unpredictable path'},
  earthquake: {id: 'earthquake', label: 'Quake', controlKind: 'disaster_area', goldCost: 0, essenceCost: 30, cooldownSec: 0, desc: 'Shake crust & expose deep Ore.', immediateEffect: 'Ground units and buildings take damage near the epicenter', delayedEffect: 'Exposes fresh Ore deposits in hills', counterplay: 'Shelters & Masonry resist damage'},
  volcano: {id: 'volcano', label: 'Volcano', controlKind: 'disaster_area', goldCost: 0, essenceCost: 44, cooldownSec: 0, desc: 'Erupt magma cone & fertile volcanic ash.', immediateEffect: 'Lava flow & high heat destruction', delayedEffect: 'Ash enriches future soil fertility & exposes Ore', counterplay: 'Permanent terrain barrier'},
  fire: {id: 'fire', label: 'Fire', controlKind: 'disaster_area', goldCost: 0, essenceCost: 8, cooldownSec: 0, desc: 'Ignite spreading wildfire.', immediateEffect: 'Burns crops, forests & wooden structures', delayedEffect: 'Recycles soil nutrients; inspires Firebreaks', counterplay: 'Rain & Rivers stop spread'},
  spawn_human: {id: 'spawn_human', label: 'Humans', controlKind: 'discrete_spawn', goldCost: 14, essenceCost: 0, cooldownSec: 0, desc: 'Deploy Humans (Quantity-scaled) in friendly land or found Capital/Colony.', immediateEffect: 'Reinforces friendly cities or founds settlement', delayedEffect: 'Fast learners & flexible logistics', counterplay: 'Requires friendly territory & Food/Housing'},
  spawn_elf: {id: 'spawn_elf', label: 'Elves', controlKind: 'discrete_spawn', goldCost: 14, essenceCost: 0, cooldownSec: 0, desc: 'Deploy Elves (Quantity-scaled) in friendly land or found Capital/Colony.', immediateEffect: 'Reinforces friendly cities or founds settlement', delayedEffect: 'Low food need & deadly archers', counterplay: 'Slow birth rate'},
  spawn_dwarf: {id: 'spawn_dwarf', label: 'Dwarves', controlKind: 'discrete_spawn', goldCost: 16, essenceCost: 0, cooldownSec: 0, desc: 'Deploy Dwarves (Quantity-scaled) in friendly land or found Capital/Colony.', immediateEffect: 'Reinforces friendly cities or founds settlement', delayedEffect: 'Superior mines & tanky shield walls', counterplay: 'Slower movement speed'},
  spawn_orc: {id: 'spawn_orc', label: 'Orcs', controlKind: 'discrete_spawn', goldCost: 16, essenceCost: 0, cooldownSec: 0, desc: 'Deploy Orcs (Quantity-scaled) in friendly land or found Capital/Colony.', immediateEffect: 'Reinforces friendly cities or founds settlement', delayedEffect: 'High strength & Trial by Adversity', counterplay: 'High food & supply drain'},
  spawn_sheep: {id: 'spawn_sheep', label: 'Sheep', controlKind: 'discrete_spawn', goldCost: 6, essenceCost: 0, cooldownSec: 0, desc: 'Spawn grazing Sheep herd (Livestock).', immediateEffect: 'Provides wool/food potential', delayedEffect: 'Overgrazes if Wolves are absent', counterplay: 'Prey for Wolves & Bears'},
  spawn_wolf: {id: 'spawn_wolf', label: 'Wolf', controlKind: 'discrete_spawn', goldCost: 0, essenceCost: 5, cooldownSec: 0, desc: 'Spawn pack predator Wolves (allied to your faction).', immediateEffect: 'Hunts prey & rival scouts', delayedEffect: 'Regulates herbivores; hunts when hungry', counterplay: 'Watchtowers & Soldiers'},
  spawn_bear: {id: 'spawn_bear', label: 'Bear', controlKind: 'discrete_spawn', goldCost: 0, essenceCost: 10, cooldownSec: 0, desc: 'Spawn armored Bear (allied to your faction).', immediateEffect: 'High-HP frontline beast', delayedEffect: 'Territorial forest guardian', counterplay: 'Archers kite slow Bears'},
  spawn_skeleton: {id: 'spawn_skeleton', label: 'Skeleton', controlKind: 'discrete_spawn', goldCost: 0, essenceCost: 8, cooldownSec: 0, desc: 'Raise Undead warriors (allied to your faction).', immediateEffect: 'Needs zero Food', delayedEffect: 'Drains morale; vulnerable to Sanctuaries & Blessing', counterplay: 'Blessing & Sanctuaries'},
  spawn_dragon: {id: 'spawn_dragon', label: 'Dragon', controlKind: 'discrete_spawn', goldCost: 90, essenceCost: 85, cooldownSec: 0, desc: 'Summon immortal Apex War Dragon (never despawns)!', immediateEffect: '1650 HP & splash fire breath; never despawns', delayedEffect: 'Slaying it drops Dragon Scales for Dragonbane!', counterplay: 'Watchtowers & Massed Archers'},
  spawn_ufo: {id: 'spawn_ufo', label: 'UFO', controlKind: 'discrete_spawn', goldCost: 75, essenceCost: 70, cooldownSec: 0, desc: 'Deploy immortal Skyship / UFO (never despawns)!', immediateEffect: '820 HP orbital plasma attacker', delayedEffect: 'Destroying it leaves Xenotech Parts for research!', counterplay: 'Ranged Towers & Dragons'},
  bomb: {id: 'bomb', label: 'Bomb', controlKind: 'disaster_area', goldCost: 0, essenceCost: 22, cooldownSec: 0, desc: 'Tactical explosive bomb.', immediateEffect: 'Crater & building blast damage', delayedEffect: 'Leaves salvageable stone/ore', counterplay: 'Shelters & Masonry reduce loss'},
  tsar_bomb: {id: 'tsar_bomb', label: 'Mega Bomb', controlKind: 'disaster_area', goldCost: 0, essenceCost: 85, cooldownSec: 0, desc: 'Colossal thermobaric fireball.', immediateEffect: 'Massive crater, firestorm & shockwave', delayedEffect: 'Severe pollution & refugee flight', counterplay: 'Extreme Essence cost'},
  meteor: {id: 'meteor', label: 'Meteor', controlKind: 'disaster_area', goldCost: 0, essenceCost: 50, cooldownSec: 0, desc: 'Call an asteroid from orbit.', immediateEffect: 'Devastating impact crater & fire', delayedEffect: 'Creates finite Star-Iron deposit that must be mined & refined!', counterplay: 'Can empower surviving enemies who mine the crater'},
  antimatter: {id: 'antimatter', label: 'Antimatter', controlKind: 'disaster_area', goldCost: 0, essenceCost: 115, cooldownSec: 0, desc: 'Total matter annihilation down to abyssal sea.', immediateEffect: 'Obliterates land & leaves zero salvageable ore', delayedEffect: 'Permanent ocean trench & severe diplomatic shock', counterplay: 'Monumental Essence cost'},
  blessing: {id: 'blessing', label: 'Blessing', controlKind: 'weather_area', goldCost: 0, essenceCost: 12, cooldownSec: 0, desc: 'Heal & grant Blessed power.', immediateEffect: 'Restores HP & boosts combat strength', delayedEffect: 'Counters Madness & Undead', counterplay: 'Costs scarce Divine Essence'},
  madness: {id: 'madness', label: 'Madness', controlKind: 'weather_area', goldCost: 0, essenceCost: 16, cooldownSec: 0, desc: 'Induce berserk infighting.', immediateEffect: 'Affected units attack allies & rivals alike', delayedEffect: 'Causes city Unrest until healed/isolated', counterplay: 'Blessing & Sanctuaries cure it'},
  whisper_war: {id: 'whisper_war', label: 'Whisper War', controlKind: 'single', goldCost: 0, essenceCost: 14, cooldownSec: 0, desc: 'Spark war between two Kingdoms.', immediateEffect: 'Clicks 2 Kingdoms to declare War', delayedEffect: 'Shifts trade, alliances & military drafts', counterplay: 'May trigger defensive coalitions'},
  friendship: {id: 'friendship', label: 'Peace', controlKind: 'single', goldCost: 0, essenceCost: 18, cooldownSec: 0, desc: 'Foster peace & trade treaties.', immediateEffect: 'Calms hostilities toward peace', delayedEffect: 'Boosts Market trade & morale', counterplay: 'Grievances can reignite war'},
};
