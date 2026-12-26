import {performance} from 'node:perf_hooks';
import {createSeededRng} from '../sim/noise';
import {analyzeTerritoryProfile, generateWorldBoxWorld, pickStrategicZoneCapitalTile, foundKingdomAtTile, GRID_SIZE} from '../sim/worldBoxGen';
import {stepWorldMotion, stepWorldSimulationTick, stepWorldTacticalTick} from '../sim/worldBoxSim';

const percentile = (samples: number[], p: number) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3));
};

const templates = ['Continents', 'Archipelago', 'Ring Atoll', 'Pangaea', 'Twin Realms', 'Frozen North', 'Volcanic Caldera'] as const;
const profiles = [];
for (const template of templates) {
  for (let i = 0; i < 24; i++) {
    const w = generateWorldBoxWorld(template, 8000 + i * 41, 0, 1, 0, {mode: 'versus_bot'});
    const p = analyzeTerritoryProfile(w, 2);
    profiles.push({template, seed: w.seed, race: w.botPlannedRace, arable: p.fertileTiles/p.usableTiles, forest: p.forestTiles/p.usableTiles, mountain: p.mountainTiles/p.usableTiles, ore: p.oreTiles/p.usableTiles, coast: p.freshwaterScore/p.usableTiles});
  }
}
const preparation = [];
for (const difficulty of ['Normal', 'Hard', 'Brutal'] as const) {
  for (let i = 0; i < 14; i++) {
    const seed = 8200 + i * 73;
    const w = generateWorldBoxWorld('Continents', seed, 0, 1, 0, {mode: 'versus_bot', botDifficulty: difficulty});
    const capital = pickStrategicZoneCapitalTile(w, 1, 'human', createSeededRng(seed).next);
    if (capital < 0) throw new Error('No player starting site');
    const g = {gx: capital % GRID_SIZE, gz: Math.floor(capital / GRID_SIZE)};
    const player = foundKingdomAtTile(w, g.gx, g.gz, 'human', createSeededRng(seed + 1).next, {faction: 'player'});
    if (!player) throw new Error('Player foundation failed');
    w.playerKingdomId = player.kingdomId;
    let months = 0;
    while (months < 20 && w.matchPhase === 'setup') {
      stepWorldSimulationTick(w);
      months++;
    }
    const bot = w.botKingdomId ? w.kingdoms[w.botKingdomId] : null;
    const city = Object.values(w.cities).find((c) => c.kingdomId === bot?.id);
    preparation.push({seed, difficulty, active: w.matchPhase === 'active', months, race: bot?.race, food: city?.food, water: city?.water, population: city?.population, research: bot?.upgrades.length, gold: bot?.gold, army: w.units.filter((u) => u.kingdomId === bot?.id && ['soldier','archer','heavy','king'].includes(u.role)).length});
  }
}
const survival = [];
for (const seed of [7010, 42077]) {
  const w = generateWorldBoxWorld('Continents', seed, 0, 1, 4);
  let observations = 0;
  let noFood = 0;
  let noWater = 0;
  for (let month = 0; month < 60; month++) {
    stepWorldSimulationTick(w);
    for (const city of Object.values(w.cities)) {
      observations++;
      if (city.food <= 0) noFood++;
      if (city.water <= 0) noWater++;
    }
  }
  survival.push({seed, months: 60, cityMonthObservations: observations, noFood, noWater, cities: Object.keys(w.cities).length});
}
const performanceWorld = generateWorldBoxWorld('Continents', 42077, 0, 1, 12);
const timings = {tactical: [] as number[], motion: [] as number[], monthly: [] as number[]};
const measure = (name: keyof typeof timings, fn: () => unknown) => {
  const t = performance.now();
  fn();
  timings[name].push(performance.now() - t);
};
for (let i = 0; i < 2400; i++) {
  measure('tactical', () => stepWorldTacticalTick(performanceWorld));
  measure('motion', () => stepWorldMotion(performanceWorld));
  if (i % 100 === 99) measure('monthly', () => stepWorldSimulationTick(performanceWorld));
}
console.log(JSON.stringify({profiles, preparation, survival, performance: Object.fromEntries(Object.entries(timings).map(([key, samples]) => [key, {n: samples.length, meanMs: Number((samples.reduce((sum, ms) => sum + ms, 0) / samples.length).toFixed(3)), medianMs: percentile(samples, .5), p95Ms: percentile(samples, .95), p99Ms: percentile(samples, .99), maxMs: percentile(samples, 1)}]))}, null, 2));
