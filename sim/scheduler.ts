import type {WorldBoxState} from '../types';
import {
  stepWorldMotion,
  stepWorldSimulationTick,
  stepWorldTacticalTick,
  TACTICAL_DT,
  TACTICAL_STEP_MS,
  type StepResult,
} from './worldBoxSim';

export interface SimSchedulerState {
  tacticalAccumMs: number;
  monthAccumMs: number;
  stallBacklogMs: number;
  droppedSubsteps: number;
  totalTacticalTicks: number;
  totalMonthlyTicks: number;
}

export interface SchedulerTickSummary {
  tacticalStepsRun: number;
  monthlyStepsRun: number;
  droppedSubsteps: number;
  combinedResult: StepResult;
}

export const MAX_REAL_DELTA_SEC = 0.25;
export const MAX_STALL_BACKLOG_MS = 15000;
export const MAX_TACTICAL_SUBSTEPS_PER_FRAME = 16;
export const MAX_MONTHLY_SUBSTEPS_PER_FRAME = 6;
const STEP_EPSILON_MS = 1e-6;

export function createSimScheduler(): SimSchedulerState {
  return {
    tacticalAccumMs: 0,
    monthAccumMs: 0,
    stallBacklogMs: 0,
    droppedSubsteps: 0,
    totalTacticalTicks: 0,
    totalMonthlyTicks: 0,
  };
}

export function resetSimScheduler(sched: SimSchedulerState): void {
  sched.tacticalAccumMs = 0;
  sched.monthAccumMs = 0;
  sched.stallBacklogMs = 0;
  sched.droppedSubsteps = 0;
  sched.totalTacticalTicks = 0;
  sched.totalMonthlyTicks = 0;
}

export function syncSchedulerFromWorld(sched: SimSchedulerState, state: WorldBoxState): void {
  if (state.schedulerState) {
    sched.tacticalAccumMs = Number.isFinite(state.schedulerState.tacticalAccumMs)
      ? Math.max(0, state.schedulerState.tacticalAccumMs)
      : 0;
    sched.monthAccumMs = Number.isFinite(state.schedulerState.monthAccumMs)
      ? Math.max(0, state.schedulerState.monthAccumMs)
      : 0;
    sched.stallBacklogMs = Number.isFinite(state.schedulerState.stallBacklogMs)
      ? Math.max(0, state.schedulerState.stallBacklogMs)
      : 0;
  } else {
    state.schedulerState = {
      tacticalAccumMs: sched.tacticalAccumMs,
      monthAccumMs: sched.monthAccumMs,
      stallBacklogMs: sched.stallBacklogMs,
    };
  }
}

/**
 * Single Authoritative Monotonic Fixed-Step Simulation Scheduler.
 * - Tracks exact double-precision milliseconds inside `state.schedulerState` so save/load
 *   resumes mid-month and mid-tick cleanly with zero accumulator loss.
 * - Preserves frame-stall elapsed time in a bounded backlog (`stallBacklogMs <= 15s`) and
 *   drains it smoothly across subsequent frames (`MAX_TACTICAL_SUBSTEPS_PER_FRAME`), never freezing
 *   or silently discarding normal frame stalls.
 * - Keeps `advanceSimulationExactMonths` (used by What-If Forecasts) in 100% lockstep with live ticks,
 *   including fractional durations such as `monthDurationSec = 0.57`.
 */
export function advanceSimulationFixedStep(
  state: WorldBoxState,
  sched: SimSchedulerState,
  rawRealDeltaSec: number,
  simSpeed: number,
  options?: {
    monthDurationSecOverride?: number;
    afterMonthlyStep?: (w: WorldBoxState) => void;
  },
): SchedulerTickSummary {
  const combinedResult: StepResult = {
    terrainDirty: false,
    heightsDirty: false,
    floraDirty: false,
    entitiesChanged: false,
    soundCue: null,
    toast: null,
  };

  if (!Number.isFinite(simSpeed) || simSpeed <= 0 || !Number.isFinite(rawRealDeltaSec) || rawRealDeltaSec <= 0) {
    return {
      tacticalStepsRun: 0,
      monthlyStepsRun: 0,
      droppedSubsteps: 0,
      combinedResult,
    };
  }

  syncSchedulerFromWorld(sched, state);

  const effectiveSpeed = Math.min(8, Math.max(0.1, simSpeed));
  const monthSec = Math.max(
    0.25,
    options?.monthDurationSecOverride ?? state.sandboxRules?.monthDurationSec ?? 5.0,
  );
  const msPerMonth = (Number.isFinite(monthSec) ? monthSec : 5) * 1000;

  // Normal frame portion advances directly; stall excess enters bounded catch-up backlog
  const frameRealSec = Math.min(MAX_REAL_DELTA_SEC, Math.max(0, rawRealDeltaSec));
  const stallExcessMs = Math.max(0, (rawRealDeltaSec - MAX_REAL_DELTA_SEC) * 1000 * effectiveSpeed);
  const combinedBacklogMs = sched.stallBacklogMs + stallExcessMs;
  const overflowMs = Math.max(0, combinedBacklogMs - MAX_STALL_BACKLOG_MS);
  sched.stallBacklogMs = Math.min(MAX_STALL_BACKLOG_MS, combinedBacklogMs);

  const frameSimMs = frameRealSec * 1000 * effectiveSpeed;
  // Drain bounded catch-up from backlog smoothly alongside current frame
  const backlogAllowanceMs = Math.min(sched.stallBacklogMs, Math.max(0, MAX_TACTICAL_SUBSTEPS_PER_FRAME * TACTICAL_STEP_MS - frameSimMs));
  sched.stallBacklogMs -= backlogAllowanceMs;
  sched.tacticalAccumMs += frameSimMs + backlogAllowanceMs;

  const mergeResult = (r: StepResult) => {
    if (r.terrainDirty) combinedResult.terrainDirty = true;
    if (r.heightsDirty) combinedResult.heightsDirty = true;
    if (r.floraDirty) combinedResult.floraDirty = true;
    if (r.entitiesChanged) combinedResult.entitiesChanged = true;
    if (r.soundCue) combinedResult.soundCue = r.soundCue;
    if (r.toast) combinedResult.toast = r.toast;
  };

  let tacticalStepsRun = 0;
  let monthlyStepsRun = 0;
  let droppedThisCall = Math.floor((overflowMs + STEP_EPSILON_MS) / TACTICAL_STEP_MS);
  sched.droppedSubsteps += droppedThisCall;

  while (sched.tacticalAccumMs + STEP_EPSILON_MS >= TACTICAL_STEP_MS) {
    if (tacticalStepsRun >= MAX_TACTICAL_SUBSTEPS_PER_FRAME) {
      // Push remaining unexecuted substeps back into bounded backlog rather than discarding them!
      const leftover = sched.tacticalAccumMs;
      const room = Math.max(0, MAX_STALL_BACKLOG_MS - sched.stallBacklogMs);
      const parked = Math.min(room, leftover);
      sched.stallBacklogMs += parked;
      const overflow = Math.max(0, leftover - parked);
      const dropped = Math.floor((overflow + STEP_EPSILON_MS) / TACTICAL_STEP_MS);
      droppedThisCall += Math.max(0, dropped);
      sched.droppedSubsteps += Math.max(0, dropped);
      sched.tacticalAccumMs = 0;
      break;
    }

    sched.tacticalAccumMs = Math.max(0, sched.tacticalAccumMs - TACTICAL_STEP_MS);
    tacticalStepsRun++;
    sched.totalTacticalTicks++;

    const tr = stepWorldTacticalTick(state, TACTICAL_DT, 1);
    const mr = stepWorldMotion(state, TACTICAL_DT, 1);
    mergeResult(mr);
    mergeResult(tr);

    sched.monthAccumMs += TACTICAL_STEP_MS;
    while (
      sched.monthAccumMs + STEP_EPSILON_MS >= msPerMonth &&
      monthlyStepsRun < MAX_MONTHLY_SUBSTEPS_PER_FRAME
    ) {
      sched.monthAccumMs = Math.max(0, sched.monthAccumMs - msPerMonth);
      monthlyStepsRun++;
      sched.totalMonthlyTicks++;
      const sr = stepWorldSimulationTick(state);
      mergeResult(sr);
      if (options?.afterMonthlyStep) {
        options.afterMonthlyStep(state);
      }
    }
  }

  state.schedulerState = {
    tacticalAccumMs: sched.tacticalAccumMs,
    monthAccumMs: sched.monthAccumMs,
    stallBacklogMs: sched.stallBacklogMs,
  };

  return {
    tacticalStepsRun,
    monthlyStepsRun,
    droppedSubsteps: droppedThisCall,
    combinedResult,
  };
}

/**
 * Advances a cloned world by exact whole months using the SAME `monthAccumMs += TACTICAL_STEP_MS`
 * lockstep loop as `advanceSimulationFixedStep` — exact parity even for fractional `monthDurationSec`
 * such as `0.57s`!
 */
export function advanceSimulationExactMonths(
  state: WorldBoxState,
  months: number,
  mode: 'accurate' | 'approximate' = 'accurate',
): {tacticalTicksRun: number; monthlyTicksRun: number} {
  const monthSec = Math.max(0.25, state.sandboxRules?.monthDurationSec ?? 5.0);
  const msPerMonth = (Number.isFinite(monthSec) ? monthSec : 5) * 1000;
  let monthAccumMs = state.schedulerState?.monthAccumMs ?? 0;

  let tacticalTicksRun = 0;
  let monthlyTicksRun = 0;

  if (mode === 'approximate') {
    const approxTicksPerMonth = Math.min(12, Math.max(1, Math.round(monthSec * 20)));
    for (let m = 0; m < months; m++) {
      for (let t = 0; t < approxTicksPerMonth; t++) {
        stepWorldTacticalTick(state, TACTICAL_DT, 1);
        stepWorldMotion(state, TACTICAL_DT, 1);
        tacticalTicksRun++;
      }
      stepWorldSimulationTick(state);
      monthlyTicksRun++;
    }
    return {tacticalTicksRun, monthlyTicksRun};
  }

  while (monthlyTicksRun < months) {
    stepWorldTacticalTick(state, TACTICAL_DT, 1);
    stepWorldMotion(state, TACTICAL_DT, 1);
    tacticalTicksRun++;
    monthAccumMs += TACTICAL_STEP_MS;

    if (monthAccumMs + STEP_EPSILON_MS >= msPerMonth) {
      monthAccumMs = Math.max(0, monthAccumMs - msPerMonth);
      stepWorldSimulationTick(state);
      monthlyTicksRun++;
    }
  }

  state.schedulerState = {
    tacticalAccumMs: state.schedulerState?.tacticalAccumMs ?? 0,
    monthAccumMs,
    stallBacklogMs: state.schedulerState?.stallBacklogMs ?? 0,
  };

  return {tacticalTicksRun, monthlyTicksRun};
}
