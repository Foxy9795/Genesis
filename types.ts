// tslint:disable
/* eslint-disable */
/** 3D Vector. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 3D Position as a tuple. */
export type Position3D = [number, number, number];

/** Represents an object in the 3D scene. */
export interface Entity3D {
  id: string | number;
  type?: string;
  position: Vec3 | Position3D;
  rotation?: Vec3 | Position3D;
  scale?: Vec3 | Position3D;
  velocity?: Vec3;
  active?: boolean;
  [key: string]: any;
}

/** Represents a particle in a particle system. */
export interface Particle {
  id: string | number;
  position: Vec3 | Position3D;
  velocity?: Vec3 | Position3D;
  life: number;
  maxLife: number;
  color?: string;
  size?: number;
  [key: string]: any;
}

export type GraphicsPreset =
  | 'Performance'
  | 'Balanced'
  | 'High'
  | 'Ultra'
  | 'Hyperrealistic';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  dpr: number;
  shadowMapSize: number;
  postProcessing: boolean;
  terrainSegments: number;
  targetFpsLimit: 30 | 60 | 90 | 120 | 0; // 0 = Unlimited
  adaptiveQuality: boolean;
  vegetationDensity: number;
}

export type TimeOfDayPreset = 'Noon' | 'Golden' | 'Dawn' | 'Twilight';

export type AtlasOverlayMode =
  | 'natural'
  | 'territory'
  | 'fertility'
  | 'minerals'
  | 'climate'
  | 'hazard'
  | 'military'
  | 'frontline';

export interface AccessibilitySettings {
  mouseSensitivity: number;
  invertY: boolean;
  reducedMotion: boolean;
  showBorders: boolean;
  showControlHints: boolean;
  timeOfDay: TimeOfDayPreset;
  playerFactionColor: string;
  botFactionColor: string;
  fogOfWar: boolean;
}

export type GameMode = 'versus_bot' | 'sandbox';
export type BotDifficulty = 'Easy' | 'Normal' | 'Hard' | 'Brutal' | 'Ascendant';
export type MatchPhase = 'setup' | 'active';
export type TaxRate = 'low' | 'normal' | 'high';
export type WorldSizePreset = 'Small' | 'Standard' | 'Large' | 'Huge';
export type BrushSizeKey = 'S' | 'M' | 'L' | 'XL' | 'XXL';
export type BrushDensity = 'sparse' | 'moderate' | 'dense';

export interface BrushOptions {
  sizeKey: BrushSizeKey;
  radius: number;
  strength: number; // 0.5 | 1.0 | 2.0
  quantity: number; // 1 | 3 | 5 | 10
  density: BrushDensity;
}

export type VictoryConditionType = 'conquest' | 'territory' | 'economic' | 'technological';

export type DivineSpecialization =
  | 'none'
  | 'creator'
  | 'guardian'
  | 'destroyer'
  | 'architect'
  | 'elementalist';

export type BotDoctrine =
  | 'Economic Supremacy'
  | 'Defensive Engineering'
  | 'Rapid Mobilization'
  | 'Tech Superiority'
  | 'Ecological Growth'
  | 'Attrition Warfare'
  | 'Adaptive Hybrid';

export type StrategicCommand =
  | 'balanced'
  | 'attack'
  | 'defend'
  | 'economic'
  | 'research'
  | 'explore'
  | 'recover'
  | 'hold'
  | 'secure';

export type MilitaryOrderType = 'none' | 'rally' | 'hold' | 'attack' | 'defend_city' | 'retreat';
export type MilitaryOrderStatus =
  | 'none'
  | 'moving'
  | 'reached'
  | 'holding'
  | 'engaging'
  | 'blocked'
  | 'cancelled';

export interface MilitaryOrder {
  id: string;
  type: MilitaryOrderType;
  targetX: number | null;
  targetZ: number | null;
  status: MilitaryOrderStatus;
  assignedUnitIds: string[];
  issuedMonth: number;
  blockedCount?: number;
  statusNote?: string;
}

export type UnitBehaviorState =
  | 'idle'
  | 'moving'
  | 'rallying'
  | 'holding'
  | 'pursuing'
  | 'attacking'
  | 'defending'
  | 'retreating'
  | 'recovering'
  | 'regrouping'
  | 'repathing'
  | 'blocked'
  | 'evacuating';

export interface BattleCommandSummary {
  lowSupplyCount: number;
  strategyLabel: string;
  orderType: MilitaryOrderType;
  orderStatus: MilitaryOrderStatus;
  orderNote: string;
  movingCount: number;
  engagingCount: number;
  holdingCount: number;
  recoveringCount: number;
  blockedCount: number;
  problemNote: string | null;
}

export type TechId =
  | 'agronomy'
  | 'irrigation'
  | 'iron'
  | 'masonry'
  | 'fleet'
  | 'arcane'
  | 'meteor_metallurgy'
  | 'firefighting'
  | 'dragonbane'
  | 'xenotech'
  | 'sanitation'
  | 'logistics';

export type UpgradeId = TechId;

export type WorldTemplateName =
  | 'Continents'
  | 'Archipelago'
  | 'Pangaea'
  | 'Ring Atoll'
  | 'Twin Realms'
  | 'Frozen North'
  | 'Volcanic Caldera';

export type RaceType = 'human' | 'elf' | 'dwarf' | 'orc';

export type CreatureKind =
  | RaceType
  | 'sheep'
  | 'wolf'
  | 'bear'
  | 'dragon'
  | 'ufo'
  | 'skeleton';

export type UnitTrait =
  | 'Giant'
  | 'Fast'
  | 'Wise'
  | 'Blessed'
  | 'Veteran'
  | 'Fireproof'
  | 'Tough'
  | 'Mad'
  | 'Champion';

export type UnitRole =
  | 'child'
  | 'citizen'
  | 'farmer'
  | 'builder'
  | 'soldier'
  | 'heavy'
  | 'archer'
  | 'scout'
  | 'king'
  | 'beast'
  | 'miner'
  | 'scholar';

export type BuildingKind =
  | 'campfire'
  | 'house'
  | 'farm'
  | 'granary'
  | 'barracks'
  | 'dock'
  | 'tower'
  | 'mine'
  | 'market'
  | 'academy'
  | 'workshop'
  | 'sanctuary'
  | 'shelter';

export type CivPersonality =
  | 'Expansionist'
  | 'Defensive'
  | 'Scientific'
  | 'Commercial'
  | 'Ecological'
  | 'Militaristic';

export interface CivForecast {
  foodRunwayMonths: number;
  waterRunwayMonths: number;
  goldRunwayMonths: number;
  housingHeadroom: number;
  oreRemaining: number;
  diagnosedCause:
    | 'healthy'
    | 'insufficient_farmland'
    | 'no_farmers'
    | 'poor_fertility'
    | 'water_scarcity'
    | 'mineral_depletion'
    | 'overrecruitment'
    | 'housing_cap'
    | 'military_threat';
}

export interface CivCandidateOption {
  action: string;
  utilityScore: number;
  reason: string;
}

export interface CivBrainState {
  objective: string;
  priorityTier: 'Survival' | 'Security' | 'Infrastructure' | 'Growth' | 'Dominance';
  activePlan: string;
  planSteps: string[];
  planStepIndex: number;
  planRemainingMonths: number;
  planTargetCityId?: string | null;
  planGoalMetric?: number;
  planLastOutcome?: string;
  chosenReason: string;
  alternativesConsidered: CivCandidateOption[];
  failedActions: Record<string, {count: number; cooldownUntilTick: number; reason: string}>;
  forecast: CivForecast;
  aiMemories: {
    famineCount: number;
    droughtCount: number;
    defeatCount: number;
    floodCount: number;
    profitableTrades: number;
    mineralFindCount: number;
  };
  lastEvaluatedMonth: number;
}

export interface Building {
  id: string;
  kind: BuildingKind;
  cityId: string;
  kingdomId: string;
  race: RaceType;
  gx: number;
  gz: number;
  x: number;
  y: number;
  z: number;
  level: number;
  hp: number;
  maxHp: number;
  fireCooldown?: number;
  supplyLevel?: number;
}

export interface CitySiege {
  attackerId: string;
  progress: number;
  attackers: number;
  defenders: number;
  blockaded: boolean;
}

export interface City {
  lastForageMonth?: number;
  id: string;
  numericId: number;
  name: string;
  kingdomId: string;
  race: RaceType;
  color: string;
  gx: number;
  gz: number;
  x: number;
  z: number;
  wood: number;
  stone: number;
  ore: number;
  metal: number;
  food: number;
  water: number;
  waterIncome: number;
  waterExpense: number;
  gold: number;
  knowledge: number;
  population: number;
  childrenCount: number;
  housingCap: number;
  morale: number;
  health: number;
  unrest: number;
  foodIncome: number;
  foodExpense: number;
  shortageMonths?: number;
  siege?: CitySiege;
  isCapital: boolean;
  foundedAtMonth?: number;
  foundedYear: number;
}

export type CivStatusLabel =
  | 'Thriving'
  | 'Stable'
  | 'Developing'
  | 'Needs Attention'
  | 'In Danger'
  | 'Recovering'
  | 'Collapsing';

export interface BuildingOperationalReport {
  buildingId: string;
  kind: BuildingKind;
  label: string;
  cityName: string;
  purpose: string;
  status: 'Operational' | 'Reduced' | 'Idle';
  outputSummary: string;
  workersSummary: string;
  missingRequirements: string[];
  aiActivity: string;
}

export type DiplomaticRelation =
  | 'allied'
  | 'friendly'
  | 'peace'
  | 'suspicious'
  | 'war';

export interface EconomyBreakdown {
  taxIncome: number;
  mineIncome: number;
  marketIncome: number;
  tradeIncome: number;
  armyUpkeep: number;
  buildingUpkeep: number;
  researchUpkeep: number;
}

export interface RareResourceStock {
  starIron: number;
  dragonScales: number;
  xenotechParts: number;
  arcaneCrystals: number;
}

export interface DivineAttitude {
  trust: number;
  fear: number;
  gratitude: number;
  ecologicalCare: number;
}

export type ResearchProjectStatus = 'queued' | 'active' | 'paused' | 'completed' | 'cancelled';

export interface ResearchProjectState {
  techId: TechId;
  status: ResearchProjectStatus;
  funded: boolean;
  progress: number;
  target: number;
  paidGold: number;
  paidKnowledge: number;
  paidRare: Partial<RareResourceStock>;
}

export interface Kingdom {
  id: string;
  name: string;
  race: RaceType;
  color: string;
  faction: 'player' | 'bot' | 'neutral';
  personality: CivPersonality;
  specialization: DivineSpecialization;
  brain: CivBrainState;
  kingUnitId: string | null;
  capitalCityId: string | null;
  techLevel: number;
  upgrades: TechId[];
  activeResearchId: TechId | null;
  researchProgress: number;
  researchTarget: number;
  researchQueue: TechId[];
  pausedResearch: Partial<Record<TechId, number>>;
  researchProjects?: Partial<Record<TechId, ResearchProjectState>>;
  equippedMetalUnits: number;
  equippedStarIronUnits: number;
  gold: number;
  essence: number;
  knowledge: number;
  rareMaterials: number;
  rareStock: RareResourceStock;
  netGoldRate: number;
  netEssenceRate: number;
  taxRate: TaxRate;
  morale: number;
  warExhaustion: number;
  stability: number;
  stance: StrategicCommand;
  militaryOrder?: MilitaryOrder;
  rallyTargetX: number | null;
  rallyTargetZ: number | null;
  holdTargetX: number | null;
  holdTargetZ: number | null;
  foundedYear: number;
  relations: Record<string, DiplomaticRelation>;
  memories: string[];
  divineAttitude: DivineAttitude;
  totalKills: number;
  totalLosses: number;
  historyPop: number[];
  historyGold: number[];
  econBreakdown: EconomyBreakdown;
  discoveredNodes: string[];
  researchDiscountTechs: Partial<Record<TechId, number>>;
}

export interface Unit {
  id: string;
  name: string;
  kind: CreatureKind;
  role: UnitRole;
  kingdomId: string | null;
  cityId: string | null;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  hp: number;
  maxHp: number;
  damage: number;
  armor: number;
  gearTier: 0 | 1 | 2;
  supply: number;
  attackRange: number;
  speed: number;
  intelligence: number;
  hunger: number;
  age: number;
  maxAge: number;
  kills: number;
  level: number;
  traits: UnitTrait[];
  favorite: boolean;
  lifeEvents: string[];
  carryResource: 'none' | 'wood' | 'food' | 'stone' | 'ore' | 'gold';
  targetX: number;
  targetZ: number;
  targetUnitId: string | null;
  waypoints: Array<{x: number; z: number}>;
  repathCooldown: number;
  streetRetry?: number;
  workplaceId?: string;
  steerBias: number;
  stuckTicks: number;
  lastProgressDist: number;
  attackCooldown: number;
  windupTimer: number;
  pendingTargetId: string | null;
  actionTimer: number;
  hitFlashTimer: number;
  blockTimer: number;
  retreating: boolean;
  retreatTimer?: number;
  orderReached?: boolean;
  formationSlotX?: number | null;
  formationSlotZ?: number | null;
  behaviorState?: UnitBehaviorState;
  state: 'idle' | 'walk' | 'run' | 'action' | 'fly';
}

export type DiscoveryKind =
  | 'ancient_ruin'
  | 'star_vein'
  | 'forgotten_workshop'
  | 'ancient_archive'
  | 'skywreck'
  | 'sacred_grove';

export interface DiscoveryNode {
  id: string;
  kind: DiscoveryKind;
  label: string;
  gx: number;
  gz: number;
  x: number;
  y: number;
  z: number;
  scoutedByKingdomIds: string[];
  claimedByKingdomId: string | null;
  rewardText: string;
}

export interface Ship {
  id: string;
  kingdomId: string;
  color: string;
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
  heading: number;
  passengers: number;
  cargoGold: number;
  race: RaceType;
  mission?: {waypoints: Array<{x: number; z: number}>; landing: {x: number; z: number}; targetCityId?: string};
}

export interface ProjectileVfx {
  id: string;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  progress: number;
  speed: number;
  color: string;
  isArrow?: boolean;
  shooterUnitId?: string | null;
  shooterKingdomId?: string | null;
  targetUnitId?: string | null;
  damage: number;
  dragonBaneMult: number;
  resolved?: boolean;
}

export interface FloodEntity {
  id: string;
  tiles: number[];
  level: number;
  timeLeft: number;
  source: 'cast' | 'surge' | 'rain';
}

export interface TornadoEntity {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

export interface MeteorEntity {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  power: number;
  casterKingdomId: string | null;
}

export interface ExplosionVfx {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  age: number;
  maxAge: number;
  color: string;
  isMega?: boolean;
}

export interface LightningVfx {
  id: string;
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
}

export interface WeatherZoneEntity {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
  maxLife: number;
  isSnow?: boolean;
  overflowChecked?: boolean;
}

export interface WorldEvent {
  id: string;
  year: number;
  category: 'Kingdom' | 'War' | 'Nature' | 'Disaster' | 'GodPower' | 'BotAI' | 'Tech' | 'Discovery';
  text: string;
  cause?: string;
  consequences?: string[];
  x?: number;
  z?: number;
}

export interface BattleReport {
  id: string;
  year: number;
  title: string;
  attackerName: string;
  defenderName: string;
  attackerForces: number;
  defenderForces: number;
  attackerLosses: number;
  defenderLosses: number;
  terrain: string;
  outcome: string;
}

export interface MarketTransaction {
  id: string;
  year: number;
  kingdomName: string;
  cityName: string;
  action: 'buy' | 'sell';
  resource: TradableResource;
  amount: number;
  goldTotal: number;
}

export type BotReadinessPhase =
  | 'Scouting Territory'
  | 'Establishing Base'
  | 'Preparing Infrastructure'
  | 'Mobilizing Forces'
  | 'Ready for War'
  | 'Initiating Battle'
  | 'Active War';

export interface BotAiState {
  statusLabel:
    | 'Planning'
    | 'Expanding'
    | 'Mining Ore'
    | 'Fortifying'
    | 'Launching Raid'
    | 'Casting Power'
    | 'Countering'
    | 'Recovering'
    | 'Terraforming'
    | 'Defeated';
  readinessPhase: BotReadinessPhase;
  readinessScore: number;
  doctrine: BotDoctrine;
  activeStrategy: string;
  chosenReason: string;
  decisionTimer: number;
  raidCooldown: number;
  powerCooldown: number;
  aggression: number;
  observedPlayerPowers: Record<string, number>;
  prepMonths: number;
  targetReadinessMonths: number;
  failedPlans: number;
}

export interface CivAlert {
  settlementId?: string;
  id: string;
  severity: 'warning' | 'critical';
  title: string;
  detail: string;
  suggestion: string;
  x?: number;
  z?: number;
}

export type TradableResource = 'food' | 'water' | 'wood' | 'stone' | 'ore' | 'metal' | 'starIron';

export interface MarketSupplyState {
  demandMult: Record<TradableResource, number>;
  history: MarketTransaction[];
}

export interface EnemyGroupCluster {
  x: number;
  z: number;
  count: number;
  label: string;
  hasCommander: boolean;
  estimated?: boolean;
}

export interface EnemyIntelReport {
  totalActiveEnemies: number | null;
  militaryCount: number | null;
  civilianCount: number | null;
  spottedMilitaryCount: number;
  cityCount: number | null;
  clusters: EnemyGroupCluster[];
  canSurrenderSoon: boolean;
  fogRestricted: boolean;
}

export type PowerTab =
  | 'Command'
  | 'World'
  | 'Nature'
  | 'Races'
  | 'Creatures'
  | 'Destruction'
  | 'GodPowers';

export type PowerId =
  | 'inspect'
  | 'rally_flag'
  | 'hold_flag'
  | 'build_tower'
  | 'build_mine'
  | 'build_market'
  | 'build_barracks'
  | 'build_farm'
  | 'build_granary'
  | 'build_academy'
  | 'build_workshop'
  | 'build_sanctuary'
  | 'build_shelter'
  | 'found_colony'
  | 'spawn_heavy'
  | 'spawn_scout'
  | 'spawn_champion'
  | 'spawn_bot_rival'
  | 'raise_land'
  | 'lower_land'
  | 'flatten_land'
  | 'sand'
  | 'plains'
  | 'gravel_soil'
  | 'forest_soil'
  | 'mountain'
  | 'shallow_water'
  | 'deep_ocean'
  | 'vortex'
  | 'sponge'
  | 'plant_trees'
  | 'plant_wheat'
  | 'rain_cloud'
  | 'snow_cloud'
  | 'lightning'
  | 'flood'
  | 'tornado'
  | 'earthquake'
  | 'volcano'
  | 'fire'
  | 'spawn_human'
  | 'spawn_elf'
  | 'spawn_dwarf'
  | 'spawn_orc'
  | 'spawn_sheep'
  | 'spawn_wolf'
  | 'spawn_bear'
  | 'spawn_dragon'
  | 'spawn_ufo'
  | 'spawn_skeleton'
  | 'bomb'
  | 'tsar_bomb'
  | 'meteor'
  | 'antimatter'
  | 'blessing'
  | 'madness'
  | 'friendship'
  | 'whisper_war';

export type WhatIfIntervention =
  | 'do_nothing'
  | 'create_forest'
  | 'raise_mountain'
  | 'carve_river'
  | 'drop_meteor'
  | 'boost_fertility'
  | 'grant_agronomy'
  | 'introduce_wolves';

export interface WhatIfOutcomeSnapshot {
  label: string;
  monthsSimulated: number;
  endPopulation: number;
  endFood: number;
  endWater: number;
  endGold: number;
  endTrees: number;
  activeWars: number;
  notableEvents: string[];
}

export interface WhatIfComparison {
  interventionLabel: string;
  mode: 'accurate' | 'approximate';
  targetKingdomName: string | null;
  actionOk: boolean;
  actionMessage: string;
  grantedResources: boolean;
  tacticalTicksSimulated: number;
  baseline: WhatIfOutcomeSnapshot;
  intervention: WhatIfOutcomeSnapshot;
  caveat: string;
}

export interface WorldGenConfig {
  worldSizePreset: WorldSizePreset;
  landCoverage: number;
  mountainCoverage: number;
  riverFrequency: number;
  forestCoverage: number;
  fertilityScale: number;
  resourceAbundance: number;
}

export interface SandboxRules {
  unlimitedResources: boolean;
  freeCivCheats: boolean;
  spawnCount: number;
  monthDurationSec: number;
  disasterIntensity: number;
}

export interface MapLandmark {
  id: number;
  name: string;
  x: number;
  z: number;
}

export type SupplyCargo = 'food' | 'water';
export type SupplyRouteStatus = 'waiting' | 'delivered' | 'reserves-low' | 'stocked' | 'blocked' | 'blockaded' | 'lost';

export interface SupplyRoute {
  id: string;
  kingdomId: string;
  from: string;
  to: string;
  cargo: SupplyCargo;
  path: {x: number; z: number}[];
  status: SupplyRouteStatus;
  delivered: number;
}

export type CampaignChapter = 'first-harvest' | 'supply-road' | 'ford' | 'citadel' | 'river-breaks' |
  'salt-crossing' | 'winter-academy' | 'guild-charter' | 'three-banners' | 'two-gates';
export type CampaignReward = 'supplies' | 'engineering';

export interface CampaignState {
  chapter: CampaignChapter;
  homeId: string;
  frontierId: string | null;
  rivalId: string;
  startedMonth: number;
  lastMonth: number;
  stableMonths: number;
  deliveredFood: number;
  deliveredWater?: number;
  expeditionLanded?: boolean;
  exportGold?: number;
  commendations: CampaignChapter[];
  rewards: CampaignReward[];
}

export interface WorldBoxState {
  campaign?: CampaignState;
  conquestLoadout?: {
    economy: 'balanced' | 'agrarian' | 'mining' | 'commerce';
    muster: 'standard' | 'weapons' | 'defense';
  };
  supplyRoutes?: SupplyRoute[];
  mapLandmarks?: MapLandmark[];
  version: number;
  mode: GameMode;
  victoryCondition: VictoryConditionType;
  matchPhase: MatchPhase;
  botDifficulty: BotDifficulty;
  sandboxRules: SandboxRules;
  genConfig: WorldGenConfig;
  playerKingdomId: string | null;
  botKingdomId: string | null;
  botPlannedRace: RaceType;
  botAi: BotAiState;
  seed: number;
  template: WorldTemplateName;
  name: string;
  gridSize: number;
  worldSize: number;
  year: number;
  month: number;
  season: 'Spring' | 'Summer' | 'Autumn' | 'Winter';
  dayTime: number;
  simTimeSec: number;
  simTimeMs: number;
  tacticalTickCount: number;
  schedulerState?: {
    tacticalAccumMs: number;
    monthAccumMs: number;
    stallBacklogMs: number;
  };
  heights: Float32Array;
  biomes: Uint8Array;
  trees: Uint8Array;
  crops: Float32Array;
  fires: Float32Array;
  territory: Int16Array;
  setupZone: Uint8Array;
  moisture: Float32Array;
  fertility: Float32Array;
  ore: Float32Array;
  starIron: Float32Array;
  pollution: Float32Array;
  kingdoms: Record<string, Kingdom>;
  cities: Record<string, City>;
  buildings: Building[];
  units: Unit[];
  ships: Ship[];
  discoveries: DiscoveryNode[];
  market: MarketSupplyState;
  battleReports: BattleReport[];
  projectiles: ProjectileVfx[];
  tornadoes: TornadoEntity[];
  floods: FloodEntity[];
  meteors: MeteorEntity[];
  explosions: ExplosionVfx[];
  lightnings: LightningVfx[];
  weatherZones: WeatherZoneEntity[];
  events: WorldEvent[];
  nextId: number;
  nextTerritoryId: number;
  rngState: number;
  powerCooldowns: Record<string, number>;
  botPowerCooldowns: Record<string, number>;
  score: number;
  whisperOriginKingdomId: string | null;
  matchOutcome: 'ongoing' | 'victory' | 'defeat' | 'draw';
  outcomeReason?: string;
}

export interface SavedBranchSlot {
  slotId: string;
  name: string;
  branchLabel: string;
  savedAt: string;
  savedAtMs?: number;
  year: number;
  mode: GameMode;
  population: number;
  data: any;
}
