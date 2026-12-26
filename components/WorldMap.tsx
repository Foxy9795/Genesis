import {ArrowUp, Camera, FlaskConical, MapPin, X} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {AccessibilitySettings, City, MapLandmark, WorldBoxState} from '../types';
import {GRID_SIZE, worldToGrid} from '../sim/worldBoxGen';
import {getSupplyStatus, mapPointAt, MAX_LANDMARKS, paintMap, type MapLayer, type MapPoint} from '../sim/worldMap';
import {createPlayerVisibility} from '../sim/visibility';

const LAYERS: {id: MapLayer; label: string}[] = [
  {id: 'terrain', label: 'Terrain'}, {id: 'territory', label: 'Territory'}, {id: 'resources', label: 'Minerals'}, {id: 'supplies', label: 'Supplies'},
];

export function WorldMap({
  world, revision, accessibility, onClose, onFocus, onForecast, onLandmarksChange,
}: {
  world: WorldBoxState;
  revision: number;
  accessibility: AccessibilitySettings;
  onClose: () => void;
  onFocus: (point: MapPoint) => void;
  onForecast: (point: MapPoint) => void;
  onLandmarksChange: (landmarks: MapLandmark[]) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [layer, setLayer] = useState<MapLayer>('terrain');
  const [selection, setSelection] = useState<MapPoint | null>(null);
  const [name, setName] = useState('');
  const size = world.worldSize;
  const rivalHidden = world.mode === 'versus_bot' && accessibility.fogOfWar;
  const isVisible = rivalHidden ? createPlayerVisibility(world) : () => true;
  const cities = Object.values(world.cities).filter((city) =>
    !rivalHidden || city.kingdomId !== world.botKingdomId || isVisible(city.x, city.z),
  );
  const [pins, setPins] = useState(() => world.mapLandmarks ?? []);
  const selectionVisible = selection ? isVisible(selection.x, selection.z) : false;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const image = context.createImageData(GRID_SIZE, GRID_SIZE);
    paintMap(world, layer, rivalHidden, accessibility.playerFactionColor, accessibility.botFactionColor, image.data);
    context.putImageData(image, 0, 0);
    if (layer === 'supplies') {
      context.lineWidth = 1.3;
      context.setLineDash([2.5, 1.6]);
      for (const route of world.supplyRoutes ?? []) {
        if (route.kingdomId !== world.playerKingdomId || route.status === 'lost') continue;
        context.strokeStyle = (route.status === 'blocked' || route.status === 'blockaded') ? '#fb7185' : '#fcd670';
        context.beginPath();
        route.path.forEach(({x, z}, index) => {
          const px = (x / size + 0.5) * GRID_SIZE;
          const py = (z / size + 0.5) * GRID_SIZE;
          if (index === 0) context.moveTo(px, py);
          else context.lineTo(px, py);
        });
        context.stroke();
      }
      context.setLineDash([]);
    }
  }, [world, revision, layer, size, rivalHidden, accessibility.playerFactionColor, accessibility.botFactionColor]);

  const position = ({x, z}: MapPoint) => ({left: `${(x / size + 0.5) * 100}%`, top: `${(z / size + 0.5) * 100}%`});
  const cityColor = (city: City) => city.kingdomId === world.playerKingdomId ? accessibility.playerFactionColor
    : city.kingdomId === world.botKingdomId ? accessibility.botFactionColor : city.color;

  const selectedCity = selection ? cities.find((city) => Math.hypot(city.x - selection.x, city.z - selection.z) < 1) : undefined;
  const tile = selection ? worldToGrid(selection.x, selection.z, size) : null;
  const tileIndex = tile ? tile.gz * GRID_SIZE + tile.gx : null;
  const selectedSupply = selectedCity && (!rivalHidden || selectedCity.kingdomId !== world.botKingdomId) ? selectedCity : undefined;

  function updatePins(next: MapLandmark[]) {
    onLandmarksChange(next);
    setPins(next);
  }

  function saveLandmark() {
    if (!selection || pins.length >= MAX_LANDMARKS) return;
    let id = 1;
    while (pins.some((pin) => pin.id === id)) id++;
    updatePins([...pins, {
      x: selection.x, z: selection.z, id, name: name.trim().slice(0, 32) || selectedCity?.name || `Landmark ${id}`,
    }]);
    setName('');
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="genesis-map-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto max-h-[92dvh] w-[min(94vw,960px)] max-w-none overflow-y-auto rounded-2xl border border-slate-600 bg-slate-950 p-0 text-slate-100 backdrop:bg-black/65 genesis-scroll">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <h2 id="genesis-map-title" className="text-lg font-semibold">World Atlas</h2>
        <button type="button" onClick={onClose} aria-label="Close atlas" className="rounded-md p-3 hover:bg-slate-800"><X size={18} /></button>
      </div>
      <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_240px]">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap gap-2" aria-label="Map layers" role="group">
            {LAYERS.map(({id, label}) => <button key={id} type="button" onClick={() => setLayer(id)} aria-pressed={layer === id}
              className={`rounded-md px-3 py-2 text-xs font-semibold ${layer === id ? 'bg-teal-300 text-slate-950' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'}`}>{label}</button>)}
          </div>
          <div className="relative mx-auto aspect-square w-full max-w-[min(100%,55dvh)] overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
            <canvas ref={canvas} width={GRID_SIZE} height={GRID_SIZE} aria-hidden="true" className="h-full w-full" />
            <button type="button" aria-label="Select map position" aria-describedby="genesis-map-help"
              className="absolute inset-0 h-full w-full cursor-crosshair focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-teal-200"
              onClick={(event) => {
                if (event.detail === 0) {
                  setSelection((point) => point ?? {x: 0, z: 0});
                  return;
                }
                const rect = event.currentTarget.getBoundingClientRect();
                setSelection(mapPointAt((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, size));
              }}
              onKeyDown={(event) => {
                const direction: Record<string, [number, number]> = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
                const delta = direction[event.key];
                if (!delta) return;
                event.preventDefault();
                event.stopPropagation();
                setSelection((point) => mapPointAt((point?.x ?? 0) / size + 0.5 + delta[0] / 48, (point?.z ?? 0) / size + 0.5 + delta[1] / 48, size));
              }} />
            <div className="pointer-events-none absolute right-2 top-2 flex items-center rounded bg-slate-950/80 px-1.5 py-1 text-xs font-bold"><ArrowUp size={14} />N</div>
            {cities.map((city) => <button key={city.id} type="button" aria-label={`Select ${city.name} on map`}
              title={city.name} style={position(city)} onClick={() => setSelection(city)}
              className="absolute grid h-7 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full hover:bg-white/20 focus-visible:outline-teal-200">
              <span aria-hidden="true" style={{backgroundColor: cityColor(city)}} className="h-2.5 w-2.5 rounded-full border border-white shadow-md" />
            </button>)}
            {pins.map((pin) => <MapPin key={pin.id} aria-hidden="true" size={18} style={position(pin)}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-full fill-amber-300 text-slate-900 drop-shadow-md" />)}
            {selection && <span aria-hidden="true" style={position(selection)} className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#0f172a]" />}
          </div>
          <p id="genesis-map-help" className="mt-2 text-xs text-slate-400">Click, tap, or use arrow keys to select a position.</p>
          {layer === 'resources' && <p className="mt-1 text-xs"><span className="text-amber-300">Ore</span><span className="ml-3 text-cyan-200">Star-Iron</span></p>}
          {layer === 'supplies' && <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <span className="text-emerald-300">Supplied</span><span className="text-amber-300">Low food</span>
            <span className="text-blue-300">Low water</span><span className="text-red-300">Low food &amp; water</span>
            {(world.supplyRoutes ?? []).some((route) => route.kingdomId === world.playerKingdomId && route.status !== 'lost') &&
              <span className="text-slate-200"><span className="mr-1 inline-block w-4 border-t border-dashed border-yellow-300 align-middle" />Supply road</span>}
          </div>}
        </div>
        <aside className="min-w-0 space-y-3">
          <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900 p-3">
            <h3 className="text-sm font-semibold">Selected location</h3>
            <div aria-live="polite" className="min-h-5 text-xs text-slate-300">
              {selection ? `${selectedCity?.name ?? 'Map point'} · ${Math.round(selection.x)}, ${Math.round(selection.z)} m` : 'Choose a point or settlement.'}
            </div>
            {selection && !selectionVisible && <p className="text-xs text-slate-400">Outside scouting range</p>}
            {layer === 'resources' && tileIndex !== null && selectionVisible && <p className="text-xs text-slate-400">Ore {Math.round(world.ore[tileIndex] * 100)}% · Star-Iron {Math.round(world.starIron[tileIndex] * 100)}%</p>}
            {layer === 'supplies' && selectedSupply && <div className="text-xs text-slate-300">
              {getSupplyStatus(selectedSupply)} · Food {Math.floor(selectedSupply.food)} · Water {Math.floor(selectedSupply.water)}
            </div>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!selectionVisible} onClick={() => selection && onFocus(selection)} className="flex items-center gap-1.5 rounded bg-teal-300 px-2 py-2 text-xs font-bold text-slate-950 disabled:opacity-40"><Camera size={14} /> Fly to</button>
              <button type="button" disabled={!selectionVisible} onClick={() => selection && onForecast(selection)} className="flex items-center gap-1.5 rounded bg-slate-800 px-2 py-2 text-xs font-semibold disabled:opacity-40"><FlaskConical size={14} /> Forecast here</button>
            </div>
            <label className="block text-xs text-slate-300" htmlFor="genesis-landmark-name">Landmark name</label>
            <div className="flex gap-2">
              <input id="genesis-landmark-name" value={name} maxLength={32} onChange={(event) => setName(event.target.value)} placeholder="Optional"
                className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs" />
              <button type="button" disabled={!selection || pins.length >= MAX_LANDMARKS} onClick={saveLandmark} className="rounded bg-slate-800 px-2 py-2 text-xs font-semibold disabled:opacity-40">Save pin</button>
            </div>
            {pins.length >= MAX_LANDMARKS && <p className="text-xs text-slate-300">All eight landmark slots are in use.</p>}
          </section>
          {pins.length > 0 && <section className="space-y-1">
            <h3 className="text-sm font-semibold">Landmarks</h3>
            {pins.map((pin) => <div key={pin.id} className="flex gap-1">
              <button type="button" onClick={() => setSelection(pin)} className="min-w-0 flex-1 truncate rounded bg-slate-900 px-2 py-2 text-left text-xs hover:bg-slate-800">{pin.name}</button>
              <button type="button" aria-label={`Remove ${pin.name}`} onClick={() => updatePins(pins.filter((item) => item.id !== pin.id))}
                className="rounded p-2 text-slate-400 hover:bg-slate-800 hover:text-white"><X size={14} /></button>
            </div>)}
          </section>}
          {cities.length > 0 && <section className="space-y-1">
            <h3 className="text-sm font-semibold">Settlements</h3>
            <div className="max-h-36 overflow-y-auto genesis-scroll">
              {cities.map((city) => <button type="button" key={city.id} onClick={() => setSelection(city)}
                className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs hover:bg-slate-800">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{backgroundColor: cityColor(city)}} />
                <span className="truncate">{city.name}</span>
                {(!rivalHidden || city.kingdomId !== world.botKingdomId) && <span className={`ml-auto shrink-0 ${city.food < city.population ? 'text-amber-300' : 'text-slate-400'}`}>{getSupplyStatus(city) === 'Supplied' ? `${city.population} pop.` : getSupplyStatus(city)}</span>}
              </button>)}
            </div>
          </section>}
        </aside>
      </div>
    </dialog>
  );
}
