import {BUILDING_SPECS} from './sim/definitions';
import {ConquestLobby} from './components/ConquestLobby';
import {CampaignBriefing, CampaignResult, CampaignTracker, type ChapterAction} from './components/Campaign';
import {createDraftConquest} from './sim/conquestDraft';
// tslint:disable
/* eslint-disable */
import {
  AlertTriangle,
  BookOpen,
  Crosshair,
  Eye,
  EyeOff,
  FlaskConical,
  Gamepad,
  GitBranch,
  Home,
  Info,
  Map,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCw,
  Settings,
  Trophy,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  GenesisCodexModal,
  GRAPHICS_PRESETS_WB,
  KingdomsAndHistoryModal,
  TimelineBranchesModal,
  WhatIfModal,
  WorldBoxSettingsModal,
  WorldGeneratorModal,
} from './components/WorldBoxModals';
import {EconomyLedger, ResourceBar} from './components/EconomyLedger';
import {WorldMap} from './components/WorldMap';
import type {MapPoint} from './sim/worldMap';
import {Game, type TouchMode} from './Game';
import {createInitialInputSnapshot, type InputSnapshot} from './input';
import {COMMAND_SPECS, POWER_SPECS, RACE_SPECS, TECH_REGISTRY} from './sim/definitions';
import {loadCampaignCheckpoint, loadLatestWorldBoxSnapshot} from './sim/storage';
import {CAMPAIGN_CHAPTERS, CAUSEWAY_SITE, campaignBreachTarget, campaignDifficulty, campaignObjectives, createCampaignWorld, getCampaignChapter, openCampaignGrainRoad, repairCampaignCauseway} from './sim/storyCampaign';
import {campaignMarketSite, getSecondActChapter, launchCampaignLanding} from './sim/campaignSecondAct';
import {estimateBrushAction, getWorldBrushRadius} from './sim/pricing';
import {
  createBattlePreviewWorld,
  generateWorldBoxWorld,
  GRID_SIZE,
  gridToWorld,
  sampleWorldHeight,
  WORLD_SIZE,
  worldToGrid,
} from './sim/worldBoxGen';
import {
  applyWorldBoxPower,
  buyKingdomUpgrade,
  cancelKingdomResearch,
  clearMilitaryOrders,
  computeCivAlerts,
  computeKingdomStatusSummary,
  getBattleCommandSummary,
  getBuildingOperationalReport,
  getEnemyIntel,
  getTechEffectiveCosts,
  isMilitaryUnit,
  isSolidDrySite,
  issueMilitaryOrder,
  pauseKingdomResearch,
  recruitKingdomSquad,
  removeHoldFlag,
  removeQueuedResearch,
  removeRallyFlag,
  runSettlementSupplyAction,
  saveWorldBoxSnapshotAsync,
  setKingdomDiplomacy,
  setKingdomStance,
  setKingdomTaxRate,
  signCampaignAccord,
  startConquestBattlePhase,
  tradeCityResource,
  type StepResult,
} from './sim/worldBoxSim';
import type {
  AccessibilitySettings,
  AtlasOverlayMode,
  BrushDensity,
  BrushOptions,
  BrushSizeKey,
  CampaignReward,
  City,
  GraphicsSettings,
  PowerId,
  PowerTab,
  StrategicCommand,
  TaxRate,
  TechId,
  WhatIfIntervention,
  WorldBoxState,
} from './types';
import {
  GameState,
  MenuOverlay,
  Overlay,
  gameAudio,
  AUDIO_CHANNELS,
  type AudioChannel,
  useIsMobile,
} from './utils/helper';
import {
  usePlayground,
  usePlaygroundGameLifecycle,
  usePlaygroundResume,
  useRpc,
} from './utils/usePlayground';

interface PowerDef {
  id: PowerId;
  label: string;
  desc: string;
}

const POWER_TABS: Record<PowerTab, PowerDef[]> = {
  Command: [
    {id: 'inspect', label: 'Inspect', desc: POWER_SPECS.inspect.desc},
    {id: 'rally_flag', label: 'Rally Flag', desc: POWER_SPECS.rally_flag.desc},
    {id: 'hold_flag', label: 'Hold Point', desc: POWER_SPECS.hold_flag.desc},
    {id: 'found_colony', label: 'Found Colony', desc: POWER_SPECS.found_colony.desc},
    {id: 'build_farm', label: 'Farm', desc: POWER_SPECS.build_farm.desc},
    {id: 'build_granary', label: 'Granary', desc: POWER_SPECS.build_granary.desc},
    {id: 'build_mine', label: 'Ore Mine', desc: POWER_SPECS.build_mine.desc},
    {id: 'build_workshop', label: 'Workshop', desc: POWER_SPECS.build_workshop.desc},
    {id: 'build_market', label: 'Market', desc: POWER_SPECS.build_market.desc},
    {id: 'build_barracks', label: 'Barracks', desc: POWER_SPECS.build_barracks.desc},
    {id: 'build_tower', label: 'Tower', desc: POWER_SPECS.build_tower.desc},
    {id: 'build_academy', label: 'Academy', desc: POWER_SPECS.build_academy.desc},
    {id: 'build_sanctuary', label: 'Sanctuary', desc: POWER_SPECS.build_sanctuary.desc},
    {id: 'build_shelter', label: 'Shelter', desc: POWER_SPECS.build_shelter.desc},
    {id: 'spawn_heavy', label: 'Heavy Guard', desc: POWER_SPECS.spawn_heavy.desc},
    {id: 'spawn_scout', label: 'Scout', desc: POWER_SPECS.spawn_scout.desc},
    {id: 'spawn_champion', label: 'Champion', desc: POWER_SPECS.spawn_champion.desc},
    {id: 'spawn_bot_rival', label: 'Spawn Bot', desc: POWER_SPECS.spawn_bot_rival.desc},
  ],
  World: [
    {id: 'raise_land', label: 'Raise', desc: POWER_SPECS.raise_land.desc},
    {id: 'lower_land', label: 'Lower', desc: POWER_SPECS.lower_land.desc},
    {id: 'flatten_land', label: 'Flatten', desc: POWER_SPECS.flatten_land.desc},
    {id: 'mountain', label: 'Mountain', desc: POWER_SPECS.mountain.desc},
    {id: 'shallow_water', label: 'Shallows', desc: POWER_SPECS.shallow_water.desc},
    {id: 'deep_ocean', label: 'Ocean', desc: POWER_SPECS.deep_ocean.desc},
    {id: 'vortex', label: 'Vortex', desc: POWER_SPECS.vortex.desc},
    {id: 'sponge', label: 'Sponge', desc: POWER_SPECS.sponge.desc},
  ],
  Nature: [
    {id: 'plant_trees', label: 'Plant Tree', desc: POWER_SPECS.plant_trees.desc},
    {id: 'forest_soil', label: 'Create Forest', desc: POWER_SPECS.forest_soil.desc},
    {id: 'plains', label: 'Meadow Soil', desc: POWER_SPECS.plains.desc},
    {id: 'gravel_soil', label: 'Gravel Soil', desc: POWER_SPECS.gravel_soil.desc},
    {id: 'sand', label: 'Sand', desc: POWER_SPECS.sand.desc},
    {id: 'plant_wheat', label: 'Wheat', desc: POWER_SPECS.plant_wheat.desc},
    {id: 'rain_cloud', label: 'Rain', desc: POWER_SPECS.rain_cloud.desc},
    {id: 'snow_cloud', label: 'Snow', desc: POWER_SPECS.snow_cloud.desc},
    {id: 'lightning', label: 'Lightning', desc: POWER_SPECS.lightning.desc},
    {id: 'flood', label: 'Flood', desc: POWER_SPECS.flood.desc},
    {id: 'tornado', label: 'Tornado', desc: POWER_SPECS.tornado.desc},
    {id: 'earthquake', label: 'Quake', desc: POWER_SPECS.earthquake.desc},
    {id: 'volcano', label: 'Volcano', desc: POWER_SPECS.volcano.desc},
    {id: 'fire', label: 'Fire', desc: POWER_SPECS.fire.desc},
  ],
  Races: [
    {id: 'spawn_human', label: 'Humans', desc: POWER_SPECS.spawn_human.desc},
    {id: 'spawn_elf', label: 'Elves', desc: POWER_SPECS.spawn_elf.desc},
    {id: 'spawn_dwarf', label: 'Dwarves', desc: POWER_SPECS.spawn_dwarf.desc},
    {id: 'spawn_orc', label: 'Orcs', desc: POWER_SPECS.spawn_orc.desc},
  ],
  Creatures: [
    {id: 'spawn_sheep', label: 'Sheep', desc: POWER_SPECS.spawn_sheep.desc},
    {id: 'spawn_wolf', label: 'Wolf', desc: POWER_SPECS.spawn_wolf.desc},
    {id: 'spawn_bear', label: 'Bear', desc: POWER_SPECS.spawn_bear.desc},
    {id: 'spawn_dragon', label: 'Dragon', desc: POWER_SPECS.spawn_dragon.desc},
    {id: 'spawn_ufo', label: 'UFO', desc: POWER_SPECS.spawn_ufo.desc},
    {id: 'spawn_skeleton', label: 'Skeleton', desc: POWER_SPECS.spawn_skeleton.desc},
  ],
  Destruction: [
    {id: 'bomb', label: 'Bomb', desc: POWER_SPECS.bomb.desc},
    {id: 'tsar_bomb', label: 'Mega Bomb', desc: POWER_SPECS.tsar_bomb.desc},
    {id: 'meteor', label: 'Meteor', desc: POWER_SPECS.meteor.desc},
    {id: 'antimatter', label: 'Antimatter', desc: POWER_SPECS.antimatter.desc},
  ],
  GodPowers: [
    {id: 'blessing', label: 'Blessing', desc: POWER_SPECS.blessing.desc},
    {id: 'madness', label: 'Madness', desc: POWER_SPECS.madness.desc},
    {id: 'whisper_war', label: 'Whisper War', desc: POWER_SPECS.whisper_war.desc},
    {id: 'friendship', label: 'Peace', desc: POWER_SPECS.friendship.desc},
  ],
};

const SPEED_OPTIONS = [
  {val: 0, label: 'Pause'},
  {val: 0.25, label: '0.25x'},
  {val: 0.5, label: '0.5x'},
  {val: 1, label: '1x'},
  {val: 2, label: '2x'},
  {val: 4, label: '4x'},
  {val: 8, label: '8x'},
];

const BRUSH_SIZE_KEYS: BrushSizeKey[] = ['S', 'M', 'L', 'XL', 'XXL'];
const STRENGTH_OPTIONS = [
  {val: 0.5, label: 'Light'},
  {val: 1.0, label: 'Normal'},
  {val: 2.0, label: 'Strong'},
];
const DENSITY_OPTIONS: Array<{val: BrushDensity; label: string}> = [
  {val: 'sparse', label: 'Sparse'},
  {val: 'moderate', label: 'Moderate'},
  {val: 'dense', label: 'Dense'},
];
const QUANTITY_OPTIONS = [1, 3, 5, 10];

const ATLAS_OPTIONS: Array<{id: AtlasOverlayMode; label: string}> = [
  {id: 'natural', label: 'Natural'},
  {id: 'territory', label: 'Territory'},
  {id: 'frontline', label: 'Frontlines'},
  {id: 'fertility', label: 'Fertility'},
  {id: 'minerals', label: 'Minerals'},
  {id: 'climate', label: 'Moisture'},
  {id: 'hazard', label: 'Hazards'},
  {id: 'military', label: 'Military'},
];

const BIOME_NAMES = [
  'Deep Ocean',
  'Shallow Water',
  'Sandy Shore',
  'Grassland Plains',
  'Woodland Forest',
  'Arid Desert',
  'Alpine Snow',
  'Mountain Peak',
  'Volcanic Lava',
  'Scorched Crater',
  'Rocky Ground',
];

function useLazyRef<T>(init: () => T): React.MutableRefObject<T> {
  const ref = useRef<T | null>(null);
  if (ref.current === null) {
    ref.current = init();
  }
  return ref as React.MutableRefObject<T>;
}

interface HoverSummary {
  wx: number;
  wz: number;
  biome: string;
  elev: number;
  fertilityPct: number;
  moisturePct: number;
  orePct: number;
  starIronPct: number;
  cityLabel: string | null;
  unitsInBrush: number;
  buildingsInBrush: number;
}

type CampaignHost = EventTarget & {postMessage(message: string): void};
const campaignHost = () => (window as Window & {chrome?: {webview?: CampaignHost}}).chrome?.webview;

const PLAYER_SETTINGS = 'genesis-player-settings-v1';

type VolumeControl = 'master' | AudioChannel;
const DEFAULT_AUDIO: Record<VolumeControl, number> = {
  master: 100, interface: 85, mining: 35, combat: 65,
  projectiles: 60, weather: 55, disasters: 65,
};

interface PlayerSettings {
  audio?: Partial<Record<VolumeControl, number>>;
  graphics?: Pick<GraphicsSettings, 'preset' | 'targetFpsLimit' | 'postProcessing' | 'adaptiveQuality'>;
  sfxMuted?: boolean;
}

function readPlayerSettings(): PlayerSettings {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PLAYER_SETTINGS) ?? 'null');
    return saved && typeof saved === 'object' ? saved as PlayerSettings : {};
  } catch {
    return {};
  }
}

function savePlayerSettings(change: PlayerSettings) {
  try {
    localStorage.setItem(PLAYER_SETTINGS, JSON.stringify({...readPlayerSettings(), ...change}));
  } catch {
    // In-memory settings still work when browser storage is unavailable.
  }
}

function initialAudio() {
  const audio = readPlayerSettings().audio;
  const mix = {...DEFAULT_AUDIO};
  for (const id of Object.keys(mix) as VolumeControl[]) {
    const value = audio?.[id];
    if (typeof value === 'number' && Number.isFinite(value)) mix[id] = Math.max(0, Math.min(100, value));
  }
  return mix;
}

function initialGraphics(): GraphicsSettings {
  const saved = readPlayerSettings().graphics;
  const base = GRAPHICS_PRESETS_WB.Balanced;
  if (!saved || !Object.hasOwn(GRAPHICS_PRESETS_WB, saved.preset)) return {...base, adaptiveQuality: true};
  return {
    ...GRAPHICS_PRESETS_WB[saved.preset],
    targetFpsLimit: [0, 30, 60, 90, 120].includes(saved.targetFpsLimit) ? saved.targetFpsLimit : base.targetFpsLimit,
    adaptiveQuality: typeof saved.adaptiveQuality === 'boolean' ? saved.adaptiveQuality : true,
    postProcessing: typeof saved.postProcessing === 'boolean' ? saved.postProcessing : GRAPHICS_PRESETS_WB[saved.preset].postProcessing,
  };
}

const ADAPTIVE_GRAPHICS_ORDER = ['Performance', 'Balanced', 'High', 'Ultra', 'Hyperrealistic'] as const;

export default function App() {
  const {sdk, isReady} = usePlayground();
  const [exitChat] = useRpc<Record<string, unknown>, void>('ExitChat');
  const isMobile = useIsMobile();
  const sharedInputRef = useRef<InputSnapshot>(createInitialInputSnapshot());

  const previewWorldRef = useLazyRef<WorldBoxState>(createBattlePreviewWorld);
  const worldRef = useLazyRef<WorldBoxState>(() =>
    generateWorldBoxWorld('Continents', 42077, 0, 1.0, 2, {
      mode: 'sandbox',
    }),
  );
  const focusCoordsRef = useRef<{x: number; z: number; dist?: number} | null>(null);
  const zoomDeltaRef = useRef<number>(0);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const [hudToolsOpen, setHudToolsOpen] = useState(false);
  const [hudOrdersOpen, setHudOrdersOpen] = useState(false);
  const [hudHeight, setHudHeight] = useState(96);

  const [heightRevision, setHeightRevision] = useState(1);
  const [floraRevision, setFloraRevision] = useState(1);
  const [terrainRevision, setTerrainRevision] = useState(1);
  const [entityRevision, setEntityRevision] = useState(1);

  const [activeTab, setActiveTab] = useState<PowerTab>('Races');
  const [activePower, setActivePower] = useState<PowerId>('spawn_human');
  const [powerSearch, setPowerSearch] = useState('');
  const [brushSizeKey, setBrushSizeKey] = useState<BrushSizeKey>('M');
  const [brushStrength, setBrushStrength] = useState<number>(1.0);
  const [brushQuantity, setBrushQuantity] = useState<number>(1);
  const [brushDensity, setBrushDensity] = useState<BrushDensity>('moderate');
  const [touchMode, setTouchMode] = useState<TouchMode>('pan');
  const [simSpeed, setSimSpeed] = useState<number>(1);
  const [atlasMode, setAtlasMode] = useState<AtlasOverlayMode>('natural');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(null);
  const [followUnitId, setFollowUnitId] = useState<string | null>(null);
  const [showQuickGuide, setShowQuickGuide] = useState(false);
  const [showUpgradesBar, setShowUpgradesBar] = useState(false);
  const [showAlertsDrawer, setShowAlertsDrawer] = useState(false);
  const [economyCityId, setEconomyCityId] = useState<string>();
  const [showEnemyIntelDrawer, setShowEnemyIntelDrawer] = useState(false);
  const [intelCycleIdx, setIntelCycleIdx] = useState(0);
  const [minimalHud, setMinimalHud] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverSummary | null>(null);
  const [livePerf, setLivePerf] = useState<{fps: number; ms: number}>({fps: 0, ms: 0});

  const [graphics, setGraphics] = useState<GraphicsSettings>(initialGraphics);
  const [adaptiveSteps, setAdaptiveSteps] = useState(0);
  const activeGraphics = useMemo(() => {
    if (!graphics.adaptiveQuality || adaptiveSteps === 0) return graphics;
    const first = ADAPTIVE_GRAPHICS_ORDER.indexOf(graphics.preset);
    const preset = ADAPTIVE_GRAPHICS_ORDER[Math.max(0, first - adaptiveSteps)];
    const budget = GRAPHICS_PRESETS_WB[preset];
    return {...budget, dpr: adaptiveSteps > first ? .82 : budget.dpr,
      adaptiveQuality: true, targetFpsLimit: graphics.targetFpsLimit,
      postProcessing: graphics.postProcessing && budget.postProcessing};
  }, [adaptiveSteps, graphics]);
  const [exitAction, setExitAction] = useState<'title' | 'restart' | 'unity' | null>(null);
  const [savingExit, setSavingExit] = useState(false);
  const [exitError, setExitError] = useState<string>();
  const [loadingCheckpoint, setLoadingCheckpoint] = useState(false);
  const [accessibility, setAccessibility] = useState<AccessibilitySettings>({
    mouseSensitivity: 1.0,
    invertY: false,
    reducedMotion: false,
    showBorders: false,
    showControlHints: true,
    timeOfDay: 'Noon',
    playerFactionColor: '#2563eb',
    botFactionColor: '#dc2626',
    fogOfWar: false,
  });

  const [isGameMenuOpen, setIsGameMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [isHowToPlayOpen, setIsHowToPlayOpen] = useState(false);
  const [howToPlaySource, setHowToPlaySource] = useState<'main' | 'game'>('main');
  const [activeModal, setActiveModal] = useState<
    null | 'generator' | 'kingdoms' | 'settings' | 'codex' | 'timelines' | 'whatif' | 'map' | 'economy' | 'market' | 'conquestLobby' | 'campaign'
  >(() => new URLSearchParams(window.location.search).has('campaign') ? 'campaign' : null);
  const [campaignCheckpoint, setCampaignCheckpoint] = useState<WorldBoxState | null>(null);
  const [campaignLoading, setCampaignLoading] = useState(true);
  const [campaignBusy, setCampaignBusy] = useState(false);
  const [campaignError, setCampaignError] = useState<string>();
  const campaignSaveQueue = useRef(Promise.resolve());
  const campaignAction = useRef(false);

  const [forecastPoint, setForecastPoint] = useState<MapPoint | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [isSfxMuted, setIsSfxMuted] = useState(() => readPlayerSettings().sfxMuted === true);
  useEffect(() => gameAudio.setMuted(isSfxMuted), [isSfxMuted]);
  const [audioMix, setAudioMix] = useState(initialAudio);
  const audioMixRef = useRef(audioMix);
  const updateVolume = useCallback((channel: VolumeControl, value: number) => {
    const audio = {...audioMixRef.current, [channel]: Math.max(0, Math.min(100, value))};
    audioMixRef.current = audio;
    setAudioMix(audio);
    savePlayerSettings({audio});
  }, []);
  useEffect(() => {
    const adjustMaster = (event: KeyboardEvent) => {
      if (!event.altKey || (event.code !== 'Minus' && event.code !== 'Equal')) return;
      event.preventDefault();
      updateVolume('master', audioMixRef.current.master + (event.code === 'Minus' ? -5 : 5));
    };
    window.addEventListener('keydown', adjustMaster);
    return () => window.removeEventListener('keydown', adjustMaster);
  }, [updateVolume]);
  useEffect(() => {
    gameAudio.setVolume(audioMix.master / 100);
    for (const channel of Object.keys(AUDIO_CHANNELS) as AudioChannel[]) {
      gameAudio.setChannelVolume(channel, audioMix[channel] / 100);
    }
  }, [audioMix]);

  // Do not remove: Playground save/resume
  const {initialLevel, initialScore, persistenceEnabled, autoStartPending} =
    usePlaygroundResume({
      isReady,
      onAutoStart: () => {
        if (gameStateRef.current.status === 'START') {
          initGame();
        }
      },
    });

  const startLevel = initialLevel;
  const startScore = initialScore;
  const levelStartScoreRef = useRef(startScore);
  const prevLevelRef = useRef(startLevel);
  const runWonRef = useRef(false);

  const [gameState, setGameState] = useState<GameState>({
    status: 'START',
    score: startScore,
    level: startLevel,
  });

  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;
  const [gameKey, setGameKey] = useState(0);

  const brushOpts: BrushOptions = useMemo(
    () => ({
      sizeKey: brushSizeKey,
      radius: getWorldBrushRadius(worldRef.current, brushSizeKey),
      strength: brushStrength,
      quantity: brushQuantity,
      density: brushDensity,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [brushSizeKey, brushStrength, brushQuantity, brushDensity, entityRevision],
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3600);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const host = campaignHost();
    if (host) {
      host.postMessage(fullscreen ? 'genesis:fullscreen:0' : 'genesis:fullscreen:1');
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await document.documentElement.requestFullscreen();
      else showToast('This window does not allow fullscreen.');
    } catch {
      showToast('The browser could not change fullscreen mode.');
    }
  }, [fullscreen, showToast]);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(!!document.fullscreenElement);
    const host = campaignHost();
    const readHost = (event: Event) => {
      const value = (event as MessageEvent).data;
      if (value === 'genesis:fullscreen:0') setFullscreen(false);
      if (value === 'genesis:fullscreen:1') setFullscreen(true);
      if (value === 'genesis:fullscreen:error') showToast('The Unity window could not change fullscreen mode.');
    };
    if (host) {
      host.addEventListener('message', readHost);
      host.postMessage('genesis:fullscreen:state');
    } else {
      syncFullscreen();
      document.addEventListener('fullscreenchange', syncFullscreen);
    }
    return () => {
      host?.removeEventListener('message', readHost);
      document.removeEventListener('fullscreenchange', syncFullscreen);
    };
  }, [showToast]);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!event.altKey || event.code !== 'Enter' || event.repeat) return;
      event.preventDefault();
      void toggleFullscreen();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [toggleFullscreen]);

  useEffect(() => {
    if (gameState.status !== 'PLAYING' || !accessibility.showControlHints) return;
    const id = window.setTimeout(() => {
      setAccessibility((a) => ({...a, showControlHints: false}));
    }, 5500);
    return () => window.clearTimeout(id);
  }, [gameState.status, accessibility.showControlHints]);

  useEffect(() => {
    if (gameState.level !== prevLevelRef.current) {
      prevLevelRef.current = gameState.level;
      levelStartScoreRef.current = gameStateRef.current.score;
    }
  }, [gameState.level]);

  useEffect(() => {
    if (gameState.status === 'VICTORY') {
      runWonRef.current = true;
      gameAudio.playVictoryFanfare();
    } else if (gameState.status === 'GAME_OVER') {
      gameAudio.playDefeatMotif();
    }
  }, [gameState.status]);

  useEffect(() => {
    const canHandleBackKey = ['PLAYING', 'PAUSED'].includes(gameState.status);
    (window as unknown as Record<string, unknown>).canHandleBackKey = canHandleBackKey;
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({type: 'PLAYGROUND_CAN_HANDLE_BACK_KEY', value: canHandleBackKey}, '*');
    }
  }, [gameState.status]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        if (exitAction) {
          if (!savingExit) setExitAction(null);
          return;
        }
        if (fullscreen) {
          if (campaignHost()) {
            e.preventDefault();
            void toggleFullscreen();
          }
          return;
        }
        if (gameStateRef.current.status !== 'PLAYING') return;
        e.preventDefault();
        if (activeModal) setActiveModal(null);
        else if (isHowToPlayOpen) setIsHowToPlayOpen(false);
        else setIsGameMenuOpen((prev) => !prev);
      } else if (!inInput && e.code === 'Space' && gameStateRef.current.status === 'PLAYING' && !activeModal) {
        e.preventDefault();
        setSimSpeed((s) => (s === 0 ? 1 : 0));
      } else if (!inInput && gameStateRef.current.status === 'PLAYING' && !activeModal && !isGameMenuOpen) {
        const speedMap: Record<string, number> = {'1': 0.25, '2': 0.5, '3': 1, '4': 2, '5': 4, '6': 8};
        if (e.key in speedMap) {
          setSimSpeed(speedMap[e.key]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, isHowToPlayOpen, isGameMenuOpen, exitAction, savingExit, fullscreen, toggleFullscreen]);

  const startRun = useCallback(
    (level: number, score: number, freshWorld?: WorldBoxState) => {
      levelStartScoreRef.current = score;
      prevLevelRef.current = level;
      runWonRef.current = false;
      Object.assign(sharedInputRef.current, createInitialInputSnapshot());
      setLivePerf({fps: 0, ms: 0});
      setSimSpeed(freshWorld?.campaign && freshWorld.matchOutcome === 'ongoing' ? 0 : 1);
      if (freshWorld) {
        worldRef.current = freshWorld;
      }
      if (freshWorld?.campaign) {
        setActivePower('inspect');
        setActiveTab('Command');
        const story = freshWorld.campaign;
        const origin = freshWorld.cities[getSecondActChapter(story.chapter) && story.chapter !== 'two-gates' ? story.homeId : story.frontierId ?? story.homeId];
        if (freshWorld.campaign.chapter === 'river-breaks') focusCoordsRef.current = {...CAUSEWAY_SITE, dist: 110};
        else if (origin) focusCoordsRef.current = {x: origin.x, z: origin.z, dist: 110};
      }
      setSelectedUnitId(null);
      setSelectedBuildingId(null);
      setFollowUnitId(null);
      setShowUpgradesBar(false);
      setShowAlertsDrawer(false);
      setShowEnemyIntelDrawer(false);
      setHoverInfo(null);
      setIsGameMenuOpen(false);
      setIsHowToPlayOpen(false);
      setExitAction(null);
      setExitError(undefined);
      setActiveModal(null);
      setForecastPoint(null);
      setHeightRevision((v) => v + 1);
      setFloraRevision((v) => v + 1);
      setTerrainRevision((v) => v + 1);
      setEntityRevision((v) => v + 1);
      setGameState((prev) => ({
        ...prev,
        status: freshWorld?.campaign && freshWorld.matchOutcome === 'victory' ? 'VICTORY' :
          freshWorld?.campaign && freshWorld.matchOutcome !== 'ongoing' ? 'GAME_OVER' : 'PLAYING',
        level,
        score: Math.max(score, worldRef.current.score),
      }));
      setGameKey((prev) => prev + 1);

      if (sdk) sdk.startGame();
    },
    [sdk, worldRef],
  );

  const initGame = useCallback(() => {
    if (persistenceEnabled && !runWonRef.current) {
      startRun(gameStateRef.current.level, levelStartScoreRef.current);
    } else {
      startRun(1, 0);
    }
  }, [startRun, persistenceEnabled]);

  const saveSession = useCallback((state: WorldBoxState, label: string) => {
    if (!state.campaign) return saveWorldBoxSnapshotAsync(state, label);
    const operation = campaignSaveQueue.current.then(() => saveWorldBoxSnapshotAsync(state, getCampaignChapter(state.campaign!.chapter).title, true));
    campaignSaveQueue.current = operation.then(() => undefined);
    return operation;
  }, []);

  const campaignFinished = gameState.status === 'VICTORY' || gameState.status === 'GAME_OVER';
  useEffect(() => {
    if (!campaignFinished || !worldRef.current.campaign) return;
    const finished = worldRef.current;
    let alive = true;
    setCampaignBusy(true);
    void saveSession(finished, 'Campaign result').then((result) => {
      if (!alive) return;
      setCampaignBusy(false);
      if (!result.ok) setCampaignError(result.message);
    });
    return () => { alive = false; };
  }, [campaignFinished, gameKey, saveSession, worldRef]);

  useEffect(() => {
    if (activeModal !== 'campaign' || gameState.status !== 'START') return;
    let alive = true;
    setCampaignLoading(true);
    setCampaignError(undefined);
    void campaignSaveQueue.current.then(loadCampaignCheckpoint).then((checkpoint) => {
      if (!alive) return;
      setCampaignCheckpoint(checkpoint);
      setCampaignLoading(false);
    });
    return () => { alive = false; };
  }, [activeModal, gameState.status]);

  const launchCampaign = async (state: WorldBoxState) => {
    if (campaignAction.current || !state.campaign) return;
    campaignAction.current = true;
    setCampaignBusy(true);
    setCampaignError(undefined);
    const result = await saveSession(state, 'Campaign checkpoint');
    campaignAction.current = false;
    setCampaignBusy(false);
    if (!result.ok) {
      setCampaignError(result.message);
      return;
    }
    startRun(CAMPAIGN_CHAPTERS.findIndex(({id}) => id === state.campaign?.chapter) + 1, state.score, state);
    if (state.campaign.chapter !== 'first-harvest') setActiveModal('campaign');
  };

  const retryCampaign = (state: WorldBoxState) => {
    const story = state.campaign!;
    void launchCampaign(createCampaignWorld(story.chapter, story.rewards, story.commendations.filter((id) => id !== story.chapter), campaignDifficulty(state)));
  };

  const advanceCampaign = (reward: CampaignReward) => {
    const story = worldRef.current.campaign;
    if (!story || worldRef.current.matchOutcome !== 'victory') return;
    const index = CAMPAIGN_CHAPTERS.findIndex(({id}) => id === story.chapter);
    const next = CAMPAIGN_CHAPTERS[index + 1];
    if (next) void launchCampaign(createCampaignWorld(next.id, [...story.rewards, reward], story.commendations, campaignDifficulty(worldRef.current)));
  };

  const continueCampaign = (state: WorldBoxState) => {
    if (state.matchOutcome === 'defeat') retryCampaign(state);
    else startRun(CAMPAIGN_CHAPTERS.findIndex(({id}) => id === state.campaign?.chapter) + 1, state.score, state);
  };

  const showCampaignObjective = () => {
    const story = worldRef.current.campaign;
    if (!story) return;
    const objectiveId = story.chapter === 'citadel' || story.chapter === 'salt-crossing' ? story.rivalId :
      story.chapter === 'winter-academy' || story.chapter === 'guild-charter' ? story.homeId : story.frontierId ?? story.homeId;
    const city = worldRef.current.cities[objectiveId];
    if (story.chapter === 'river-breaks') focusCoordsRef.current = {...CAUSEWAY_SITE, dist: 100};
    else if (city) focusCoordsRef.current = {x: city.x, z: city.z, dist: 100};
    setActiveModal(null);
  };

  const orderCampaignArmy = () => {
    const current = worldRef.current;
    const story = current.campaign;
    if (!story || !current.playerKingdomId) return;
    const siege = story.chapter === 'citadel';
    const city = current.cities[siege ? story.rivalId : story.frontierId ?? ''];
    if (!city) return;
    const type = siege ? 'rally' : 'hold';
    const x = city.x + (siege ? 0 : 12);
    const standing = current.kingdoms[current.playerKingdomId]?.militaryOrder;
    const result = standing?.type === type && standing.targetX === x && standing.targetZ === city.z && standing.status !== 'blocked'
      ? {ok: true, message: `Your army is already ordered to ${siege ? 'attack' : 'hold'} ${city.name}.`}
      : issueMilitaryOrder(current, current.playerKingdomId, type, x, city.z);
    if (!result.ok) {
      setCampaignError(result.message);
      showToast(result.message);
      return;
    }
    if (siege) setKingdomStance(current, current.playerKingdomId, 'attack');
    setEntityRevision((v) => v + 1);
    showToast(simSpeed === 0 ? `${result.message} Resume time to move the army.` : result.message);
    showCampaignObjective();
  };

  const recruitCampaignSquad = () => {
    const current = worldRef.current;
    const town = current.campaign?.frontierId;
    if (!current.playerKingdomId || !town) return;
    const result = recruitKingdomSquad(current, current.playerKingdomId, town);
    if (!result.ok) {
      setCampaignError(result.message);
      return;
    }
    setEntityRevision((v) => v + 1);
    setActiveModal(null);
    showToast(result.message);
  };

  const replayWorld = (sameSeed: boolean) => {
    const current = worldRef.current;
    if (current.campaign) {
      setExitAction(null);
      retryCampaign(current);
      return;
    }
    const seed = sameSeed ? current.seed : Math.floor(10000 + Math.random() * 89999);
    const race = current.playerKingdomId ? current.kingdoms[current.playerKingdomId]?.race : undefined;
    const drafted = current.mode === 'versus_bot' && race && current.conquestLoadout
      ? createDraftConquest({
          terrain: current.template, race, difficulty: current.botDifficulty,
          victory: current.victoryCondition, ...current.conquestLoadout,
        }, seed)
      : null;
    const fresh = drafted ?? generateWorldBoxWorld(current.template, seed, 0, 1.0,
      current.mode === 'sandbox' ? 3 : 0, {
        mode: current.mode, victoryCondition: current.victoryCondition, playerRace: race,
        botRace: 'auto', botDifficulty: current.botDifficulty, sandboxRules: current.sandboxRules, genConfig: current.genConfig,
      });
    startRun(sameSeed ? gameStateRef.current.level : 1, sameSeed ? levelStartScoreRef.current : 0, fresh);
  };

  const resetGame = () => replayWorld(false);

  const returnToUnity = () => {
    if (gameStateRef.current.status === 'START') {
      campaignHost()?.postMessage('genesis:return');
      return;
    }
    setExitError(undefined);
    setExitAction('unity');
  };

  const leaveSession = async (save: boolean) => {
    if (!exitAction || savingExit) return;
    if (save) {
      setSavingExit(true);
      setExitError(undefined);
      const result = await saveSession(worldRef.current, 'Resume');
      setSavingExit(false);
      if (!result.ok) {
        setExitError(result.message);
        return;
      }
      showToast(result.message);
    }
    if (exitAction === 'restart') replayWorld(true);
    else if (exitAction === 'unity') campaignHost()?.postMessage('genesis:return');
    else {
      setExitAction(null);
      setExitError(undefined);
      setIsGameMenuOpen(false);
      setIsHowToPlayOpen(false);
      setGameKey((key) => key + 1);
      setGameState((state) => ({...state, status: 'START'}));
    }
  };

  usePlaygroundGameLifecycle(gameState, sdk);

  const hasAutoplayed = useRef(false);
  useEffect(() => {
    if (!hasAutoplayed.current && new URLSearchParams(window.location.search).has('autoplay')) {
      hasAutoplayed.current = true;
      initGame();
    }
  }, [initGame]);

  const handleAdaptiveDowngrade = useCallback(() => {
    if (graphics.adaptiveQuality) {
      setAdaptiveSteps((steps) => Math.min(steps + 1, ADAPTIVE_GRAPHICS_ORDER.indexOf(graphics.preset) + 1));
    }
  }, [graphics.adaptiveQuality, graphics.preset]);

  const playSoundCue = useCallback((cue: StepResult['soundCue']) => {
    if (!cue) return;
    if (cue === 'explosion') gameAudio.playChiptuneExplosion();
    else if (cue === 'lightning') gameAudio.playJumpLandingThud();
    else if (cue === 'sword') gameAudio.playSwordClash();
    else if (cue === 'arrow') gameAudio.playArrow();
    else if (cue === 'mining') gameAudio.playMiningStrike();
    else if (cue === 'laser') gameAudio.playArcadeLaser();
    else if (cue === 'rain') gameAudio.playPotionGulp();
    else if (cue === 'coin') gameAudio.playCoinPickup();
    else gameAudio.playCrispClick();
  }, []);

  const handleHoverWorld = useCallback(
    (wx: number, wz: number) => {
      const w = worldRef.current;
      const ws = w.worldSize || WORLD_SIZE;
      const {gx, gz} = worldToGrid(wx, wz, ws);
      const tIdx = gz * GRID_SIZE + gx;
      const elev = sampleWorldHeight(w, wx, wz);
      const terrId = w.territory[tIdx];
      const terrCity =
        terrId > 0
          ? (Object.values(w.cities) as City[]).find((c) => c.numericId === terrId) ?? null
          : null;
      const terrK = terrCity ? w.kingdoms[terrCity.kingdomId] : null;
      let unitsInBrush = 0;
      for (const u of w.units) {
        if (Math.hypot(u.x - wx, u.z - wz) <= brushOpts.radius) unitsInBrush++;
      }
      let buildingsInBrush = 0;
      for (const b of w.buildings) {
        if (Math.hypot(b.x - wx, b.z - wz) <= brushOpts.radius) buildingsInBrush++;
      }
      setHoverInfo({
        wx,
        wz,
        biome: BIOME_NAMES[w.biomes[tIdx]] ?? 'Terrain',
        elev,
        fertilityPct: Math.round((w.fertility[tIdx] ?? 0) * 100),
        moisturePct: Math.round(w.moisture[tIdx] * 100),
        orePct: Math.round(Math.min(1, w.ore[tIdx] ?? 0) * 100),
        starIronPct: Math.round(Math.min(1, w.starIron?.[tIdx] ?? 0) * 100),
        cityLabel: terrCity && terrK ? `${terrCity.name} (${terrK.name})` : null,
        unitsInBrush,
        buildingsInBrush,
      });
    },
    [worldRef, brushOpts.radius],
  );

  const syncMatchOutcomeState = useCallback(() => {
    const sc = worldRef.current.score;
    const outcome = worldRef.current.matchOutcome;
    if (gameStateRef.current.status === 'PLAYING') {
      if (outcome === 'victory') {
        setGameState((prev) => ({...prev, status: 'VICTORY', score: sc}));
      } else if (outcome === 'defeat' || outcome === 'draw') {
        setGameState((prev) => ({...prev, status: 'GAME_OVER', score: sc}));
      } else if (gameStateRef.current.score !== sc) {
        setGameState((prev) => (prev.score !== sc ? {...prev, score: sc} : prev));
      }
    }
  }, [worldRef]);

  const paintOptionsRef = useRef({activePower, brushOpts});
  paintOptionsRef.current = {activePower, brushOpts};

  const handlePaintPower = useCallback(
    (wx: number, wz: number) => {
      const {activePower, brushOpts} = paintOptionsRef.current;
      const ws = worldRef.current.worldSize || WORLD_SIZE;
      if (activePower === 'inspect') {
        let nearestId: string | null = null;
        let bestD = 7.5;
        for (const u of worldRef.current.units) {
          const d = Math.hypot(u.x - wx, u.z - wz);
          if (d < bestD) {
            bestD = d;
            nearestId = u.id;
          }
        }
        let nearestBldId: string | null = null;
        if (!nearestId) {
          let bestBD = 4.8;
          for (const b of worldRef.current.buildings) {
            const d = Math.hypot(b.x - wx, b.z - wz);
            if (d < bestBD) {
              bestBD = d;
              nearestBldId = b.id;
            }
          }
        }
        setSelectedUnitId(nearestId);
        setSelectedBuildingId(nearestBldId);
        if (!nearestId && !nearestBldId) {
          setFollowUnitId(null);
          const {gx, gz} = worldToGrid(wx, wz, ws);
          const tIdx = gz * GRID_SIZE + gx;
          const bCode = worldRef.current.biomes[tIdx];
          const elev = sampleWorldHeight(worldRef.current, wx, wz);
          const orePct = Math.round(Math.min(1, worldRef.current.ore[tIdx] ?? 0) * 100);
          const starPct = Math.round(Math.min(1, worldRef.current.starIron?.[tIdx] ?? 0) * 100);
          const fertPct = Math.round((worldRef.current.fertility[tIdx] ?? 0) * 100);
          const terrId = worldRef.current.territory[tIdx];
          const terrCity =
            terrId > 0
              ? (Object.values(worldRef.current.cities) as City[]).find((c) => c.numericId === terrId) ?? null
              : null;
          const terrK = terrCity ? worldRef.current.kingdoms[terrCity.kingdomId] : null;
          if (terrCity && terrK) {
            showToast(
              `${terrCity.name} (${terrK.name}) · Citizens ${terrCity.population}/${terrCity.housingCap} · Food ${Math.round(terrCity.food)} · Water ${Math.round(terrCity.water)} · Ore ${orePct}%${starPct > 0 ? ` · StarIron ${starPct}%` : ''}`,
            );
          } else {
            showToast(`${BIOME_NAMES[bCode] ?? 'Terrain'} · Elev ${elev.toFixed(1)}m · Fert ${fertPct}% · Ore ${orePct}%${starPct > 0 ? ` · StarIron ${starPct}%` : ''}`);
          }
        }
        gameAudio.playCrispClick();
        return;
      }

      const res = applyWorldBoxPower(worldRef.current, activePower, wx, wz, brushOpts);
      if (res.heightsDirty) setHeightRevision((v) => v + 1);
      if (res.floraDirty) setFloraRevision((v) => v + 1);
      if (res.terrainDirty) {
        setTerrainRevision((v) => v + 1);
        handleHoverWorld(wx, wz);
      }
      if (res.entitiesChanged || worldRef.current.mode === 'versus_bot') setEntityRevision((v) => v + 1);
      playSoundCue(res.soundCue);
      if (res.toast) showToast(res.toast);
      syncMatchOutcomeState();
    },
    [handleHoverWorld, playSoundCue, showToast, syncMatchOutcomeState, worldRef],
  );

  const handleSimEffects = useCallback(
    (res: StepResult, tickDone: boolean) => {
      if (res.heightsDirty) setHeightRevision((v) => v + 1);
      if (res.floraDirty) setFloraRevision((v) => v + 1);
      if (res.terrainDirty) setTerrainRevision((v) => v + 1);
      if (res.entitiesChanged || tickDone) setEntityRevision((v) => v + 1);
      if (res.soundCue) playSoundCue(res.soundCue);
      if (res.toast) showToast(res.toast);
      if (tickDone || res.entitiesChanged) {
        syncMatchOutcomeState();
      }
    },
    [playSoundCue, showToast, syncMatchOutcomeState],
  );

  const handleAutoPlaceCapital = useCallback(() => {
    const w = worldRef.current;
    const ws = w.worldSize || WORLD_SIZE;
    for (let gx = Math.floor(GRID_SIZE * 0.14); gx < Math.floor(GRID_SIZE * 0.46); gx += 3) {
      for (let gz = Math.floor(GRID_SIZE * 0.2); gz < Math.floor(GRID_SIZE * 0.8); gz += 3) {
        if (w.mode === 'versus_bot' && w.setupZone[gz * GRID_SIZE + gx] !== 1) continue;
        const {x, z} = gridToWorld(gx, gz, ws);
        if (isSolidDrySite(w, x, z, 0.35)) {
          const racePow: PowerId =
            activePower === 'spawn_elf' || activePower === 'spawn_dwarf' || activePower === 'spawn_orc'
              ? activePower
              : 'spawn_human';
          const res = applyWorldBoxPower(w, racePow, x, z, brushOpts);
          if (res.terrainDirty) setTerrainRevision((v) => v + 1);
          if (res.entitiesChanged) setEntityRevision((v) => v + 1);
          focusCoordsRef.current = {x, z, dist: 140};
          playSoundCue(res.soundCue);
          if (res.toast) showToast(res.toast);
          return;
        }
      }
    }
    showToast('Click any solid dry tile inside your Blue territory half to found your Capital.');
  }, [worldRef, activePower, brushOpts, playSoundCue, showToast]);

  const bombardCampaignTower = () => {
    const current = worldRef.current;
    const target = campaignBreachTarget(current);
    if (!target) return;
    const outcome = applyWorldBoxPower(current, 'bomb', target.x, target.z, {sizeKey: 'S'});
    handleSimEffects(outcome, false);
    if (outcome.entitiesChanged) {
      showCampaignObjective();
      showToast('Bombardment hit the outer watchtower. Gildenfast remains standing.');
    }
  };

  const rebuildCampaignCauseway = () => {
    const repair = repairCampaignCauseway(worldRef.current);
    if (!repair.ok) {
      setCampaignError(repair.message);
      return;
    }
    handleSimEffects({entitiesChanged: true, terrainDirty: true, heightsDirty: true, floraDirty: true, soundCue: 'coin', toast: repair.message}, false);
    showCampaignObjective();
  };

  const handleChapterAction = (action: ChapterAction) => {
    if (action === 'market' || action === 'kingdoms') {
      setActiveModal(action);
      return;
    }
    if (action === 'research') {
      setShowUpgradesBar(true);
      setActiveModal(null);
      return;
    }
    if (action === 'build-market') {
      const site = campaignMarketSite(worldRef.current);
      if (!site) return;
      const result = applyWorldBoxPower(worldRef.current, 'build_market', site.x, site.z, {sizeKey: 'S'});
      if (result.entitiesChanged) setActiveModal('market');
      else setCampaignError(result.toast ?? 'Ironmarket needs a dry building site.');
      handleSimEffects(result, false);
      return;
    }
    const current = worldRef.current;
    const result = action === 'food-road' ? openCampaignGrainRoad(current) :
      action === 'fleet' ? launchCampaignLanding(current) : signCampaignAccord(current);
    if (!result.ok) {
      setCampaignError(result.message);
      if (action === 'food-road') showToast(result.message);
      return;
    }
    setActiveModal(null);
    handleSimEffects({terrainDirty: false, entitiesChanged: true, soundCue: 'coin', toast: result.message}, false);
  };

  const world = worldRef.current;
  const playerK = world.playerKingdomId ? world.kingdoms[world.playerKingdomId] : null;
  const botK = world.botKingdomId ? world.kingdoms[world.botKingdomId] : null;

  const selectedUnit = useMemo(
    () => (selectedUnitId ? world.units.find((u) => u.id === selectedUnitId) ?? null : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedUnitId, entityRevision],
  );
  const workplace = selectedUnit?.workplaceId
    ? world.buildings.find((building) => building.id === selectedUnit.workplaceId && building.hp > 0 &&
      building.kingdomId === selectedUnit.kingdomId) : undefined;
  const selectedBuildingReport = useMemo(() => {
    if (!selectedBuildingId) return null;
    const b = world.buildings.find((x) => x.id === selectedBuildingId);
    return b ? getBuildingOperationalReport(world, b) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBuildingId, entityRevision]);

  useEffect(() => {
    if (selectedUnitId && !selectedUnit) setSelectedUnitId(null);
    if (selectedBuildingId && !selectedBuildingReport) setSelectedBuildingId(null);
    if (followUnitId && !worldRef.current.units.some((u) => u.id === followUnitId)) setFollowUnitId(null);
  }, [selectedUnitId, selectedUnit, selectedBuildingId, selectedBuildingReport, followUnitId, worldRef]);

  const playerStats = useMemo(() => {
    const allCities = Object.values(world.cities) as City[];
    const pCities = playerK ? allCities.filter((c) => c.kingdomId === playerK.id) : [];
    const pPop = pCities.reduce((s, c) => s + c.population, 0);
    const pCap = pCities.reduce((s, c) => s + c.housingCap, 0);
    const pFood = pCities.reduce((s, c) => s + c.food, 0);
    const pWater = pCities.reduce((s, c) => s + c.water, 0);
    const pWaterNet = pCities.reduce((sum, city) => sum + city.waterIncome - city.waterExpense, 0);
    const pFoodNet = pCities.reduce((s, c) => s + (c.foodIncome - c.foodExpense), 0);
    const pUnits = playerK ? world.units.filter((u) => u.kingdomId === playerK.id && u.hp > 0) : [];
    const pArmy = pUnits.filter(isMilitaryUnit).length;
    const pFarmers = pUnits.filter((u) => u.role === 'farmer').length;

    const bCities = botK ? allCities.filter((c) => c.kingdomId === botK.id) : [];
    const bPop = bCities.reduce((s, c) => s + c.population, 0);
    const bUnits = botK ? world.units.filter((u) => u.kingdomId === botK.id && u.hp > 0) : [];
    const bArmy = bUnits.filter(isMilitaryUnit).length;
    const statusSummary = playerK ? computeKingdomStatusSummary(world, playerK) : null;
    const cmdSummary = playerK ? getBattleCommandSummary(world, playerK.id) : null;
    const order = playerK?.militaryOrder;
    const flag = (order?.type === 'rally' || order?.type === 'hold') && order.targetX != null && order.targetZ != null
      ? {x: order.targetX, z: order.targetZ} : null;
    const flagCity = flag ? allCities.reduce<City | null>((nearest, city) => {
      const distance = Math.hypot(city.x - flag.x, city.z - flag.z);
      return distance <= 30 && (!nearest || distance < Math.hypot(nearest.x - flag.x, nearest.z - flag.z)) ? city : nearest;
    }, null) : null;
    return {pCities, pPop, pCap, pFood, pWater, pFoodNet, pWaterNet, pArmy, pFarmers, bCities, bPop, bArmy, statusSummary, cmdSummary, flag, flagCity};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityRevision]);

  const civAlerts = useMemo(
    () => (gameState.status === 'PLAYING' ? computeCivAlerts(world) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entityRevision, gameState.status],
  );

  const enemyIntel = useMemo(
    () => (gameState.status === 'PLAYING' && world.mode === 'versus_bot' ? getEnemyIntel(world, accessibility.fogOfWar) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entityRevision, gameState.status, accessibility.fogOfWar],
  );

  const visiblePowers = useMemo(() => {
    const q = powerSearch.trim().toLowerCase();
    if (!q) return POWER_TABS[activeTab];
    return Object.values(POWER_TABS)
      .flat()
      .filter((p) => p.label.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q));
  }, [activeTab, powerSearch]);

  const activePowerSpec = POWER_SPECS[activePower];
  const controlKind = activePowerSpec.controlKind;
  const showSizeCtrl =
    controlKind === 'terrain_area' ||
    controlKind === 'forest_area' ||
    controlKind === 'weather_area' ||
    controlKind === 'disaster_area';
  const showStrengthCtrl =
    controlKind === 'terrain_area' ||
    controlKind === 'weather_area' ||
    controlKind === 'disaster_area';
  const showDensityCtrl = controlKind === 'forest_area';
  const showQtyCtrl = controlKind === 'discrete_spawn' || controlKind === 'discrete_tree';

  const previewEstimate = useMemo(() => {
    const hx = hoverInfo?.wx ?? 0;
    const hz = hoverInfo?.wz ?? 0;
    return estimateBrushAction(world, activePower, hx, hz, brushOpts, 'player');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverInfo, activePower, brushOpts, entityRevision]);

  // Pre-compute dock button cost labels without re-running grid loops on every mouse hover!
  const visiblePowerCostText = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of visiblePowers) {
      const est = estimateBrushAction(world, p.id, 0, 0, brushOpts, 'player');
      if (est.goldCost > 0 || est.essenceCost > 0) {
        map[p.id] = ` (${[est.goldCost ? `${est.goldCost}g` : '', est.essenceCost ? `${est.essenceCost}e` : ''].filter(Boolean).join('+')})`;
      } else {
        map[p.id] = '';
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiblePowers, brushOpts, world.mode, world.sandboxRules.unlimitedResources, playerK?.specialization]);

  const showPowerCosts =
    world.mode === 'versus_bot' || (world.mode === 'sandbox' && !world.sandboxRules.unlimitedResources);

  useEffect(() => {
    if (!(import.meta as ImportMeta & {env?: {DEV?: boolean}}).env?.DEV) return;
    const testWindow = window as Window & {render_game_to_text?: () => string};
    testWindow.render_game_to_text = () => {
      const liveWorld = worldRef.current;
      return JSON.stringify({
        coordinates: 'Origin at map center, X east and Z south.',
        mode: liveWorld.mode,
        terrain: liveWorld.template,
        victoryCondition: liveWorld.victoryCondition,
        difficulty: liveWorld.botDifficulty,
        ...(liveWorld.campaign && {campaign: {...liveWorld.campaign, objectives: campaignObjectives(liveWorld)}}),
        floods: liveWorld.floods.map(({source, level, timeLeft, tiles}) => ({source, level, timeLeft, tiles: tiles.length})),
        tornadoes: liveWorld.tornadoes.map(({x, z, scale}) => ({x, z, scale})),
        status: gameStateRef.current.status,
        phase: liveWorld.matchPhase,
        outcome: liveWorld.matchOutcome,
        year: liveWorld.year,
        month: liveWorld.month,
        ticks: liveWorld.tacticalTickCount,
        activePower,
        tileUnderBrush: hoverInfo,
        supplyRoutes: liveWorld.supplyRoutes ?? [],
        playerId: liveWorld.playerKingdomId,
        landmarks: liveWorld.mapLandmarks ?? [],
        rivalId: liveWorld.botKingdomId,
        rivalStrategy: liveWorld.botAi.activeStrategy,
        rivalReason: liveWorld.botAi.chosenReason,
        rivalShips: liveWorld.ships.filter((ship) => ship.kingdomId === liveWorld.botKingdomId && ship.mission).length,
        civilizations: Object.values(liveWorld.kingdoms).map((k) => ({
          id: k.id, name: k.name, race: k.race, stance: k.stance, order: k.militaryOrder?.type,
          gold: k.gold, essence: k.essence, research: k.activeResearchId,
          marketTrade: k.econBreakdown.tradeIncome,
        })),
        cities: Object.values(liveWorld.cities).map((city) => ({
          id: city.id, name: city.name, owner: city.kingdomId, x: city.x, z: city.z,
          population: city.population, food: city.food, water: city.water, foodIncome: city.foodIncome,
          waterIncome: city.waterIncome, siege: city.siege,
        })),
      });
    };
    return () => { delete testWindow.render_game_to_text; };
  }, [activePower, hoverInfo, worldRef]);

  const isPausedOverlay = isGameMenuOpen || isHowToPlayOpen || activeModal !== null || exitAction !== null;
  const techList = Object.keys(TECH_REGISTRY) as TechId[];
  const commandKeys = Object.keys(COMMAND_SPECS) as StrategicCommand[];
  const onRendererPerf = useCallback((fps: number, ms: number) => {
    setLivePerf((previous) => previous.fps === fps && previous.ms === ms ? previous : {fps, ms});
  }, []);
  const onRendererSelectUnit = useCallback((id: string) => {
    setSelectedUnitId(id);
    gameAudio.playCrispClick();
  }, []);
  const removeMilitaryFlag = useCallback(() => {
    const state = worldRef.current;
    const id = state.playerKingdomId;
    const {activePower} = paintOptionsRef.current;
    if (!id || (activePower !== 'rally_flag' && activePower !== 'hold_flag')) return;
    const result = activePower === 'rally_flag' ? removeRallyFlag(state, id) : removeHoldFlag(state, id);
    setEntityRevision((v) => v + 1);
    showToast(result.message);
  }, [showToast, worldRef]);

  useEffect(() => {
    const hud = hudRef.current;
    if (!hud) return;
    const measure = () => setHudHeight(Math.ceil(hud.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(hud);
    return () => observer.disconnect();
  }, [gameState.status]);

  const fullscreenLabel = fullscreen ? 'Exit fullscreen' : 'Fullscreen';
  const fullscreenIcon = fullscreen ? <Minimize size={15} /> : <Maximize size={15} />;
  const windowButtonStyle = 'flex min-h-8 items-center justify-center gap-1.5 rounded-md border border-slate-600 bg-slate-950/95 px-2.5 text-xs font-semibold text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300';
  const fullscreenControl = (className = '', compact = false) => (
    <button type="button" onClick={() => void toggleFullscreen()} aria-label={fullscreenLabel}
      aria-keyshortcuts="Alt+Enter" title={`${fullscreenLabel} (Alt + Enter)`}
      className={`${windowButtonStyle} ${className}`}>
      {fullscreenIcon} <span className={compact ? 'hidden sm:inline' : undefined}>{fullscreenLabel}</span>
      <kbd aria-hidden="true" className="hidden pl-1 text-[10px] font-normal text-slate-400 sm:inline">Alt + Enter</kbd>
    </button>
  );
  const windowControls = campaignHost() ? (
    <>
      <button type="button" aria-label="Return to Unity" onClick={returnToUnity} className={windowButtonStyle}><span className="hidden sm:inline">Return to </span>Unity</button>
      {fullscreenControl('', true)}
    </>
  ) : fullscreenControl('', true);

  return (
    <div className="fixed inset-0 overflow-hidden touch-none bg-zinc-950 text-white font-sans select-none"
      style={{'--hud-height': `${hudHeight}px`} as React.CSSProperties}>
      {/* Sleek custom scrollbars — extra-thin 3px scroll for bottom Command & Power dock and bottom-right preview! */}
      <style>{`
        .genesis-scroll {
          scrollbar-width: thin;
          scrollbar-color: #f59e0b #0f172a;
        }
        .genesis-scroll::-webkit-scrollbar {
          width: 6px;
          height: 5px;
        }
        .genesis-scroll::-webkit-scrollbar-track {
          background: #0f172a;
          border-radius: 9999px;
        }
        .genesis-scroll::-webkit-scrollbar-thumb {
          background: linear-gradient(180deg, #f59e0b, #d97706);
          border-radius: 9999px;
        }
        .genesis-scroll-thin {
          scrollbar-width: thin;
          scrollbar-color: rgba(245, 158, 11, 0.75) transparent;
        }
        .genesis-scroll-thin::-webkit-scrollbar {
          width: 3px;
          height: 3px;
        }
        .genesis-scroll-thin::-webkit-scrollbar-track {
          background: rgba(15, 23, 42, 0.4);
          border-radius: 9999px;
        }
        .genesis-scroll-thin::-webkit-scrollbar-thumb {
          background: rgba(245, 158, 11, 0.8);
          border-radius: 9999px;
        }
      `}</style>

      {/* FULL-SCREEN LOCKED 3D VIEWPORT */}
      <div className="fixed inset-0 w-full h-full z-0">
        <Game
          key={gameKey}
          gameState={gameState}
          setGameState={setGameState}
          exitChat={exitChat}
          gameStateRef={gameStateRef}
          externalInputRef={sharedInputRef}
          worldRef={gameState.status === 'START' ? previewWorldRef : worldRef}
          heightRevision={heightRevision}
          floraRevision={floraRevision}
          terrainRevision={terrainRevision}
          entityRevision={entityRevision}
          activePower={activePower}
          brushRadius={brushOpts.radius}
          touchMode={touchMode}
          selectedUnitId={selectedUnitId}
          selectedBuildingId={selectedBuildingId}
          followUnitId={followUnitId}
          focusCoordsRef={focusCoordsRef}
          zoomDeltaRef={zoomDeltaRef}
          isPaused={isPausedOverlay}
          simSpeed={simSpeed}
          graphics={activeGraphics}
          accessibility={accessibility}
          atlasMode={atlasMode}
          onPaintPower={handlePaintPower}
          onRightClickFlagTool={removeMilitaryFlag}
          onHoverWorld={handleHoverWorld}
          onPerfSample={onRendererPerf}
          onAdaptiveDowngrade={handleAdaptiveDowngrade}
          onSelectUnit={onRendererSelectUnit}
          onSimEffects={handleSimEffects}
        />
      </div>

      {/* FLOATING TOP STATUS, PREPARATION & COMMAND BAR */}
      {gameState.status === 'PLAYING' && (
        <div ref={hudRef} className="fixed top-0 inset-x-0 z-20 pointer-events-none flex flex-col">
          {world.campaign && <CampaignTracker world={world} paused={simSpeed === 0}
            onOpen={() => {setCampaignError(undefined); setActiveModal('campaign');}} onLocate={showCampaignObjective}
            onSupplies={() => {setEconomyCityId(world.campaign?.homeId); setActiveModal('economy');}} onResume={() => setSimSpeed(1)}
            onOpenRoad={() => handleChapterAction('food-road')} onOrder={orderCampaignArmy} />}
          <div className="genesis-hud pointer-events-auto w-full border-b">
            <div className="w-full grid min-w-0 grid-cols-1 gap-1 px-2.5 py-1.5">
              <div className="genesis-hud-top">
                <div className="genesis-hud-identity">
                  <span className="genesis-hud-title">Genesis</span>
                  <span className="text-slate-200 text-[11px] tabular-nums">Year {world.year} · {world.season}</span>
                  <span title={`${livePerf.ms} ms per frame · ${world.worldSize}m map`}
                    className="hidden sm:inline text-slate-300 text-[11px] tabular-nums">
                    {livePerf.fps > 0 ? `${livePerf.fps} FPS` : 'Measuring FPS'}
                  </span>
                  {(activeGraphics.preset !== graphics.preset || activeGraphics.dpr < 1) &&
                    <span className="text-sky-200 text-[11px]" title={`Saved preset ${graphics.preset}`}>
                      Adaptive · {activeGraphics.dpr < 1 ? '82% resolution' : activeGraphics.preset}
                    </span>}
                </div>
                {!minimalHud && playerK && (
                  <div className="genesis-hud-reserves">
                    <ResourceBar kingdom={playerK} food={playerStats.pFood} water={playerStats.pWater}
                      foodRate={playerStats.pFoodNet} waterRate={playerStats.pWaterNet}
                      onOpen={() => {setEconomyCityId(undefined); setActiveModal('economy');}} />
                  </div>
                )}
                <div className="genesis-hud-window">{windowControls}</div>
              </div>
              {(world.mode === 'sandbox' || !minimalHud && (playerK || botK)) && (
                <div className="genesis-hud-realm">
                  {playerK && !minimalHud && (
                    <>
                      {playerStats.statusSummary && (
                        <span
                          title={playerStats.statusSummary.summary}
                          className={`px-2 py-0.5 rounded border font-bold ${
                            playerStats.statusSummary.tone === 'emerald'
                              ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
                              : playerStats.statusSummary.tone === 'rose'
                                ? 'bg-rose-950/85 border-rose-400 text-rose-100'
                                : playerStats.statusSummary.tone === 'amber'
                                  ? 'bg-amber-950/80 border-amber-400 text-amber-100'
                                  : 'bg-sky-950/75 border-sky-400/60 text-sky-100'
                          }`}>
                          {playerStats.statusSummary.label}
                        </span>
                      )}
                      <span
                        title={
                          playerStats.pPop > playerStats.pCap
                            ? `Soldiers (${playerStats.pArmy}) & Total Citizens (${playerStats.pPop}) exceed Housing Cap (${playerStats.pCap}) — births paused until Houses/Barracks are built.`
                            : `Military Forces (${playerStats.pArmy}), Living Citizens (${playerStats.pPop}/${playerStats.pCap} Housing), Farmers (${playerStats.pFarmers}).`
                        }
                        className="text-sky-100 font-semibold tabular-nums">
                        {playerStats.pArmy} army · {playerStats.pPop}/{playerStats.pCap} citizens
                        <span className="hidden sm:inline"> · {playerStats.pFarmers} farmers · {playerStats.pCities.length} {playerStats.pCities.length === 1 ? 'city' : 'cities'}</span>
                      </span>
                    </>
                  )}
                  {botK && !minimalHud && (
                    <span
                      title="Rival Combat Army vs Total Living Rival Citizens (Workers, Farmers, Children & Soldiers)"
                        className="text-rose-100 font-semibold tabular-nums">
                      Rival <span className="hidden sm:inline">({RACE_SPECS[botK.race].label} · {world.matchPhase === 'setup' ? world.botAi.readinessPhase : world.botAi.statusLabel}) </span>
                      {accessibility.fogOfWar && enemyIntel
                        ? `${enemyIntel.spottedMilitaryCount} spotted`
                        : `${playerStats.bArmy} army`}
                      <span className="hidden sm:inline"> · {playerStats.bPop} citizens · {playerStats.bCities.length} {playerStats.bCities.length === 1 ? 'city' : 'cities'}</span>
                    </span>
                  )}
                  {world.mode === 'sandbox' && (
                    <select aria-label="Manage kingdom" value={world.playerKingdomId ?? ''}
                      onChange={(event) => {
                        worldRef.current.playerKingdomId = event.target.value || null;
                        setEntityRevision((value) => value + 1);
                      }}
                      className="max-w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-amber-100">
                      <option value="">Observer · all civilizations</option>
                      {Object.values(world.kingdoms).map((kingdom) => (
                        <option key={kingdom.id} value={kingdom.id}>{kingdom.name}</option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="genesis-hud-actions">
                <div role="group" aria-label="Simulation speed" className="flex items-center bg-slate-900 rounded-md border border-slate-700 p-0.5">
                  {SPEED_OPTIONS.map((sp) => (
                    <button
                      key={sp.val}
                      type="button"
                      onClick={() => setSimSpeed(sp.val)}
                      aria-label={sp.val === 0 ? 'Pause simulation' : undefined}
                      aria-pressed={simSpeed === sp.val}
                      className={`min-h-7 px-1.5 rounded text-[11px] font-bold ${
                        simSpeed === sp.val
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-200 hover:bg-slate-800'
                      }`}>
                      {sp.val === 0 ? <Pause size={12} className="inline" /> : sp.label}
                    </button>
                  ))}
                </div>

                {!minimalHud && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveModal('map')}
                      className="flex items-center gap-1 rounded-md border border-teal-400/50 bg-teal-950 px-2 py-1 text-[11px] font-bold text-teal-100 hover:bg-teal-900">
                      <Map size={13} /> World Atlas
                    </button>
                    {civAlerts.length > 0 && (
                      <button
                        type="button"
                        aria-label="Civilization advisor"
                        onClick={() => setShowAlertsDrawer((s) => !s)}
                        className="px-2 py-1 rounded-md bg-rose-700 hover:bg-rose-600 text-white text-[11px] font-bold flex items-center gap-1">
                        <AlertTriangle size={12} /> {civAlerts.length}
                      </button>
                    )}
                    <button type="button" className="genesis-hud-more rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-slate-100"
                      aria-expanded={hudToolsOpen} aria-controls="genesis-world-tools"
                      onClick={() => setHudToolsOpen((open) => !open)}>More tools</button>
                    <div id="genesis-world-tools" className="genesis-hud-tools" data-open={hudToolsOpen}
                      onKeyDown={(event) => {
                        if (event.key !== 'Escape' || !hudToolsOpen) return;
                        event.stopPropagation();
                        setHudToolsOpen(false);
                        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.genesis-hud-more')?.focus();
                      }}>
                    <select
                      aria-label="Atlas Overlay"
                      value={atlasMode}
                      onChange={(e) => {
                        setAtlasMode(e.target.value as AtlasOverlayMode);
                        setTerrainRevision((v) => v + 1);
                      }}
                      className="bg-slate-900 border border-sky-400/50 rounded-md px-2 py-1 text-[11px] text-white font-semibold">
                      {ATLAS_OPTIONS.map((ao) => (
                        <option key={ao.id} value={ao.id}>
                          Atlas: {ao.label}
                        </option>
                      ))}
                    </select>

                    {enemyIntel && world.matchPhase === 'active' && (
                      <button
                        type="button"
                        onClick={() => setShowEnemyIntelDrawer((s) => !s)}
                        className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-rose-400/60 text-rose-200 text-[11px] font-bold flex items-center gap-1">
                        <Crosshair size={12} /> Intel ({enemyIntel.fogRestricted ? `${enemyIntel.spottedMilitaryCount}?` : enemyIntel.militaryCount})
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => { setForecastPoint(null); setActiveModal('whatif'); }}
                      className="px-2 py-1 rounded-md bg-cyan-900/75 hover:bg-cyan-800 border border-cyan-400/60 text-cyan-100 text-[11px] font-bold flex items-center gap-1">
                      <FlaskConical size={12} /> What If?
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowQuickGuide((g) => !g)}
                      className={`px-2 py-1 rounded-md border text-[11px] font-bold flex items-center gap-1 ${
                        showQuickGuide
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : 'bg-slate-900 hover:bg-slate-800 border-amber-400/40 text-amber-200'
                      }`}>
                      <Info size={12} /> Guide
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveModal('codex')}
                      className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold flex items-center gap-1">
                      <BookOpen size={12} /> Codex
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveModal('kingdoms')}
                      className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-amber-400/50 text-amber-200 text-[11px] font-bold">
                      Civs &amp; AI
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveModal('timelines')}
                      className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-sky-400/50 text-sky-200 text-[11px] font-bold flex items-center gap-1">
                      <GitBranch size={12} /> Saves
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveModal('generator')}
                      className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold">
                      New World
                    </button>
                    </div>
                  </>
                )}

                {!minimalHud && playerK && (
                  <button type="button" className="genesis-hud-order-toggle rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-slate-100"
                    aria-expanded={hudOrdersOpen} aria-controls="genesis-realm-orders"
                    onClick={() => setHudOrdersOpen((open) => !open)}>Realm orders</button>
                )}

                <button
                  type="button"
                  aria-label={minimalHud ? 'Show full HUD' : 'Minimal HUD'}
                  title={minimalHud ? 'Show full HUD' : 'Minimal HUD'}
                  onClick={() => setMinimalHud((m) => !m)}
                  className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-bold">
                  {minimalHud ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>

                <button
                  type="button"
                  onClick={() => setIsGameMenuOpen(true)}
                  className="genesis-hud-menu min-w-[44px] min-h-[32px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-amber-400/50 text-amber-200 text-xs font-bold shrink-0">
                  ≡ Menu
                </button>
              </div>
            </div>

            {!minimalHud && world.mode === 'versus_bot' && world.matchPhase === 'setup' && (
              <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-indigo-950/95 border-t border-indigo-400/40 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-indigo-500 text-white font-black uppercase tracking-wider text-[10px]">
                    Preparation Phase
                  </span>
                  {!playerK ? (
                    <span className="text-white font-semibold">
                      1. Choose Humans / Elves / Dwarves / Orcs &amp; click dry land in your Blue territory half!
                    </span>
                  ) : (
                    <span className="text-emerald-200 font-semibold">
                      2. Rival ({RACE_SPECS[world.botPlannedRace].label} · {world.botAi.doctrine}): {world.botAi.readinessPhase} ({world.botAi.readinessScore}%).
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!playerK && (
                    <button type="button" onClick={() => setAtlasMode((mode) => mode === 'territory' ? 'natural' : 'territory')}
                      aria-pressed={atlasMode === 'territory'}
                      className="px-3 py-1 rounded-lg border border-sky-400/60 bg-sky-950 text-sky-100 font-bold text-xs">
                      Deployment zones
                    </button>
                  )}
                  {!playerK && (
                    <button
                      type="button"
                      onClick={handleAutoPlaceCapital}
                      className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs">
                      Auto-Place Capital
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const res = startConquestBattlePhase(worldRef.current, 'player');
                      if (res.ok) {
                        gameAudio.playLevelUpStinger();
                        setTerrainRevision((v) => v + 1);
                        setEntityRevision((v) => v + 1);
                      }
                      showToast(res.message);
                    }}
                    className="px-4 py-1 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-lg">
                    ⚔ START BATTLE
                  </button>
                </div>
              </div>
            )}

            {!minimalHud && playerK && (
              <div id="genesis-realm-orders" data-open={hudOrdersOpen}
                className="genesis-hud-orders w-full flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 bg-slate-900/90 border-t border-slate-800 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-300">Tax:</span>
                  {(['low', 'normal', 'high'] as TaxRate[]).map((tx) => (
                    <button
                      key={tx}
                      type="button"
                      onClick={() => {
                        setKingdomTaxRate(world, playerK.id, tx);
                        setEntityRevision((v) => v + 1);
                      }}
                      className={`px-2 py-0.5 rounded capitalize font-semibold ${
                        playerK.taxRate === tx ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-200'
                      }`}>
                      {tx}
                    </button>
                  ))}

                  <label className="flex items-center gap-1.5 text-slate-200 ml-1">
                    Strategy:
                    <select
                      aria-label="Civilization Strategy"
                      value={playerK.stance}
                      onChange={(e) => {
                        const cmd = e.target.value as StrategicCommand;
                        setKingdomStance(world, playerK.id, cmd);
                        setEntityRevision((v) => v + 1);
                        showToast(`${COMMAND_SPECS[cmd].label}: ${COMMAND_SPECS[cmd].effect}`);
                      }}
                      className="bg-slate-950 border border-sky-400/60 rounded px-2 py-0.5 text-white font-semibold">
                      {commandKeys.map((ck) => (
                        <option key={ck} value={ck}>
                          {COMMAND_SPECS[ck].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    title={playerK.race === 'orc' ? 'Recruit a squad for 65 gold, 18 food, and 14 water' : 'Recruit a squad for 65 gold, 12 food, and 10 water'}
                    onClick={() => {
                      const res = recruitKingdomSquad(world, playerK.id);
                      setEntityRevision((v) => v + 1);
                      if (res.ok) gameAudio.playCoinPickup();
                      showToast(res.message);
                    }}
                    className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                    + Squad{showPowerCosts ? ' (65g)' : ''}
                  </button>

                  {playerK.rallyTargetX !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        const r = removeRallyFlag(world, playerK.id);
                        setEntityRevision((v) => v + 1);
                        showToast(r.message);
                      }}
                      className="px-2 py-0.5 rounded bg-sky-900/80 hover:bg-sky-800 border border-sky-400/60 text-sky-100 font-bold">
                      ✕ Remove Rally
                    </button>
                  )}
                  {playerK.holdTargetX !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        const r = removeHoldFlag(world, playerK.id);
                        setEntityRevision((v) => v + 1);
                        showToast(r.message);
                      }}
                      className="px-2 py-0.5 rounded bg-emerald-900/80 hover:bg-emerald-800 border border-emerald-400/60 text-emerald-100 font-bold">
                      ✕ Remove Hold
                    </button>
                  )}
                  {(playerK.rallyTargetX !== null || playerK.holdTargetX !== null) && (
                    <button
                      type="button"
                      onClick={() => {
                        const order = playerK.militaryOrder;
                        if (order?.targetX != null && order.targetZ != null) {
                          focusCoordsRef.current = {x: order.targetX, z: order.targetZ, dist: 72};
                          setActiveTab('Command');
                          setActivePower(order.type === 'hold' ? 'hold_flag' : 'rally_flag');
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-slate-800 text-sky-100 font-bold">
                      Locate Flag
                    </button>
                  )}
                  {playerK.militaryOrder && playerK.militaryOrder.type !== 'none' && (
                    <button
                      type="button"
                      onClick={() => {
                        const r = clearMilitaryOrders(world, playerK.id);
                        setEntityRevision((v) => v + 1);
                        showToast(r.message);
                      }}
                      className="px-2 py-0.5 rounded bg-rose-900/80 hover:bg-rose-800 border border-rose-400/60 text-rose-100 font-bold">
                      Clear Orders
                    </button>
                  )}
                  {playerStats.cmdSummary && (playerStats.pArmy > 0 || playerStats.flag) && (
                    <span
                      title={playerStats.cmdSummary.problemNote ?? playerStats.cmdSummary.orderNote}
                      className="px-2 py-0.5 rounded bg-slate-950/90 border border-slate-700 text-slate-200 font-mono text-[10px]">
                      {playerStats.cmdSummary.orderType !== 'none' ? `[${playerStats.cmdSummary.orderType.toUpperCase()}: ${playerStats.cmdSummary.orderStatus}] ` : ''}
                      {playerStats.cmdSummary.engagingCount} Fight · {playerStats.cmdSummary.movingCount} Move · {playerStats.cmdSummary.holdingCount} Hold
                      {playerStats.cmdSummary.recoveringCount > 0 ? ` · ${playerStats.cmdSummary.recoveringCount} Rec` : ''}
                      {playerStats.cmdSummary.lowSupplyCount > 0 && <span className="text-amber-300" title="Low supplies weaken attacks. Rally near a stocked friendly settlement."> · {playerStats.cmdSummary.lowSupplyCount} low supply</span>}
                    </span>
                  )}
                  {playerStats.flag && <button type="button"
                    onClick={() => {focusCoordsRef.current = {...playerStats.flag!, dist: 95};}}
                    className="rounded border border-slate-600 px-2 py-0.5 text-sky-200 hover:bg-slate-800">
                    {playerStats.flagCity ? `Locate flag near ${playerStats.flagCity.name}` : 'Locate flag'}
                  </button>}
                  {playerStats.cmdSummary?.problemNote && (playerStats.flag || playerStats.pArmy > 0) &&
                    <span className="rounded border border-amber-500/40 bg-amber-950/50 px-2 py-0.5 text-amber-100">
                      {playerStats.cmdSummary.problemNote}
                    </span>}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {playerK.activeResearchId && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Pause Research (progress & funding preserved — resume later for free)"
                        onClick={() => {
                          const r = pauseKingdomResearch(world, playerK.id);
                          setEntityRevision((v) => v + 1);
                          showToast(r.message);
                        }}
                        className="px-2 py-0.5 rounded bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-400/60 text-emerald-200 font-semibold">
                        ⏳ {TECH_REGISTRY[playerK.activeResearchId].label} ({Math.round(playerK.researchProgress)}/{playerK.researchTarget}) · Pause
                      </button>
                      <button
                        type="button"
                        title="Cancel Active Research (refunds 50% Gold/Knowledge & 100% Rare Materials)"
                        onClick={() => {
                          const r = cancelKingdomResearch(world, playerK.id, playerK.activeResearchId!);
                          setEntityRevision((v) => v + 1);
                          showToast(r.message);
                        }}
                        className="px-1.5 py-0.5 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-500/50 text-rose-200 font-bold">
                        ✕
                      </button>
                    </div>
                  )}
                  {playerStats.pCities[0] && (
                    <button
                      type="button"
                      onClick={() => {
                        focusCoordsRef.current = {
                          x: playerStats.pCities[0].x,
                          z: playerStats.pCities[0].z,
                          dist: 95,
                        };
                      }}
                      className="px-2 py-0.5 rounded bg-blue-600/50 hover:bg-blue-600/75 border border-blue-400/60 text-white font-semibold">
                      Locate Home
                    </button>
                  )}
                  {playerStats.bCities[0] && !accessibility.fogOfWar && (
                    <button
                      type="button"
                      onClick={() => {
                        focusCoordsRef.current = {
                          x: playerStats.bCities[0].x,
                          z: playerStats.bCities[0].z,
                          dist: 95,
                        };
                      }}
                      className="px-2 py-0.5 rounded bg-rose-700/60 hover:bg-rose-600/80 border border-rose-400/60 text-white font-semibold">
                      Locate Rival
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowUpgradesBar((s) => !s)}
                    className={`px-2.5 py-0.5 rounded font-bold border ${
                      showUpgradesBar
                        ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                        : 'bg-slate-800 text-emerald-200 border-emerald-400/50'
                    }`}>
                    Tech Tree ({playerK.upgrades.length}/{techList.length})
                  </button>
                </div>
              </div>
            )}

            {!minimalHud && showUpgradesBar && playerK && (
              <div data-open={hudOrdersOpen} className="genesis-hud-orders w-full flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-slate-950/95 border-t border-emerald-500/40 text-[11px] max-h-28 overflow-y-auto genesis-scroll-thin">
                {techList.map((uid) => {
                  const def = TECH_REGISTRY[uid];
                  const owned = playerK.upgrades.includes(uid);
                  const researching = playerK.activeResearchId === uid;
                  const queued = playerK.researchQueue.includes(uid);
                  const pausedProg = playerK.pausedResearch[uid];
                  const isPausedTech = !owned && !researching && !queued && pausedProg !== undefined;
                  const eff = getTechEffectiveCosts(playerK, uid);
                  return (
                    <button
                      key={uid}
                      type="button"
                      disabled={owned}
                      title={
                        isPausedTech
                          ? `Paused (${Math.round(pausedProg)}/${eff.researchPoints} RP) — click to resume with NO extra cost!`
                          : queued
                            ? `Queued — click to remove from queue`
                            : `${def.desc} (${eff.knowledge}K, ${eff.gold}g, ${eff.researchPoints} RP)`
                      }
                      onClick={() => {
                        const res = queued
                          ? removeQueuedResearch(world, playerK.id, uid)
                          : buyKingdomUpgrade(world, playerK.id, uid);
                        setEntityRevision((v) => v + 1);
                        if (res.ok && !queued) gameAudio.playLevelUpStinger();
                        showToast(res.message);
                      }}
                      className={`px-2.5 py-1 rounded-md border font-semibold ${
                        owned
                          ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200'
                          : researching
                            ? 'bg-sky-900/80 border-sky-400 text-sky-100'
                            : isPausedTech
                              ? 'bg-amber-950/80 border-amber-400 text-amber-100'
                              : queued
                                ? 'bg-indigo-900/80 border-indigo-400 text-indigo-100'
                                : 'bg-slate-900 hover:bg-slate-800 border-amber-400/50 text-white'
                      }`}>
                      {owned
                        ? `✓ ${def.label}`
                        : researching
                          ? `⏳ ${def.label} (${Math.round(playerK.researchProgress)}/${playerK.researchTarget})`
                          : isPausedTech
                            ? `⏸ ${def.label} (${Math.round(pausedProg)}/${eff.researchPoints}) · Resume`
                            : queued
                              ? `Queued: ${def.label} (✕)`
                              : `${def.label} (${eff.knowledge}K · ${eff.gold}g)`}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TOAST NOTIFICATION */}
      {toastMsg && (
        <div role="status" className="fixed [top:calc(var(--hud-height)+12px)] left-1/2 z-30 w-max max-w-[92vw] -translate-x-1/2 pointer-events-none">
          <div className="bg-slate-950/95 border border-amber-400/75 text-white text-center text-xs font-semibold px-4 py-1.5 rounded-xl shadow-2xl break-words">
            {toastMsg}
          </div>
        </div>
      )}

      {/* ADVISOR DRAWER */}
      {gameState.status === 'PLAYING' && showAlertsDrawer && civAlerts.length > 0 && (
        <div className="fixed right-3 [top:calc(var(--hud-height)+12px)] w-80 max-h-72 overflow-y-auto genesis-scroll-thin bg-slate-950/95 border border-rose-500/60 rounded-xl p-3 text-xs z-30 shadow-2xl space-y-2">
          <div className="flex justify-between items-center border-b border-slate-800 pb-1.5">
            <span className="font-black text-rose-300">CIVILIZATION ADVISOR</span>
            <button
              type="button"
              onClick={() => setShowAlertsDrawer(false)}
              className="px-2 py-0.5 rounded bg-slate-800 text-white">
              ✕
            </button>
          </div>
          {civAlerts.map((al) => (
            <div
              key={al.id}
              className={`rounded-lg p-2 border space-y-1 ${
                al.severity === 'critical'
                  ? 'bg-rose-950/60 border-rose-500/60'
                  : 'bg-slate-900 border-amber-500/50'
              }`}>
              <div className="flex justify-between items-center font-bold text-white">
                <span>{al.title}</span>
                {al.x !== undefined && al.z !== undefined && (
                  <button
                    type="button"
                    onClick={() => {
                      focusCoordsRef.current = {x: al.x!, z: al.z!, dist: 95};
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px]">
                    Focus
                  </button>
                )}
              </div>
              <div className="text-slate-200 text-[11px]">{al.detail}</div>
              <div className="text-emerald-300 text-[10px]">Advisor: {al.suggestion}</div>
              {al.settlementId && (
                <button type="button" onClick={() => {
                  setEconomyCityId(al.settlementId);
                  setShowAlertsDrawer(false);
                  setActiveModal('economy');
                }} className="rounded border border-sky-700 bg-sky-950/70 px-2 py-1.5 font-semibold text-sky-100 hover:bg-sky-900">
                  Settlement supplies
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ENEMY INTEL DRAWER */}
      {gameState.status === 'PLAYING' && showEnemyIntelDrawer && enemyIntel && (
        <div className="fixed right-3 [top:calc(var(--hud-height)+12px)] w-80 max-h-72 overflow-y-auto genesis-scroll-thin bg-slate-950/95 border border-rose-500/60 rounded-xl p-3 text-xs z-30 shadow-2xl space-y-2">
          <div className="flex justify-between items-center border-b border-slate-800 pb-1.5">
            <span className="font-black text-rose-300">
              ENEMY INTEL {enemyIntel.fogRestricted ? '(FOG)' : ''}
            </span>
            <div className="flex gap-1">
              {enemyIntel.clusters.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const idx = intelCycleIdx % enemyIntel.clusters.length;
                    const cl = enemyIntel.clusters[idx];
                    focusCoordsRef.current = {x: cl.x, z: cl.z, dist: 75};
                    setIntelCycleIdx((i) => i + 1);
                  }}
                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px]">
                  Cycle Next
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowEnemyIntelDrawer(false)}
                className="px-2 py-0.5 rounded bg-slate-800 text-white">
                ✕
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 bg-slate-900 rounded-lg p-2 text-center text-[11px]">
            <div>
              <div className="text-slate-400">Cities</div>
              <div className="font-black text-white">{enemyIntel.cityCount ?? '?'}</div>
            </div>
            <div>
              <div className="text-slate-400">{enemyIntel.fogRestricted ? 'Spotted' : 'Military'}</div>
              <div className="font-black text-rose-300">
                {enemyIntel.fogRestricted ? enemyIntel.spottedMilitaryCount : enemyIntel.militaryCount}
              </div>
            </div>
            <div>
              <div className="text-slate-400">Civilians</div>
              <div className="font-black text-slate-200">{enemyIntel.civilianCount ?? '?'}</div>
            </div>
          </div>
          <div className="space-y-1.5">
            {enemyIntel.clusters.map((cl, idx) => (
              <div key={idx} className="flex justify-between items-center bg-slate-900 rounded-lg p-2 border border-slate-800">
                <div>
                  <div className="font-bold text-white">{cl.label} ({cl.count})</div>
                  <div className="text-[10px] text-slate-400">Coords ({Math.round(cl.x)}, {Math.round(cl.z)})</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    focusCoordsRef.current = {x: cl.x, z: cl.z, dist: 75};
                  }}
                  className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px]">
                  Locate
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AUTHORITATIVE LIVE POWER PREVIEW & RISK CARD (Thin 3px scrollbar!) */}
      {gameState.status === 'PLAYING' && !minimalHud && activePowerSpec && (
        <div className="hidden lg:block fixed right-3 bottom-24 w-80 max-h-52 overflow-y-auto genesis-scroll-thin bg-slate-950/95 border border-slate-700 rounded-xl p-3 text-[11px] z-20 pointer-events-auto space-y-1.5 shadow-2xl">
          <div className="flex justify-between items-center font-bold border-b border-slate-800 pb-1">
            <span className="text-white text-xs">{activePowerSpec.label}</span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                previewEstimate.affordable
                  ? 'bg-slate-900 border-cyan-500/40 text-cyan-200'
                  : 'bg-rose-950 border-rose-500 text-rose-100'
              }`}>
              {showPowerCosts
                ? `${previewEstimate.goldCost}g · ${previewEstimate.essenceCost}e`
                : 'Unlimited Sandbox'}
            </span>
          </div>
          <div className="text-sky-200 text-[10px] font-semibold">
            Scope: {previewEstimate.summary}
          </div>
          <div className="text-slate-100 leading-snug">
            <span className="text-emerald-300 font-bold">Effect:</span> {activePowerSpec.immediateEffect}
          </div>
          <div className="text-slate-300 leading-snug">
            <span className="text-sky-300 font-bold">Long-Term:</span> {activePowerSpec.delayedEffect}
          </div>
          {activePowerSpec.counterplay !== 'None' && (
            <div className="text-rose-200 leading-snug">
              <span className="text-rose-400 font-bold">Risk:</span> {activePowerSpec.counterplay}
            </div>
          )}
          {hoverInfo && (
            <div className="border-t border-slate-800 pt-1.5 text-[11px] text-slate-100 space-y-0.5">
              <div className="flex justify-between">
                <span>
                  {hoverInfo.biome} ({hoverInfo.elev.toFixed(1)}m)
                </span>
                <span className="text-emerald-300">
                  Fert {hoverInfo.fertilityPct}% · Moisture {hoverInfo.moisturePct}% · Ore {hoverInfo.orePct}%{hoverInfo.starIronPct > 0 ? ` · ★${hoverInfo.starIronPct}%` : ''}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-300">
                  In Brush: {hoverInfo.unitsInBrush}u / {hoverInfo.buildingsInBrush}b
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    previewEstimate.validTarget && previewEstimate.affordable
                      ? 'bg-emerald-900/80 text-emerald-200'
                      : 'bg-rose-900/90 text-rose-100'
                  }`}>
                  {previewEstimate.validTarget && previewEstimate.affordable
                    ? 'Valid & Affordable'
                    : previewEstimate.invalidReason ?? 'Invalid target'}
                </span>
              </div>
              {hoverInfo.cityLabel && <div className="text-sky-300 font-semibold">{hoverInfo.cityLabel}</div>}
            </div>
          )}
        </div>
      )}

      {/* OPTIONAL COMPACT QUICK GUIDE */}
      {gameState.status === 'PLAYING' && showQuickGuide && (
        <div className="fixed left-3 bottom-24 w-80 max-w-[calc(100vw-24px)] bg-slate-950/95 border border-amber-400/60 rounded-xl p-3 text-xs z-30 shadow-2xl space-y-1.5">
          <div className="flex justify-between items-center border-b border-slate-800 pb-1">
            <span className="font-black text-amber-300">QUICK FIELD GUIDE</span>
            <button
              type="button"
              onClick={() => setShowQuickGuide(false)}
              className="px-2 py-0.5 rounded bg-slate-800 text-white text-[10px]">
              Hide
            </button>
          </div>
          <ul className="space-y-1 text-[11px] text-slate-200 leading-snug">
            <li><strong className="text-emerald-300">1. Food &amp; Water:</strong> Farms need Farmers + Water. Idle Farms produce 0; build a Granary cistern if Water drops.</li>
            <li><strong className="text-amber-300">2. Mines &amp; Gear:</strong> Place Ore Mines near mountain/meteor veins, then build a Workshop + research Iron to forge armor.</li>
            <li><strong className="text-sky-300">3. Inspect Anything:</strong> Select <em>Inspect</em> and click any unit, farm, mine, or city to see exact output &amp; missing links.</li>
            <li><strong className="text-rose-300">4. Victory:</strong> Vanquish Rival cities &amp; armies, or win via Territory (48%), Gold (1,600), or Tech (7).</li>
          </ul>
        </div>
      )}

      {/* BUILDING OPERATIONAL INSPECTOR CARD */}
      {gameState.status === 'PLAYING' && !selectedUnit && selectedBuildingReport && (
        <div className="fixed left-3 [top:calc(var(--hud-height)+12px)] w-72 bg-slate-950/95 border border-amber-400/60 rounded-xl p-3 text-xs z-20 shadow-2xl space-y-1.5">
          <div className="flex justify-between items-start">
            <div>
              <div className="font-black text-sm text-white">
                {selectedBuildingReport.label}{' '}
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded ml-1 ${
                    selectedBuildingReport.status === 'Operational'
                      ? 'bg-emerald-900 text-emerald-200'
                      : selectedBuildingReport.status === 'Reduced'
                        ? 'bg-amber-900 text-amber-200'
                        : 'bg-rose-900 text-rose-200'
                  }`}>
                  {selectedBuildingReport.status}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">{selectedBuildingReport.cityName}</div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedBuildingId(null)}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white">
              ✕
            </button>
          </div>
          <div className="text-[11px] text-slate-200">{selectedBuildingReport.purpose}</div>
          <div className="bg-slate-900 rounded-lg p-2 space-y-0.5 text-[11px]">
            <div className="text-emerald-300 font-semibold">{selectedBuildingReport.outputSummary}</div>
            <div className="text-sky-300">{selectedBuildingReport.workersSummary}</div>
            <div className="text-slate-300">AI: {selectedBuildingReport.aiActivity}</div>
          </div>
          {selectedBuildingReport.missingRequirements.length > 0 && (
            <div className="bg-rose-950/60 border border-rose-500/40 rounded-lg p-2 text-[11px] text-rose-200 space-y-0.5">
              <div className="font-bold">Missing / Bottleneck:</div>
              {selectedBuildingReport.missingRequirements.map((m, idx) => (
                <div key={idx}>• {m}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* UNIT INSPECTOR CARD */}
      {gameState.status === 'PLAYING' && selectedUnit && (
        <div className="fixed left-3 [top:calc(var(--hud-height)+12px)] w-72 bg-slate-950/95 border border-sky-400/60 rounded-xl p-3 text-xs z-20 shadow-2xl space-y-2">
          <div className="flex justify-between items-start">
            <div>
              <div className="font-black text-sm text-white flex items-center gap-1.5">
                {selectedUnit.name}
                {selectedUnit.favorite && <span className="text-amber-300">★</span>}
              </div>
              <div className="text-[11px] text-slate-300 capitalize">
                {selectedUnit.kind} · {selectedUnit.role} · Lvl {selectedUnit.level} · Age{' '}
                {selectedUnit.maxAge > 10000 ? 'Immortal' : `${selectedUnit.age}/${selectedUnit.maxAge}`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedUnitId(null);
                setFollowUnitId(null);
              }}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white">
              ✕
            </button>
          </div>

          {selectedUnit.kingdomId && world.kingdoms[selectedUnit.kingdomId] && (
            <div className="text-[11px] text-sky-300 font-semibold">
              Faction: {world.kingdoms[selectedUnit.kingdomId].name} · Supply {Math.round(selectedUnit.supply)}%
            </div>
          )}

          <div className="rounded bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200">
            {selectedUnit.retreating ? 'Retreating to recover'
              : selectedUnit.behaviorState === 'evacuating' ? 'Evacuating from danger'
              : selectedUnit.behaviorState === 'blocked' ? 'Route blocked'
              : selectedUnit.targetUnitId ? 'Engaging an opponent'
              : selectedUnit.orderReached ? 'Holding the assigned position'
              : workplace && selectedUnit.role === 'builder' && workplace.hp < workplace.maxHp
                ? `${Math.hypot(selectedUnit.x-selectedUnit.targetX,selectedUnit.z-selectedUnit.targetZ)<1.35?'Repairing':'Going to repair'} ${BUILDING_SPECS[workplace.kind].label} · ${Math.ceil(workplace.hp/workplace.maxHp*100)}%`
              : workplace ? `${selectedUnit.state === 'walk' || selectedUnit.state === 'run' ? 'Heading to' : 'Assigned to'} ${BUILDING_SPECS[workplace.kind].label}`
              : selectedUnit.state === 'walk' || selectedUnit.state === 'run' ? 'Moving to destination'
              : 'Waiting or working nearby'}
          </div>

          <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
            <div
              className="bg-emerald-400 h-full"
              style={{width: `${Math.max(0, Math.min(100, (selectedUnit.hp / selectedUnit.maxHp) * 100))}%`}}
            />
          </div>
          <div className="flex justify-between text-[11px] text-slate-200">
            <span>HP {Math.round(selectedUnit.hp)}/{selectedUnit.maxHp}</span>
            <span>DMG {selectedUnit.damage}</span>
            <span>ARM {selectedUnit.armor}</span>
            <span>Gear T{selectedUnit.gearTier}</span>
          </div>

          <div className="grid grid-cols-4 gap-1 pt-1">
            <button
              type="button"
              onClick={() => {
                setFollowUnitId((prev) => (prev === selectedUnit.id ? null : selectedUnit.id));
              }}
              className={`py-1 rounded font-semibold text-[11px] ${
                followUnitId === selectedUnit.id
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-800 hover:bg-slate-700 text-sky-200'
              }`}>
              {followUnitId === selectedUnit.id ? 'Unfollow' : 'Follow'}
            </button>
            <button
              type="button"
              onClick={() => {
                selectedUnit.favorite = !selectedUnit.favorite;
                setEntityRevision((v) => v + 1);
              }}
              className="py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-200 font-semibold text-[11px]">
              {selectedUnit.favorite ? 'Unstar' : 'Star'}
            </button>
            <button
              type="button"
              onClick={() => {
                const res = applyWorldBoxPower(worldRef.current, 'blessing', selectedUnit.x, selectedUnit.z, brushOpts);
                setEntityRevision((v) => v + 1);
                playSoundCue(res.soundCue);
                showToast(res.toast ?? `Attempted Blessing on ${selectedUnit.name}`);
              }}
              className="py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px]">
              Bless
            </button>
            <button
              type="button"
              onClick={() => setActiveModal('codex')}
              className="py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-200 font-semibold text-[11px]">
              Codex
            </button>
          </div>
        </div>
      )}

      {/* FLOATING BOTTOM POWER & CONTEXTUAL BRUSH DOCK (Thin 3px scroll!) */}
      {gameState.status === 'PLAYING' && !minimalHud && (
        <div className="fixed bottom-0 inset-x-0 z-20 pointer-events-none">
          <div className="pointer-events-auto w-full bg-slate-950/95 backdrop-blur-md border-t border-slate-700/80 px-3 py-1.5 space-y-1 shadow-2xl">
            <div className="flex items-center justify-between gap-2 overflow-x-auto touch-auto whitespace-nowrap genesis-scroll-thin pb-0.5">
              <div className="flex items-center gap-1">
                {(Object.keys(POWER_TABS) as PowerTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab);
                      setPowerSearch('');
                      setActivePower(POWER_TABS[tab][0].id);
                      gameAudio.playCrispClick();
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                      activeTab === tab && !powerSearch
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}>
                    {tab === 'GodPowers' ? 'Powers' : tab}
                  </button>
                ))}
                <input
                  type="text"
                  value={powerSearch}
                  onChange={(e) => setPowerSearch(e.target.value)}
                  placeholder="Search tools..."
                  className="ml-1 w-28 sm:w-36 px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-400"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0 text-xs">
                {showQtyCtrl && (
                  <div className="flex items-center bg-slate-900 rounded-md border border-slate-800 p-0.5">
                    <span className="text-[10px] text-slate-300 px-1">Qty:</span>
                    {QUANTITY_OPTIONS.map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setBrushQuantity(cnt)}
                        className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                          brushQuantity === cnt
                            ? 'bg-emerald-400 text-slate-950'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}>
                        {cnt}x
                      </button>
                    ))}
                  </div>
                )}

                {showDensityCtrl && (
                  <div className="flex items-center bg-slate-900 rounded-md border border-slate-800 p-0.5">
                    <span className="text-[10px] text-slate-300 px-1">Density:</span>
                    {DENSITY_OPTIONS.map((dOpt) => (
                      <button
                        key={dOpt.val}
                        type="button"
                        onClick={() => setBrushDensity(dOpt.val)}
                        className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                          brushDensity === dOpt.val
                            ? 'bg-emerald-400 text-slate-950'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}>
                        {dOpt.label}
                      </button>
                    ))}
                  </div>
                )}

                {showStrengthCtrl && (
                  <div className="flex items-center bg-slate-900 rounded-md border border-slate-800 p-0.5">
                    <span className="text-[10px] text-slate-300 px-1">Str:</span>
                    {STRENGTH_OPTIONS.map((sOpt) => (
                      <button
                        key={sOpt.val}
                        type="button"
                        onClick={() => setBrushStrength(sOpt.val)}
                        className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                          brushStrength === sOpt.val
                            ? 'bg-sky-400 text-slate-950'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}>
                        {sOpt.label}
                      </button>
                    ))}
                  </div>
                )}

                {showSizeCtrl && (
                  <div className="flex items-center gap-1">
                    <span className="text-slate-300">Size:</span>
                    {BRUSH_SIZE_KEYS.map((sk) => (
                      <button
                        key={sk}
                        type="button"
                        onClick={() => setBrushSizeKey(sk)}
                        className={`px-2 py-0.5 rounded text-xs font-bold ${
                          brushSizeKey === sk ? 'bg-amber-400 text-slate-950' : 'bg-slate-900 text-slate-200'
                        }`}>
                        {sk}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center bg-slate-900 rounded-md border border-slate-800 p-0.5">
                  <button
                    type="button"
                    onClick={() => setTouchMode('pan')}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                      touchMode === 'pan' ? 'bg-sky-500 text-slate-950' : 'text-slate-200'
                    }`}>
                    Pan
                  </button>
                  <button
                    type="button"
                    onClick={() => setTouchMode('paint')}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                      touchMode === 'paint' ? 'bg-emerald-500 text-slate-950' : 'text-slate-200'
                    }`}>
                    Brush
                  </button>
                </div>

                <div className="flex items-center bg-slate-900 rounded-md border border-slate-800 p-0.5">
                  <button
                    type="button"
                    aria-label="Zoom In"
                    onClick={() => {
                      zoomDeltaRef.current = -0.22;
                    }}
                    className="px-2 py-0.5 rounded text-[11px] font-bold text-white hover:bg-slate-800">
                    +
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom Out"
                    onClick={() => {
                      zoomDeltaRef.current = 0.25;
                    }}
                    className="px-2 py-0.5 rounded text-[11px] font-bold text-white hover:bg-slate-800">
                    -
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 overflow-x-auto touch-auto whitespace-nowrap genesis-scroll-thin pb-0.5">
              <div className="flex items-center gap-1.5">
                {visiblePowers.map((p) => {
                  const costTxt = showPowerCosts ? (visiblePowerCostText[p.id] ?? '') : '';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      title={p.desc}
                      onClick={() => {
                        setActivePower(p.id);
                        gameAudio.playCrispClick();
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
                        activePower === p.id
                          ? 'bg-emerald-600/40 border-emerald-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800'
                      }`}>
                      {p.label}
                      {costTxt}
                    </button>
                  );
                })}
                {visiblePowers.length === 0 && (
                  <span className="text-xs text-slate-300">No matching tools found.</span>
                )}
              </div>
              <div className="text-[11px] text-slate-200 shrink-0 hidden md:block">
                <span className="text-emerald-300 font-bold">{activePowerSpec.label}:</span> {activePowerSpec.desc}
              </div>
            </div>
          </div>
        </div>
      )}

      {gameState.status === 'PLAYING' && accessibility.showControlHints && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 pointer-events-none z-20">
          <div className="bg-slate-950/95 border border-slate-700 text-white text-xs px-3.5 py-1 rounded-full shadow-lg">
            {isMobile
              ? 'Drag to pan · Tap to apply · Switch Pan / Brush · Pinch to zoom'
              : 'Drag to pan · Click to apply · Right-drag rotates · Wheel zooms · WASD pans'}
          </div>
        </div>
      )}

      {/* START MENU OVERLAY */}
      {gameState.status === 'START' && !autoStartPending && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center md:justify-start p-4 md:pl-10">
          <div className="absolute right-3 top-3 flex gap-2 pointer-events-auto">{windowControls}</div>
          <div className="pointer-events-auto bg-slate-950/88 p-5 [@media(max-height:450px)]:p-3 rounded-2xl shadow-2xl flex flex-col items-center w-full max-w-sm max-h-[calc(100dvh-16px)] overflow-y-auto genesis-scroll border border-amber-500/50 gap-2 [@media(max-height:450px)]:gap-1.5">
            <div className="text-[10px] uppercase tracking-[0.28em] text-amber-300 font-bold [@media(max-height:450px)]:hidden">
              3D Grand Strategy &amp; Living Simulation
            </div>
            <h1 className="text-3xl sm:text-4xl [@media(max-height:450px)]:text-2xl leading-tight font-black text-white text-center tracking-wide">
              GENESIS
            </h1>
            <p className="text-[11px] text-amber-300 tracking-widest uppercase text-center font-semibold [@media(max-height:450px)]:hidden">
              THE ENGINE OF CREATION
            </p>
            <p className="text-slate-200 text-xs text-center leading-relaxed line-clamp-2">
              Guide autonomous predictive civilizations, run What-If timeline experiments, or battle a Rival God across massive 3D worlds!
            </p>

            <div className="w-full space-y-2">
              <button type="button" onClick={() => setActiveModal('campaign')}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-amber-400 px-5 py-2.5 text-base font-bold text-slate-950 hover:bg-amber-300">
                <BookOpen size={17} /> Play Story Campaign
              </button>
              <button
                type="button"
                onClick={() => {
                  const seed = Math.floor(10000 + Math.random() * 89999);
                  worldRef.current = generateWorldBoxWorld('Continents', seed, 0, 1.0, 3, {
                    mode: 'sandbox',
                  });
                  initGame();
                }}
                autoFocus
                data-testid="start-button"
                className="w-full min-h-10 bg-slate-900 border border-slate-600 text-slate-100 px-5 py-2 rounded-xl font-semibold text-sm hover:bg-slate-800 transition-colors flex items-center justify-center gap-2">
                <Play size={18} />
                ENTER SIMULATION
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setActiveModal('conquestLobby')}
                  className="min-h-[48px] bg-rose-600 hover:bg-rose-500 text-white px-3 py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5">
                  <Zap size={15} /> Conquest vs Rival God
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('generator')}
                  className="min-h-[48px] bg-sky-700 hover:bg-sky-600 text-white px-3 py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5">
                  <Trophy size={15} /> Custom World
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={loadingCheckpoint}
                  onClick={async () => {
                    setLoadingCheckpoint(true);
                    const loaded = await loadLatestWorldBoxSnapshot().catch(() => null);
                    setLoadingCheckpoint(false);
                    if (loaded) {
                      startRun(1, loaded.score, loaded);
                      showToast(`Loaded "${loaded.name}"`);
                    } else {
                      showToast('No saved world found yet.');
                    }
                  }}
                  className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1">
                  <RotateCw size={14} /> {loadingCheckpoint ? 'Loading…' : 'Load'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHowToPlaySource('main');
                    setIsHowToPlayOpen(true);
                  }}
                  className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1">
                  <Info size={14} /> Controls
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('settings')}
                  className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1">
                  <Settings size={14} /> Settings
                </button>
              </div>
            </div>
          </div>
          <div className="hidden md:flex fixed right-6 bottom-6 bg-slate-950/88 border border-slate-700 rounded-xl px-3.5 py-2 text-[11px] text-white items-center gap-3 pointer-events-none">
            <span className="text-sky-300 font-bold">■ Royal Vanguard</span>
            <span className="text-amber-300 font-black">⚔ BRIDGE SIEGE</span>
            <span className="text-rose-400 font-bold">■ Crimson Horde</span>
          </div>
        </div>
      )}

      {/* GAME MENU OVERLAY */}
      {gameState.status === 'PLAYING' && isGameMenuOpen && !exitAction && (
        <MenuOverlay tone="neutral" zIndex={1000}>
          <div className="w-full max-w-sm max-h-[calc(100dvh-16px)] overflow-y-auto genesis-scroll bg-slate-950 border-2 border-amber-500/45 rounded-2xl p-5 [@media(max-height:450px)]:p-3 shadow-2xl flex flex-col items-center gap-2.5 [@media(max-height:450px)]:gap-1.5">
            <h2 className="text-2xl [@media(max-height:450px)]:text-xl font-black text-amber-300 tracking-wide">GAME MENU</h2>
            <p className="text-xs text-slate-300 [@media(max-height:450px)]:hidden">
              {world.name} · Year {world.year} ({world.season})
            </p>

            <button
              type="button"
              autoFocus
              onClick={() => setIsGameMenuOpen(false)}
              className="w-full min-h-[48px] bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-full font-bold text-base flex items-center justify-center gap-2">
              <Play size={18} /> Resume
            </button>

            <div className="w-full grid grid-cols-2 gap-2 [@media(max-height:450px)]:gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setIsSfxMuted(!isSfxMuted);
                  savePlayerSettings({sfxMuted: !isSfxMuted});
                }}
                className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                {isSfxMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                SFX: {isSfxMuted ? 'Off' : 'On'}
              </button>
              <button
                type="button"
                onClick={() => {
                  saveSession(worldRef.current, `Year ${worldRef.current.year}`).then((res) => {
                    showToast(res.message);
                  });
                  setIsGameMenuOpen(false);
                }}
                className="min-h-[48px] bg-sky-700 hover:bg-sky-600 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                Quick Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsGameMenuOpen(false);
                  setActiveModal('timelines');
                }}
                className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                <GitBranch size={14} /> Checkpoints
              </button>
              <button
                type="button"
                onClick={() => {
                  setHowToPlaySource('game');
                  setIsGameMenuOpen(false);
                  setIsHowToPlayOpen(true);
                }}
                className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-emerald-500/40 text-emerald-200 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                <Info size={15} /> How to Play
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsGameMenuOpen(false);
                  setActiveModal('settings');
                }}
                className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                <Settings size={15} /> Settings
              </button>
              <button
                type="button"
                onClick={() => { setExitError(undefined); setExitAction('restart'); }}
                className="min-h-[48px] bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                <RotateCw size={15} /> Restart
              </button>
              <button
                type="button"
                onClick={() => { setExitError(undefined); setExitAction('title'); }}
                className="min-h-[48px] bg-rose-950/80 hover:bg-rose-900 border border-rose-700/60 text-rose-100 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5">
                <Home size={15} /> Main menu
              </button>
            </div>
            {fullscreenControl('w-full min-h-10')}
          </div>
        </MenuOverlay>
      )}

      {exitAction && (
        <MenuOverlay tone="neutral" zIndex={1000}>
          <div className="w-full max-w-sm rounded-2xl border border-amber-500/45 bg-slate-950 p-5 shadow-2xl">
            <h2 id="leave-world-title" className="text-xl font-black text-amber-300">
              {exitAction === 'restart' ? 'Restart this world?' : exitAction === 'unity' ? 'Return to Unity?' : 'Return to the main menu?'}
            </h2>
            <p className="my-3 text-sm text-slate-300">Save a checkpoint to keep your current progress.</p>
            {exitError && <p role="alert" className="mb-3 text-sm text-rose-300">{exitError}</p>}
            <div className="grid gap-2">
              <button type="button" disabled={savingExit} onClick={() => void leaveSession(true)}
                className="min-h-11 rounded-lg bg-amber-400 font-bold text-slate-950 disabled:opacity-60">
                {savingExit ? 'Saving…' : exitAction === 'restart' ? 'Save and restart' : 'Save and return'}
              </button>
              <button type="button" disabled={savingExit} onClick={() => void leaveSession(false)}
                className="min-h-11 rounded-lg border border-rose-800 bg-rose-950 font-semibold text-rose-100 disabled:opacity-60">
                {exitAction === 'restart' ? 'Restart without saving' : 'Return without saving'}
              </button>
              <button autoFocus type="button" disabled={savingExit} onClick={() => setExitAction(null)}
                className="min-h-11 rounded-lg bg-slate-800 font-semibold text-white disabled:opacity-60">
                Cancel
              </button>
            </div>
          </div>
        </MenuOverlay>
      )}

      {/* HOW TO PLAY OVERLAY */}
      {isHowToPlayOpen && (
        <div
          className="fixed inset-0 overflow-y-auto touch-auto p-4 flex items-center justify-center genesis-scroll"
          style={{backgroundColor: 'rgba(0, 0, 0, 0.9)', zIndex: 1001}}>
          <div className="m-auto w-full max-w-lg max-h-[calc(100dvh-16px)] overflow-y-auto bg-slate-950 border-2 border-sky-500/45 rounded-2xl p-6 shadow-2xl space-y-3 text-xs text-slate-100">
            <h2 className="text-xl font-black text-sky-300">HOW TO PLAY GENESIS 3D</h2>
            <ul className="space-y-2 leading-relaxed">
              <li>
                <strong className="text-amber-300">Intelligent Living Simulation:</strong> Every civilization has its own predictive AI brain that forecasts food/water/gold runways, diagnoses root causes, founds agricultural colonies when soil is poor, trades, researches, and adapts. Inspect any mind in <em>Civs &amp; AI</em>!
              </li>
              <li>
                <strong className="text-amber-300">What If? Experimentation:</strong> Click <em>What If?</em> anytime to simulate interventions on an isolated clone of your current world and compare future outcomes before committing.
              </li>
              <li>
                <strong className="text-amber-300">Distinct World vs Nature Tools &amp; Clear Controls:</strong> <em>Plant Tree</em> places exact Quantity; <em>Create Forest</em> generates full woodlands scaled by Size &amp; Density; World tools sculpt elevation, flatten land, and carve rivers.
              </li>
              <li>
                <strong className="text-amber-300">Controls:</strong> Drag to pan · Click to apply · Right-drag or Q/E rotates · Wheel/Pinch zooms · <kbd className="px-1 bg-slate-800 rounded">1-6</kbd> &amp; <kbd className="px-1 bg-slate-800 rounded">Space</kbd> control speed.
              </li>
            </ul>
            <button
              type="button"
              autoFocus
              onClick={() => {
                setIsHowToPlayOpen(false);
                if (howToPlaySource === 'game') setIsGameMenuOpen(true);
              }}
              className="w-full min-h-[48px] bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-full font-bold text-sm">
              Close
            </button>
          </div>
        </div>
      )}

      {gameState.status === 'PAUSED' && !isGameMenuOpen && (
        <Overlay
          title="PAUSED"
          description="Press Esc again to resume"
          actionLabel="RESUME"
          onAction={() => setGameState((prev) => ({...prev, status: 'PLAYING'}))}
          icon={<Play size={24} />}
          tone="neutral"
        />
      )}

      {gameState.status === 'GAME_OVER' && !world.campaign && (
        <Overlay
          title={world.matchOutcome === 'draw' ? 'MATCH DRAWN' : 'DOMINION FALLEN'}
          description={world.outcomeReason ?? `The Rival God overwhelmed your cities. Final Score: ${gameState.score}`}
          actionLabel="REMATCH"
          onAction={resetGame}
          icon={<RotateCw size={24} />}
          tone={world.matchOutcome === 'draw' ? 'neutral' : 'danger'}>
          <button
            type="button"
            onClick={() => {
              worldRef.current.mode = 'sandbox';
              worldRef.current.playerKingdomId = null;
              worldRef.current.botKingdomId = null;
              worldRef.current.matchPhase = 'active';
              worldRef.current.matchOutcome = 'ongoing';
              setGameState((prev) => ({...prev, status: 'PLAYING'}));
            }}
            className="mt-3 min-h-[48px] px-6 py-2 rounded-full bg-slate-900 border border-white/30 text-white text-sm font-bold hover:bg-slate-800">
            CONTINUE IN SANDBOX
          </button>
        </Overlay>
      )}

      {gameState.status === 'VICTORY' && !world.campaign && (
        <Overlay
          title="VICTORY! RIVAL VANQUISHED"
          description={world.outcomeReason ?? `Your Dominion triumphed over the Rival God! Score: ${gameState.score}`}
          actionLabel="CONTINUE SANDBOX"
          onAction={() => {
            worldRef.current.mode = 'sandbox';
            worldRef.current.playerKingdomId = null;
            worldRef.current.botKingdomId = null;
            worldRef.current.matchPhase = 'active';
            worldRef.current.matchOutcome = 'ongoing';
            setGameState((prev) => ({...prev, status: 'PLAYING'}));
          }}
          icon={<Play size={24} />}
          tone="victory">
          <button
            type="button"
            onClick={resetGame}
            className="mt-3 min-h-[48px] px-6 py-2 rounded-full bg-slate-900 border border-white/30 text-white text-sm font-bold hover:bg-slate-800">
            NEW CONQUEST MATCH
          </button>
        </Overlay>
      )}

      {campaignFinished && world.campaign && (
        <MenuOverlay tone={world.matchOutcome === 'victory' ? 'victory' : 'danger'} zIndex={1000}>
          <CampaignResult key={world.campaign.chapter} world={world} busy={campaignBusy} error={campaignError}
            onNext={advanceCampaign} onRetry={() => retryCampaign(world)} onMenu={() => {
              setActiveModal(null);
              setGameKey((key) => key + 1);
              setGameState((state) => ({...state, status: 'START'}));
            }} />
        </MenuOverlay>
      )}

      {activeModal === 'campaign' && (
        <CampaignBriefing checkpoint={campaignCheckpoint} active={gameState.status === 'PLAYING' && world.campaign ? world : null}
          loading={campaignLoading} busy={campaignBusy} error={campaignError} onClose={() => setActiveModal(null)}
          onResume={() => {setSimSpeed((speed) => speed || 1); setActiveModal(null);}}
          onBegin={(difficulty) => void launchCampaign(createCampaignWorld('first-harvest', [], [], difficulty))} onContinue={continueCampaign}
          onFocus={showCampaignObjective} onTreasury={() => {
            setEconomyCityId(world.campaign?.chapter === 'river-breaks' ? world.campaign.rivalId : undefined);
            setActiveModal('economy');
          }}
          onOrder={orderCampaignArmy} onRecruit={recruitCampaignSquad} onBombard={bombardCampaignTower} onRepair={rebuildCampaignCauseway}
          onChapterAction={handleChapterAction} />
      )}

      {activeModal === 'conquestLobby' && (
        <ConquestLobby
          onClose={() => setActiveModal(null)}
          onManual={(draft) => {
            const seed = Math.floor(10000 + Math.random() * 89999);
            setActivePower(({human: 'spawn_human', elf: 'spawn_elf', dwarf: 'spawn_dwarf', orc: 'spawn_orc'} as const)[draft.race]);
            startRun(1, 0, generateWorldBoxWorld(draft.terrain, seed, 0, 1, 0, {
              mode: 'versus_bot', playerRace: draft.race, botDifficulty: draft.difficulty, victoryCondition: draft.victory,
            }));
          }}
          onStart={(draft) => {
            const seed = Math.floor(10000 + Math.random() * 89999);
            const fresh = createDraftConquest(draft, seed);
            if (fresh) {
              startRun(1, 0, fresh);
              if (fresh.playerKingdomId) {
                const home = fresh.cities[fresh.kingdoms[fresh.playerKingdomId].capitalCityId!];
                if (home) focusCoordsRef.current = {x: home.x, z: home.z, dist: 95};
              }
            } else {
              setActiveModal('generator');
              showToast('This seed could not place both capitals. Choose another world.');
            }
          }}
        />
      )}

      {activeModal === 'generator' && (
        <WorldGeneratorModal
          initialTemplate={world.template}
          initialSeed={world.seed}
          initialMode={world.mode}
          onGenerate={(tpl, seed, oceanOff, mtnMult, kings, opts) => {
            const fresh = generateWorldBoxWorld(tpl, seed, oceanOff, mtnMult, kings, opts);
            startRun(1, 0, fresh);
            showToast(
              opts.mode === 'versus_bot'
                ? `Created Conquest (${tpl}, ${fresh.worldSize}m): Rival chose ${RACE_SPECS[fresh.botPlannedRace].label}!`
                : `Created Simulation: ${tpl} (${fresh.worldSize}m, Seed ${seed})`,
            );
          }}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'map' && (
        <WorldMap
          world={world}
          revision={terrainRevision + heightRevision + entityRevision}
          accessibility={accessibility}
          onClose={() => setActiveModal(null)}
          onFocus={(point) => {
            setFollowUnitId(null);
            focusCoordsRef.current = {...point, dist: 95};
            setActiveModal(null);
          }}
          onForecast={(point) => { setForecastPoint(point); setActiveModal('whatif'); }}
          onLandmarksChange={(landmarks) => {
            worldRef.current.mapLandmarks = landmarks;
          }}
        />
      )}

      {activeModal === 'whatif' && (
        <WhatIfModal
          world={world}
          focusCoords={forecastPoint ?? {x: hoverInfo?.wx ?? 0, z: hoverInfo?.wz ?? 0}}
          fromAtlas={forecastPoint !== null}
          onApplyForReal={(intervention: WhatIfIntervention, x: number, z: number, targetKingdomId) => {
            const liveWorld = worldRef.current;
            const chosenKId = liveWorld.mode === 'versus_bot'
              ? liveWorld.playerKingdomId
              : targetKingdomId ?? liveWorld.playerKingdomId ?? Object.keys(liveWorld.kingdoms)[0];
            const xlR = getWorldBrushRadius(worldRef.current, 'XL');
            const lR = getWorldBrushRadius(worldRef.current, 'L');
            const mR = getWorldBrushRadius(worldRef.current, 'M');
            let msg = `Applied "${intervention}"!`;
            if (intervention === 'create_forest') {
              msg = applyWorldBoxPower(worldRef.current, 'forest_soil', x, z, {sizeKey: 'XL', radius: xlR, strength: 1, quantity: 1, density: 'dense'}).toast ?? msg;
            } else if (intervention === 'raise_mountain') {
              msg = applyWorldBoxPower(worldRef.current, 'mountain', x, z, {sizeKey: 'XL', radius: xlR, strength: 1.5, quantity: 1, density: 'moderate'}).toast ?? msg;
            } else if (intervention === 'carve_river') {
              msg = applyWorldBoxPower(worldRef.current, 'shallow_water', x, z, {sizeKey: 'L', radius: lR, strength: 1.5, quantity: 1, density: 'moderate'}).toast ?? msg;
            } else if (intervention === 'boost_fertility') {
              msg = applyWorldBoxPower(worldRef.current, 'plains', x, z, {sizeKey: 'XL', radius: xlR, strength: 2.0, quantity: 1, density: 'moderate'}).toast ?? msg;
            } else if (intervention === 'drop_meteor') {
              msg = applyWorldBoxPower(worldRef.current, 'meteor', x, z, {sizeKey: 'M', radius: mR, strength: 1, quantity: 1, density: 'moderate'}).toast ?? msg;
            } else if (intervention === 'grant_agronomy') {
              if (chosenKId) msg = buyKingdomUpgrade(worldRef.current, chosenKId, 'agronomy').message;
            } else if (intervention === 'introduce_wolves') {
              msg = applyWorldBoxPower(worldRef.current, 'spawn_wolf', x, z, {sizeKey: 'M', radius: mR, strength: 1, quantity: 5, density: 'moderate'}).toast ?? msg;
            }
            setHeightRevision((v) => v + 1);
            setFloraRevision((v) => v + 1);
            setTerrainRevision((v) => v + 1);
            setEntityRevision((v) => v + 1);
            showToast(msg);
          }}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'economy' && playerK && (
        <EconomyLedger world={world} kingdom={playerK} cities={playerStats.pCities} initialCityId={economyCityId}
          onSupplyAction={(cityId, action) => {
            const res = runSettlementSupplyAction(worldRef.current, cityId, action);
            if (res.entitiesChanged) setEntityRevision((rev) => rev + 1);
            if (res.terrainDirty) setTerrainRevision((rev) => rev + 1);
            if (res.floraDirty) setFloraRevision((rev) => rev + 1);
            if (res.soundCue) playSoundCue(res.soundCue);
            return res.toast;
          }}
          onRouteChanged={() => setEntityRevision((revision) => revision + 1)}
          onClose={() => setActiveModal(null)}
          onMarket={() => setActiveModal('market')}
          onFocusCity={(city) => {
            setFollowUnitId(null);
            focusCoordsRef.current = {x: city.x, z: city.z, dist: 85};
            setActiveModal(null);
          }}
        />
      )}

      {(activeModal === 'kingdoms' || activeModal === 'market') && (
        <KingdomsAndHistoryModal
          initialTab={activeModal === 'market' ? 'market' : 'kingdoms'}
          world={world}
          fogRestricted={accessibility.fogOfWar}
          onFocusCity={(cityId) => {
            const c = world.cities[cityId];
            if (c) {
              focusCoordsRef.current = {x: c.x, z: c.z, dist: 85};
              setActiveModal(null);
            }
          }}
          onSetDiplomacy={(kA, kB, rel) => {
            const msg = setKingdomDiplomacy(world, kA, kB, rel);
            setEntityRevision((v) => v + 1);
            if (msg) showToast(msg);
          }}
          onRecruitSquad={(kId) => {
            const res = recruitKingdomSquad(world, kId);
            setEntityRevision((v) => v + 1);
            if (res.ok) gameAudio.playCoinPickup();
            showToast(res.message);
          }}
          onTrade={(kId, cityId, resType, action, amount) => {
            const res = tradeCityResource(world, kId, cityId, resType, action, amount);
            setEntityRevision((v) => v + 1);
            if (res.ok) gameAudio.playCoinPickup();
            showToast(res.message);
            if (world.campaign && world.matchOutcome !== 'ongoing') {
              setActiveModal(null);
              syncMatchOutcomeState();
            }
          }}
          onSpecializationChanged={(msg) => {
            setEntityRevision((v) => v + 1);
            showToast(msg);
          }}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'codex' && (
        <GenesisCodexModal world={world} onClose={() => setActiveModal(null)} />
      )}

      {activeModal === 'timelines' && (
        <TimelineBranchesModal
          world={world}
          onSaveBranch={async (label) => {
            const result = await saveWorldBoxSnapshotAsync(worldRef.current, label);
            showToast(result.message);
            return result;
          }}
          onLoadWorld={(loaded, label) => {
            startRun(1, loaded.score, loaded);
            showToast(`Loaded "${loaded.name} — ${label}"`);
          }}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'settings' && (
        <WorldBoxSettingsModal
          audioControls={
            <fieldset className="grid gap-2 rounded-lg border border-slate-700 px-3 pb-3">
              <legend className="px-1 text-sm font-bold text-amber-200">Audio</legend>
              <p className="text-slate-400">Master volume shortcuts <kbd>Alt + −</kbd> and <kbd>Alt + =</kbd></p>
              {(Object.entries({master: 'Master volume', ...AUDIO_CHANNELS}) as [VolumeControl, string][]).map(([channel, label]) => (
                <label key={channel} className="grid grid-cols-[minmax(0,1fr)_minmax(90px,1fr)_3ch] items-center gap-2 text-slate-200">
                  <span>{label}</span>
                  <input type="range" min={0} max={100} step={1} aria-label={label} value={audioMix[channel]}
                    className="w-full accent-amber-400" onChange={(event) => updateVolume(channel, Number(event.target.value))} />
                  <span className="text-right tabular-nums">{audioMix[channel]}</span>
                </label>
              ))}
            </fieldset>
          }
          graphics={graphics}
          onChangeGraphics={(settings) => {
            setAdaptiveSteps(0);
            setGraphics(settings);
            savePlayerSettings({graphics: settings});
          }}
          accessibility={accessibility}
          onChangeAccessibility={setAccessibility}
          world={world}
          onUpdateSandboxRules={(r) => {
            worldRef.current.sandboxRules = r;
            setEntityRevision((v) => v + 1);
          }}
          onClose={() => setActiveModal(null)}
        />
      )}
    </div>
  );
}
