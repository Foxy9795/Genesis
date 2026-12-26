import {ArrowRight, Route, Trash2} from 'lucide-react';
import {useState} from 'react';
import type {City, SupplyCargo, SupplyRouteStatus, WorldBoxState} from '../types';
import {addSupplyRoute, MAX_KINGDOM_ROUTES, removeSupplyRoute, reserveTarget, routeCapacity} from '../sim/supplyRoutes';

const statusText: Record<SupplyRouteStatus, string> = {
  waiting: 'First shipment due next month',
  delivered: 'Delivered last month',
  'reserves-low': 'Sender below its reserve',
  stocked: 'Destination has enough stock',
  blocked: 'Road blocked by terrain',
  blockaded: 'Shipment stopped by siege',
  lost: 'Settlement ownership changed',
};

export function SupplyRoutePanel({world, kingdomId, cities, onChange}: {
  world: WorldBoxState;
  kingdomId: string;
  cities: City[];
  onChange: () => void;
}) {
  const [origin, setOrigin] = useState(cities[0]?.id ?? '');
  const [destination, setDestination] = useState(cities[1]?.id ?? '');
  const [cargo, setCargo] = useState<SupplyCargo>('food');
  const [message, setMessage] = useState('');
  const routes = (world.supplyRoutes ?? []).filter((route) => route.kingdomId === kingdomId);
  const sender = cities.find((city) => city.id === origin);
  const receiver = cities.find((city) => city.id === destination);
  const field = 'mt-1 w-full rounded-md border border-slate-700 bg-slate-900 p-2 text-sm text-slate-100';

  return (
    <section className="border-t border-slate-800 bg-[#101824] px-4 py-4 sm:px-6" aria-labelledby="supply-road-heading">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="supply-road-heading" className="flex items-center gap-2 text-sm font-semibold text-amber-100">
          <Route size={17} /> Supply roads
        </h3>
        {routes.length > 0 && <span className="text-xs text-slate-400">{routes.length}/{MAX_KINGDOM_ROUTES} roads</span>}
      </header>
      {cities.length < 2 ? (
        <p className="mt-2 text-xs text-slate-300">Use Found Colony to establish a second settlement and open a supply road.</p>
      ) : (
        <form className="mt-3" onSubmit={(event) => {
          event.preventDefault();
          const result = addSupplyRoute(world, kingdomId, origin, destination, cargo);
          setMessage(result.message);
          if (result.ok) onChange();
        }}>
          <p className="text-xs text-slate-300">Each month, roads carry surplus food or water to settlements below their reserve. Shorter roads carry more.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_110px_auto] sm:items-end">
            <label className="text-xs text-slate-300">Send from
              <select className={field} value={origin} onChange={(event) => setOrigin(event.target.value)}>
                {cities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}
              </select>
            </label>
            <label className="text-xs text-slate-300">Deliver to
              <select className={field} value={destination} onChange={(event) => setDestination(event.target.value)}>
                {cities.map((city) => <option key={city.id} value={city.id} disabled={city.id === origin}>{city.name}</option>)}
              </select>
            </label>
            <label className="text-xs text-slate-300">Cargo
              <select className={field} value={cargo} onChange={(event) => setCargo(event.target.value as SupplyCargo)}>
                <option value="food">Food</option><option value="water">Water</option>
              </select>
            </label>
            <button type="submit" disabled={!sender || !receiver || origin === destination || routes.length >= MAX_KINGDOM_ROUTES}
              className="rounded-md bg-amber-300 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-amber-200 disabled:opacity-40">
              Open road
            </button>
          </div>
          {sender && receiver && origin !== destination && <p className="mt-2 text-xs text-slate-300">
            Keep {reserveTarget(sender, cargo)} {cargo} at {sender.name} · Restock {receiver.name} to {reserveTarget(receiver, cargo)}
          </p>}
        </form>
      )}
      {message && <p className="mt-2 text-xs text-amber-200" role="status">{message}</p>}
      {routes.length > 0 && <ul className="mt-3 divide-y divide-slate-700 border-t border-slate-700 text-sm">
        {routes.map((route) => (
          <li key={route.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-100">
                {world.cities[route.from]?.name ?? 'Former settlement'} <ArrowRight size={13} aria-hidden />
                {world.cities[route.to]?.name ?? 'Former settlement'}
              </p>
              <p className="mt-0.5 text-xs text-slate-300">
                {route.cargo === 'food' ? 'Food' : 'Water'} · {routeCapacity(route)}/mo capacity · {statusText[route.status]}{route.delivered > 0 && ` · ${route.delivered} delivered`}
              </p>
            </div>
            <button type="button" aria-label={`Close ${route.cargo} road to ${world.cities[route.to]?.name ?? 'former settlement'}`}
              className="rounded-md p-2 text-slate-300 hover:bg-rose-950 hover:text-rose-200"
              onClick={() => {
                removeSupplyRoute(world, kingdomId, route.id);
                setMessage('Supply road closed.');
                onChange();
              }}><Trash2 size={16} /></button>
          </li>
        ))}
      </ul>}
    </section>
  );
}
