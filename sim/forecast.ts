import type {
  WhatIfComparison,
  WhatIfIntervention,
  WhatIfOutcomeSnapshot,
  WorldBoxState,
} from '../types';
import {getWorldBrushRadius} from './pricing';
import {advanceSimulationExactMonths} from './scheduler';
import {hydrateSavedWorld, serializeWorldState} from './storage';
import {applyWorldBoxPower, buyKingdomUpgrade} from './worldBoxSim';

export const WHAT_IF_INTERVENTIONS: Array<{id: WhatIfIntervention; label: string; desc: string}> = [
  {id: 'do_nothing', label: 'Do Nothing (Control)', desc: 'Observe baseline autonomous development with zero intervention.'},
  {id: 'create_forest', label: 'Create Dense Forest (XL)', desc: 'Apply validated XL dense Create Forest brush at target.'},
  {id: 'raise_mountain', label: 'Raise Mountain Range (XL)', desc: 'Apply validated XL Mountain brush to uplift ridges & ore.'},
  {id: 'carve_river', label: 'Carve River / Shallows (L)', desc: 'Apply validated L Shallows brush to boost water access.'},
  {id: 'boost_fertility', label: 'Restore Meadow Soil (XL)', desc: 'Apply validated XL Meadow Soil brush to enrich farmland.'},
  {id: 'drop_meteor', label: 'Drop Meteor Near Target', desc: 'Cast validated Meteor power (crater + finite Star-Iron deposit).'},
  {id: 'grant_agronomy', label: 'Research Agronomy (Selected Civ)', desc: 'Start Agronomy research using selected civilization funds & knowledge.'},
  {id: 'introduce_wolves', label: 'Introduce Pack of Wolves (5x)', desc: 'Deploy 5 wolves via validated creature spawn power.'},
];

export function cloneWorldState(state: WorldBoxState): WorldBoxState {
  const serialized = serializeWorldState(state);
  const cloned = hydrateSavedWorld(serialized);
  if (!cloned) {
    throw new Error('Failed to clone WorldBoxState cleanly');
  }
  return cloned;
}

function summarizeSnapshot(
  state: WorldBoxState,
  label: string,
  monthsSimulated: number,
  startEventsLen: number,
): WhatIfOutcomeSnapshot {
  const cities = Object.values(state.cities);
  const kingdoms = Object.values(state.kingdoms);
  const endPopulation = cities.reduce((s, c) => s + c.population, 0);
  const endFood = Math.round(cities.reduce((s, c) => s + c.food, 0));
  const endWater = Math.round(cities.reduce((s, c) => s + c.water, 0));
  const endGold = Math.round(kingdoms.reduce((s, k) => s + k.gold, 0));
  let endTrees = 0;
  for (let i = 0; i < state.trees.length; i++) {
    if (state.trees[i] > 0) endTrees++;
  }
  let activeWars = 0;
  for (const k of kingdoms) {
    if (Object.values(k.relations).some((r) => r === 'war')) activeWars++;
  }
  const newEvCount = Math.max(0, state.events.length - startEventsLen);
  const notableEvents = state.events
    .slice(0, Math.min(5, Math.max(2, newEvCount)))
    .map((e) => `YR ${e.year}: ${e.text}`);

  return {
    label,
    monthsSimulated,
    endPopulation,
    endFood,
    endWater,
    endGold,
    endTrees,
    activeWars: Math.floor(activeWars / 2),
    notableEvents,
  };
}

function resolveTargetKingdom(
  sim: WorldBoxState,
  explicitTargetId?: string | null,
): {valid: boolean; kingdom: WorldBoxState['kingdoms'][string] | null; error?: string} {
  if (explicitTargetId !== undefined && explicitTargetId !== null && explicitTargetId.trim() !== '') {
    const found = sim.kingdoms[explicitTargetId];
    if (!found) {
      return {
        valid: false,
        kingdom: null,
        error: `Invalid target civilization "${explicitTargetId}": kingdom does not exist in this world.`,
      };
    }
    return {valid: true, kingdom: found};
  }
  const fallback =
    (sim.playerKingdomId ? sim.kingdoms[sim.playerKingdomId] : null) ??
    Object.values(sim.kingdoms)[0] ??
    null;
  return {valid: true, kingdom: fallback};
}

function applyInterventionToClone(
  sim: WorldBoxState,
  intervention: WhatIfIntervention,
  targetX: number,
  targetZ: number,
  chosenK: WorldBoxState['kingdoms'][string] | null,
  grantExperimentResources = false,
): {ok: boolean; message: string; grantedResources: boolean} {
  if (intervention === 'do_nothing') {
    return {ok: true, message: 'Baseline control (no intervention).', grantedResources: false};
  }

  let granted = false;
  if (grantExperimentResources && chosenK) {
    chosenK.gold += 150;
    chosenK.essence += 80;
    chosenK.knowledge += 35;
    granted = true;
  }

  const xlRad = getWorldBrushRadius(sim, 'XL');
  const lRad = getWorldBrushRadius(sim, 'L');
  const mRad = getWorldBrushRadius(sim, 'M');
  const actorFaction: 'player' | 'bot' = chosenK?.faction === 'bot' ? 'bot' : 'player';

  if (intervention === 'create_forest') {
    const r = applyWorldBoxPower(sim, 'forest_soil', targetX, targetZ, {sizeKey: 'XL', radius: xlRad, strength: 1.0, quantity: 1, density: 'dense'}, actorFaction);
    return {ok: r.terrainDirty || r.floraDirty === true, message: r.toast ?? 'Forest intervention executed at target coordinates.', grantedResources: granted};
  }
  if (intervention === 'raise_mountain') {
    const r = applyWorldBoxPower(sim, 'mountain', targetX, targetZ, {sizeKey: 'XL', radius: xlRad, strength: 1.5, quantity: 1, density: 'moderate'}, actorFaction);
    return {ok: r.heightsDirty === true || r.terrainDirty, message: r.toast ?? 'Mountain uplift executed at target coordinates.', grantedResources: granted};
  }
  if (intervention === 'carve_river') {
    const r = applyWorldBoxPower(sim, 'shallow_water', targetX, targetZ, {sizeKey: 'L', radius: lRad, strength: 1.5, quantity: 1, density: 'moderate'}, actorFaction);
    return {ok: r.heightsDirty === true || r.terrainDirty, message: r.toast ?? 'River carved at target coordinates.', grantedResources: granted};
  }
  if (intervention === 'boost_fertility') {
    const r = applyWorldBoxPower(sim, 'plains', targetX, targetZ, {sizeKey: 'XL', radius: xlRad, strength: 2.0, quantity: 1, density: 'moderate'}, actorFaction);
    return {ok: r.terrainDirty, message: r.toast ?? 'Soil restored at target coordinates.', grantedResources: granted};
  }
  if (intervention === 'drop_meteor') {
    const r = applyWorldBoxPower(sim, 'meteor', targetX, targetZ, {sizeKey: 'M', radius: mRad, strength: 1.0, quantity: 1, density: 'moderate'}, actorFaction);
    return {ok: r.entitiesChanged, message: r.toast ?? 'Meteor launched at target coordinates.', grantedResources: granted};
  }
  if (intervention === 'grant_agronomy') {
    if (!chosenK) return {ok: false, message: 'No target civilization selected.', grantedResources: granted};
    const r = buyKingdomUpgrade(sim, chosenK.id, 'agronomy');
    return {ok: r.ok, message: r.message, grantedResources: granted};
  }
  if (intervention === 'introduce_wolves') {
    const r = applyWorldBoxPower(sim, 'spawn_wolf', targetX, targetZ, {sizeKey: 'M', radius: mRad, strength: 1.0, quantity: 5, density: 'moderate'}, actorFaction);
    return {ok: r.entitiesChanged, message: r.toast ?? 'Wolves introduced at target coordinates.', grantedResources: granted};
  }

  return {ok: false, message: 'Unknown intervention.', grantedResources: granted};
}

export interface WhatIfOptions {
  targetKingdomId?: string | null;
  grantExperimentResources?: boolean;
  mode?: 'accurate' | 'approximate';
}

/**
 * Synchronous isolated What-If comparison:
 * - Shares `advanceSimulationExactMonths` from `sim/scheduler.ts` so `accurate` mode matches live simulation step-for-step.
 * - Explicitly rejects non-empty invalid `targetKingdomId` instead of silently falling back!
 */
export function runWhatIfComparison(
  liveState: WorldBoxState,
  intervention: WhatIfIntervention,
  targetX: number,
  targetZ: number,
  months = 6,
  options?: WhatIfOptions,
): WhatIfComparison {
  const startEvLen = liveState.events.length;
  const clampedMonths = Math.max(1, Math.min(24, Math.round(months)));
  const mode = options?.mode ?? 'accurate';
  const monthSec = Math.max(0.25, liveState.sandboxRules?.monthDurationSec ?? 5.0);
  const nominalTicksPerMonth = Math.max(1, Math.round(monthSec * 20));
  const ticksPerMonth = mode === 'accurate' ? nominalTicksPerMonth : Math.min(12, nominalTicksPerMonth);

  const baseSim = cloneWorldState(liveState);
  const intSim = cloneWorldState(liveState);
  const def = WHAT_IF_INTERVENTIONS.find((w) => w.id === intervention);
  const label = def?.label ?? intervention;

  const targetRes = resolveTargetKingdom(intSim, options?.targetKingdomId);
  if (!targetRes.valid) {
    const emptySnap = summarizeSnapshot(baseSim, label, 0, startEvLen);
    return {
      interventionLabel: label,
      mode,
      targetKingdomName: null,
      actionOk: false,
      actionMessage: targetRes.error ?? 'Invalid target civilization.',
      grantedResources: false,
      tacticalTicksSimulated: 0,
      baseline: summarizeSnapshot(baseSim, 'Do Nothing (Baseline)', 0, startEvLen),
      intervention: emptySnap,
      caveat: 'Forecast rejected because explicit targetKingdomId does not exist.',
    };
  }

  const totalTac = advanceSimulationExactMonths(baseSim, clampedMonths, mode).tacticalTicksRun;
  const baseline = summarizeSnapshot(baseSim, 'Do Nothing (Baseline)', clampedMonths, startEvLen);

  const actRes = applyInterventionToClone(
    intSim,
    intervention,
    targetX,
    targetZ,
    targetRes.kingdom,
    Boolean(options?.grantExperimentResources),
  );
  advanceSimulationExactMonths(intSim, clampedMonths, mode);
  const intSnap = summarizeSnapshot(intSim, label, clampedMonths, startEvLen);

  const scopeName =
    intervention === 'grant_agronomy'
      ? (targetRes.kingdom?.name ?? null)
      : targetRes.kingdom
        ? `${targetRes.kingdom.name} / Target Area`
        : 'World (Target Area)';

  return {
    interventionLabel: label,
    mode,
    targetKingdomName: scopeName,
    actionOk: actRes.ok,
    actionMessage: actRes.message,
    grantedResources: actRes.grantedResources,
    tacticalTicksSimulated: totalTac,
    baseline,
    intervention: intSnap,
    caveat:
      mode === 'accurate'
        ? `Accurate isolated clone forecast (${monthSec.toFixed(2)}s/mo lockstep 20Hz scheduler, ${totalTac} ticks).`
        : `Accelerated approximate forecast (${ticksPerMonth} tactical ticks/month vs nominal ${nominalTicksPerMonth}). Combat timing is abbreviated.`,
  };
}

/**
 * Non-blocking batched What-If simulator with progress reporting & cancellation.
 */
export async function runWhatIfComparisonAsync(
  liveState: WorldBoxState,
  intervention: WhatIfIntervention,
  targetX: number,
  targetZ: number,
  months: number,
  options: WhatIfOptions | undefined,
  onProgress: (pct: number) => void,
  signal?: {cancelled: boolean},
): Promise<WhatIfComparison | null> {
  const startEvLen = liveState.events.length;
  const clampedMonths = Math.max(1, Math.min(24, Math.round(months)));
  const mode = options?.mode ?? 'accurate';
  const monthSec = Math.max(0.25, liveState.sandboxRules?.monthDurationSec ?? 5.0);
  const nominalTicksPerMonth = Math.max(1, Math.round(monthSec * 20));
  const ticksPerMonth = mode === 'accurate' ? nominalTicksPerMonth : Math.min(12, nominalTicksPerMonth);

  const baseSim = cloneWorldState(liveState);
  const intSim = cloneWorldState(liveState);
  const def = WHAT_IF_INTERVENTIONS.find((w) => w.id === intervention);
  const label = def?.label ?? intervention;

  const targetRes = resolveTargetKingdom(intSim, options?.targetKingdomId);
  if (!targetRes.valid) {
    return {
      interventionLabel: label,
      mode,
      targetKingdomName: null,
      actionOk: false,
      actionMessage: targetRes.error ?? 'Invalid target civilization.',
      grantedResources: false,
      tacticalTicksSimulated: 0,
      baseline: summarizeSnapshot(baseSim, 'Do Nothing (Baseline)', 0, startEvLen),
      intervention: summarizeSnapshot(intSim, label, 0, startEvLen),
      caveat: 'Forecast rejected because explicit targetKingdomId does not exist.',
    };
  }

  const actRes = applyInterventionToClone(
    intSim,
    intervention,
    targetX,
    targetZ,
    targetRes.kingdom,
    Boolean(options?.grantExperimentResources),
  );

  let totalTac = 0;
  for (let m = 0; m < clampedMonths; m++) {
    if (signal?.cancelled) return null;
    totalTac += advanceSimulationExactMonths(baseSim, 1, mode).tacticalTicksRun;
    advanceSimulationExactMonths(intSim, 1, mode);
    onProgress(Math.round(((m + 1) / clampedMonths) * 100));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (signal?.cancelled) return null;

  const baseline = summarizeSnapshot(baseSim, 'Do Nothing (Baseline)', clampedMonths, startEvLen);
  const intSnap = summarizeSnapshot(intSim, label, clampedMonths, startEvLen);
  const scopeName =
    intervention === 'grant_agronomy'
      ? (targetRes.kingdom?.name ?? null)
      : targetRes.kingdom
        ? `${targetRes.kingdom.name} / Target Area`
        : 'World (Target Area)';

  return {
    interventionLabel: label,
    mode,
    targetKingdomName: scopeName,
    actionOk: actRes.ok,
    actionMessage: actRes.message,
    grantedResources: actRes.grantedResources,
    tacticalTicksSimulated: totalTac,
    baseline,
    intervention: intSnap,
    caveat:
      mode === 'accurate'
        ? `Accurate isolated clone forecast (${ticksPerMonth} tactical 20Hz ticks/month).`
        : `Accelerated approximate forecast (${ticksPerMonth} tactical ticks/month vs nominal ${nominalTicksPerMonth}).`,
  };
}
