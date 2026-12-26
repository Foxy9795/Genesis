import type {WorldBoxState} from '../types';

export interface SightSource {
  x: number;
  z: number;
  range: number;
}

function getKingdomSightSources(world: WorldBoxState, kingdomId: string | null): SightSource[] {
  if (!kingdomId) return [];
  const sources: SightSource[] = [];
  for (const city of Object.values(world.cities)) {
    if (city.kingdomId === kingdomId) sources.push({x: city.x, z: city.z, range: 160});
  }
  for (const unit of world.units) {
    if (unit.kingdomId === kingdomId && unit.hp > 0) {
      sources.push({x: unit.x, z: unit.z, range: unit.role === 'scout' ? 140 : 85});
    }
  }
  for (const ship of world.ships) {
    if (ship.kingdomId === kingdomId) sources.push({x: ship.x, z: ship.z, range: 95});
  }
  return sources;
}

export function getPlayerSightSources(world: WorldBoxState): SightSource[] {
  return getKingdomSightSources(world, world.playerKingdomId);
}

export function createKingdomVisibility(world: WorldBoxState, kingdomId: string | null): (x: number, z: number) => boolean {
  const sources = getKingdomSightSources(world, kingdomId);
  return (x, z) => sources.some((source) =>
    (source.x - x) ** 2 + (source.z - z) ** 2 < source.range ** 2,
  );
}

export function createPlayerVisibility(world: WorldBoxState): (x: number, z: number) => boolean {
  return createKingdomVisibility(world, world.playerKingdomId);
}
