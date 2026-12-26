import {Coins, Droplet, Sparkles, Wheat, X} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {City, Kingdom, WorldBoxState} from '../types';
import {SupplyRoutePanel} from './SupplyRoutePanel';
import {getCityCisternContribution, getSettlementFarmStaff, isWorkableFarm, type SettlementSupplyAction} from '../sim/worldBoxSim';

const number = new Intl.NumberFormat('en', {maximumFractionDigits: 1});
const stock = (value: number) => number.format(Math.floor(value));
const rate = (value: number) => number.format(Math.abs(value) < 0.05 ? 0 : value);
const signed = (value: number) => (value >= 0.05 ? '+' : '') + rate(value);

export function ResourceBar({
  kingdom, food, water, foodRate, waterRate, onOpen,
}: {
  kingdom: Kingdom;
  food: number;
  water: number;
  foodRate: number;
  waterRate: number;
  onOpen: () => void;
}) {
  const resources = [
    {label: 'Gold', value: kingdom.gold, flow: kingdom.netGoldRate, Icon: Coins, tint: 'text-amber-300'},
    {label: 'Food', value: food, flow: foodRate, Icon: Wheat, tint: 'text-lime-300'},
    {label: 'Water', value: water, flow: waterRate, Icon: Droplet, tint: 'text-sky-300'},
    {label: 'Essence', value: kingdom.essence, flow: kingdom.netEssenceRate, Icon: Sparkles, tint: 'text-violet-300'},
  ];
  return (
    <button type="button" aria-label="Open treasury and supplies" onClick={onOpen}
      className="grid w-full min-w-0 grid-cols-4 overflow-hidden rounded-md border border-[#38464b] bg-[#1b2427] text-left hover:border-amber-400/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300"
      title="Open treasury and supplies">
      {resources.map(({label, value, flow, Icon, tint}) => (
        <span key={label} className="flex min-w-0 flex-col gap-0.5 border-[#38464b] px-1.5 py-1 [&+span]:border-l sm:px-2.5">
          <span className={`flex items-center gap-1 text-[10px] font-semibold ${tint}`}><Icon size={12} />{label}</span>
          <span className="flex flex-wrap items-baseline gap-x-1 text-xs font-bold tabular-nums">
            {stock(value)}<span className={`text-[10px] font-medium ${flow < -0.05 ? 'text-rose-300' : 'text-slate-300'}`}>{signed(flow)}/mo</span>
          </span>
        </span>
      ))}
    </button>
  );
}

export function EconomyLedger({
  world, kingdom, cities, initialCityId, onClose, onMarket, onFocusCity, onRouteChanged, onSupplyAction,
}: {
  world: WorldBoxState;
  kingdom: Kingdom;
  cities: City[];
  initialCityId?: string;
  onSupplyAction: (cityId: string, action: SettlementSupplyAction) => string | null;
  onClose: () => void;
  onMarket: () => void;
  onFocusCity: (city: City) => void;
  onRouteChanged: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [selectedId, setSelectedId] = useState(initialCityId ?? kingdom.capitalCityId ?? cities[0]?.id);
  const [supplyMessage, setSupplyMessage] = useState<string | null>(null);
  const city = cities.find((c) => c.id === selectedId) ?? cities[0];
  const farms = city ? world.buildings.filter((b) => isWorkableFarm(world, city, b)).length : 0;
  const farmers = city ? getSettlementFarmStaff(world, city) : 0;
  const supplyActions: ReadonlyArray<[SettlementSupplyAction, string]> = [
    ['assignFarmers', 'Assign farmers'], ['forage', 'Forage for food'], ['buyFood', 'Buy 10 food'],
    ['buildFarm', 'Build farm'], ['rain', 'Collect rainwater'], ['buyWater', 'Buy 25 water'], ['buildCistern', 'Build cistern'],
  ];
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const cisternYield = city ? getCityCisternContribution(world, city) : 0;
  const breakdown = kingdom.econBreakdown;
  const entries = [
    ['Taxes', breakdown.taxIncome], ['Mines', breakdown.mineIncome], ['Market buildings', breakdown.marketIncome],
    ['Army upkeep', -breakdown.armyUpkeep], ['Building upkeep', -breakdown.buildingUpkeep], ['Research upkeep', -breakdown.researchUpkeep],
  ] as const;
  return (
    <dialog ref={ref} onCancel={(event) => { event.preventDefault(); onClose(); }} aria-labelledby="economy-title"
      className="m-auto max-h-[90dvh] w-[min(94vw,760px)] max-w-none overflow-auto rounded-xl border border-slate-600 bg-slate-950 p-0 text-slate-100 shadow-xl backdrop:bg-black/65 genesis-scroll">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-700 bg-[#121b28] px-4 py-3 sm:px-6">
        <div>
          <h2 id="economy-title" className="font-serif text-xl font-semibold text-amber-100">Treasury &amp; supplies</h2>
          <p className="text-xs text-slate-300">{kingdom.name}</p>
        </div>
        <button type="button" aria-label="Close treasury" onClick={onClose}
          className="rounded-md p-2 text-slate-300 hover:bg-slate-800 hover:text-white"><X size={20} /></button>
      </header>
      <div className="grid gap-4 p-4 sm:grid-cols-2 sm:gap-5 sm:p-6">
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-100">Settlement reserves</h3>
          {city ? (
            <>
              <label htmlFor="genesis-ledger-settlement" className="sr-only">Settlement</label>
              <select id="genesis-ledger-settlement" value={city.id} onChange={(e) => {setSelectedId(e.target.value); setSupplyMessage(null);}}
                className="mb-2 w-full rounded border border-slate-700 bg-slate-900 p-2 text-sm">
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {city.siege && (
                <div className="mb-2 rounded border border-rose-800/80 bg-rose-950/40 px-2.5 py-2 text-xs text-rose-100">
                  <p className="font-semibold">{city.siege.blockaded ? 'Under siege' : city.siege.attackers > 0 ? 'Siege contested' : 'Blockade lifted'} · {city.siege.progress}% occupation</p>
                  <p className="mt-0.5 text-rose-200/80">{city.siege.attackers} attackers · {city.siege.defenders} defenders{city.siege.blockaded ? ' · Market and roads suspended' : ''}</p>
                </div>
              )}
              <table className="w-full border-collapse text-right text-xs tabular-nums">
                <thead className="text-slate-400"><tr><td className="py-1 text-left">Resource</td><th scope="col">Stock</th><th scope="col">Gain/mo</th><th scope="col">Use/mo</th></tr></thead>
                <tbody>
                  <tr className="border-t border-slate-800"><th scope="row" className="py-2 text-left text-lime-200">Food</th><td>{stock(city.food)}</td><td>{rate(city.foodIncome)}</td><td>{rate(city.foodExpense)}</td></tr>
                  <tr className="border-t border-slate-800"><th scope="row" className="py-2 text-left text-sky-200">Water</th><td>{stock(city.water)}</td><td>{rate(city.waterIncome)}</td><td>{rate(city.waterExpense)}</td></tr>
                </tbody>
              </table>
              <p className={`text-xs tabular-nums ${city.waterIncome + 0.05 < city.waterExpense ? 'text-rose-300' : 'text-sky-200'}`}>
                Water balance {signed(city.waterIncome - city.waterExpense)}/mo
                {city.waterIncome + 0.05 < city.waterExpense && ` · ${Math.floor(city.water / (city.waterExpense - city.waterIncome))} mo of reserves`}
              </p>
              <section aria-label="Settlement supplies" className="mt-3 border-t border-slate-800 pt-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <h4 className="text-sm font-semibold text-slate-100">Settlement supplies</h4>
                  <span className="text-xs text-lime-200">{farmers}/{farms * 2} farmers · {farms} workable farms</span>
                </div>
                <button type="button" onClick={() => setSupplyMessage(onSupplyAction(city.id, 'fixShortages'))}
                  className="mt-2 w-full rounded bg-amber-300 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-200">
                  Fix shortages
                </button>
                <p className="mt-1 text-xs text-slate-400">Spends gold on rations, farms, and cisterns as needed. Can hire farmers for 20 gold each or reassign idle reserve soldiers when housing is full.</p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {supplyActions.map(([action, title]) => (
                    <button key={action} type="button" aria-label={title} onClick={() => setSupplyMessage(onSupplyAction(city.id, action))}
                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-2 text-xs font-semibold text-slate-100 hover:border-sky-500 hover:bg-slate-800">
                      {title}{action === 'buildCistern' && <span className="block text-[10px] text-sky-300">+{cisternYield.toFixed(1)} water/mo</span>}
                    </button>
                  ))}
                </div>
                <p className="mt-2 min-h-4 text-xs text-sky-200" role="status">{supplyMessage}</p>
              </section>
              <button type="button" onClick={() => onFocusCity(city)} className="mt-2 rounded border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800">Fly to settlement</button>
            </>
          ) : <p className="text-xs text-slate-400">Found a settlement to see local reserves.</p>}
        </section>
        <section className="border-t border-slate-800 pt-4 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200"><Coins size={16} />Gold treasury</h3>
          <p className="mb-3 mt-1 text-2xl font-bold tabular-nums">{stock(kingdom.gold)} <span className="text-sm font-normal text-slate-400">available</span></p>
          <p className="pb-1 text-xs text-slate-400">Recurring flows from the last simulated month</p>
          <dl className="divide-y divide-slate-800 border-t border-slate-800 text-sm">
            {entries.map(([label, amount]) => (
              <div key={label} className="flex justify-between py-1.5"><dt>{label}</dt><dd className={`tabular-nums ${amount < 0 ? 'text-rose-300' : 'text-slate-200'}`}>{signed(amount)}</dd></div>
            ))}
            <div className="flex justify-between py-1.5 font-semibold"><dt>Monthly balance</dt><dd className={kingdom.netGoldRate < 0 ? 'text-rose-300' : 'text-emerald-300'}>{signed(kingdom.netGoldRate)}</dd></div>
          </dl>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
            <span>Market orders this month <strong className="tabular-nums">{signed(breakdown.tradeIncome)}</strong></span>
            <button type="button" onClick={onMarket} className="shrink-0 rounded bg-amber-300 px-3 py-2 font-bold text-slate-950 hover:bg-amber-200">Open market</button>
          </div>
          <div className="mt-4 border-t border-slate-800 pt-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-violet-200"><Sparkles size={16} />Divine essence</h3>
            <p className="mb-4 mt-1 text-2xl font-bold tabular-nums">{stock(kingdom.essence)} <span className="text-sm font-normal text-slate-400">{kingdom.netEssenceRate > 0 ? '+' : ''}{kingdom.netEssenceRate.toFixed(2)} per month</span></p>
          </div>
        </section>
      </div>
      <SupplyRoutePanel world={world} kingdomId={kingdom.id} cities={cities} onChange={onRouteChanged} />
    </dialog>
  );
}
