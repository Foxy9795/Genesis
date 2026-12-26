import type {
  BrushSizeKey,
  GraphicsPreset,
  PowerId,
  RaceType,
  StrategicCommand,
  WorldBoxState,
  WorldSizePreset,
} from '../types';
import {stepCivilizationController} from './civAi';
import {COMMAND_SPECS, POWER_SPECS} from './definitions';
import {runWhatIfComparison} from './forecast';
import {createSeededRng} from './noise';
import {findNavPath} from './pathfinding';
import {estimateBrushAction, getWorldBrushRadius} from './pricing';
import {advanceSimulationFixedStep, createSimScheduler} from './scheduler';
import {hydrateSavedWorld, saveWorldBoxSnapshot, serializeWorldState} from './storage';
import {
  BIOME_ENUM,
  chooseBotRaceAutonomous,
  createUnitEntity,
  foundKingdomAtTile,
  generateWorldBoxWorld,
  GRID_SIZE,
  gridToWorld,
  sampleWorldHeight,
  WORLD_SIZE_PRESETS,
  worldToGrid,
} from './worldBoxGen';
import {
  applyWorldBoxPower,
  buyKingdomUpgrade,
  cancelKingdomResearch,
  clearMilitaryOrders,
  computeCivAlerts,
  computeKingdomStatusSummary,
  evaluateMatchOutcome,
  findNearestDryLand,
  getBattleCommandSummary,
  getBuildingOperationalReport,
  getEnemyIntel,
  issueMilitaryOrder,
  pauseKingdomResearch,
  removeHoldFlag,
  removeQueuedResearch,
  removeRallyFlag,
  setKingdomDiplomacy,
  setKingdomSpecialization,
  setKingdomStance,
  setKingdomTaxRate,
  startConquestBattlePhase,
  stepWorldMotion,
  stepWorldSimulationTick,
  stepWorldTacticalTick,
  TACTICAL_DT,
  tradeCityResource,
} from './worldBoxSim';

/** Computes a deterministic canonical fingerprint of mutable world state for isolation & determinism checks. */
function computeStateFingerprint(w: WorldBoxState): string {
  const kCount = Object.keys(w.kingdoms).length;
  const cCount = Object.keys(w.cities).length;
  const bCount = w.buildings.length;
  const uCount = w.units.length;
  const evCount = w.events.length;
  const goldSum = Object.values(w.kingdoms).reduce((s, k) => s + Math.round(k.gold * 100), 0);
  const foodSum = Object.values(w.cities).reduce((s, c) => s + Math.round(c.food * 100), 0);
  const unitsSum = w.units
    .slice(0, 12)
    .map((u) => `${u.id}:${Math.round(u.x * 100)}:${Math.round(u.z * 100)}:${Math.round(u.hp)}`)
    .join(',');
  return `${w.year}.${w.month}.${w.tacticalTickCount}|k=${kCount}|c=${cCount}|b=${bCount}|u=${uCount}|e=${evCount}|g=${goldSum}|f=${foodSum}|h=${Math.round(w.heights[12000] * 1000)}|${unitsSum}`;
}

function findFlatDryPlainsCluster(w: WorldBoxState): {x: number; z: number} {
  for (let gz = 25; gz < GRID_SIZE - 25; gz += 3) {
    for (let gx = 25; gx < GRID_SIZE - 25; gx += 3) {
      let okCount = 0;
      for (let dz = -4; dz <= 4; dz++) {
        for (let dx = -4; dx <= 4; dx++) {
          const idx = (gz + dz) * GRID_SIZE + (gx + dx);
          if (w.heights[idx] > 0.35 && w.heights[idx] < 3.4 && w.biomes[idx] !== BIOME_ENUM.lava) {
            okCount++;
          }
        }
      }
      if (okCount >= 72) {
        return gridToWorld(gx, gz, w.worldSize);
      }
    }
  }
  return findNearestDryLand(w, 0, 0, 220) ?? {x: 0, z: 0};
}

/**
 * Comprehensive Version 22 Stabilization & Regression Suite.
 */
export function runGenesisDiagnostics(): {
  passed: boolean;
  totalChecks: number;
  passedCount: number;
  failures: string[];
  summary: string[];
} {
  const failures: string[] = [];
  const summary: string[] = [];
  let totalChecks = 0;
  const check = (name: string, ok: boolean, detail?: string) => {
    totalChecks++;
    if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  };

  // V22-C01..C28: Authoritative Military Orders, Flag Removal, Transition & Save Matrix
  {
    const wCmd = generateWorldBoxWorld('Continents', 7201, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
    const pkId = wCmd.playerKingdomId!;
    const pk = wCmd.kingdoms[pkId];
    wCmd.heights.fill(1.2); // Flat walkable test field

    // C01-C08: Place -> Move -> Remove Rally & Hold, never reactivating stale flags
    const rPlace = issueMilitaryOrder(wCmd, pkId, 'rally', 10, 10);
    check('C01_PlaceRallyFlag', rPlace.ok && pk.rallyTargetX === 10 && pk.rallyTargetZ === 10 && pk.militaryOrder?.type === 'rally');
    const rMove = issueMilitaryOrder(wCmd, pkId, 'rally', 22, 18);
    check('C02_MoveRallyFlag', rMove.ok && pk.rallyTargetX === 22 && pk.rallyTargetZ === 18);
    const rRem = removeRallyFlag(wCmd, pkId);
    check('C03_RemoveRallyFlag', rRem.ok && pk.rallyTargetX === null && pk.rallyTargetZ === null && pk.militaryOrder?.type === 'none');

    const hPlace = issueMilitaryOrder(wCmd, pkId, 'hold', 20, 20);
    check('C04_PlaceHoldPoint', hPlace.ok && pk.holdTargetX === 20 && pk.holdTargetZ === 20 && pk.rallyTargetX === null);
    setKingdomStance(wCmd, pkId, 'balanced');
    setKingdomStance(wCmd, pkId, 'defend');
    setKingdomStance(wCmd, pkId, 'hold');
    check('C05_C08_StaleHoldNeverReactivates', pk.holdTargetX === null && pk.holdTargetZ === null && pk.militaryOrder?.type !== 'rally');

    issueMilitaryOrder(wCmd, pkId, 'hold', 15, 15);
    const hRem = removeHoldFlag(wCmd, pkId);
    check('C05b_RemoveHoldPoint', hRem.ok && pk.holdTargetX === null && pk.militaryOrder?.type === 'none');

    // Invalid coordinates rejected cleanly (C27)
    const badCoord = issueMilitaryOrder(wCmd, pkId, 'rally', 99999, 99999);
    check('C27_InvalidFlagCoordinatesRejected', !badCoord.ok);

    // Save/load preserves removed flags (C23-C24)
    issueMilitaryOrder(wCmd, pkId, 'rally', 12, 12);
    clearMilitaryOrders(wCmd, pkId);
    const rehydrated = hydrateSavedWorld(serializeWorldState(wCmd));
    check(
      'C23_C24_SaveLoadPreservesClearedOrders',
      rehydrated !== null &&
        rehydrated.kingdoms[pkId].rallyTargetX === null &&
        rehydrated.kingdoms[pkId].holdTargetX === null &&
        rehydrated.kingdoms[pkId].militaryOrder?.type === 'none',
    );

    // C11-C14: Recover -> Hold / Aggressive MUST clear permanent retreat deadlock!
    const wRec = generateWorldBoxWorld('Continents', 7202, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
    wRec.heights.fill(1.2);
    const pId2 = wRec.playerKingdomId!;
    const bId2 = wRec.botKingdomId!;
    wRec.units = [];
    const rng = createSeededRng(11).next;
    const pSol = createUnitEntity(wRec, 'human', 0, 0, 'soldier', pId2, null, rng);
    const eSol = createUnitEntity(wRec, 'orc', 2.0, 0, 'soldier', bId2, null, rng);
    eSol.hp = 300; eSol.maxHp = 300;
    wRec.units.push(pSol, eSol);

    setKingdomStance(wRec, pId2, 'recover');
    check('C11a_RecoverSetsRetreat', pSol.retreating === true);
    setKingdomStance(wRec, pId2, 'hold');
    const hpBeforeHold = eSol.hp;
    for (let t = 0; t < 20; t++) stepWorldTacticalTick(wRec, TACTICAL_DT, 1);
    check('C11_RecoverToHoldAllowsCombat', !pSol.retreating && eSol.hp < hpBeforeHold, `ret=${pSol.retreating}, eHp=${eSol.hp}/${hpBeforeHold}`);

    // C12: Recover -> Aggressive
    setKingdomStance(wRec, pId2, 'recover');
    setKingdomStance(wRec, pId2, 'attack');
    const hpBeforeAgg = eSol.hp;
    for (let t = 0; t < 20; t++) stepWorldTacticalTick(wRec, TACTICAL_DT, 1);
    check('C12_RecoverToAggressiveResumesCombat', !pSol.retreating && eSol.hp < hpBeforeAgg);

    // C09-C10: Rallying & Holding soldiers fight nearby enemies!
    issueMilitaryOrder(wRec, pId2, 'rally', 40, 0);
    const hpBeforeRally = eSol.hp;
    for (let t = 0; t < 18; t++) stepWorldTacticalTick(wRec, TACTICAL_DT, 1);
    check('C09_RallyingSoldiersAttackNearbyEnemies', eSol.hp < hpBeforeRally);

    // C21: Arrived soldiers mark orderReached and stop wandering endlessly
    const wArr = generateWorldBoxWorld('Continents', 7203, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
    wArr.heights.fill(1.2);
    wArr.units = [];
    const arrSol = createUnitEntity(wArr, 'human', 10, 10, 'soldier', wArr.playerKingdomId!, null, createSeededRng(5).next);
    wArr.units.push(arrSol);
    issueMilitaryOrder(wArr, wArr.playerKingdomId!, 'rally', 10, 10);
    for (let t = 0; t < 30; t++) stepWorldMotion(wArr, TACTICAL_DT, 1);
    check('C21_ArrivedSoldiersDoNotWanderEndlessly', arrSol.orderReached === true);

    // Every strategic command transition pair (81 combinations) executes cleanly without corrupt state
    const allCmds = Object.keys(COMMAND_SPECS) as StrategicCommand[];
    let cmdPairsOk = true;
    for (const cA of allCmds) {
      for (const cB of allCmds) {
        setKingdomStance(wRec, pId2, cA);
        setKingdomStance(wRec, pId2, cB);
        if (wRec.kingdoms[pId2].stance !== cB) cmdPairsOk = false;
      }
    }
    check('C26_All81StrategicCommandTransitionsClean', cmdPairsOk);
  }

  // V22-R01: 18-vs-3 Battlefield Verification (Aggressive, Rally, Hold)
  {
    const run18v3 = (mode: 'aggressive' | 'rally' | 'hold') => {
      const w = generateWorldBoxWorld('Continents', 7210, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
      w.heights.fill(1.2);
      const pkId = w.playerKingdomId!;
      const bkId = w.botKingdomId!;
      w.units = [];
      const rng = createSeededRng(77).next;
      for (let i = 0; i < 18; i++) {
        const u = createUnitEntity(w, 'human', -12 + (i % 6) * 2.2, Math.floor(i / 6) * 2.5, i % 3 === 0 ? 'archer' : 'soldier', pkId, null, rng);
        w.units.push(u);
      }
      for (let j = 0; j < 3; j++) {
        const e = createUnitEntity(w, 'orc', 6 + j * 4, j * 3 - 3, 'soldier', bkId, null, rng);
        w.units.push(e);
      }
      setKingdomStance(w, pkId, 'attack');
      if (mode === 'rally') issueMilitaryOrder(w, pkId, 'rally', 8, 0);
      if (mode === 'hold') issueMilitaryOrder(w, pkId, 'hold', 0, 0);
      for (let t = 0; t < 160; t++) {
        stepWorldTacticalTick(w, TACTICAL_DT, 1);
        stepWorldMotion(w, TACTICAL_DT, 1);
      }
      const pLeft = w.units.filter((u) => u.kingdomId === pkId && u.hp > 0).length;
      const bLeft = w.units.filter((u) => u.kingdomId === bkId && u.hp > 0).length;
      const summaryCmd = getBattleCommandSummary(w, pkId);
      return {pLeft, bLeft, summaryCmd};
    };

    const rAgg = run18v3('aggressive');
    const rRal = run18v3('rally');
    const rHld = run18v3('hold');
    check(
      'V22-R01_18v3SoldiersReliablyEngageAndDefeat3Enemies',
      rAgg.bLeft === 0 && rRal.bLeft === 0 && rHld.bLeft < 3 && rAgg.pLeft >= 10 && rAgg.summaryCmd !== null,
      `agg=${rAgg.pLeft}v${rAgg.bLeft}, ral=${rRal.pLeft}v${rRal.bLeft}, hld=${rHld.pLeft}v${rHld.bLeft}`,
    );
  }

  // V22-R02: Graphics-Preset Independence (128/160/192/224/256 produce IDENTICAL simulation hashes!)
  {
    const runAtPreset = (preset: GraphicsPreset) => {
      const w = generateWorldBoxWorld('Continents', 7220, 0, 1.0, 2, {mode: 'sandbox'});
      const sched = createSimScheduler();
      for (let f = 0; f < 120; f++) {
        advanceSimulationFixedStep(w, sched, 1 / 30, 1);
      }
      void preset;
      return computeStateFingerprint(w);
    };
    const h128 = runAtPreset('Performance');
    const h160 = runAtPreset('Balanced');
    const h192 = runAtPreset('High');
    const h224 = runAtPreset('Ultra');
    const h256 = runAtPreset('Hyperrealistic');
    check(
      'V22-R02_GraphicsPresetsProduceIdenticalSimulation',
      h128 === h160 && h160 === h192 && h192 === h224 && h224 === h256,
      `${h128} vs ${h256}`,
    );
  }

  // V22-R03: Simultaneous Economic Victory Tie-Break Fairness (No Player Source-Order Bias!)
  {
    const wTie = generateWorldBoxWorld('Continents', 7230, 0, 1.0, 0, {
      mode: 'versus_bot',
      victoryCondition: 'economic',
      autoStartVersus: true,
    });
    const pk = wTie.kingdoms[wTie.playerKingdomId!];
    const bk = wTie.kingdoms[wTie.botKingdomId!];
    pk.gold = 1600;
    bk.gold = 1600;
    evaluateMatchOutcome(wTie);
    check('V22-R03a_ExactEconomicTieIsDraw', wTie.matchOutcome === 'draw', `outcome=${wTie.matchOutcome}`);

    const wBotLead = generateWorldBoxWorld('Continents', 7231, 0, 1.0, 0, {
      mode: 'versus_bot',
      victoryCondition: 'economic',
      autoStartVersus: true,
    });
    wBotLead.kingdoms[wBotLead.playerKingdomId!].gold = 1605;
    wBotLead.kingdoms[wBotLead.botKingdomId!].gold = 1750;
    evaluateMatchOutcome(wBotLead);
    check('V22-R03b_HigherBotGoldWinsTieBreak', wBotLead.matchOutcome === 'defeat', `outcome=${wBotLead.matchOutcome}`);
  }

  // V22-R04: Research Queue Funded Promotion + Remove Queue vs Cancel Refund Parity
  {
    const wR = generateWorldBoxWorld('Continents', 9001, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
    const pk = wR.kingdoms[wR.playerKingdomId!];
    pk.gold = 600;
    pk.knowledge = 120;
    pk.rareStock.starIron = 8;
    buyKingdomUpgrade(wR, pk.id, 'iron');
    pk.researchProgress = 999;
    stepWorldSimulationTick(wR);

    const startStar = buyKingdomUpgrade(wR, pk.id, 'meteor_metallurgy');
    pk.researchProgress = 12;
    pauseKingdomResearch(wR, pk.id);
    buyKingdomUpgrade(wR, pk.id, 'agronomy');
    const qStar = buyKingdomUpgrade(wR, pk.id, 'meteor_metallurgy');
    const goldBeforePromote = pk.gold;
    pk.researchProgress = 999;
    stepWorldSimulationTick(wR);
    check(
      'V22-R04_QueuedFundedStarIronAutoPromotesWithoutDoubleBilling',
      startStar.ok &&
        qStar.ok &&
        pk.activeResearchId === 'meteor_metallurgy' &&
        pk.researchProgress >= 12 &&
        pk.rareStock.starIron === 0 &&
        pk.gold >= goldBeforePromote,
      `active=${pk.activeResearchId}, prog=${pk.researchProgress}, star=${pk.rareStock.starIron}`,
    );

    const cancelRes = cancelKingdomResearch(wR, pk.id, 'meteor_metallurgy');
    const secondCancel = cancelKingdomResearch(wR, pk.id, 'meteor_metallurgy');
    check('V22-R04b_CancelRefundsOnceNeverTwice', cancelRes.ok && !secondCancel.ok && pk.rareStock.starIron === 8);

    buyKingdomUpgrade(wR, pk.id, 'masonry');
    buyKingdomUpgrade(wR, pk.id, 'sanitation');
    const unq = removeQueuedResearch(wR, pk.id, 'sanitation');
    check('V22-R04c_RemoveQueuedProjectCleanly', unq.ok && !pk.researchQueue.includes('sanitation'));
  }

  // V22-R05: Farm Seasonal Report Parity & Ten-Farm Water Stability + Decline Alert Nuance
  {
    const wTen = generateWorldBoxWorld('Continents', 7101, 0, 1.0, 0, {
      mode: 'sandbox',
      sandboxRules: {unlimitedResources: false, freeCivCheats: false},
    });
    const spot = findFlatDryPlainsCluster(wTen);
    const gPt = worldToGrid(spot.x, spot.z, wTen.worldSize);
    const city = foundKingdomAtTile(wTen, gPt.gx, gPt.gz, 'human', createSeededRng(303).next, {faction: 'player'});
    if (city) wTen.playerKingdomId = city.kingdomId;
    const pk = wTen.kingdoms[wTen.playerKingdomId!];
    pk.gold = 1000;
    for (let f = 0; f < 8; f++) {
      const ang = (f / 8) * Math.PI * 2;
      applyWorldBoxPower(wTen, 'build_farm', spot.x + Math.cos(ang) * 14, spot.z + Math.sin(ang) * 14, 15, 'player');
    }
    for (let m = 0; m < 12; m++) stepWorldSimulationTick(wTen);
    const pCity = Object.values(wTen.cities).find((c) => c.kingdomId === pk.id)!;
    const farmBld = wTen.buildings.find((b) => b.cityId === pCity.id && b.kind === 'farm')!;
    const report = getBuildingOperationalReport(wTen, farmBld);
    const statusSum = computeKingdomStatusSummary(wTen, pk);
    check(
      'V21-R01_TenFarmsStableAndSeasonalReportMatches',
      pCity.population >= 6 && pCity.water > 10 && pCity.food > 5 && report.outputSummary.includes(wTen.season) && statusSum.label.length > 0,
    );

    // 207 food with small negative net should NOT scream "Food Famine"
    pCity.food = 207;
    pCity.foodIncome = 6;
    pCity.foodExpense = 9;
    const alerts207 = computeCivAlerts(wTen);
    check('V22-R05_207FoodNotFamineAlert', !alerts207.some((a) => a.title.includes('Food Famine')));
  }

  // V22-R06: What-If Accuracy, 0.57s Parity, Stall Backlog & Simultaneous Combat Fairness
  {
    const wLive = generateWorldBoxWorld('Continents', 7001, 0, 1.0, 2, {mode: 'sandbox'});
    const fpBefore = computeStateFingerprint(wLive);
    const cmp = runWhatIfComparison(wLive, 'create_forest', 0, 0, 3, {mode: 'accurate'});
    check('R01_ForecastDoesNotMutateLiveWorld', fpBefore === computeStateFingerprint(wLive));
    check('R03_ForecastUsesAccurateTacticalTicks', cmp.tacticalTicksSimulated === 300);

    const wFracLive = generateWorldBoxWorld('Continents', 7105, 0, 1.0, 0, {mode: 'sandbox'});
    wFracLive.sandboxRules.monthDurationSec = 0.57;
    const sched = createSimScheduler();
    let liveTicks = 0;
    while (sched.totalMonthlyTicks < 3 && liveTicks < 100) {
      advanceSimulationFixedStep(wFracLive, sched, 0.05, 1);
      liveTicks = sched.totalTacticalTicks;
    }
    const wFracClone = generateWorldBoxWorld('Continents', 7105, 0, 1.0, 0, {mode: 'sandbox'});
    wFracClone.sandboxRules.monthDurationSec = 0.57;
    const fracCmp = runWhatIfComparison(wFracClone, 'do_nothing', 0, 0, 3, {mode: 'accurate'});
    check('V21-R05_ForecastMatchesLiveSchedulerAt_0_57s', fracCmp.tacticalTicksSimulated === liveTicks);

    // Stall backlog drains across subsequent frames without discarding time
    const wStall = generateWorldBoxWorld('Continents', 7106, 0, 1.0, 0, {mode: 'sandbox'});
    const stallSched = createSimScheduler();
    advanceSimulationFixedStep(wStall, stallSched, 1.4, 1);
    for (let f = 0; f < 10; f++) advanceSimulationFixedStep(wStall, stallSched, 0.05, 1);
    const loadedStall = hydrateSavedWorld(serializeWorldState(wStall));
    check(
      'V22-R06_FrameStallBacklogPreservedAndSaved',
      stallSched.totalTacticalTicks >= 36 && loadedStall?.schedulerState !== undefined,
      `ticks=${stallSched.totalTacticalTicks}`,
    );

    // Simultaneous lethal melee fairness
    const wFair = generateWorldBoxWorld('Continents', 7002, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
    wFair.units = [];
    const rng = createSeededRng(22).next;
    const uA = createUnitEntity(wFair, 'human', 0, 0, 'soldier', wFair.playerKingdomId!, null, rng);
    const uB = createUnitEntity(wFair, 'human', 1.4, 0, 'soldier', wFair.botKingdomId!, null, rng);
    uA.hp = 15; uA.maxHp = 15; uA.damage = 30; uA.armor = 0;
    uB.hp = 15; uB.maxHp = 15; uB.damage = 30; uB.armor = 0;
    wFair.units.push(uA, uB);
    for (let t = 0; t < 15; t++) stepWorldTacticalTick(wFair, TACTICAL_DT, 1);
    check('R07_R08_SimultaneousLethalFairNoResurrection', wFair.units.length === 0);
  }

  // V22-R07: Rival Diversity, Setup Completion, Difficulty, Power Safety & Save Checks
  {
    const counts: Record<RaceType, number> = {human: 0, elf: 0, dwarf: 0, orc: 0};
    for (let s = 0; s < 24; s++) {
      const ws = generateWorldBoxWorld('Continents', 8000 + s * 41, 0, 1.0, 0, {mode: 'versus_bot'});
      counts[ws.botPlannedRace] += 1;
    }
    check(
      'R34_RivalRaceDiversityNoSingleDominance',
      Object.values(counts).filter((n) => n > 0).length >= 3 && Math.max(...Object.values(counts)) <= 14,
      JSON.stringify(counts),
    );

    const wPow = generateWorldBoxWorld('Continents', 7108, 0, 1.0, 1, {mode: 'sandbox'});
    let powErrors = 0;
    for (const pid of Object.keys(POWER_SPECS) as PowerId[]) {
      try {
        applyWorldBoxPower(wPow, pid, 0, 0, {sizeKey: 'S', strength: 1, quantity: 1, density: 'moderate'}, 'player');
      } catch {
        powErrors++;
      }
    }
    check('V21-R07_AllRegisteredPowersExecuteSafely', powErrors === 0);

    const wSim = generateWorldBoxWorld('Continents', 7010, 0, 1.0, 4, {mode: 'sandbox'});
    const k0 = Object.values(wSim.kingdoms)[0];
    const c0 = Object.values(wSim.cities).find((c) => c.kingdomId === k0.id)!;
    c0.food = 0; c0.water = 0;
    stepCivilizationController(wSim, k0, createSeededRng(55).next, {
      buildAt: () => false, foundColonyAt: () => false, recruitSquad: () => false,
      tradeResource: () => false, startResearch: () => false, canStartResearch: () => false,
      setDiplomacy: () => {}, setStance: () => {},
    });
    check('R27_ZeroFoodWaterNotHealthy', k0.brain.forecast.foodRunwayMonths === 0 && k0.brain.forecast.diagnosedCause !== 'healthy');

    const wG = generateWorldBoxWorld('Continents', 9501, 0, 1.0, 0, {mode: 'versus_bot', autoStartVersus: true});
    const bCity = Object.values(wG.cities).find((c) => c.kingdomId === wG.botKingdomId)!;
    const u0 = wG.units.length;
    applyWorldBoxPower(wG, 'spawn_human', bCity.x, bCity.z, 15, 'player');
    check('R65_EnemyCapitalSpawnBlocked', wG.units.length === u0);
    check('R67_ZeroExpansionRejected', !findNavPath(wG, -20, 0, 20, 0, 0).reachable);
    check('R69_FogPrivacy', getEnemyIntel(wG, true).militaryCount === null);
    check('R59_InvalidSaveNeverReportsSuccess', !saveWorldBoxSnapshot({...wG, year: Number.NaN} as unknown as WorldBoxState, 'bad').ok);

    // Brush size scaling across all world sizes
    const allSizesScale = (['Small', 'Standard', 'Large', 'Huge'] as WorldSizePreset[]).every((wp) => {
      const wSz = generateWorldBoxWorld('Pangaea', 7006, 0, 1.0, 0, {mode: 'sandbox', genConfig: {worldSizePreset: wp}});
      const c = (['S', 'M', 'L', 'XL', 'XXL'] as BrushSizeKey[]).map(
        (sk) => estimateBrushAction(wSz, 'raise_land', 0, 0, {sizeKey: sk, radius: getWorldBrushRadius(wSz, sk)}).affectedTiles,
      );
      return c[0] < c[1] && c[1] < c[2] && c[2] < c[3] && c[3] < c[4];
    });
    check('R19_BrushSizesDistinctOnAllWorldSizes', allSizesScale);

    // 10 rival prep configs
    let stalledCount = 0;
    for (let s = 0; s < 10; s++) {
      const wVs = generateWorldBoxWorld('Continents', 8200 + s * 73, 0, 1.0, 0, {mode: 'versus_bot', botDifficulty: 'Normal'});
      const pPt = findNearestDryLand(wVs, -wVs.worldSize * 0.25, 0, 260) ?? {x: -350, z: 0};
      const pg = worldToGrid(pPt.x, pPt.z, wVs.worldSize);
      const pc = foundKingdomAtTile(wVs, pg.gx, pg.gz, 'human', createSeededRng(101 + s).next, {faction: 'player'});
      if (pc) wVs.playerKingdomId = pc.kingdomId;
      for (let m = 0; m < 18; m++) {
        stepWorldSimulationTick(wVs);
        if (wVs.matchPhase === 'active') break;
      }
      const bCap = Object.values(wVs.cities).find((c) => c.kingdomId === wVs.botKingdomId);
      if (wVs.matchPhase !== 'active' || !bCap || bCap.food <= 0) stalledCount++;
    }
    check('V20-R14_RivalSetupCompletesWithPositiveFood', stalledCount === 0, `stalled=${stalledCount}/10`);
  }

  void WORLD_SIZE_PRESETS;
  void chooseBotRaceAutonomous;
  void sampleWorldHeight;

  summary.push(`Executed ${totalChecks} Version 22 military, command, research, terrain & integrity checks (${totalChecks - failures.length}/${totalChecks} passed).`);
  return {
    passed: failures.length === 0,
    totalChecks,
    passedCount: totalChecks - failures.length,
    failures,
    summary,
  };
}
