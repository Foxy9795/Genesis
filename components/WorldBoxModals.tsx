import {Activity, BookOpen, Brain, Coins, FlaskConical, GitBranch, Play, RotateCw, Settings, Trophy} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {
  BUILDING_SPECS,
  COMMAND_SPECS,
  CREATURE_SPECS,
  DIVINE_SPECIALIZATIONS,
  POWER_SPECS,
  RACE_SPECS,
  TECH_REGISTRY,
  TRAIT_SPECS,
} from '../sim/definitions';
import {runGenesisDiagnostics} from '../sim/diagnostics';
import {runWhatIfComparisonAsync, WHAT_IF_INTERVENTIONS} from '../sim/forecast';
import {
  hydrateSavedWorld,
  loadSavedBranchSlotsAsync,
  serializeWorldState,
} from '../sim/storage';
import {DEFAULT_WORLD_GEN_CONFIG, WORLD_SIZE_PRESETS} from '../sim/worldBoxGen';
import {
  quoteMarketTrade,
  getCityFoodCapacity,
  loadSavedBranchSlots,
  setKingdomSpecialization,
} from '../sim/worldBoxSim';
import type {
  AccessibilitySettings,
  BotDifficulty,
  City,
  DivineSpecialization,
  GameMode,
  GraphicsPreset,
  GraphicsSettings,
  RaceType,
  SandboxRules,
  SavedBranchSlot,
  TradableResource,
  VictoryConditionType,
  WhatIfComparison,
  WhatIfIntervention,
  WorldBoxState,
  WorldGenConfig,
  WorldSizePreset,
  WorldTemplateName,
} from '../types';

export const GRAPHICS_PRESETS_WB: Record<GraphicsPreset, GraphicsSettings> = {
  Performance: {
    preset: 'Performance',
    dpr: 1,
    shadowMapSize: 1024,
    postProcessing: false,
    terrainSegments: 128,
    targetFpsLimit: 60,
    adaptiveQuality: true,
    vegetationDensity: 0.45,
  },
  Balanced: {
    preset: 'Balanced',
    dpr: 1.25,
    shadowMapSize: 1024,
    postProcessing: false,
    terrainSegments: 160,
    targetFpsLimit: 60,
    adaptiveQuality: true,
    vegetationDensity: 0.72,
  },
  High: {
    preset: 'High',
    dpr: 1.5,
    shadowMapSize: 2048,
    postProcessing: true,
    terrainSegments: 192,
    targetFpsLimit: 60,
    adaptiveQuality: false,
    vegetationDensity: 1.0,
  },
  Ultra: {
    preset: 'Ultra',
    dpr: 1.75,
    shadowMapSize: 2048,
    postProcessing: true,
    terrainSegments: 224,
    targetFpsLimit: 120,
    adaptiveQuality: false,
    vegetationDensity: 1.0,
  },
  Hyperrealistic: {
    preset: 'Hyperrealistic',
    dpr: 2,
    shadowMapSize: 2048,
    postProcessing: true,
    terrainSegments: 256,
    targetFpsLimit: 120,
    adaptiveQuality: false,
    vegetationDensity: 1.0,
  },
};

const TEMPLATES: WorldTemplateName[] = [
  'Continents',
  'Archipelago',
  'Pangaea',
  'Ring Atoll',
  'Twin Realms',
  'Frozen North',
  'Volcanic Caldera',
];

const WORLD_SIZE_KEYS: WorldSizePreset[] = ['Small', 'Standard', 'Large', 'Huge'];
const RACES: RaceType[] = ['human', 'elf', 'dwarf', 'orc'];

const TRADABLE_ITEMS: Array<{id: TradableResource; label: string}> = [
  {id: 'food', label: 'Food'},
  {id: 'water', label: 'Water'},
  {id: 'wood', label: 'Timber'},
  {id: 'stone', label: 'Stone'},
  {id: 'ore', label: 'Ore'},
  {id: 'metal', label: 'Metal'},
  {id: 'starIron', label: 'Star-Iron'},
];

const FACTION_COLOR_SWATCHES = [
  {hex: '#2563eb', label: 'Cobalt Blue'},
  {hex: '#0891b2', label: 'Ocean Cyan'},
  {hex: '#16a34a', label: 'Emerald'},
  {hex: '#dc2626', label: 'Crimson'},
  {hex: '#ea580c', label: 'Burnt Orange'},
  {hex: '#9333ea', label: 'Royal Violet'},
];

export function WorldGeneratorModal({
  initialTemplate,
  initialSeed,
  initialMode,
  onGenerate,
  onClose,
}: {
  initialTemplate: WorldTemplateName;
  initialSeed: number;
  initialMode: GameMode;
  onGenerate: (
    template: WorldTemplateName,
    seed: number,
    oceanOffset: number,
    mountainMult: number,
    startingKingdoms: number,
    opts: {
      mode: GameMode;
      victoryCondition: VictoryConditionType;
      playerRace: RaceType;
      botRace: RaceType | 'auto';
      botDifficulty: BotDifficulty;
      sandboxRules: SandboxRules;
      genConfig: WorldGenConfig;
    },
  ) => void;
  onClose: () => void;
}) {
  const [template, setTemplate] = useState<WorldTemplateName>(initialTemplate);
  const [seed, setSeed] = useState<number>(() =>
    initialSeed === 42077 ? Math.floor(10000 + Math.random() * 89999) : initialSeed,
  );
  const [mode, setMode] = useState<GameMode>(initialMode);
  const [victoryCondition, setVictoryCondition] = useState<VictoryConditionType>('conquest');
  const [playerRace, setPlayerRace] = useState<RaceType>('human');
  const [customBotRace, setCustomBotRace] = useState<boolean>(false);
  const [botRace, setBotRace] = useState<RaceType>('orc');
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('Normal');
  const [oceanOffset, setOceanOffset] = useState<number>(0);
  const [mountainMult, setMountainMult] = useState<number>(1.0);
  const [startingKingdoms, setStartingKingdoms] = useState<number>(initialMode === 'sandbox' ? 2 : 0);
  const [unlimitedResources, setUnlimitedResources] = useState<boolean>(mode === 'sandbox');
  const [freeCivCheats, setFreeCivCheats] = useState<boolean>(false);
  const [monthDurationSec, setMonthDurationSec] = useState<number>(5.0);
  const [genConfig, setGenConfig] = useState<WorldGenConfig>({...DEFAULT_WORLD_GEN_CONFIG});

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto touch-auto p-4 genesis-scroll">
      <div className="m-auto max-w-xl bg-slate-950 border border-amber-500/45 rounded-2xl p-5 shadow-2xl text-slate-100 space-y-4">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-lg font-black text-amber-300 tracking-wide">NEW WORLD ARCHITECT</h2>
            <p className="text-xs text-slate-300">Configure World Scale, Autonomous Civilizations or Competitive Battle</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[48px] min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
            Close
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('versus_bot');
              setUnlimitedResources(false);
            }}
            className={`min-h-[44px] rounded-xl font-bold border ${
              mode === 'versus_bot'
                ? 'bg-sky-600/30 border-sky-400 text-white'
                : 'bg-slate-900 border-slate-700 text-slate-300'
            }`}>
            Strategic Conquest vs Rival God
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('sandbox');
              setUnlimitedResources(true);
            }}
            className={`min-h-[44px] rounded-xl font-bold border ${
              mode === 'sandbox'
                ? 'bg-emerald-600/30 border-emerald-400 text-white'
                : 'bg-slate-900 border-slate-700 text-slate-300'
            }`}>
            Autonomous Simulation / Sandbox
          </button>
        </div>

        {/* Configurable World Size Presets */}
        <div>
          <div className="text-xs text-slate-300 mb-1.5 font-semibold">World Scale</div>
          <div className="grid grid-cols-4 gap-1.5 text-xs">
            {WORLD_SIZE_KEYS.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setGenConfig((g) => ({...g, worldSizePreset: sz}))}
                className={`py-1.5 rounded-lg font-bold border ${
                  genConfig.worldSizePreset === sz
                    ? 'bg-sky-500/30 border-sky-400 text-white'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}>
                {sz} ({WORLD_SIZE_PRESETS[sz]}m)
              </button>
            ))}
          </div>
        </div>

        {mode === 'versus_bot' ? (
          <div className="space-y-2 bg-slate-900/95 border border-slate-800 p-3 rounded-xl text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-sky-300 font-semibold mb-1">Preferred Race</label>
                <select
                  value={playerRace}
                  onChange={(e) => setPlayerRace(e.target.value as RaceType)}
                  className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white">
                  {RACES.map((r) => (
                    <option key={r} value={r}>{RACE_SPECS[r].label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-amber-300 font-semibold mb-1">Rival Intelligence</label>
                <select
                  value={botDifficulty}
                  onChange={(e) => setBotDifficulty(e.target.value as BotDifficulty)}
                  className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white">
                  <option value="Easy">Easy</option>
                  <option value="Normal">Normal</option>
                  <option value="Hard">Hard</option>
                  <option value="Brutal">Brutal</option>
                  <option value="Ascendant">Ascendant</option>
                </select>
              </div>
              <div>
                <label className="block text-emerald-300 font-semibold mb-1">Victory Goal</label>
                <select
                  value={victoryCondition}
                  onChange={(e) => setVictoryCondition(e.target.value as VictoryConditionType)}
                  className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-white">
                  <option value="conquest">Conquest</option>
                  <option value="territory">Territory (48%)</option>
                  <option value="economic">Economic (1600g)</option>
                  <option value="technological">Tech (7 Techs)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800">
              <label className="flex items-center gap-2 cursor-pointer text-slate-200">
                <input
                  type="checkbox"
                  checked={customBotRace}
                  onChange={(e) => setCustomBotRace(e.target.checked)}
                  className="w-4 h-4 accent-rose-400"
                />
                <span>Custom Battle: Manually Assign Rival Race</span>
              </label>
              {customBotRace ? (
                <select
                  value={botRace}
                  onChange={(e) => setBotRace(e.target.value as RaceType)}
                  className="px-2 py-1 rounded bg-slate-950 border border-rose-500/50 text-white">
                  {RACES.map((r) => (
                    <option key={r} value={r}>{RACE_SPECS[r].label}</option>
                  ))}
                </select>
              ) : (
                <span className="text-[11px] text-emerald-300 font-semibold">
                  Autonomous: Rival evaluates terrain &amp; chooses race
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2 bg-slate-900/95 border border-slate-800 p-3 rounded-xl text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={unlimitedResources}
                onChange={(e) => setUnlimitedResources(e.target.checked)}
                className="w-4 h-4 accent-emerald-400"
              />
              <span>Unlimited Divine Editing Powers (Free Brushes, Flora &amp; Disasters)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={freeCivCheats}
                onChange={(e) => setFreeCivCheats(e.target.checked)}
                className="w-4 h-4 accent-amber-400"
              />
              <span>Cheat: Free Instant Research &amp; Levies for Player Civ (off = fair economy)</span>
            </label>
          </div>
        )}

        <div>
          <div className="text-xs text-slate-300 mb-1.5 font-semibold">World Shape Template</div>
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTemplate(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  template === t
                    ? 'bg-amber-500/25 border-amber-400 text-white'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}>
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-300 mb-1">World Seed</label>
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value) || 1)}
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white"
            />
          </div>
          {mode === 'sandbox' && (
            <div>
              <label className="block text-slate-300 mb-1">Starting Civilizations ({startingKingdoms})</label>
              <input
                type="range"
                min={0}
                max={6}
                step={1}
                value={startingKingdoms}
                onChange={(e) => setStartingKingdoms(Number(e.target.value))}
                className="w-full accent-amber-400 mt-2"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs max-h-48 overflow-y-auto pr-1 genesis-scroll">
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Usable Land</span>
              <span className="text-emerald-300 font-semibold">{Math.round(genConfig.landCoverage * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.65}
              max={1.5}
              step={0.05}
              value={genConfig.landCoverage}
              onChange={(e) => setGenConfig((g) => ({...g, landCoverage: Number(e.target.value)}))}
              className="w-full accent-emerald-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Sea Level</span>
              <span className="text-sky-300 font-semibold">{oceanOffset > 0 ? 'High' : oceanOffset < 0 ? 'Low' : 'Balanced'}</span>
            </div>
            <input
              type="range"
              min={-0.6}
              max={0.6}
              step={0.1}
              value={oceanOffset}
              onChange={(e) => setOceanOffset(Number(e.target.value))}
              className="w-full accent-sky-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Mountain Relief</span>
              <span className="text-amber-300 font-semibold">{mountainMult.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.8}
              step={0.1}
              value={mountainMult}
              onChange={(e) => setMountainMult(Number(e.target.value))}
              className="w-full accent-amber-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Rivers</span>
              <span className="text-sky-300 font-semibold">{Math.round(genConfig.riverFrequency * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={1.8}
              step={0.1}
              value={genConfig.riverFrequency}
              onChange={(e) => setGenConfig((g) => ({...g, riverFrequency: Number(e.target.value)}))}
              className="w-full accent-sky-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Forest Cover</span>
              <span className="text-emerald-300 font-semibold">{Math.round(genConfig.forestCoverage * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={1.7}
              step={0.1}
              value={genConfig.forestCoverage}
              onChange={(e) => setGenConfig((g) => ({...g, forestCoverage: Number(e.target.value)}))}
              className="w-full accent-emerald-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Soil Fertility</span>
              <span className="text-emerald-300 font-semibold">{Math.round(genConfig.fertilityScale * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.6}
              step={0.1}
              value={genConfig.fertilityScale}
              onChange={(e) => setGenConfig((g) => ({...g, fertilityScale: Number(e.target.value)}))}
              className="w-full accent-emerald-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Mineral Ore</span>
              <span className="text-amber-300 font-semibold">{Math.round(genConfig.resourceAbundance * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.8}
              step={0.1}
              value={genConfig.resourceAbundance}
              onChange={(e) => setGenConfig((g) => ({...g, resourceAbundance: Number(e.target.value)}))}
              className="w-full accent-amber-400"
            />
          </div>
          <div>
            <div className="flex justify-between text-slate-200">
              <span>Month Pacing</span>
              <span className="text-emerald-300 font-semibold">{monthDurationSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={1.5}
              max={8.0}
              step={0.5}
              value={monthDurationSec}
              onChange={(e) => setMonthDurationSec(Number(e.target.value))}
              className="w-full accent-emerald-400"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setSeed(Math.floor(10000 + Math.random() * 89999))}
            className="min-h-[48px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5 text-white">
            <RotateCw size={14} /> Random Seed
          </button>
          <button
            type="button"
            onClick={() =>
              onGenerate(template, seed, oceanOffset, mountainMult, startingKingdoms, {
                mode,
                victoryCondition,
                playerRace,
                botRace: customBotRace ? botRace : 'auto',
                botDifficulty,
                sandboxRules: {
                  unlimitedResources,
                  freeCivCheats: mode === 'sandbox' ? freeCivCheats : false,
                  spawnCount: 1,
                  monthDurationSec,
                  disasterIntensity: 1.0,
                },
                genConfig,
              })
            }
            className="min-h-[48px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm flex items-center gap-2">
            <Play size={16} /> Create World
          </button>
        </div>
      </div>
    </div>
  );
}

export function WhatIfModal({
  world,
  focusCoords,
  fromAtlas = false,
  onApplyForReal,
  onClose,
}: {
  world: WorldBoxState;
  focusCoords: {x: number; z: number};
  fromAtlas?: boolean;
  onApplyForReal: (
    intervention: WhatIfIntervention,
    x: number,
    z: number,
    targetKingdomId: string | null,
  ) => void;
  onClose: () => void;
}) {
  const [intervention, setIntervention] = useState<WhatIfIntervention>('create_forest');
  const [months, setMonths] = useState<number>(6);
  const [simMode, setSimMode] = useState<'accurate' | 'approximate'>('accurate');
  const [grantResources, setGrantResources] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [result, setResult] = useState<WhatIfComparison | null>(null);
  const cancelRef = useRef<{cancelled: boolean}>({cancelled: false});

  const cities = Object.values(world.cities) as City[];
  const kingdoms = Object.values(world.kingdoms).filter((k) => cities.some((c) => c.kingdomId === k.id));
  const [targetCityId, setTargetCityId] = useState<string>(fromAtlas ? 'cursor' : cities[0]?.id ?? 'cursor');
  const [targetKingdomId, setTargetKingdomId] = useState<string>(kingdoms[0]?.id ?? '');
  const chosenCity = cities.find((c) => c.id === targetCityId) ?? null;
  const tx = chosenCity ? chosenCity.x : focusCoords.x;
  const tz = chosenCity ? chosenCity.z : focusCoords.z;

  useEffect(() => {
    return () => {
      cancelRef.current.cancelled = true;
    };
  }, []);

  const handleRun = async () => {
    cancelRef.current.cancelled = true;
    const token = {cancelled: false};
    cancelRef.current = token;
    setRunning(true);
    setProgressPct(0);
    const out = await runWhatIfComparisonAsync(
      world,
      intervention,
      tx,
      tz,
      months,
      {
        targetKingdomId: targetKingdomId || null,
        grantExperimentResources: grantResources,
        mode: simMode,
      },
      setProgressPct,
      token,
    );
    if (!token.cancelled) {
      setRunning(false);
      if (out) setResult(out);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto touch-auto p-4 genesis-scroll">
      <div className="m-auto max-w-2xl bg-slate-950 border border-cyan-500/45 rounded-2xl p-5 shadow-2xl text-slate-100 space-y-4">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="text-cyan-300" size={20} />
            <div>
              <h2 className="text-lg font-black text-cyan-300">WHAT IF? PREDICTIVE EXPERIMENT LAB</h2>
              <p className="text-xs text-slate-300">100% isolated deep-cloned world futures — active world never mutated</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelRef.current.cancelled = true;
              onClose();
            }}
            className="min-w-[48px] min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
            Close
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div>
            <label className="block text-slate-300 mb-1 font-semibold">Intervention</label>
            <select
              value={intervention}
              onChange={(e) => setIntervention(e.target.value as WhatIfIntervention)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white">
              {WHAT_IF_INTERVENTIONS.map((wi) => (
                <option key={wi.id} value={wi.id}>{wi.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1 font-semibold">Target Location</label>
            <select
              value={targetCityId}
              onChange={(e) => setTargetCityId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white">
              {cities.map((c) => (
                <option key={c.id} value={c.id}>Near {c.name}</option>
              ))}
              <option value="cursor">{fromAtlas ? "Atlas point" : "Cursor"} ({Math.round(focusCoords.x)}, {Math.round(focusCoords.z)})</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1 font-semibold">
              Actor / Beneficiary Civ
            </label>
            <select
              value={targetKingdomId}
              onChange={(e) => setTargetKingdomId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white">
              {kingdoms.map((k) => (
                <option key={k.id} value={k.id}>{k.name}</option>
              ))}
              {kingdoms.length === 0 && <option value="">World (None)</option>}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">Horizon</label>
              <select
                value={months}
                onChange={(e) => setMonths(Number(e.target.value))}
                className="w-full px-2 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white">
                <option value={3}>3 Months</option>
                <option value={6}>6 Months</option>
                <option value={12}>12 Months</option>
                <option value={24}>24 Months</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">Timing Mode</label>
              <select
                value={simMode}
                onChange={(e) => setSimMode(e.target.value as 'accurate' | 'approximate')}
                className="w-full px-2 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white">
                <option value="accurate">Accurate (20Hz)</option>
                <option value="approximate">Fast Approx</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
          <label className="flex items-center gap-2 cursor-pointer text-slate-200">
            <input
              type="checkbox"
              checked={grantResources}
              onChange={(e) => setGrantResources(e.target.checked)}
              className="w-4 h-4 accent-cyan-400"
            />
            <span>Grant funds to the forecast only (+150g, +80e, +35K)</span>
          </label>
          <div className="flex gap-2">
            {running && (
              <button
                type="button"
                onClick={() => {
                  cancelRef.current.cancelled = true;
                  setRunning(false);
                }}
                className="min-h-[42px] px-3 rounded-xl bg-rose-700 hover:bg-rose-600 text-white font-bold">
                Cancel ({progressPct}%)
              </button>
            )}
            <button
              type="button"
              disabled={running}
              onClick={handleRun}
              className="min-h-[42px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-black shrink-0">
              {running ? `Simulating ${progressPct}%...` : 'Run Cloned Simulation'}
            </button>
          </div>
        </div>

        {result && (
          <div className="space-y-3 text-xs">
            <div
              className={`rounded-lg p-2 border text-[11px] font-semibold ${
                result.actionOk
                  ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-500/50 text-rose-200'
              }`}>
              Intervention Status: {result.actionMessage} · Target: {result.targetKingdomName ?? 'World'} ·{' '}
              {result.grantedResources ? 'Explicit Grant Applied' : 'Normal Rules'} · {result.tacticalTicksSimulated} Tactical Ticks
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[result.baseline, result.intervention].map((snap, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl p-3 border space-y-2 ${
                    idx === 0 ? 'bg-slate-900 border-slate-700' : 'bg-cyan-950/35 border-cyan-500/55'
                  }`}>
                  <div className="font-black text-sm text-white">{snap.label}</div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div>Population: <strong>{snap.endPopulation}</strong></div>
                    <div>Food: <strong className="text-emerald-300">{snap.endFood}</strong></div>
                    <div>Water: <strong className="text-sky-300">{snap.endWater}</strong></div>
                    <div>Gold: <strong className="text-amber-300">{snap.endGold}</strong></div>
                    <div>Forest Trees: <strong className="text-emerald-300">{snap.endTrees}</strong></div>
                    <div>Active Wars: <strong className="text-rose-300">{snap.activeWars}</strong></div>
                  </div>
                  {snap.notableEvents.length > 0 && (
                    <div className="border-t border-slate-800 pt-1.5 text-[10px] text-slate-300 space-y-0.5">
                      {snap.notableEvents.map((ev, eIdx) => (
                        <div key={eIdx}>• {ev}</div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="bg-slate-900 border border-amber-500/40 rounded-xl p-3 flex flex-wrap justify-between items-center gap-2 text-[11px]">
              <span className="text-amber-200 max-w-md">{result.caveat}</span>
              <button
                type="button"
                onClick={() => {
                  onApplyForReal(intervention, tx, tz, targetKingdomId || null);
                  onClose();
                }}
                className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold">
                Apply to Real World
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function GenesisCodexModal({
  world,
  onClose,
}: {
  world: WorldBoxState;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'races' | 'creatures' | 'buildings' | 'techs' | 'commands' | 'powers' | 'traits'>('races');

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto touch-auto p-4 genesis-scroll">
      <div className="m-auto max-w-4xl bg-slate-950 border border-emerald-500/45 rounded-2xl p-5 shadow-2xl text-slate-100">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="text-emerald-300" size={20} />
            <div>
              <h2 className="text-lg font-black text-emerald-300">THE GENESIS CODEX</h2>
              <p className="text-xs text-slate-300">Authoritative simulation encyclopedia synced to live rules</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[48px] min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
            Close
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-4 text-xs">
          {(
            [
              {id: 'races', label: 'Races'},
              {id: 'creatures', label: 'Creatures'},
              {id: 'buildings', label: 'Buildings'},
              {id: 'techs', label: 'Technologies'},
              {id: 'commands', label: 'Commands'},
              {id: 'powers', label: 'Divine Powers'},
              {id: 'traits', label: 'Traits'},
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] px-3 rounded-lg font-bold border ${
                tab === t.id
                  ? 'bg-emerald-600/30 border-emerald-400 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="max-h-[430px] overflow-y-auto overflow-x-hidden pr-2 space-y-2.5 text-xs genesis-scroll">
          {tab === 'races' &&
            Object.values(RACE_SPECS).map((r) => {
              const livePop = Object.values(world.cities)
                .filter((c) => c.race === r.id)
                .reduce((s, c) => s + c.population, 0);
              return (
                <div key={r.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
                  <div className="flex justify-between items-center">
                    <div className="font-black text-sm text-white">
                      {r.label} — <span className="text-emerald-300">{r.uniqueAbility}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-semibold">
                      Live Pop: {livePop}
                    </span>
                  </div>
                  <p className="text-slate-200">{r.abilityDesc}</p>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 bg-slate-950/80 p-2 rounded-lg text-[11px] text-slate-200">
                    <div>STR {r.strength}</div>
                    <div>LRN {r.learning}</div>
                    <div>FOOD {r.foodConsumption}%</div>
                    <div>AGL {r.agility}</div>
                    <div>MINE {r.miningAffinity}%</div>
                  </div>
                  <div className="text-[11px] text-slate-300">
                    <span className="text-emerald-300 font-semibold">Strengths:</span> {r.strengths.join(', ')} ·{' '}
                    <span className="text-rose-300 font-semibold">Weaknesses:</span> {r.weaknesses.join(', ')}
                  </div>
                </div>
              );
            })}

          {tab === 'creatures' &&
            Object.values(CREATURE_SPECS).map((c) => (
              <div key={c.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-1">
                <div className="flex justify-between">
                  <span className="font-bold text-sm text-white">{c.label} <span className="text-amber-300">({c.role})</span></span>
                  <span className="text-sky-300 font-mono">HP {c.hp} · DMG {c.damage} · SPD {c.speed}</span>
                </div>
                <div className="text-slate-200"><strong>Diet:</strong> {c.diet} · <strong>Role:</strong> {c.abilities}</div>
                <div className="text-rose-300 text-[11px]"><strong>Counters:</strong> {c.counters}</div>
              </div>
            ))}

          {tab === 'buildings' &&
            Object.values(BUILDING_SPECS).map((b) => (
              <div key={b.kind} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex justify-between gap-3">
                <div>
                  <div className="font-bold text-white">{b.label}</div>
                  <div className="text-slate-200">{b.purpose}</div>
                  <div className="text-[11px] text-slate-400">Requires: {b.dependencies}</div>
                </div>
                <div className="text-right shrink-0 text-[11px] text-sky-300">
                  <div>{b.goldCost}g · {b.woodCost}w</div>
                  <div className="text-rose-300">Upkeep {b.upkeepGold}g/mo</div>
                </div>
              </div>
            ))}

          {tab === 'techs' &&
            Object.values(TECH_REGISTRY).map((t) => (
              <div key={t.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex justify-between gap-3">
                <div>
                  <div className="font-bold text-emerald-300">{t.label} [{t.branch}]</div>
                  <div className="text-slate-200">{t.desc}</div>
                  {t.prereqs && <div className="text-[11px] text-sky-300">Prereqs: {t.prereqs.map((p) => TECH_REGISTRY[p].label).join(', ')}</div>}
                  {t.rareReq && (
                    <div className="text-[11px] text-amber-300">
                      Rare Materials: {Object.entries(t.rareReq).map(([k, v]) => `${v} ${k}`).join(', ')}
                    </div>
                  )}
                </div>
                <div className="text-right shrink-0 text-[11px] text-sky-300">
                  <div>{t.knowledgeCost} Know · {t.researchPoints} RP</div>
                  <div>{t.goldCost} Gold</div>
                </div>
              </div>
            ))}

          {tab === 'commands' &&
            Object.values(COMMAND_SPECS).map((cm) => (
              <div key={cm.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-1">
                <div className="font-bold text-sky-300">{cm.label}</div>
                <div className="text-slate-200">{cm.desc}</div>
                <div className="text-[11px] text-emerald-300">Effect: {cm.effect}</div>
              </div>
            ))}

          {tab === 'powers' &&
            Object.values(POWER_SPECS).map((p) => (
              <div key={p.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-1">
                <div className="flex justify-between">
                  <span className="font-bold text-white">{p.label}</span>
                  <span className="text-cyan-300 font-semibold">Base {p.goldCost}g · {p.essenceCost}e (scales with Size/Qty)</span>
                </div>
                <div className="text-slate-200"><strong>Immediate:</strong> {p.immediateEffect} · <strong>Delayed:</strong> {p.delayedEffect}</div>
                <div className="text-[11px] text-rose-300"><strong>Counterplay:</strong> {p.counterplay}</div>
              </div>
            ))}

          {tab === 'traits' &&
            Object.values(TRAIT_SPECS).map((tr) => (
              <div key={tr.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex justify-between items-center">
                <div>
                  <span className="font-bold text-amber-300">{tr.id}</span>
                  <div className="text-slate-200">{tr.desc}</div>
                </div>
                <div className="text-[11px] text-slate-300">
                  HP {Math.round(tr.hpMult * 100)}% · DMG {Math.round(tr.dmgMult * 100)}% · Food {Math.round(tr.foodMult * 100)}%
                </div>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

export function KingdomsAndHistoryModal({
  world,
  initialTab = 'kingdoms',
  fogRestricted,
  onFocusCity,
  onSetDiplomacy,
  onRecruitSquad,
  onTrade,
  onSpecializationChanged,
  onClose,
}: {
  world: WorldBoxState;
  initialTab?: 'kingdoms' | 'market';
  fogRestricted?: boolean;
  onFocusCity: (cityId: string) => void;
  onSetDiplomacy: (kAId: string, kBId: string, rel: 'peace' | 'war' | 'allied') => void;
  onRecruitSquad: (kId: string) => void;
  onTrade: (kId: string, cityId: string, res: TradableResource, action: 'buy' | 'sell', amount: number) => void;
  onSpecializationChanged?: (msg: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'kingdoms' | 'ai_minds' | 'market' | 'reports' | 'events'>(initialTab);
  const [tradeAmount, setTradeAmount] = useState(10);
  const kingdoms = Object.values(world.kingdoms).filter((k) =>
    Object.values(world.cities).some((c) => c.kingdomId === k.id),
  );
  const playerK = world.playerKingdomId ? world.kingdoms[world.playerKingdomId] : null;
  const playerCities = playerK
    ? (Object.values(world.cities) as City[]).filter((c) => c.kingdomId === playerK.id)
    : [];
  const [tradeCityId, setTradeCityId] = useState<string>(playerCities[0]?.id ?? '');
  const activeTradeCity = playerCities.find((c) => c.id === tradeCityId) ?? playerCities[0] ?? null;
  const tradeCityBuildings = activeTradeCity
    ? world.buildings.filter((building) => building.cityId === activeTradeCity.id && building.hp > 0)
    : [];
  const hasMarket = tradeCityBuildings.some((building) => building.kind === 'market');
  const marketBlockaded = activeTradeCity?.siege?.blockaded === true;
  const granaries = tradeCityBuildings.filter((building) => building.kind === 'granary').length;
  const foodSpace = getCityFoodCapacity(granaries) - (activeTradeCity?.food ?? 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto touch-auto p-4 genesis-scroll">
      <div className="m-auto max-w-3xl bg-slate-950 border border-amber-500/40 rounded-2xl p-5 shadow-2xl text-slate-100">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Trophy className="text-amber-400" size={18} />
            <h2 className="font-serif text-xl font-semibold text-amber-100">Kingdoms &amp; trade</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[48px] min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
            Close
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <button
            type="button"
            onClick={() => setTab('kingdoms')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border ${
              tab === 'kingdoms'
                ? 'bg-amber-500/25 border-amber-400 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}>
            Comparison ({kingdoms.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('ai_minds')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
              tab === 'ai_minds'
                ? 'bg-indigo-500/25 border-indigo-400 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}>
            <Brain size={14} /> Civ AI Intel
          </button>
          <button
            type="button"
            onClick={() => setTab('market')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
              tab === 'market'
                ? 'bg-emerald-500/25 border-emerald-400 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}>
            <Coins size={14} /> Market
          </button>
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border ${
              tab === 'reports'
                ? 'bg-rose-500/25 border-rose-400 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}>
            Battles ({world.battleReports.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('events')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border ${
              tab === 'events'
                ? 'bg-sky-500/25 border-sky-400 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}>
            History ({world.events.length})
          </button>
        </div>

        {tab === 'kingdoms' && (
          <div className="space-y-3 max-h-[410px] overflow-y-auto pr-2 text-xs genesis-scroll">
            {playerK && (
              <div className="bg-slate-900 border border-indigo-500/40 rounded-xl p-3 space-y-1.5">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <span className="font-bold text-indigo-300">Divine Specialization</span>
                  <select
                    value={playerK.specialization}
                    onChange={(e) => {
                      const res = setKingdomSpecialization(world, playerK.id, e.target.value as DivineSpecialization);
                      onSpecializationChanged?.(res.message);
                    }}
                    className="bg-slate-950 border border-indigo-400/50 rounded px-2 py-1 text-white">
                    {Object.values(DIVINE_SPECIALIZATIONS).map((sp) => (
                      <option key={sp.id} value={sp.id}>{sp.label}</option>
                    ))}
                  </select>
                </div>
                <div className="text-[11px] text-slate-200">
                  <span className="text-emerald-300">Bonus:</span> {DIVINE_SPECIALIZATIONS[playerK.specialization].bonus} ·{' '}
                  <span className="text-rose-300">Trade-off:</span> {DIVINE_SPECIALIZATIONS[playerK.specialization].tradeoff}
                </div>
              </div>
            )}

            {kingdoms.length === 0 ? (
              <p className="text-slate-300">No kingdoms exist yet. Spawn Humans, Elves, Dwarves, or Orcs on dry land!</p>
            ) : (
              kingdoms.map((k) => {
                const cities = (Object.values(world.cities) as City[]).filter((c) => c.kingdomId === k.id);
                const pop = cities.reduce((s, c) => s + c.population, 0);
                const cap = cities.reduce((s, c) => s + c.housingCap, 0);
                const food = cities.reduce((s, c) => s + Math.round(c.food), 0);
                const water = cities.reduce((s, c) => s + Math.round(c.water), 0);
                const foodNet = cities.reduce((s, c) => s + (c.foodIncome - c.foodExpense), 0);
                const wars = Object.entries(k.relations)
                  .filter(([, rel]) => rel === 'war')
                  .map(([id]) => world.kingdoms[id]?.name ?? 'Rival');
                const relWithPlayer = playerK && playerK.id !== k.id ? (playerK.relations[k.id] ?? 'peace') : null;
                const eb = k.econBreakdown;
                return (
                  <div key={k.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-3.5 h-3.5 rounded-sm border border-white/40" style={{backgroundColor: k.color}} />
                        <span className="font-bold text-sm text-white">{k.name}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                          {RACE_SPECS[k.race].label} · {k.personality} · {COMMAND_SPECS[k.stance]?.label ?? k.stance}
                        </span>
                      </div>
                      <span className="text-slate-200">
                        Pop <strong>{pop}/{cap}</strong> · Food <strong className="text-emerald-300">{food} ({foodNet >= 0 ? '+' : ''}{foodNet.toFixed(1)}/mo)</strong> · Water <strong className="text-sky-300">{water}</strong> · Gold <strong className="text-amber-300">{Math.floor(k.gold)}</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-950/75 rounded-lg p-2 text-[11px] text-slate-300">
                      <span className="text-emerald-300">+Tax: {eb.taxIncome.toFixed(1)}g</span>
                      <span className="text-amber-300">+Mines: {eb.mineIncome.toFixed(1)}g</span>
                      <span className="text-sky-300">+Markets: {eb.marketIncome.toFixed(1)}g</span>
                      {eb.tradeIncome !== 0 && <span className="text-slate-200">Trade {eb.tradeIncome > 0 ? '+' : ''}{eb.tradeIncome.toFixed(1)}g</span>}
                      <span className="text-rose-300">−Upkeep: {(eb.armyUpkeep + eb.buildingUpkeep + eb.researchUpkeep).toFixed(1)}g</span>
                      <span className="text-cyan-300">Star-Iron: {Math.floor(k.rareStock.starIron)}</span>
                      <span className="text-orange-300">Scales: {k.rareStock.dragonScales}</span>
                      <span className="text-indigo-300">Xenotech: {k.rareStock.xenotechParts}</span>
                      <span className="text-purple-300">Techs: {k.upgrades.length}/12</span>
                    </div>

                    {wars.length > 0 && (
                      <div className="text-rose-400 font-semibold">⚔ At War with: {wars.join(', ')}</div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap gap-1.5">
                        {cities.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => onFocusCity(c.id)}
                            className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200">
                            {c.name} ({c.population}/{c.housingCap}, HP {c.health}%)
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-1.5">
                        {playerK && playerK.id === k.id && (
                          <button
                            type="button"
                            onClick={() => onRecruitSquad(k.id)}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                            Recruit Squad
                          </button>
                        )}
                        {playerK && playerK.id !== k.id && (
                          <>
                            <button
                              type="button"
                              onClick={() => onSetDiplomacy(playerK.id, k.id, 'war')}
                              className={`px-2 py-1 rounded font-bold border ${
                                relWithPlayer === 'war'
                                  ? 'bg-rose-600 border-rose-400 text-white'
                                  : 'bg-slate-950 border-rose-500/50 text-rose-300 hover:bg-rose-950'
                              }`}>
                              War
                            </button>
                            <button
                              type="button"
                              onClick={() => onSetDiplomacy(playerK.id, k.id, 'allied')}
                              className={`px-2 py-1 rounded font-bold border ${
                                relWithPlayer === 'allied'
                                  ? 'bg-sky-600 border-sky-400 text-white'
                                  : 'bg-slate-950 border-sky-500/50 text-sky-300 hover:bg-sky-950'
                              }`}>
                              Ally
                            </button>
                            <button
                              type="button"
                              onClick={() => onSetDiplomacy(playerK.id, k.id, 'peace')}
                              className={`px-2 py-1 rounded font-bold border ${
                                relWithPlayer === 'peace'
                                  ? 'bg-emerald-600 border-emerald-400 text-white'
                                  : 'bg-slate-950 border-emerald-500/50 text-emerald-300 hover:bg-emerald-950'
                              }`}>
                              Peace
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Inspectable Per-Civilization Predictive AI Controllers */}
        {tab === 'ai_minds' && (
          <div className="space-y-3 max-h-[410px] overflow-y-auto pr-2 text-xs genesis-scroll">
            {kingdoms.length === 0 ? (
              <p className="text-slate-300">No active civilizations to inspect yet.</p>
            ) : (
              kingdoms.map((k) => {
                if (world.mode === 'versus_bot' && fogRestricted && k.faction === 'bot') {
                  return (
                    <div key={k.id} className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 text-slate-300">
                      <strong>{k.name}</strong> — Rival AI internal plans hidden while Fog of War is enabled.
                    </div>
                  );
                }
                const br = k.brain;
                const fc = br.forecast;
                return (
                  <div key={k.id} className="bg-slate-900 border border-indigo-500/35 rounded-xl p-3.5 space-y-2">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-3 h-3 rounded-sm" style={{backgroundColor: k.color}} />
                        <span className="font-black text-white">{k.name}</span>
                        <span className="px-2 py-0.5 rounded bg-indigo-950 border border-indigo-400/50 text-indigo-200 font-bold">
                          Priority: {br.priorityTier}
                        </span>
                      </div>
                      <span className="text-slate-300 text-[11px]">
                        Cause: <strong className="text-amber-300">{fc.diagnosedCause}</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-950/80 rounded-lg p-2 text-[11px]">
                      <div>Food Runway: <strong className={fc.foodRunwayMonths < 10 ? 'text-rose-300' : 'text-emerald-300'}>{fc.foodRunwayMonths >= 99 ? 'Surplus' : `${fc.foodRunwayMonths} mo`}</strong></div>
                      <div>Water Runway: <strong className={fc.waterRunwayMonths < 10 ? 'text-rose-300' : 'text-sky-300'}>{fc.waterRunwayMonths >= 99 ? 'Surplus' : `${fc.waterRunwayMonths} mo`}</strong></div>
                      <div>Gold Runway: <strong className={fc.goldRunwayMonths < 8 ? 'text-rose-300' : 'text-amber-300'}>{fc.goldRunwayMonths >= 99 ? 'Surplus' : `${fc.goldRunwayMonths} mo`}</strong></div>
                      <div>Local Ore: <strong>{fc.oreRemaining}</strong></div>
                    </div>

                    {world.mode === 'versus_bot' && k.id === world.botKingdomId && (
                      <div className="rounded-lg border border-amber-700/50 bg-amber-950/25 px-2.5 py-2">
                        <p className="font-semibold text-amber-200">Rival strategy · {world.botAi.activeStrategy}</p>
                        {world.botAi.chosenReason && <p className="mt-0.5 text-slate-300">{world.botAi.chosenReason}</p>}
                      </div>
                    )}

                    <div className="text-slate-100 space-y-1">
                      <div>
                        <strong className="text-emerald-300">Active Objective:</strong> {br.objective}
                        <div className="text-[11px] text-slate-300 mt-0.5">Reason: {br.chosenReason}</div>
                      </div>
                      <div className="bg-slate-950/75 rounded-lg p-2 border border-slate-800 space-y-1 text-[11px]">
                        <div className="flex justify-between text-sky-300 font-semibold">
                          <span>Multi-Stage Plan: {br.activePlan}</span>
                          <span>
                            Stage {Math.min(br.planSteps.length, br.planStepIndex + 1)}/{Math.max(1, br.planSteps.length)}
                            {br.planRemainingMonths > 0 ? ` · ${br.planRemainingMonths}mo` : ''}
                          </span>
                        </div>
                        {br.planSteps.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {br.planSteps.map((st, sIdx) => (
                              <span
                                key={sIdx}
                                className={`px-1.5 py-0.5 rounded text-[10px] ${
                                  sIdx === br.planStepIndex
                                    ? 'bg-sky-600/40 border border-sky-400 text-white font-bold'
                                    : sIdx < br.planStepIndex
                                      ? 'bg-emerald-950/70 text-emerald-300'
                                      : 'bg-slate-900 text-slate-400'
                                }`}>
                                {sIdx + 1}. {st}
                              </span>
                            ))}
                          </div>
                        )}
                        {br.planLastOutcome && (
                          <div className="text-[10px] text-amber-200">Last Outcome: {br.planLastOutcome}</div>
                        )}
                      </div>
                    </div>

                    {br.alternativesConsidered.length > 0 && (
                      <div className="border-t border-slate-800 pt-1.5 space-y-1 text-[11px]">
                        <div className="text-slate-400 font-semibold">Evaluated Candidate Actions:</div>
                        {br.alternativesConsidered.map((opt, idx) => (
                          <div key={idx} className="flex justify-between gap-2 text-slate-300">
                            <span>{idx === 0 ? '★ ' : '• '}{opt.action} — <span className="text-slate-400">{opt.reason}</span></span>
                            <span className="font-mono text-sky-300 shrink-0">Score {Math.round(opt.utilityScore)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {br.failedActions && Object.keys(br.failedActions).length > 0 && (
                      <div className="border-t border-slate-800 pt-1.5 text-[10px] text-rose-300 space-y-0.5">
                        <div className="font-semibold">Failure Memory:</div>
                        {Object.entries(br.failedActions).slice(0, 3).map(([act, rec]) => (
                          <div key={act}>• {act} failed ({rec.count}x): {rec.reason}</div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'market' && (
          <div className="space-y-3 max-h-[min(64dvh,580px)] overflow-y-auto pr-2 text-xs genesis-scroll">
            {!playerK || !activeTradeCity ? (
              <p className="text-slate-300">Found a Kingdom &amp; construct a Market building to trade resources.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <div>
                    <label htmlFor="genesis-trading-hub" className="text-slate-300 mr-2">Trading hub</label>
                    <select
                      id="genesis-trading-hub"
                      value={activeTradeCity.id}
                      onChange={(e) => setTradeCityId(e.target.value)}
                      className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white">
                      {playerCities.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="text-amber-300 font-bold">Treasury: {Math.floor(playerK.gold).toLocaleString()} Gold</div>
                </div>
                {marketBlockaded && (
                  <p className="rounded-xl border border-rose-500/50 bg-rose-950/70 p-2.5 font-semibold text-rose-200">
                    Lift the siege of {activeTradeCity.name} to reopen its market.
                  </p>
                )}
                {!hasMarket && (
                  <div className="bg-rose-950/70 border border-rose-500/50 rounded-xl p-2.5 text-rose-200 font-semibold">
                    {activeTradeCity.name} needs a <strong>Market</strong> building before merchants can buy or sell goods!
                  </div>
                )}
                <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2">
                  <span>Units per trade</span>
                  <select value={tradeAmount} onChange={(event) => setTradeAmount(Number(event.target.value))}
                    className="rounded border border-slate-700 bg-slate-950 p-1">
                    {[1, 5, 10, 25, 50].map((amount) => <option key={amount} value={amount}>{amount}</option>)}
                  </select>
                </label>
                <div className="space-y-2">
                  {TRADABLE_ITEMS.map((item) => {
                    const stock =
                      item.id === 'starIron'
                        ? playerK.rareStock.starIron
                        : (activeTradeCity[item.id] as number);
                    const buy = quoteMarketTrade(world, item.id, 'buy', tradeAmount).gold;
                    const sell = quoteMarketTrade(world, item.id, 'sell', tradeAmount).gold;
                    return (
                      <div key={item.id} role="group" aria-label={item.label} className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex flex-wrap justify-between items-center gap-2">
                        <div>
                          <div className="font-bold text-white">{item.label}</div>
                          <div className="text-slate-300 text-[11px]">
                            In Stock: <strong className="text-sky-300">{Math.floor(stock)}</strong>{item.id === 'food' ? ` · Space ${Math.max(0, Math.floor(foodSpace))}` : ''}
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            disabled={!hasMarket || marketBlockaded || stock < tradeAmount || sell < 1}
                            onClick={() => onTrade(playerK.id, activeTradeCity.id, item.id, 'sell', tradeAmount)}
                            className="rounded bg-slate-800 px-2.5 py-1.5 font-semibold text-amber-200 hover:bg-slate-700 disabled:opacity-40">
                            Sell {tradeAmount} for {sell}g
                          </button>
                          <button
                            type="button"
                            disabled={!hasMarket || marketBlockaded || playerK.gold < buy || (item.id === 'food' && foodSpace < tradeAmount)}
                            onClick={() => onTrade(playerK.id, activeTradeCity.id, item.id, 'buy', tradeAmount)}
                            className="rounded bg-emerald-800 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40">
                            Buy {tradeAmount} for {buy}g
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {world.market.history.length > 0 && (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="font-bold text-slate-200">Recent Market Transactions</div>
                    {world.market.history.slice(0, 8).map((tx) => (
                      <div key={tx.id} className="text-[11px] text-slate-300 flex justify-between">
                        <span>YR {tx.year}: {tx.cityName} {tx.action} {tx.amount} {tx.resource}</span>
                        <span className={tx.action === 'sell' ? 'text-emerald-300' : 'text-amber-300'}>
                          {tx.action === 'sell' ? '+' : '-'}{tx.goldTotal}g
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'reports' && (
          <div className="space-y-2 max-h-[410px] overflow-y-auto pr-2 text-xs genesis-scroll">
            {world.battleReports.length === 0 ? (
              <p className="text-slate-300">No major city sieges or battle reports recorded yet.</p>
            ) : (
              world.battleReports.map((br) => (
                <div key={br.id} className="bg-slate-900 border border-rose-500/35 rounded-xl p-3 space-y-1">
                  <div className="flex justify-between font-bold text-white">
                    <span>{br.title}</span>
                    <span className="text-slate-400">YR {br.year} · {br.terrain}</span>
                  </div>
                  <div className="text-slate-200">{br.outcome}</div>
                  <div className="text-[11px] text-slate-300">
                    {br.attackerName} ({br.attackerForces} forces, {br.attackerLosses} losses) vs {br.defenderName} ({br.defenderForces} def, {br.defenderLosses} losses)
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'events' && (
          <div className="space-y-1.5 max-h-[410px] overflow-y-auto pr-2 text-xs genesis-scroll">
            {world.events.map((ev) => (
              <div key={ev.id} className="bg-slate-900 border border-slate-800 rounded-lg p-2.5 space-y-1">
                <div className="flex justify-between gap-3">
                  <div>
                    <span className="text-amber-300 font-semibold">[{ev.category}]</span>{' '}
                    <span className="text-slate-100">{ev.text}</span>
                  </div>
                  <span className="text-slate-400 font-mono shrink-0">YR {ev.year}</span>
                </div>
                {ev.cause && (
                  <div className="text-[11px] text-slate-400">
                    Cause: {ev.cause} {ev.consequences ? `→ ${ev.consequences.join('; ')}` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TimelineBranchesModal({
  world,
  onSaveBranch,
  onLoadWorld,
  onClose,
}: {
  world: WorldBoxState;
  onSaveBranch: (label: string) => Promise<{ok: boolean; message: string}>;
  onLoadWorld: (loaded: WorldBoxState, label: string) => void;
  onClose: () => void;
}) {
  const [branchLabel, setBranchLabel] = useState('Checkpoint 1');
  const [saving, setSaving] = useState(false);
  const [slots, setSlots] = useState<SavedBranchSlot[]>(() => loadSavedBranchSlots());
  const [importText, setImportText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    loadSavedBranchSlotsAsync().then((rows) => {
      if (rows.length > 0) setSlots(rows);
    });
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto touch-auto p-4 genesis-scroll">
      <div className="m-auto max-w-xl bg-slate-950 border border-sky-500/40 rounded-2xl p-5 shadow-2xl text-slate-100 space-y-4">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <GitBranch className="text-sky-300" size={18} />
            <h2 className="text-lg font-black text-sky-300">CHECKPOINTS &amp; TIMELINE BRANCHES</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[48px] min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
            Close
          </button>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
          <div className="text-slate-200">
            Save an independent historical checkpoint inside your current Simulation world:
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={branchLabel}
              onChange={(e) => setBranchLabel(e.target.value)}
              className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
              placeholder="Checkpoint / branch name..."
            />
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                const result = await onSaveBranch(branchLabel.trim() || `Year ${world.year}`);
                setStatusMsg(result.message);
                if (result.ok) setSlots(await loadSavedBranchSlotsAsync());
              } finally {
                setSaving(false);
              }
            }}
            className="min-h-[44px] px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold">
            {saving ? 'Saving…' : 'Save Checkpoint'}
          </button>
          </div>
        </div>

        <div className="space-y-2 max-h-[220px] overflow-y-auto pr-2 text-xs genesis-scroll">
          {slots.length === 0 ? (
            <p className="text-slate-300">No saved checkpoints yet.</p>
          ) : (
            slots.map((s) => (
              <div key={s.slotId} className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex justify-between items-center gap-2">
                <div>
                  <div className="font-bold text-white">{s.name} — {s.branchLabel}</div>
                  <div className="text-slate-300">Year {s.year} · Pop {s.population} · Saved {s.savedAt}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const hydrated = hydrateSavedWorld(s.data);
                    if (hydrated) onLoadWorld(hydrated, s.branchLabel);
                    else setStatusMsg('Corrupted save rejected cleanly.');
                  }}
                  className="min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                  Load
                </button>
              </div>
            ))
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
          <div className="flex justify-between items-center">
            <span className="font-bold text-slate-200">Manual Export / Import JSON</span>
            <button
              type="button"
              onClick={() => {
                const json = JSON.stringify(serializeWorldState(world));
                navigator.clipboard?.writeText(json).catch(() => {});
                setImportText(json);
                setStatusMsg('World JSON exported below (and copied if clipboard permitted).');
              }}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 font-semibold">
              Export Current JSON
            </button>
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={2}
            placeholder="Paste exported JSON world snapshot here to import..."
            className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-[11px] text-slate-200 font-mono"
          />
          <div className="flex justify-between items-center">
            <span className="text-[11px] text-amber-300">{statusMsg ?? ''}</span>
            <button
              type="button"
              onClick={() => {
                try {
                  const parsed = JSON.parse(importText);
                  const hydrated = hydrateSavedWorld(parsed);
                  if (hydrated) {
                    onLoadWorld(hydrated, 'Imported JSON');
                  } else {
                    setStatusMsg('Invalid or corrupted world JSON rejected.');
                  }
                } catch {
                  setStatusMsg('Malformed JSON text.');
                }
              }}
              className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">
              Import &amp; Validate
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WorldBoxSettingsModal({
  audioControls,
  graphics,
  onChangeGraphics,
  accessibility,
  onChangeAccessibility,
  world,
  onUpdateSandboxRules,
  onClose,
}: {
  audioControls: React.ReactNode;
  graphics: GraphicsSettings;
  onChangeGraphics: (g: GraphicsSettings) => void;
  accessibility: AccessibilitySettings;
  onChangeAccessibility: (a: AccessibilitySettings) => void;
  world: WorldBoxState;
  onUpdateSandboxRules: (r: SandboxRules) => void;
  onClose: () => void;
}) {
  const [diagReport, setDiagReport] = useState<{
    passed: boolean;
    totalChecks: number;
    passedCount: number;
    failures: string[];
  } | null>(null);

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md overflow-y-auto touch-auto p-4 genesis-scroll">
      <div className="m-auto max-w-lg bg-slate-950 border border-slate-700 rounded-2xl p-5 shadow-2xl text-slate-100">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Settings className="text-amber-300" size={18} />
            <h2 className="text-lg font-black text-amber-300">SETTINGS</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[48px] min-h-[48px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
            Close
          </button>
        </div>

        <div className="space-y-4 text-xs max-h-[min(580px,70dvh)] overflow-y-auto pr-2 genesis-scroll">
          {audioControls}
          <div>
            <div className="font-semibold text-slate-200 mb-2">Graphics Quality Preset</div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {(Object.keys(GRAPHICS_PRESETS_WB) as GraphicsPreset[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onChangeGraphics(GRAPHICS_PRESETS_WB[p])}
                  className={`min-h-[42px] px-2 py-1.5 rounded-lg font-semibold border ${
                    graphics.preset === p
                      ? 'bg-amber-500/25 border-amber-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}>
                  {p}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-300 mt-1.5">
              Terrain {graphics.terrainSegments}×{graphics.terrainSegments} · Shadows {graphics.shadowMapSize}px · Vegetation {Math.round(graphics.vegetationDensity * 100)}%
            </p>
            <p className="mt-1 text-[11px] text-slate-300">Wide map views use a lower render scale. Zoom in to restore the preset’s full detail.</p>
          </div>

          <div className="border-t border-slate-800 pt-3 space-y-2.5">
            <div className="flex flex-wrap justify-between items-center gap-2 bg-slate-900 p-2.5 rounded-lg">
              <span>Target Frame Rate Limiter</span>
              <div className="flex flex-wrap gap-1">
                {([30, 60, 90, 120, 0] as const).map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    onClick={() => onChangeGraphics({...graphics, targetFpsLimit: fps})}
                    className={`px-2 py-1 rounded font-bold border ${
                      graphics.targetFpsLimit === fps
                        ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                        : 'bg-slate-950 text-slate-300 border-slate-700'
                    }`}>
                    {fps === 0 ? 'Unlim' : `${fps}`}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
              <span>Adaptive Graphics Quality (steps down on slow frames)</span>
              <input
                type="checkbox"
                checked={graphics.adaptiveQuality}
                onChange={(e) => onChangeGraphics({...graphics, adaptiveQuality: e.target.checked})}
                className="w-4 h-4 accent-emerald-400"
              />
            </label>

            <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
              <span>Enable Fog of War (Restrict Rival Intel)</span>
              <input
                type="checkbox"
                checked={accessibility.fogOfWar}
                onChange={(e) => onChangeAccessibility({...accessibility, fogOfWar: e.target.checked})}
                className="w-4 h-4 accent-sky-400"
              />
            </label>

            <div>
              <div className="flex justify-between mb-1">
                <span>Simulation Month Pacing (1x)</span>
                <span className="text-emerald-300">{world.sandboxRules.monthDurationSec.toFixed(1)}s / mo</span>
              </div>
              <input
                type="range"
                min={1.5}
                max={8.0}
                step={0.5}
                value={world.sandboxRules.monthDurationSec}
                onChange={(e) =>
                  onUpdateSandboxRules({...world.sandboxRules, monthDurationSec: Number(e.target.value)})
                }
                className="w-full accent-emerald-400"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span>Disaster Intensity Scale</span>
                <span className="text-rose-300">{world.sandboxRules.disasterIntensity.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.25}
                max={2.0}
                step={0.25}
                value={world.sandboxRules.disasterIntensity}
                onChange={(e) =>
                  onUpdateSandboxRules({...world.sandboxRules, disasterIntensity: Number(e.target.value)})
                }
                className="w-full accent-rose-400"
              />
            </div>

            {world.mode === 'sandbox' && (
              <>
                <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
                  <span>Unlimited Divine Powers (Free Terrain, Flora &amp; Disasters)</span>
                  <input
                    type="checkbox"
                    checked={world.sandboxRules.unlimitedResources}
                    onChange={(e) =>
                      onUpdateSandboxRules({...world.sandboxRules, unlimitedResources: e.target.checked})
                    }
                    className="w-4 h-4 accent-emerald-400"
                  />
                </label>
                <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
                  <span>Cheat: Free Instant Research &amp; Levies for Player Civ</span>
                  <input
                    type="checkbox"
                    checked={Boolean(world.sandboxRules.freeCivCheats)}
                    onChange={(e) =>
                      onUpdateSandboxRules({...world.sandboxRules, freeCivCheats: e.target.checked})
                    }
                    className="w-4 h-4 accent-amber-400"
                  />
                </label>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-slate-800 pt-3">
            <div>
              <div className="font-semibold text-slate-200 mb-1.5">Your Faction Color</div>
              <div className="flex flex-wrap gap-1.5">
                {FACTION_COLOR_SWATCHES.map((sw) => (
                  <button
                    key={`p-${sw.hex}`}
                    type="button"
                    title={sw.label}
                    onClick={() => onChangeAccessibility({...accessibility, playerFactionColor: sw.hex})}
                    className={`w-7 h-7 rounded-md border-2 ${
                      accessibility.playerFactionColor === sw.hex ? 'border-white scale-110' : 'border-slate-700'
                    }`}
                    style={{backgroundColor: sw.hex}}
                  />
                ))}
              </div>
            </div>
            <div>
              <div className="font-semibold text-slate-200 mb-1.5">Rival Faction Color</div>
              <div className="flex flex-wrap gap-1.5">
                {FACTION_COLOR_SWATCHES.map((sw) => (
                  <button
                    key={`b-${sw.hex}`}
                    type="button"
                    title={sw.label}
                    onClick={() => onChangeAccessibility({...accessibility, botFactionColor: sw.hex})}
                    className={`w-7 h-7 rounded-md border-2 ${
                      accessibility.botFactionColor === sw.hex ? 'border-white scale-110' : 'border-slate-700'
                    }`}
                    style={{backgroundColor: sw.hex}}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-3 space-y-2">
            <div>
              <div className="flex justify-between mb-1">
                <span>Camera Orbit Sensitivity</span>
                <span className="text-amber-300">{accessibility.mouseSensitivity.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.4}
                step={0.1}
                value={accessibility.mouseSensitivity}
                onChange={(e) => onChangeAccessibility({...accessibility, mouseSensitivity: Number(e.target.value)})}
                className="w-full accent-amber-400"
              />
            </div>

            <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
              <span>Show Kingdom Territory Borders</span>
              <input
                type="checkbox"
                checked={accessibility.showBorders}
                onChange={(e) => onChangeAccessibility({...accessibility, showBorders: e.target.checked})}
                className="w-4 h-4 accent-amber-400"
              />
            </label>

            <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
              <span>Invert Camera Y-Axis</span>
              <input
                type="checkbox"
                checked={accessibility.invertY}
                onChange={(e) => onChangeAccessibility({...accessibility, invertY: e.target.checked})}
                className="w-4 h-4 accent-amber-400"
              />
            </label>

            <label className="flex items-center justify-between bg-slate-900 p-2.5 rounded-lg cursor-pointer">
              <span>Atmospheric Bloom Post-Processing</span>
              <input
                type="checkbox"
                checked={graphics.postProcessing}
                onChange={(e) => onChangeGraphics({...graphics, postProcessing: e.target.checked})}
                className="w-4 h-4 accent-amber-400"
              />
            </label>
          </div>

          <div className="border-t border-slate-800 pt-3 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-sky-300">Developer Verification Lab</span>
              <button
                type="button"
                onClick={() => setDiagReport(runGenesisDiagnostics())}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold">
                Run Regression Suite
              </button>
            </div>
            {diagReport && (
              <div
                className={`rounded-lg p-2.5 border text-[11px] ${
                  diagReport.passed
                    ? 'bg-emerald-950/70 border-emerald-500/60 text-emerald-200'
                    : 'bg-rose-950/70 border-rose-500/60 text-rose-200'
                }`}>
              <div className="font-bold">
                {diagReport.passed
                  ? `ALL PASSED (${diagReport.passedCount}/${diagReport.totalChecks} checks)`
                  : `FAILURES (${diagReport.passedCount}/${diagReport.totalChecks} passed)`}
              </div>
                {diagReport.failures.map((f, idx) => (
                  <div key={idx}>• {f}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ActivityBadge() {
  return <Activity size={14} />;
}
