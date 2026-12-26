import type {City, SupplyCargo, SupplyRoute, SupplyRouteStatus, WorldBoxState} from '../types';
import {findNavPath, isPointWalkable, isSegmentWalkable} from './pathfinding';

export const MAX_KINGDOM_ROUTES = 6;
export const REEDWATCH_GRAIN_GOAL = 20;
const MAX_ROUTE_POINTS = 128;
const CARGO_LABEL: Record<SupplyCargo, string> = {food: 'Food', water: 'Water'};
const STATUSES = new Set<SupplyRouteStatus>(['waiting', 'delivered', 'reserves-low', 'stocked', 'blocked', 'blockaded', 'lost']);

export const getCityFoodCapacity = (granaries: number) => 450 + granaries * 600;
export const getCityWaterCapacity = (granaries: number) => 140 + granaries * 180;

export function reserveTarget(city: City, cargo: SupplyCargo): number {
  return cargo === 'food' ? Math.max(30, city.population * 3) : Math.max(25, city.population * 2);
}

export function supplyPathDistance(path: SupplyRoute['path']): number {
  let distance = 0;
  for (let i = 1; i < path.length; i++) {
    distance += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
  }
  return distance;
}

export function routeCapacity({path}: Pick<SupplyRoute, 'path'>): number {
  const distance = supplyPathDistance(path);
  return distance > 1000 ? 12 : distance > 500 ? 18 : 28;
}

function pathIsOpen(state: WorldBoxState, path: SupplyRoute['path']): boolean {
  return path.length >= 2 && isPointWalkable(state, path[0].x, path[0].z) &&
    path.slice(1).every((point, index) =>
      isSegmentWalkable(state, path[index].x, path[index].z, point.x, point.z));
}

export function planSupplyPath(state: WorldBoxState, sender: City, receiver: City): SupplyRoute['path'] | null {
  const start = {x: sender.x, z: sender.z};
  const end = {x: receiver.x, z: receiver.z};
  const direct = [start, end];
  if (pathIsOpen(state, direct)) return direct;
  const result = findNavPath(state, start.x, start.z, end.x, end.z, 2200);
  const path = [start, ...result.waypoints];
  return result.status === 'complete' && path.length <= MAX_ROUTE_POINTS && pathIsOpen(state, path) ? path : null;
}

export function addSupplyRoute(state: WorldBoxState, kingdomId: string, from: string, to: string, cargo: SupplyCargo):
{ok: boolean; message: string} {
  if (state.mode === 'versus_bot' && state.matchOutcome !== 'ongoing') {
    return {ok: false, message: 'Continue in Sandbox to add supply routes after the match.'};
  }
  const sender = state.cities[from];
  const receiver = state.cities[to];
  if (from === to || sender?.kingdomId !== kingdomId || receiver?.kingdomId !== kingdomId ||
      (cargo !== 'food' && cargo !== 'water')) {
    return {ok: false, message: 'Choose two different settlements in your kingdom.'};
  }
  const routes = state.supplyRoutes ?? [];
  if (routes.filter((route) => route.kingdomId === kingdomId).length >= MAX_KINGDOM_ROUTES) {
    return {ok: false, message: `You can maintain up to ${MAX_KINGDOM_ROUTES} supply routes.`};
  }
  if (routes.some((route) => route.kingdomId === kingdomId && route.to === to && route.cargo === cargo)) {
    return {ok: false, message: `${receiver.name} already receives ${CARGO_LABEL[cargo]} on another route.`};
  }
  const path = planSupplyPath(state, sender, receiver);
  if (!path) return {ok: false, message: 'No continuous land road connects these settlements.'};
  const route: SupplyRoute = {
    id: `route-${state.nextId++}`, kingdomId, from, to, cargo, path, status: 'waiting', delivered: 0,
  };
  state.supplyRoutes = [...routes, route];
  return {ok: true, message: `Supply road opened. Up to ${routeCapacity(route)} ${CARGO_LABEL[cargo]} per month.`};
}

export function removeSupplyRoute(state: WorldBoxState, kingdomId: string, routeId: string): void {
  state.supplyRoutes = (state.supplyRoutes ?? []).filter((route) => route.id !== routeId || route.kingdomId !== kingdomId);
}

export function runSupplyRoutes(state: WorldBoxState): void {
  const routes = state.supplyRoutes;
  if (!routes?.length) return;
  const granaries = new Map<string, number>();
  for (const building of state.buildings) {
    if (building.kind === 'granary' && building.hp > 0) granaries.set(building.cityId, (granaries.get(building.cityId) ?? 0) + 1);
  }
  const pending: {from: City; to: City; cargo: SupplyCargo; amount: number}[] = [];
  const reserved = new Map<string, number>();
  for (const route of routes) {
    const from = state.cities[route.from];
    const to = state.cities[route.to];
    const {cargo} = route;
    route.delivered = 0;
    if (from?.kingdomId !== route.kingdomId || to?.kingdomId !== route.kingdomId) {
      route.status = 'lost';
      continue;
    }
    if (from.siege?.blockaded || to.siege?.blockaded) {
      route.status = 'blockaded';
      continue;
    }
    if (!pathIsOpen(state, route.path)) {
      route.status = 'blocked';
      continue;
    }
    const granaryCount = granaries.get(to.id) ?? 0;
    const capacity = cargo === 'food' ? getCityFoodCapacity(granaryCount) : getCityWaterCapacity(granaryCount);
    const story = state.campaign;
    const commissionedGrain = story?.chapter === 'supply-road' && route.kingdomId === state.playerKingdomId &&
      route.from === story.homeId && route.to === story.frontierId && cargo === 'food'
      ? Math.max(0, REEDWATCH_GRAIN_GOAL - story.deliveredFood) : 0;
    // The chapter's grain order can fill any available storage, even after routine relief would stop.
    const target = Math.max(reserveTarget(to, cargo), to[cargo] + commissionedGrain);
    const demand = Math.floor(Math.min(capacity, target) - to[cargo]);
    const key = `${from.id}:${cargo}`;
    const prior = reserved.get(key) ?? 0;
    const available = Math.floor(from[cargo] - reserveTarget(from, cargo) - prior);
    const amount = Math.max(0, Math.min(demand, available, routeCapacity(route)));
    route.delivered = amount;
    route.status = amount ? 'delivered' : demand <= 0 ? 'stocked' : 'reserves-low';
    if (amount > 0) {
      reserved.set(key, prior + amount);
      pending.push({from, to, cargo, amount});
    }
  }
  // Every shipment draws from its sender's opening stock. Incoming cargo can leave next month.
  for (const {from, to, cargo, amount} of pending) {
    from[cargo] -= amount;
    to[cargo] += amount;
  }
}

export function readSupplyRoutes(value: unknown, worldSize: number): SupplyRoute[] {
  if (!Array.isArray(value)) return [];
  const routes: SupplyRoute[] = [];
  const ids = new Set<string>();
  const deliveries = new Set<string>();
  const owners = new Map<string, number>();
  for (const row of value.slice(0, 192)) {
    if (!row || typeof row.id !== 'string' || typeof row.kingdomId !== 'string' ||
        typeof row.from !== 'string' || typeof row.to !== 'string' || row.from === row.to ||
        (row.cargo !== 'food' && row.cargo !== 'water') || !Array.isArray(row.path) ||
        row.path.length < 2 || row.path.length > MAX_ROUTE_POINTS ||
        !row.path.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.z) &&
          Math.abs(point.x) <= worldSize / 2 && Math.abs(point.z) <= worldSize / 2)) continue;
    const delivery = `${row.kingdomId}:${row.to}:${row.cargo}`;
    const count = owners.get(row.kingdomId) ?? 0;
    if (ids.has(row.id) || deliveries.has(delivery) || count >= MAX_KINGDOM_ROUTES) continue;
    ids.add(row.id);
    deliveries.add(delivery);
    owners.set(row.kingdomId, count + 1);
    routes.push({
      id: row.id, kingdomId: row.kingdomId, from: row.from, to: row.to, cargo: row.cargo,
      path: row.path.map(({x, z}) => ({x, z})),
      status: STATUSES.has(row.status) ? row.status : 'waiting',
      delivered: Number.isSafeInteger(row.delivered) && row.delivered >= 0 && row.delivered <= 28 ? row.delivered : 0,
    });
  }
  return routes;
}
