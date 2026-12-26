import {useEffect, useRef, useState} from 'react';
import {Shield, X} from 'lucide-react';
import {ECONOMIES, MUSTERS, MUSTER_DURATION_MS, RIVAL_READY_MS, type ConquestDraft} from '../sim/conquestDraft';

const LANDS = ['Continents', 'Pangaea', 'Archipelago', 'Twin Realms', 'Ring Atoll', 'Frozen North', 'Volcanic Caldera'] as const;
const RACES = {human: 'Humans', elf: 'Elves', dwarf: 'Dwarves', orc: 'Orcs'} as const;
const VICTORIES = {conquest: 'Military conquest', territory: 'Territorial control', economic: 'Economic power', technological: 'Research leadership'} as const;
const DIFFICULTIES = ['Easy', 'Normal', 'Hard', 'Brutal', 'Ascendant'] as const;
const RIVAL_BEHAVIOR = {
  Easy: 'A slower rival with time to build your settlement.',
  Normal: 'The rival responds to nearby attacks and builds up at its own pace.',
  Hard: 'The rival trains a field reserve, scouts ahead, and counters clustered armies.',
  Brutal: 'The rival intercepts farther from town and regroups between campaigns faster.',
  Ascendant: 'The rival builds its largest paid reserve and strikes quickly when it spots an opening.',
};
const INITIAL: ConquestDraft = {
  terrain: 'Continents', race: 'human', economy: 'balanced', muster: 'standard',
  difficulty: 'Hard', victory: 'conquest',
};
const fieldClass = 'mt-1.5 block h-10 w-full rounded-md border border-slate-600 bg-slate-950 px-2.5 text-sm text-slate-100 disabled:opacity-65';

export function ConquestLobby({onStart, onClose, onManual}: {
  onStart: (draft: ConquestDraft) => void;
  onClose: () => void;
  onManual: (draft: ConquestDraft) => void;
}) {
  const [draft, setDraft] = useState(INITIAL);
  const [ready, setReady] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const launch = useRef(false);
  const begins = useRef(performance.now());
  useEffect(() => {
    const clock = window.setInterval(() => setElapsed(performance.now() - begins.current), 140);
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', cancel);
    return () => {
      window.clearInterval(clock);
      window.removeEventListener('keydown', cancel);
    };
  }, [onClose]);
  const rivalReady = elapsed >= RIVAL_READY_MS;
  useEffect(() => {
    if (launch.current || (elapsed < MUSTER_DURATION_MS && !(ready && rivalReady))) return;
    launch.current = true;
    onStart(draft);
  }, [draft, elapsed, onStart, ready, rivalReady]);
  const update = <K extends keyof ConquestDraft,>(key: K, value: ConquestDraft[K]) =>
    setDraft((previous) => ({...previous, [key]: value}));
  const remaining = Math.max(0, Math.ceil((MUSTER_DURATION_MS - elapsed) / 1000));

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-auto bg-black/70 p-3 backdrop-blur-sm">
      <section role="dialog" aria-modal="true" aria-labelledby="conquest-lobby-title"
        className="w-full max-w-[610px] rounded-2xl border border-slate-600 bg-slate-950 p-4 text-white shadow-2xl sm:p-6">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 id="conquest-lobby-title" className="flex items-center gap-2 text-xl font-extrabold text-amber-100">
              <Shield size={22} /> Prepare for Conquest
            </h2>
            <p className="mt-1 text-sm text-slate-300">Battle begins when both sides are ready or the timer expires.</p>
          </div>
          <button type="button" aria-label="Close Conquest setup" onClick={onClose}
            className="rounded p-2 text-slate-300 hover:bg-slate-800"><X size={18} /></button>
        </header>
        <div className="my-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm">
          <span role="timer" className="font-bold tabular-nums text-amber-200">{remaining} seconds</span>
          <span className="text-slate-300">{ready ? 'You are ready' : 'Choose your setup'} · {rivalReady ? 'Rival ready' : 'Rival preparing'}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs font-semibold text-slate-300">
          <label>Land type<select className={fieldClass} disabled={ready} value={draft.terrain}
            onChange={(e) => update('terrain', e.target.value as ConquestDraft['terrain'])}>
            {LANDS.map((land) => <option key={land}>{land}</option>)}</select></label>
          <label>People<select className={fieldClass} disabled={ready} value={draft.race}
            onChange={(e) => update('race', e.target.value as ConquestDraft['race'])}>
            {Object.entries(RACES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Starting economy<select className={fieldClass} disabled={ready} value={draft.economy}
            onChange={(e) => update('economy', e.target.value as ConquestDraft['economy'])}>
            {Object.entries(ECONOMIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Army equipment<select className={fieldClass} disabled={ready} value={draft.muster}
            onChange={(e) => update('muster', e.target.value as ConquestDraft['muster'])}>
            {Object.entries(MUSTERS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Victory condition<select className={fieldClass} disabled={ready} value={draft.victory}
            onChange={(e) => update('victory', e.target.value as ConquestDraft['victory'])}>
            {Object.entries(VICTORIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Rival difficulty<select className={fieldClass} disabled={ready} value={draft.difficulty}
            onChange={(e) => update('difficulty', e.target.value as ConquestDraft['difficulty'])}>
            {DIFFICULTIES.map((difficulty) => <option key={difficulty}>{difficulty}</option>)}</select></label>
        </div>
        <p className="mt-3 text-xs text-slate-300" aria-live="polite">{RIVAL_BEHAVIOR[draft.difficulty]}</p>
        <footer className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={() => onManual(draft)} className="rounded px-2 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800">
            Manual capital placement
          </button>
          <button type="button" disabled={ready} onClick={() => setReady(true)}
            className="rounded-lg bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:bg-slate-700 disabled:text-slate-200">
            {ready ? 'Waiting for the rival' : 'Ready'}
          </button>
        </footer>
      </section>
    </div>
  );
}
