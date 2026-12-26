import {Fragment, useEffect, useRef, useState} from 'react';
import {ArrowRight, BookOpen, Check, LockKeyhole, MapPin, X} from 'lucide-react';
import type {CampaignReward, WorldBoxState} from '../types';
import {CAMPAIGN_CHAPTERS, CAMPAIGN_NAME, CAMPAIGN_REWARDS, CAUSEWAY_REPAIR_COST, campaignBreachTarget, campaignCausewayNeedsRepair, campaignDifficulty, campaignGrainRoad, campaignMonth, campaignObjectives, crownDiplomacy, getCampaignChapter, type CampaignDifficulty} from '../sim/storyCampaign';
import {campaignMarketSite} from '../sim/campaignSecondAct';

const primary = 'min-h-11 rounded-lg bg-amber-300 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-200 disabled:opacity-50';
const secondary = 'min-h-11 rounded-lg border border-slate-600 bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50';

export type ChapterAction = 'food-road' | 'fleet' | 'research' | 'market' | 'build-market' | 'kingdoms' | 'accord';

export function CampaignBriefing({checkpoint, active, loading, busy, error, onClose, onResume, onBegin, onContinue, onFocus, onTreasury, onOrder, onRecruit, onBombard, onRepair, onChapterAction}: {
  checkpoint: WorldBoxState | null;
  active: WorldBoxState | null;
  loading: boolean;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onResume: () => void;
  onBegin: (difficulty: CampaignDifficulty) => void;
  onContinue: (world: WorldBoxState) => void;
  onFocus: () => void;
  onTreasury: () => void;
  onOrder: () => void;
  onRecruit: () => void;
  onBombard: () => void;
  onRepair: () => void;
  onChapterAction: (action: ChapterAction) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [difficulty, setDifficulty] = useState<CampaignDifficulty>('Normal');
  const current = active ?? checkpoint;
  const chapter = getCampaignChapter(current?.campaign?.chapter ?? 'first-harvest');
  const index = CAMPAIGN_CHAPTERS.findIndex((entry) => entry.id === chapter.id);
  const canStartOver = Boolean(checkpoint && !active);
  const complete = !active && checkpoint?.matchOutcome === 'victory' && index === CAMPAIGN_CHAPTERS.length - 1;
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} aria-labelledby="campaign-title"
      className="m-auto max-h-[92dvh] w-[min(94vw,900px)] max-w-none overflow-auto rounded-2xl border border-slate-600 bg-[#0a1420] p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/75 genesis-scroll">
      <header className="flex items-start justify-between gap-4 border-b border-slate-700 bg-gradient-to-br from-[#283526] via-[#182632] to-[#0d1826] p-5 sm:px-7">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold text-amber-200"><BookOpen size={15} /> Story campaign</p>
          <h2 id="campaign-title" className="mt-1 font-serif text-3xl tracking-tight text-amber-50 sm:text-4xl">{CAMPAIGN_NAME}</h2>
        </div>
        <button type="button" aria-label="Close campaign briefing" onClick={onClose} disabled={busy}
          className="rounded-md p-2 text-slate-200 hover:bg-white/10 disabled:opacity-50"><X size={21} /></button>
      </header>
      <div className="grid sm:grid-cols-[16rem_minmax(0,1fr)]">
        <ol aria-label="Chapters" className="grid grid-cols-2 gap-1.5 border-b border-slate-700 bg-[#101c2b] p-3 sm:block sm:space-y-2 sm:border-b-0 sm:border-r sm:p-4">
          {CAMPAIGN_CHAPTERS.map((entry, i) => {
            const cleared = i < index || (i === index && current?.matchOutcome === 'victory');
            const locked = i > index + (current?.matchOutcome === 'victory' ? 1 : 0);
            return <Fragment key={entry.id}>
              {(i === 0 || entry.id === 'salt-crossing') && <li className="col-span-2 px-2 pb-1 pt-2 text-xs font-bold text-amber-200">
                {i === 0 ? 'Act I · The River War' : 'Act II · Beyond the Valley'}
              </li>}
              <li aria-current={i === index ? 'step' : undefined}
              className={`flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-2 ${i === index ? 'border-amber-500/60 bg-amber-300/10' : 'border-transparent'} ${locked ? 'text-slate-400' : 'text-slate-100'}`}>
              <span className="w-4 shrink-0 text-xs text-amber-200">{cleared ? <Check size={15} aria-label="Cleared" /> : locked ? <LockKeyhole size={13} aria-label="Locked" /> : i + 1}</span>
              <span className="min-w-0 text-xs font-semibold leading-tight sm:text-sm">{entry.title}</span>
              </li>
            </Fragment>;
          })}
        </ol>
        <section className="space-y-4 p-5 sm:px-7 sm:py-6" aria-label="Chapter briefing">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-sky-200"><MapPin size={14} /> {chapter.location}</p>
            <h3 className="mt-1 text-xl font-bold sm:text-2xl">Chapter {index + 1} · {chapter.title}</h3>
          </div>
          <p className="max-w-prose text-sm leading-relaxed text-slate-200">{complete ? chapter.epilogue : chapter.brief}</p>
          {!complete && <p className="rounded-lg border border-sky-400/25 bg-sky-950/30 px-3 py-2.5 text-sm leading-relaxed text-sky-100">{chapter.hint}</p>}
          {active && <ul aria-label="Mission objectives" className="space-y-2">
            {campaignObjectives(active).map(({label, value, done}) => <li key={label} className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-700 pb-2 text-sm">
              <span className={done ? 'text-emerald-200' : 'text-slate-200'}>{done ? '✓ ' : ''}{label}</span><strong className="text-amber-100">{value}</strong>
            </li>)}
          </ul>}
          <p className="text-xs leading-relaxed text-amber-100/85">{complete
            ? `${current?.campaign?.commendations.length ?? 0} of ${CAMPAIGN_CHAPTERS.length} commendations earned.`
            : `Commendation · ${chapter.commendation}${index < CAMPAIGN_CHAPTERS.length - 1 ? ' Each earned commendation grants 20 gold at the start of later chapters.' : ''}`}</p>
          {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
          {!active && !loading && (!checkpoint || confirmNew) ? <div>
            <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
              Campaign difficulty
              <select value={difficulty} onChange={(event) => setDifficulty(event.target.value === 'Brutal' ? 'Brutal' : 'Normal')}
                className="rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" disabled={busy}>
                <option value="Normal">Standard</option><option value="Brutal">Veteran</option>
              </select>
            </label>
            {difficulty === 'Brutal' && <p className="mt-2 text-xs text-slate-300">Larger attack waves and a stronger enemy garrison at Gildenfast.</p>}
          </div> : current && <p className="text-xs text-slate-300">{campaignDifficulty(current) === 'Brutal' ? 'Veteran campaign' : 'Standard campaign'}</p>}
          {confirmNew && <p className="text-sm text-rose-200">Start over from Chapter 1 and replace this campaign’s checkpoint?</p>}
          <div className="flex flex-wrap items-center gap-2">
            {active ? <>
              <button type="button" onClick={onResume} className={primary}>Resume mission</button>
              <button type="button" onClick={onFocus} className={secondary}>Locate objective</button>
              <button type="button" onClick={onTreasury} className={secondary}>Treasury &amp; supplies</button>
              {chapter.id === 'supply-road' && !campaignGrainRoad(active) &&
                <button type="button" onClick={() => onChapterAction('food-road')} className={primary}>Open Reedwatch food road</button>}
              {chapter.id === 'ford' || chapter.id === 'citadel' || chapter.id === 'two-gates' ? <button type="button" onClick={onOrder} className={secondary}>
                {chapter.id === 'ford' ? 'Hold Reedwatch' : chapter.id === 'two-gates' ? 'Hold Northgate' : 'Attack Gildenfast'}
              </button> : null}
              {(chapter.id === 'ford' || chapter.id === 'citadel') && active.campaign?.frontierId &&
                active.cities[active.campaign.frontierId]?.kingdomId === active.playerKingdomId &&
                <button type="button" onClick={onRecruit} className={secondary} title="65 gold, 12 food, and 10 water">Recruit at Reedwatch</button>}
              {campaignBreachTarget(active) && <button type="button" onClick={onBombard} className={secondary}>Bombard outer tower · 22 essence</button>}
              {campaignCausewayNeedsRepair(active) && <button type="button" onClick={onRepair} className={secondary}>Rebuild causeway · {CAUSEWAY_REPAIR_COST} gold</button>}
              {chapter.id === 'salt-crossing' && !active.ships.some((ship) => ship.kingdomId === active.playerKingdomId && ship.mission) &&
                <button type="button" onClick={() => onChapterAction('fleet')} className={secondary}>Launch expedition · 68 gold</button>}
              {chapter.id === 'winter-academy' && <button type="button" onClick={() => onChapterAction('research')} className={secondary}>Open Tech Tree</button>}
              {chapter.id === 'guild-charter' && (campaignMarketSite(active)
                ? <button type="button" onClick={() => onChapterAction('build-market')} className={secondary}>Build Ironmarket exchange · 70 gold</button>
                : <button type="button" onClick={() => onChapterAction('market')} className={secondary}>Open Market</button>)}
              {chapter.id === 'three-banners' && <>
                <button type="button" onClick={() => onChapterAction('kingdoms')} className={secondary}>Open diplomacy</button>
                <button type="button" onClick={() => onChapterAction('accord')} className={secondary}>Sign relief accord</button>
              </>}
            </> : confirmNew ? <>
              <button type="button" onClick={() => onBegin(difficulty)} disabled={busy} className={primary}>Start over</button>
              <button type="button" onClick={() => setConfirmNew(false)} disabled={busy} className={secondary}>Cancel</button>
            </> : <>
              {loading ? <p role="status" className="text-sm text-slate-300">Loading campaign checkpoint…</p> : checkpoint
                ? <button type="button" disabled={busy} onClick={() => onContinue(checkpoint)} className={primary}>
                  {complete ? 'View campaign result' : checkpoint.matchOutcome === 'defeat' ? 'Retry last chapter' : 'Continue campaign'}</button>
                : <button type="button" disabled={busy} onClick={() => onBegin(difficulty)} className={primary}>Begin Chapter 1</button>}
              {canStartOver && <button type="button" disabled={busy} onClick={() => setConfirmNew(true)} className={secondary}>New campaign</button>}
            </>}
          </div>
        </section>
      </div>
    </dialog>
  );
}

export function CampaignTracker({world, paused, onOpen, onLocate, onSupplies, onResume, onOpenRoad, onOrder}: {
  world: WorldBoxState;
  paused: boolean;
  onOpen: () => void;
  onLocate: () => void;
  onSupplies: () => void;
  onResume: () => void;
  onOpenRoad: () => void;
  onOrder: () => void;
}) {
  const story = world.campaign!;
  const chapter = getCampaignChapter(story.chapter);
  const objectives = campaignObjectives(world);
  const active = objectives.find((entry) => !entry.done) ?? objectives[0];
  const crown = crownDiplomacy(world);
  const road = campaignGrainRoad(world);
  const roadNotice = road?.status === 'blocked' ? 'Food road blocked' : road?.status === 'blockaded' ? 'Food road under siege' :
    road?.status === 'reserves-low' ? 'Waiting for Alderhold’s surplus' : road?.status === 'stocked' ? 'No storage space at Reedwatch' : undefined;
  const invasionIn = 2 - (campaignMonth(world) - story.startedMonth);
  const action = chapter.id === 'supply-road' && !road
    ? {label: 'Open Reedwatch food road', click: onOpenRoad}
    : chapter.id === 'ford' ? {label: 'Hold Reedwatch', click: onOrder}
    : chapter.id === 'citadel' && crown?.atWar ? {label: 'Attack Gildenfast', click: onOrder}
    : chapter.id === 'two-gates' ? {label: 'Hold Northgate', click: onOrder} : undefined;
  return <section aria-label="Campaign progress" className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-500/40 bg-[#111827]/95 px-2 py-1.5 text-xs text-amber-50 sm:px-3">
    <button type="button" onClick={onOpen} aria-label="Campaign objectives"
      className="flex min-h-7 items-center gap-1.5 rounded border border-amber-400/60 bg-amber-300/10 px-2 font-bold hover:bg-amber-300/20"><BookOpen size={13} /> {chapter.title}</button>
    <span>{active.label} <strong className="ml-1 tabular-nums text-amber-200">{active.value}</strong></span>
    {crown && <span className={`font-semibold ${crown.atWar ? 'text-rose-300' : 'text-sky-200'}`}>
      {crown.atWar ? 'At war with the Crown' : 'At peace with the Crown'}
    </span>}
    {chapter.id === 'ford' && !crown?.atWar && invasionIn > 0 &&
      <span className="text-amber-200">Crown attack in {invasionIn} {invasionIn === 1 ? 'month' : 'months'}</span>}
    {action && world.matchOutcome === 'ongoing' && <button type="button" onClick={action.click}
      className="min-h-7 rounded border border-amber-400/60 bg-amber-300/10 px-2 font-bold text-amber-100 hover:bg-amber-300/20">
      {action.label}
    </button>}
    {roadNotice && <span className="text-amber-200">{roadNotice}</span>}
    {paused && <div className="flex items-center gap-1">
      <span className="px-1 text-slate-300">Paused</span>
      <button type="button" onClick={onSupplies}
        className="min-h-7 rounded border border-slate-500 px-2 font-semibold hover:bg-white/10">Plan supplies</button>
      <button type="button" onClick={onResume}
        className="min-h-7 rounded bg-amber-300 px-2 font-bold text-slate-950 hover:bg-amber-200">Resume time</button>
    </div>}
    <button type="button" onClick={onLocate} className="ml-auto flex min-h-7 items-center gap-1 rounded px-2 font-semibold text-sky-100 hover:bg-white/10"><MapPin size={13} /> Locate objective</button>
  </section>;
}

export function CampaignResult({world, busy, error, onNext, onRetry, onMenu}: {
  world: WorldBoxState;
  busy: boolean;
  error?: string;
  onNext: (reward: CampaignReward) => void;
  onRetry: () => void;
  onMenu: () => void;
}) {
  const c = world.campaign!;
  const chapter = getCampaignChapter(c.chapter);
  const won = world.matchOutcome === 'victory';
  const final = won && c.chapter === CAMPAIGN_CHAPTERS.at(-1)?.id;
  const [reward, selectReward] = useState<CampaignReward>('supplies');
  const earned = c.commendations.includes(c.chapter);
  return <section aria-labelledby="campaign-result-title" className="m-auto w-[min(94vw,590px)] max-h-[94dvh] space-y-4 overflow-auto rounded-2xl border border-amber-500/50 bg-[#0a1420] p-6 text-slate-100 shadow-2xl genesis-scroll">
    <div>
      <p className="text-xs font-semibold text-amber-200">{CAMPAIGN_NAME} · {chapter.title}</p>
      <h2 id="campaign-result-title" className="mt-2 font-serif text-3xl text-amber-50">{final ? 'Campaign complete' : won ? 'Chapter complete' : 'Mission failed'}</h2>
    </div>
    <p className="text-sm leading-relaxed text-slate-200">{won ? chapter.epilogue : world.outcomeReason}</p>
    {won && <p className="text-sm text-amber-100">{final ? `${c.commendations.length} of ${CAMPAIGN_CHAPTERS.length} commendations earned.` : earned ? 'Commendation earned · +20 gold in later chapters.' : 'Primary objectives completed.'}</p>}
    {won && !final && <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="mb-2 text-sm font-semibold">Choose a permanent campaign reward</legend>
      {(Object.keys(CAMPAIGN_REWARDS) as CampaignReward[]).map((key) => <label key={key} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${reward === key ? 'border-amber-400 bg-amber-300/10' : 'border-slate-600'}`}>
        <input type="radio" name="campaign-reward" value={key} checked={reward === key} onChange={() => selectReward(key)} className="mt-1 accent-amber-400" />
        <span><strong className="block text-amber-50">{CAMPAIGN_REWARDS[key].title}</strong><span className="text-xs leading-relaxed text-slate-300">{CAMPAIGN_REWARDS[key].description}</span></span>
      </label>)}
    </fieldset>}
    {busy && <p role="status" className="text-xs text-slate-300">Saving campaign checkpoint…</p>}
    {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {!won && <button type="button" disabled={busy} onClick={onRetry} className={primary}>Retry chapter</button>}
      {won && !final && <button type="button" disabled={busy} onClick={() => onNext(reward)} className={`${primary} flex items-center gap-2`}>Next chapter <ArrowRight size={16} /></button>}
      <button type="button" disabled={busy} onClick={onMenu} className={final ? primary : secondary}>Main menu</button>
    </div>
  </section>;
}
