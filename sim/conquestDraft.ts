import type {BotDifficulty, RaceType, VictoryConditionType, WorldTemplateName} from '../types';
import {generateWorldBoxWorld} from './worldBoxGen';

export const MUSTER_DURATION_MS = 45_000;
export const RIVAL_READY_MS = 9_000;

export const ECONOMIES = {
  balanced: 'Balanced reserves',
  agrarian: 'Agrarian · more food and water',
  mining: 'Mining · more stone and ore',
  commerce: 'Commerce · more gold, less food',
} as const;
export const MUSTERS = {
  standard: 'Standard garrison',
  weapons: 'Forged arms · stronger opening troops',
  defense: 'Fortified settlement · armor and stronger buildings',
} as const;
export interface ConquestDraft {
  terrain: WorldTemplateName;
  race: RaceType;
  economy: keyof typeof ECONOMIES;
  muster: keyof typeof MUSTERS;
  difficulty: BotDifficulty;
  victory: VictoryConditionType;
}

export function createDraftConquest(draft: ConquestDraft, seed: number) {
  for (let attempts = 0; attempts < 4; attempts++) {
    const world = generateWorldBoxWorld(draft.terrain, seed + attempts * 17, 0, 1, 0, {
      mode: 'versus_bot', autoStartVersus: true, playerRace: draft.race, botRace: 'auto',
      botDifficulty: draft.difficulty, victoryCondition: draft.victory,
    });
    if (!world.playerKingdomId || !world.botKingdomId) continue;
    const rival = world.kingdoms[world.botKingdomId];
    const rivalEconomy = rival.race === 'elf' ? 'agrarian' : rival.race === 'dwarf' ? 'mining' : 'balanced';
    const rivalMuster = rival.race === 'orc' ? 'weapons' : rival.race === 'dwarf' ? 'defense' : 'standard';
    for (const [id, economy, muster] of [
      [world.playerKingdomId, draft.economy, draft.muster],
      [world.botKingdomId, rivalEconomy, rivalMuster],
    ] as const) {
      const kingdom = world.kingdoms[id];
      const city = world.cities[kingdom.capitalCityId!];
      if (economy === 'agrarian') {
        kingdom.gold -= 30;
        city.food += 46;
        city.water += 18;
      } else if (economy === 'mining') {
        kingdom.gold -= 24;
        city.stone += 30;
        city.ore += 12;
      } else if (economy === 'commerce') {
        kingdom.gold += 34;
        city.food -= 22;
      }

      if (muster === 'standard') {
        kingdom.knowledge += 10;
        continue;
      }
      kingdom.gold -= muster === 'weapons' ? 26 : 35;
      for (const unit of world.units) {
        if (unit.kingdomId !== id || !['soldier', 'archer', 'heavy', 'king'].includes(unit.role)) continue;
        if (muster === 'weapons') unit.damage = Math.round(unit.damage * 1.21);
        else unit.armor += 3;
      }
      if (muster === 'defense') {
        for (const b of world.buildings) {
          if (b.kingdomId !== id || b.kind === 'campfire') continue;
          b.hp = b.maxHp = Math.round(b.maxHp * 1.28);
        }
      }
    }
    world.conquestLoadout = {economy: draft.economy, muster: draft.muster};
    return world;
  }
  return null;
}
