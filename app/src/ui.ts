import { gridRef, parseGrid, sectorName, sectorCorner, sectorBox, MAP_M, SECTOR_M, HAGGA, POLAR, DEEP } from './coords';
import type { Catalog, ChainRow, CItem, CNpc, Icons, Layer, MapData, Person, Point, QPlace, QStep, Quest, Quests, Req, Resource } from './types';
import { hazardAt } from './hazard';
import { readLog, saveSeen, day, clock, type Visit } from './ddlog';
import { ACTS, HELD, binds, bind, chord, isMod, norm, keyName, first, resetKeys, isDefault, readLayout, type Act } from './keys';
import { markCount, allMarks, allInk, groups, isNote, groupName, MAX_FILE, MAX_NOTE, MAX_NAME, type Item, type Group, type Parts } from './marks';
import { INK_RGB, INK_NAMES } from './ink';
import * as mf from './markfile';
import { isDone, setDone, stateOf, onProgress, needs, closers, unlocks, type QState } from './progress';

export type WorldName = 'hagga' | 'dd' | 'om' | 'arrakeen' | 'harko' | 'polar';

export interface UIHooks {
  toggleLayer(id: string, on: boolean): void;
  toggleOverlay(name: string, on: boolean, alpha: number): void;
  toggleGrid(on: boolean): void;
  toggleRoofs(on: boolean): void;
  roofs: boolean;
  select(layer: string, index: number, fly: boolean): void;
  pin(x: number, y: number, fly: boolean, z?: number, box?: number[]): void;
  fit(id: string): void;
  frame(ps: { x: number; y: number; z?: number }[]): void;
  unmark(): void;
  saveMark(name: string, index: number, at?: { x: number; y: number; z?: number }): void;
  mark(w: string, index: number): void;
  ink(on: boolean): void;
  inkTool(t: 'pen' | 'erase' | 'text'): void;
  inkColor(c: number): void;
  inkUndo(): void;
  inkClear(): void;
  inkSave(): void;
  group(w: string, g: string): void;
  groupOn(g: string, on: boolean): void;
  saveGroup(from: string, to: string): void;
  deleteGroup(g: string): void;
  note(w: string, i: number): void;
  noteSave(i: number, t: string, p: number[], c: number): void;
  npc(index: number): void;
  deleteMark(index: number): void;
  clear(): void;
  mode(m: '2d' | '3d'): void;
  fly(): void;
  world(w: WorldName, layout?: number): void;
  goto(w: WorldName, layer: string, sub: string, region?: string): void;
  points(id: string): void;
  place(pi: number, qi: number, si: number): void;
  quests(): Promise<Quests>;
  reset(): void;
  marksChanged(): void;
  redraw(): void;
}

export interface UIState { zones?: string[]; grid?: boolean; scroll?: number[]; card?: string; q?: string }

const DEFAULT_ON = new Set(['trade', 'outpost', 'fortress', 'wreck', 'ecolab', 'poi', 'crash', 'spice', 'flour', 'treasure', 'quickcave', 'arrive', 'exit']);
const DEFAULT_ON_DD = new Set(['taxi', 'wreck', 'ecolab', 'spicem', 'spicel', 'quickcave', 'arrive', 'exit']);
const DEFAULT_ON_OM = new Set(['gate', 'poi', 'landing']);
const DEFAULT_ON_POLAR = new Set(['trade', 'outpost', 'wreck', 'dungeon', 'poi', 'cave', 'mines', 'arrive', 'exit']);
const GROUP_ORDER = ['Overland', 'Locations', 'NPCs', 'Dynamic events', 'Hazards', 'Survival', 'Collectibles', 'Containers', 'Travel'];
const ALIAS: Record<string, string[]> = { crate: ['chests', 'crates', 'loot', 'ammo', 'medical'], rare: ['rare chests', 'unique loot', 'schematics', 'ultra-rare'], weapons: ['weapon racks'], water: ['water taps'], machine: ['refineries', 'fabricators', 'vehicle wrecks'], corpse: ['bodies', 'dead'] };
const LAYER_ORDER = ['taxi', 'trade', 'dungeon', 'outpost', 'camp', 'fortress', 'wreck', 'ecolab', 'cave', 'altar', 'control', 'vendor', 'quarter', 'house', 'trainer', 'giver', 'questnpc', 'crash', 'spice', 'spicem', 'spicel', 'flour', 'quickcave', 'mines', 'traps', 'heat', 'lore', 'intel', 'arrive', 'exit', 'desert', 'rock', 'slot', 'orni', 'buggy', 'npc', 'contract', 'rare', 'crate', 'weapons', 'water', 'machine', 'corpse'];
const SCHOOL: Record<string, string> = { TrainerMentat: 'Mentat trainer', TrainerSwordmaster: 'Swordmaster trainer', TrainerBeneGesserit: 'Bene Gesserit trainer', TrainerPlanetologist: 'Planetologist trainer', TrainerTrooper: 'Trooper trainer' };
const SINGULAR: Record<string, string> = {
  trade: 'Trading post', outpost: 'Enemy outpost', camp: 'Enemy camp', fortress: 'Fortress', wreck: 'Shipwreck', ecolab: 'Imperial Testing Station',
  cave: 'Cave', altar: 'Cave altar', control: 'Control point', house: 'House representative', quarter: 'Quartermaster', crash: 'Crashed-ship site',
  spice: 'Small spice field', flour: 'Flour sand field', treasure: 'Treasure hotspot', desert: 'Desert encounter slot', rock: 'Rock-island encounter slot', orni: 'Ornithopter spawn slot',
  buggy: 'Buggy spawn slot', npc: 'NPC spawn point', contract: 'Contract target', crate: 'Container', rare: 'Rare container', weapons: 'Weapon locker', water: 'Water cistern', machine: 'Machine or wreck', corpse: 'Lootable corpse',
  taxi: 'Taxi service', spicem: 'Medium spice field', spicel: 'Large spice field', arrive: 'Overland arrival', exit: 'Exit to the overland map', quickcave: 'Quicksand in a cave',
  gate: 'Entry gate', landing: 'Exit landing', poi: 'Overland place',
  vendor: 'Vendor', trainer: 'Trainer', giver: 'Contract giver', questnpc: 'Quest NPC',
  dungeon: 'Dungeon', mines: 'Mine', traps: 'Explosive trap', heat: 'Heat source', lore: 'Lore document', intel: 'Intel', slot: 'Camp encounter slot',
};
const GOAL = 10000;
const TRACK_KEY = 'hagga-10k';
const SWATCH: Record<string, string> = { mask_radiation: '#aac846', mask_crashzone: '#5ab4ff', mask_spicezone: '#e67828', mask_flourzone: '#eeeae0', mask_treasure: '#e8b034', 'dd/mask_pve': '#6ec896', 'dd/mask_flourzone': '#eeeae0', 'dd/mask_treasure': '#e8b034', 'polar/mask_cold': '#6eaaff', 'polar/mask_compass': '#be6eff', 'polar/mask_treasure': '#e8b034' };
const ZONE_ON = new Set(['haz:q', 'haz:d']);
const ZONES: Record<string, Record<string, string>> = {
  hagga: { 'haz:q': 'Quicksand', 'haz:d': 'Drumsand', mask_radiation: 'Radiation zone', mask_crashzone: 'Crash spawn area', mask_spicezone: 'Spice spawn area', mask_flourzone: 'Flour sand area', mask_treasure: 'Treasure spawn area' },
  dd: { 'dd/mask_pve': 'Safe zone on the PvP map', 'dd/mask_flourzone': 'Flour sand area', 'dd/mask_treasure': 'Treasure spawn area' },
  polar: { 'polar/mask_cold': 'Cold', 'polar/mask_compass': 'Compass anomalies', 'polar/mask_treasure': 'Treasure spawn area' },
};
const WORLD_NAME: Record<string, string> = { hagga: 'Hagga Basin', dd: 'Deep Desert', polar: 'Polar Cap', arrakeen: 'Arrakeen', harko: 'Harko Village', om: 'Overland' };
const zoneKey = (w?: string) => (!w ? 'hagga' : w);
const isGridded = (w?: string) => !w || w === 'dd' || w === 'polar';
const KIND_WORD: Record<string, string> = { cave: 'cave', caves: 'cave', wreck: 'wreck', wrecks: 'wreck', shipwreck: 'wreck', shipwrecks: 'wreck', testing: 'ecolab', station: 'ecolab', stations: 'ecolab', lab: 'ecolab', ecolab: 'ecolab' };
const KEYWORDS: Record<string, string> = { 'haz:q': 'hazard danger quick sand', 'haz:d': 'hazard danger drum sand worm', mask_flourzone: 'flour sand silicone', 'dd/mask_flourzone': 'flour sand silicone', mask_treasure: 'buried treasure', 'dd/mask_treasure': 'buried treasure', 'polar/mask_cold': 'cold frostbite freezing temperature heat', 'polar/mask_compass': 'compass anomaly anomalies magnetic paracompass', 'polar/mask_treasure': 'buried treasure' };
const swatch = (id: string) => id.startsWith('haz:') ? `<span class="swatch ${id === 'haz:q' ? 'hq' : 'hd'}"></span>` : `<span class="swatch" style="--c:${SWATCH[id]}"></span>`;
const QUICK = 'can be fatal', DRUM = 'attracts the worm';
const FLOUR: [string, string][] = [['Find', 'a cloud of white dust over open sand'], ['Harvest', 'by hand or with a Static Compactor'], ['Use', 'refine into Silicone Blocks in a Chemical Refinery']];
const FIND: [string, string] = ['Find', 'Handheld Scanner, then dig it up with a Static Compactor'];
const ZONE_NOTES: Record<string, [string, string][]> = {
  'haz:q': [['Danger', QUICK], ['Building', 'not possible on quicksand']],
  'haz:d': [['Danger', DRUM]],
  mask_flourzone: FLOUR,
  'dd/mask_flourzone': FLOUR,
  mask_treasure: [['When', 'after a sandstorm passes; storms come every 45-60 min'], FIND, ['Loot', 'tier by area, from 1 in Hagga Basin South to 5 in Sheol'], ['Hotspots', 'weigh about twice the open sand around them']],
  'dd/mask_treasure': [['When', 'after a sandstorm passes; storms come every 55-65 min'], FIND, ['Loot', 'tier 6 in the PvP desert, tier 5 along the Shield Wall']],
  'polar/mask_cold': [['Effect', 'staying in the cold gives Frostbite: first your suspensor drains faster, then power packs recharge slower, then you lose health'], ['Levels', 'mild in the north, colder toward the ice, harshest on the Ice Cap; Breakers Yard is the mildest place'], ['Warmth', 'heat sources such as campfires, and heated buildings']],
  'polar/mask_compass': [['Effect', 'the Paracompass malfunctions; only known and specific locations show on it'], ['Shape', 'the 13 anomaly volumes, each 800 m or more across']],
  'polar/mask_treasure': [['When', 'after a storm passes; storms come every 45-60 min'], FIND],
};
const loot = (t: number) => `tier ${t} · 4 resource rolls, ${t === 6 ? '1-3 tier 6 components, 5-15' : '3-9'} Opafire Gems, 33% an item, 5% a jackpot`;
const pct = (c: number) => `${Math.max(1, Math.round(c * 100))}%`;
const HIDE = /^(PH_|LOC_DEPRECATED)|DEPRECATED/;
const sideOf = (q: Quest) => q.v === 'Atreides' || q.v === 'Harkonnen' ? q.v : /\bAtreides\b/.test(q.c) ? 'Atreides' : /\bHarkonnen\b/.test(q.c) ? 'Harkonnen' : '';
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
const tcase = (t: string) => /[a-z]/.test(t) ? t : t.toLowerCase().split(' ').map((w, k) => k && SMALL.has(w) ? w : w.replace(/(^|[-"(])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())).join(' ');
const clean = (t: string) => tcase(t.replace(/^(LOC_|PH_)/, '').replace(/"([^"]+)"/g, '“$1”')).replace(/\b[A-Z][A-Z'’-]+(?:\s+[A-Z][A-Z'’-]*)*\b/g, (m) => m.length < 4 || /^[IVXLC]+$/.test(m) ? m : tcase(m));
const words = (c: string) => c.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);
const nb = (t: string) => t.replace(/ No\. ?(\d)/g, '\u00a0No.\u00a0$1');
const reEsc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const itemName = (it: CItem) => it.c === 'Schematics' && !/schematic/i.test(it.n) ? `${it.n} schematic` : it.n;
const LOC = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="4.25" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" stroke="currentColor" stroke-width="1.3"/></svg>';
const WHERE: Record<string, string> = { r: 'From the contract menu', u: 'Not in the game files' };
const CHEV = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.25 4.5 9.75 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const XMARK = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const phone = () => window.matchMedia('(max-width: 720px)').matches;
const TABS_KEY = 'dune-map-tabs';
const PREFS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 5h5.5M11.75 5h1.5M2.75 11h1.5M7.75 11h5.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="10" cy="5" r="1.75" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="6" cy="11" r="1.75" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
const FRAME = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 6.25v-3.5h3.5M9.75 2.75h3.5v3.5M13.25 9.75v3.5h-3.5M6.25 13.25h-3.5v-3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PEN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.25 2.75l3 3-6.75 6.75-3.75.75.75-3.75zM8.75 4.25l3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ERASE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.75 13.25l-3-3 6.5-6.5 3 3zM5.25 7.75l3 3M5.75 13.25h7.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const UNDO = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 2.75 6.25 5.5 9M2.75 6.25h6.75a3.5 3.5 0 0 1 0 7H6.25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const BIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 4.25h10.5M6.25 4.25v-1.5h3.5v1.5M4.25 4.25l.6 8.1a1 1 0 0 0 1 .9h4.3a1 1 0 0 0 1-.9l.6-8.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TEXT = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.25 4.5V2.75h9.5V4.5M8 2.75v10.5M6 13.25h4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const KEEP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.25 2.75h7.5v10.5L8 10.25l-3.75 3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const squig = (c = 0) => `<svg class="ico" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 12.5c1.6-3.6 3.9-4.6 5.5-2.2s3.9 1.4 6.5-3.3" fill="none" stroke="${rgb(c)}" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const noteIco = (c: number) => `<svg class="ico" viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 4.75h9M9 4.75v9" fill="none" stroke="${rgb(c)}" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const tally = (e: Group) => [e.lines ? `${fmt(e.lines)} line${e.lines === 1 ? '' : 's'}` : '', e.notes ? `${fmt(e.notes)} note${e.notes === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
const FILE_PARTS: Parts = { marks: true, ink: true };
const rgb = (k: number) => `rgb(${(INK_RGB[k] ?? INK_RGB[0]).join(',')})`;
const tabsOpen = (): Record<string, boolean> => { try { const v = JSON.parse(localStorage.getItem(TABS_KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const STATE: Record<QState, string> = { done: 'Done', open: 'Available', locked: 'Locked', closed: 'Closed', off: 'Off in the game files' };
const CAT_ORDER = ['Main story', 'Side quest', 'Faction journey', 'Trainer journey', 'DLC journey', 'Landsraad task', 'Contract · Hagga Basin', 'Encounter contract', 'Trainer contract', 'Atreides contract', 'Harkonnen contract', 'Contract · Polar Cap', 'Contract · Arrakeen', 'Contract · Harko Village', 'Contract', 'Event contract · Halloween 2026'];
const plural = (c: string) => c === 'Main story' ? c : c === 'Contract' ? 'Other contracts' : c.split(' · ').map((x, k) => (k ? x : `${x}s`)).join(' · ');
const saveTabs = (o: Record<string, boolean>) => { try { localStorage.setItem(TABS_KEY, JSON.stringify(o)); } catch { /* storage blocked */ } };
let fontEpoch = 0;
document.fonts?.addEventListener?.('loadingdone', () => { fontEpoch++; });
let kb = 0, visits: Visit[] | null = null;
export const keyboard = () => kb;
const vv = window.visualViewport;
const onKeyboard = () => {
  const k = vv && phone() && vv.scale < 1.01 ? Math.round(window.innerHeight - vv.height - vv.offsetTop) : 0, v = k > 80 ? k : 0;
  if (v === kb) return;
  kb = v;
  document.documentElement.style.setProperty('--kb', `${v}px`);
};
vv?.addEventListener('resize', onKeyboard);
vv?.addEventListener('scroll', onKeyboard);

export function measureSbw() {
  const d = document.createElement('div');
  d.style.cssText = 'position:absolute;visibility:hidden;width:100px;height:50px;overflow:scroll;scrollbar-width:thin';
  document.body.appendChild(d);
  document.documentElement.style.setProperty('--sbw', `${d.offsetWidth - d.clientWidth}px`);
  d.remove();
}

const esc = (s: string) => s.replace(/’/g, "'").replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmt = (n: number) => n.toLocaleString('en-US');

export const resLabel = (r: Resource) => r.game ?? r.name;

export function initialLayers(w?: string): Set<string> { return new Set(w === 'dd' ? DEFAULT_ON_DD : w === 'om' ? DEFAULT_ON_OM : w === 'polar' ? DEFAULT_ON_POLAR : w === 'arrakeen' || w === 'harko' ? ['vendor', 'quarter', 'house', 'trainer', 'giver'] : DEFAULT_ON); }

interface Track { counts: Record<string, number>; done: Record<string, boolean>; hist: { id: string; d: number; flip?: boolean }[] }

function loadTrack(): Track {
  try {
    const v = JSON.parse(localStorage.getItem(TRACK_KEY) ?? '{}');
    if (v && v.v === 2) return { counts: v.counts ?? {}, done: v.done ?? {}, hist: v.hist ?? [] };
    return { counts: (v ?? {}) as Record<string, number>, done: {}, hist: [] };
  } catch { return { counts: {}, done: {}, hist: [] }; }
}

function spans(n: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < n.length;) {
    let j = i;
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    if (j - i >= 2) { out.push(`${n[i]}–${n[j]}`); i = j + 1; } else out.push(String(n[i++]));
  }
  return out.length > 4 ? `${out.slice(0, 3).join(',')}…` : out.join(',');
}

export class UI {
  private card: HTMLElement;
  private readout: HTMLElement;
  private results: HTMLElement;
  private input: HTMLInputElement;
  private tipEl: HTMLElement;
  private labels: HTMLElement[] = [];
  private flashEl: HTMLElement;
  private flashAt: [number, number, number, number] | null = null;
  private flashTimer = 0;
  private mapLabels: HTMLElement[] = [];
  private atlas: string;
  private track = loadTrack();
  private mine: Layer | null = null;
  private cat: Catalog | null = null;
  private sells = new Map<number, string>();
  private P: Person[] = [];
  private Q: Quests | null = null;
  private qWait: Promise<Quests> | null = null;
  private itemTok = 0;
  private cardKey = '';
  private opened = 0;
  private labelBox: [number, number][] | null = null;
  private labelOrder: number[] | null = null;
  private labelAt: ([number, number, number] | null)[] | null = null;
  private gridBox: [number, number][] | null = null;
  private boxEpoch = -1;
  private roShape = '';
  private qShown: [number, number, number] | null = null;
  private unlockIx: number[][] | null = null;
  private routeEl!: HTMLElement;
  private notesEl!: HTMLElement;
  private menuEl!: HTMLElement;
  private menuD: DOMStringMap | null = null;
  private inkItems: Item[] = [];
  private inkHid = new Set<string>();
  private noteEls: { i: number; p: number[]; el: HTMLElement; w: number; h: number }[] = [];
  private noteEp = -1;
  private notesOn = true;
  private ed: { el: HTMLInputElement; i: number; p: number[]; c: number } | null = null;
  private measure: HTMLElement | null = null;
  private proj: ((x: number, y: number, z: number) => [number, number]) | null = null;
  private ac = new AbortController();
  private routePins: { x: number; y: number; z: number | null; nos: number[]; on: boolean; el: HTMLElement }[] = [];
  private offProgress: () => void = () => {};

  constructor(private root: HTMLElement, private data: MapData, private hooks: UIHooks) {
    this.atlas = new URL(data.icons.file, document.baseURI).href;
    const byGroup = new Map<string, Layer[]>();
    for (const L of data.layers) {
      if (!L.points.length) continue;
      if (!byGroup.has(L.group)) byGroup.set(L.group, []);
      byGroup.get(L.group)!.push(L);
    }
    for (const ls of byGroup.values()) ls.sort((a, b) => LAYER_ORDER.indexOf(a.id) - LAYER_ORDER.indexOf(b.id));
    const open = tabsOpen();
    const section = (title: string, body: string, cls = '', hide = false) => `<details class="sec${cls}" data-sec="${title}"${open[`shut:${title}`] ? '' : ' open'}${hide ? ' hidden' : ''}><summary><span>${title}</span><span class="tools"><span class="scount"></span>${CHEV}</span></summary>${body}</details>`;
    const grp = (id: string, icon: string, name: string, count: string, checked: boolean) => `<div class="pgrp"><label class="row exp"><input type="checkbox" data-layer="${id}" ${checked ? 'checked' : ''}>${icon}<span class="name">${esc(name)}</span><span class="count">${count}</span><button class="more" data-more="${id}" aria-expanded="false" aria-label="List ${esc(name.toLowerCase())}">${CHEV}</button></label><div class="pts" hidden></div></div>`;
    const dd = data.world === 'dd', om = data.world === 'om', hub = data.world === 'arrakeen' || data.world === 'harko', on = initialLayers(data.world);
    const layerRows = (ls: Layer[]) => ls.map((L) => this.row(`data-layer="${L.id}"`, this.icon(L.icon), L.name, fmt(L.points.length), on.has(L.id))).join('');
    const peopleRows = (ls: Layer[]) => ls.map((L) => grp(L.id, this.icon(L.icon), L.name, fmt(L.points.length), on.has(L.id))).join('');
    const w0 = data.world ?? 'hagga';
    const worlds = `<div class="worlds">${[['hagga', 'Hagga Basin'], ['dd', 'Deep Desert'], ['polar', 'Polar Cap'], ['om', 'Overland'], ['arrakeen', 'Arrakeen'], ['harko', 'Harko Village']].map(([k, nm]) => `<button data-world="${k}"${k === w0 ? ' class="on"' : ''}>${nm}</button>`).join('')}</div>`;
    const layouts = dd && data.layouts ? `<div class="kicker sub lay"><span>Weekly layout</span><button class="why" data-why>How it changes</button></div><div class="layouts">${data.layouts.map((n) => `<button data-layout="${n}" class="${n === data.layout ? 'on' : ''}${n === data.live ? ' live' : n === data.last ? ' last' : ''}"${n === data.live || n === data.last ? ` title="${esc(data.liveNote ?? '')}"` : ''}>${n + 1}</button>`).join('')}</div>` : '';
    let html = `<div class="gridlabels"></div><div class="maplabels"></div><div class="route"></div><div class="notes"></div><div class="flash" hidden></div><aside class="panel"><header><div class="kicker">Dune: Awakening</div>${worlds}${layouts}</header>
      <div class="search"><div class="grab" aria-hidden="true"><i></i></div><input type="search" placeholder="${dd ? 'Search or enter sectors' : om ? 'Search places' : hub ? 'Search NPCs, items, quests' : 'Search places, NPCs, quests'}" spellcheck="false" autocomplete="off" enterkeyhint="search"></div>${om ? '' : '<form class="at"><div class="box"><input name="e" inputmode="decimal" placeholder="East" aria-label="East, metres" autocomplete="off"><input name="s" inputmode="decimal" placeholder="South" aria-label="South, metres" autocomplete="off"><input name="z" inputmode="decimal" placeholder="Height" aria-label="Height, metres; empty follows the ground" autocomplete="off"></div><button aria-label="Pin this position">Pin</button></form>'}<div class="results"></div><div class="scroll">`;
    html += section('Saved', grp('mine', this.icon(data.icons.mark ?? data.icons.pin), 'My markers', '0', true) + grp('ink', squig(), 'My drawings', '0', true), ' mine', true);
    const roofs = data.tiles.cut ? this.row('data-roofs="1"', '<span class="swatch roofs"></span>', 'Roofs', '', hooks.roofs) : '';
    const mapRows = (!om && isGridded(data.world) ? this.row('data-grid="1"', '<span class="swatch grid"></span>', 'Grid', '', true) : '') + roofs;
    if (mapRows) html += section('Map', mapRows);
    for (const g of GROUP_ORDER) if (byGroup.has(g)) html += section(g, g === 'NPCs' ? peopleRows(byGroup.get(g)!) : layerRows(byGroup.get(g)!));
    if (data.resources.length) html += section('Resources', data.resources.map((r) => this.row(`data-res="${r.id}"`, this.icon(r.icon), resLabel(r), '', false)).join(''));
    const zones = om || hub ? '' : Object.entries(ZONES[zoneKey(data.world)] ?? {})
      .filter(([id]) => !id.startsWith('haz:') || !!data.hazards)
      .map(([id, name]) => this.row(`data-overlay="${id}"`, swatch(id), name, '', ZONE_ON.has(id))).join('');
    if (zones) html += section('Zones', zones);
    const advG = [...byGroup.entries()].filter(([g]) => !GROUP_ORDER.includes(g));
    const adv = advG.length === 1 ? layerRows(advG[0][1]) : advG.map(([g, ls]) => section(g, layerRows(ls))).join('');
    const tab = (id: string, title: string, body: string, tools = '') => `<details class="tab ${id}" data-tab="${id}"${open[id] ? ' open' : ''}><summary><span>${title}</span><span class="tools">${tools}${CHEV}</span></summary>${body}</details>`;
    html += tab('quests', 'Quests', '<div class="tbody qlog"></div>', '<span class="qcount"></span>');
    if (!om && !hub && data.tracker.length) html += tab('tracker', '10,000 of each', data.tracker.map((t) =>
      `<div class="trow" data-id="${t.id}">${this.icon(t.icon)}<span class="name">${esc(t.name)}</span><input class="amt" inputmode="numeric" enterkeyhint="done" aria-label="Add ${esc(t.name)}"><button class="tick" aria-label="${esc(t.name)} done" aria-pressed="false"></button><span class="bar"><i></i></span></div>`).join(''), '<button class="undo" hidden>Undo</button><span class="done"></span>');
    html += tab('file', 'Marker file', `<div class="tbody"><p class="fnote">Open merges one or more marker files into yours. Save writes the parts turned on below to one file.</p><div class="fparts">${this.row('data-fpart="marks"', this.icon(data.icons.mark ?? data.icons.pin), 'Markers', '', FILE_PARTS.marks)}${this.row('data-fpart="ink"', squig(), 'Drawings', '', FILE_PARTS.ink)}</div><div class="fact"><button data-fopen>Open</button><button data-fsave>Save</button>${mf.canShare() ? '<button data-fshare>Share</button>' : ''}</div><p class="fres" aria-live="polite"></p></div>`, '<span class="fcount"></span>');
    if (finePointer()) html += tab('keys', 'Settings', `<div class="tbody keys">${ACTS.map(([a, label]) => `<div class="krow"><span class="name">${label}</span><button class="kb" data-kb="${a}|0"></button><button class="kb" data-kb="${a}|1"></button></div>`).join('')}<div class="kfoot"><button class="kreset">Reset keys</button></div></div>`);
    if (adv) html += tab('advanced', 'Advanced', adv);
    html += `</div></aside>
      <div class="mode"><div class="seg"${om || (hub && !data.geo) ? ' hidden' : ''}><button data-mode="2d" class="on">2D</button><button data-mode="3d">3D</button><button data-fly>Fly</button></div><button class="reset" aria-label="Reset view">${FRAME}</button><button class="pen" aria-label="Draw" aria-pressed="false">${PEN}</button>${finePointer() ? `<button class="prefs" aria-label="Settings" title="Settings">${PREFS}</button>` : ''}</div>
      <div class="cross" hidden></div><div class="hint" hidden></div><div class="speed" aria-hidden="true"></div><div class="inkbar" hidden>${INK_RGB.map((_, k) => `<button data-ic="${k}" style="--c:${rgb(k)}" aria-label="${INK_NAMES[k]}" title="${INK_NAMES[k]}"><i></i></button>`).join('')}<span class="sep"></span><button data-itx aria-label="Text" title="Text">${TEXT}</button><button data-it aria-label="Eraser" title="Eraser">${ERASE}</button><span class="sep"></span><button data-iu aria-label="Undo" title="Undo · Ctrl+Z">${UNDO}</button><button data-isv aria-label="Save as a drawing" title="Save as a drawing">${KEEP}</button><button data-ix aria-label="Clear unsaved" title="Clear unsaved">${BIN}</button></div>
      <div class="card" hidden></div><div class="readout"></div><div class="tip" hidden></div><div class="menu" role="menu" hidden></div>`;
    root.innerHTML = html;
    this.card = root.querySelector('.card')!;
    this.readout = root.querySelector('.readout')!;
    this.results = root.querySelector('.results')!;
    this.input = root.querySelector<HTMLInputElement>('.search input')!;
    this.tipEl = root.querySelector('.tip')!;
    this.flashEl = root.querySelector('.flash')!;
    this.routeEl = root.querySelector('.route')!;
    this.notesEl = root.querySelector('.notes')!;
    this.menuEl = root.querySelector('.menu')!;
    this.routeEl.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (t) this.act({ ...t.dataset });
    });
    const wb = root.querySelector<HTMLElement>('.worlds')!;
    new ResizeObserver(() => this.fitWorlds(wb)).observe(wb);
    void document.fonts?.ready.then(() => this.fitWorlds(wb));
    const panel = root.querySelector<HTMLElement>('.panel')!;
    panel.addEventListener('scroll', () => panel.classList.toggle('scrolled', panel.scrollTop > 0), { passive: true });
    this.sheet(panel);
    this.initTracker();
    this.initTabs();
    root.querySelector('.reset')!.addEventListener('click', () => hooks.reset());
    root.querySelector('.prefs')?.addEventListener('click', () => this.showTab('keys'));
    const pen = root.querySelector<HTMLElement>('.pen')!;
    pen.addEventListener('click', () => hooks.ink(!pen.classList.contains('on')));
    const inkbar = root.querySelector<HTMLElement>('.inkbar')!;
    inkbar.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
    inkbar.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b || b.disabled) return;
      if (b.dataset.ic !== undefined) hooks.inkColor(+b.dataset.ic);
      else if (b.dataset.itx !== undefined) hooks.inkTool(b.classList.contains('on') ? 'pen' : 'text');
      else if (b.dataset.it !== undefined) hooks.inkTool(b.classList.contains('on') ? 'pen' : 'erase');
      else if (b.dataset.iu !== undefined) hooks.inkUndo();
      else if (b.dataset.isv !== undefined) hooks.inkSave();
      else if (b.dataset.ix !== undefined) hooks.inkClear();
    });
    const gl = root.querySelector('.gridlabels')!;
    const n = om ? 0 : Math.round(MAP_M / SECTOR_M);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const el = document.createElement('span');
      el.textContent = sectorName(c, r);
      gl.appendChild(el);
      this.labels.push(el);
    }
    root.querySelectorAll<HTMLButtonElement>('[data-world]').forEach((b) => b.addEventListener('click', () => {
      if (b.classList.contains('on')) return;
      root.querySelectorAll('[data-world]').forEach((x) => x.classList.toggle('on', x === b));
      hooks.world(b.dataset.world as WorldName);
    }));
    root.querySelectorAll<HTMLButtonElement>('.layouts [data-layout]').forEach((b) => b.addEventListener('click', () => {
      if (b.classList.contains('on')) return;
      root.querySelectorAll('.layouts [data-layout]').forEach((x) => x.classList.toggle('on', x === b));
      hooks.world('dd', +b.dataset.layout!);
    }));
    root.querySelector('[data-why]')?.addEventListener('click', () => this.showLayouts());
    root.querySelectorAll<HTMLInputElement>('input[data-layer]').forEach((el) => el.addEventListener('change', () => this.setLayer(el.dataset.layer!, el.checked)));
    const scroll = root.querySelector<HTMLElement>('.scroll')!;
    scroll.addEventListener('scroll', () => { scroll.classList.toggle('scrolled', scroll.scrollTop > 0); this.closeMenu(); }, { passive: true });
    scroll.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t || !scroll.contains(t)) return;
      if (t.dataset.more) { e.preventDefault(); this.expand(t); }
      else if (t.dataset.hit || t.dataset.group !== undefined) { e.preventDefault(); panel.classList.remove('tall'); this.act(t.dataset); }
    });
    scroll.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.pt) { const [id, i] = t.dataset.pt.split('|'); this.setPoint(id, +i, t.checked); }
      else if (t.dataset.gon !== undefined) this.hooks.groupOn(t.dataset.gon, t.checked);
      else if (t.dataset.fpart) { FILE_PARTS[t.dataset.fpart as keyof Parts] = t.checked; this.fileCount(); }
      this.secCount();
    });
    scroll.addEventListener('contextmenu', (e) => {
      const el = (e.target as HTMLElement).closest('.row.pt')?.querySelector<HTMLInputElement>('input[data-pt^="mine|"], input[data-gon]');
      if (!el) return;
      e.preventDefault();
      this.menu(e.clientX, e.clientY, { ...el.dataset });
    });
    this.menuEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button'), d = this.menuD;
      this.closeMenu();
      if (!b || !d) return;
      const show = b.dataset.m === 'show';
      if (d.pt) { const i = +d.pt.split('|')[1]; if (show) this.hooks.select('mine', i, true); else this.hooks.deleteMark(i); }
      else if (d.gon !== undefined) { if (show) this.hooks.group(data.world ?? 'hagga', d.gon); else this.hooks.deleteGroup(d.gon); }
    });
    const cap = { capture: true, signal: this.ac.signal };
    window.addEventListener('pointerdown', (e) => { if (!this.menuEl.hidden && !this.menuEl.contains(e.target as Node)) this.closeMenu(); }, cap);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.menuEl.hidden) { e.stopPropagation(); this.closeMenu(); } }, cap);
    window.addEventListener('blur', () => this.closeMenu(), { signal: this.ac.signal });
    window.addEventListener('resize', () => this.closeMenu(), { signal: this.ac.signal });
    root.querySelectorAll<HTMLInputElement>('input[data-res]').forEach((el) => el.addEventListener('change', () => this.setResource(el.dataset.res!, el.checked)));
    root.querySelectorAll<HTMLInputElement>('input[data-overlay]').forEach((el) => {
      el.addEventListener('change', () => hooks.toggleOverlay(el.dataset.overlay!, el.checked, 0.75));
      if (el.checked) hooks.toggleOverlay(el.dataset.overlay!, true, 0.75);
    });
    root.querySelector<HTMLInputElement>('input[data-grid]')?.addEventListener('change', (e) => hooks.toggleGrid((e.target as HTMLInputElement).checked));
    root.querySelector<HTMLInputElement>('input[data-roofs]')?.addEventListener('change', (e) => hooks.toggleRoofs((e.target as HTMLInputElement).checked));
    const ml = root.querySelector('.maplabels')!;
    ml.classList.toggle('om', data.world === 'om');
    for (const l of data.labels ?? []) {
      const el = document.createElement('span');
      el.textContent = l.text.replace(/’/g, "'");
      if (l.big) el.className = 'big';
      ml.appendChild(el);
      this.mapLabels.push(el);
    }
    root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      this.setMode(b.dataset.mode as '2d' | '3d');
      hooks.mode(b.dataset.mode as '2d' | '3d');
    }));
    root.querySelector<HTMLButtonElement>('[data-fly]')?.addEventListener('click', () => hooks.fly());
    this.input.addEventListener('input', () => this.search(this.input.value));
    this.input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      e.stopPropagation();
      if (this.input.value) { this.input.value = ''; this.search(''); } else this.input.blur();
    });
    this.input.addEventListener('focus', () => { if (phone()) { panel.classList.add('tall'); panel.scrollTop = 0; } });
    const at = root.querySelector<HTMLFormElement>('form.at');
    at?.addEventListener('submit', (e) => {
      e.preventDefault();
      const num = (n: string) => { const v = (at.elements.namedItem(n) as HTMLInputElement).value.trim().replace(',', '.'); return v === '' ? NaN : Number(v); };
      const x = num('e'), y = num('s'), z = num('z');
      const ok = Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M;
      at.classList.toggle('bad', !ok);
      if (ok) hooks.pin(x, y, true, Number.isFinite(z) ? z : undefined);
    });
    at?.addEventListener('input', () => at.classList.remove('bad'));
    this.results.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      const d = { ...t.dataset };
      panel.classList.remove('tall');
      this.input.value = '';
      this.search('');
      this.input.blur();
      this.act(d);
    });
    this.card.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button, a');
      if (!t) return;
      if (t.tagName === 'A') e.preventDefault();
      if (t.classList.contains('x')) this.hooks.clear();
      else if (t.dataset.gsave !== undefined) this.saveGroupFromCard();
      else if (t.dataset.gdel !== undefined) this.hooks.deleteGroup(this.card.querySelector<HTMLInputElement>('input[data-gn]')?.dataset.gn ?? '');
      else if (t.dataset.save !== undefined) this.saveFromCard(+t.dataset.save);
      else if (t.dataset.del !== undefined) this.hooks.deleteMark(+t.dataset.del);
      else if (t.dataset.log !== undefined) this.card.querySelector<HTMLInputElement>('input[type=file]')?.click();
      else this.act(t.dataset);
    });
    this.card.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.type === 'file' && t.files?.[0]) void this.gameLog(t.files[0]);
    });
    this.card.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && t.matches('input[data-gn]')) { e.preventDefault(); this.saveGroupFromCard(); }
      else if (e.key === 'Enter' && t.matches('.act input, .pos input')) { e.preventDefault(); this.saveFromCard(+(this.card.querySelector<HTMLInputElement>('.act input')?.dataset.i ?? -1)); }
    });
    this.card.addEventListener('input', (e) => { (e.target as HTMLElement).closest('.pos')?.classList.remove('bad'); });
  }

  private fitWorlds(box: HTMLElement) {
    if (!box.isConnected) return;
    const m = [0, 0, 0], r = document.createRange(), cs = getComputedStyle(box);
    box.querySelectorAll('button').forEach((b, i) => { r.selectNodeContents(b); m[i % 3] = Math.max(m[i % 3], r.getBoundingClientRect().width); });
    const inner = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2 * parseFloat(cs.columnGap), p = (inner - m[0] - m[1] - m[2]) / 6;
    if (!(p >= 2)) { box.style.gridTemplateColumns = ''; return; }
    const a = Math.round(m[0] + 2 * p), b = Math.round(m[1] + 2 * p);
    box.style.gridTemplateColumns = `${a}px ${b}px ${Math.round(inner) - a - b}px`;
  }

  setMode(m: '2d' | '3d') {
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((x) => x.classList.toggle('on', x.dataset.mode === m));
  }

  state(): UIState {
    const panel = this.root.querySelector<HTMLElement>('.panel')!, scroll = this.root.querySelector<HTMLElement>('.scroll')!;
    return {
      zones: [...this.root.querySelectorAll<HTMLInputElement>('input[data-overlay]')].filter((el) => el.checked).map((el) => el.dataset.overlay!),
      grid: this.root.querySelector<HTMLInputElement>('input[data-grid]')?.checked,
      scroll: [panel.scrollTop, scroll.scrollTop],
      card: this.card.hidden ? '' : this.cardKey,
      q: this.input.value,
    };
  }

  apply(layers: Set<string> | null, s: UIState) {
    if (layers) {
      this.root.querySelectorAll<HTMLInputElement>('input[data-layer]').forEach((el) => { const id = el.dataset.layer!; if (el.checked !== layers.has(id)) this.setLayer(id, layers.has(id)); });
      for (const r of this.data.resources) {
        const box = this.root.querySelector<HTMLInputElement>(`input[data-res="${r.id}"]`), on = layers.has(`res:${r.id}`);
        if (box && box.checked !== on) this.setResource(r.id, on);
      }
    }
    if (s.zones) this.root.querySelectorAll<HTMLInputElement>('input[data-overlay]').forEach((el) => {
      const on = s.zones!.includes(el.dataset.overlay!);
      if (el.checked !== on) { el.checked = on; this.hooks.toggleOverlay(el.dataset.overlay!, on, 0.75); }
    });
    const g = this.root.querySelector<HTMLInputElement>('input[data-grid]');
    if (g && s.grid !== undefined && g.checked !== s.grid) { g.checked = s.grid; this.hooks.toggleGrid(s.grid); }
    if (s.q) { this.input.value = s.q; this.search(s.q); }
    if (s.card === 'layouts' && this.data.world === 'dd') this.showLayouts();
    if (s.scroll) {
      this.root.querySelector<HTMLElement>('.panel')!.scrollTop = s.scroll[0];
      this.root.querySelector<HTMLElement>('.scroll')!.scrollTop = s.scroll[1];
    }
    this.secCount();
  }

  private sheet(panel: HTMLElement) {
    const g = panel.querySelector<HTMLElement>('.grab');
    if (!g) return;
    const px = (h: string) => { const d = document.createElement('div'); d.style.cssText = `position:fixed;visibility:hidden;height:${h}`; document.body.appendChild(d); const v = d.getBoundingClientRect().height; d.remove(); return v; };
    let y0 = NaN, h0 = 0, lo = 0, hi = 0, moved = false;
    g.addEventListener('pointerdown', (e) => {
      y0 = e.clientY; moved = false;
      h0 = panel.getBoundingClientRect().height;
      hi = px('var(--tallh)');
      lo = Math.min(panel.scrollHeight, px('calc(44dvh - var(--kb))'));
      g.setPointerCapture(e.pointerId);
    });
    g.addEventListener('pointermove', (e) => {
      if (Number.isNaN(y0)) return;
      const dy = e.clientY - y0;
      if (!moved && Math.abs(dy) < 8) return;
      moved = true;
      panel.classList.add('drag');
      panel.style.minHeight = panel.style.maxHeight = `${Math.round(Math.min(Math.max(h0 - dy, Math.min(lo, 120)), hi))}px`;
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      if (Number.isNaN(y0)) return;
      const h = h0 - (e.clientY - y0);
      y0 = NaN;
      panel.classList.remove('drag');
      if (!cancel) panel.classList.toggle('tall', moved ? h > (lo + hi) / 2 : !panel.classList.contains('tall'));
      panel.style.minHeight = panel.style.maxHeight = '';
    };
    g.addEventListener('pointerup', (e) => end(e, false));
    g.addEventListener('pointercancel', (e) => end(e, true));
  }

  flying(on: boolean) {
    this.root.querySelector('[data-fly]')?.classList.toggle('on', on);
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((x) => x.classList.toggle('dim', on));
    const cross = this.root.querySelector<HTMLElement>('.cross')!, hint = this.root.querySelector<HTMLElement>('.hint')!;
    cross.hidden = !on;
    hint.hidden = true;
    if (on) {
      const mv = (['fwd', 'left', 'back', 'right'] as Act[]).map(first), one = mv.every((k) => k.length === 1);
      const bits: [string, string][] = [[one ? mv.join('') : mv.filter(Boolean).join(' '), 'move'], [first('up'), 'up'], [first('down'), 'down'], [first('fast'), 'faster'], ['Wheel', 'speed'], ['Click', 'pin'], ['Esc', 'exit']];
      hint.innerHTML = bits.filter(([k]) => k).map(([k, w]) => `<b>${esc(k)}</b> ${w}`).join('<i></i>');
      void hint.offsetWidth;
      hint.hidden = false;
      const ox = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ox')) || 0;
      hint.style.left = `${Math.round(window.innerWidth / 2 + ox - hint.offsetWidth / 2)}px`;
    }
    if (!on) this.speedEl().classList.remove('on');
    this.tip(null);
  }

  inking(on: boolean, tool: 'pen' | 'erase' | 'text', color: number) {
    const pen = this.root.querySelector<HTMLElement>('.pen'), bar = this.root.querySelector<HTMLElement>('.inkbar')!;
    pen?.classList.toggle('on', on);
    pen?.setAttribute('aria-pressed', String(on));
    pen?.style.setProperty('--ink', rgb(color));
    bar.querySelectorAll<HTMLElement>('[data-ic]').forEach((b) => b.classList.toggle('on', tool !== 'erase' && +b.dataset.ic! === color));
    bar.querySelector('[data-it]')!.classList.toggle('on', tool === 'erase');
    bar.querySelector('[data-itx]')!.classList.toggle('on', tool === 'text');
    bar.hidden = !on;
    this.placeBar();
  }

  placeBar() {
    const bar = this.root.querySelector<HTMLElement>('.inkbar');
    if (!bar || bar.hidden) return;
    const ox = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ox')) || 0;
    bar.style.left = `${Math.round(window.innerWidth / 2 + ox - bar.offsetWidth / 2)}px`;
  }

  private inkN = 0;
  private inkRows = new Map<string, string>();
  private resHtml = '';

  setDrawings(items: Item[], hid: Set<string>, ok: boolean, undo: boolean) {
    this.inkItems = items;
    this.inkHid = hid;
    const G = groups(items), box = this.root.querySelector<HTMLInputElement>('input[data-layer="ink"]'), grp = box?.closest<HTMLElement>('.pgrp');
    this.inkN = G.size;
    if (box && grp) {
      grp.hidden = !G.size;
      const shown = box.checked ? [...G.keys()].filter((g) => !hid.has(g)).length : 0;
      grp.querySelector(':scope > .row .count')!.textContent = box.checked && shown < G.size ? `${fmt(shown)} of ${fmt(G.size)}` : fmt(G.size);
      const pts = grp.querySelector<HTMLElement>('.pts')!;
      if (pts.hidden) { pts.innerHTML = ''; this.inkRows.clear(); } else this.inkList(pts);
    }
    this.savedShown();
    const bar = this.root.querySelector<HTMLElement>('.inkbar')!, loose = G.has('');
    bar.classList.toggle('bad', !ok);
    if (ok) bar.removeAttribute('title'); else bar.title = "Not saved: this browser's storage is full or blocked";
    bar.querySelector<HTMLButtonElement>('[data-iu]')!.disabled = !undo;
    bar.querySelector<HTMLButtonElement>('[data-isv]')!.disabled = !loose;
    bar.querySelector<HTMLButtonElement>('[data-ix]')!.disabled = !loose;
    this.buildNotes();
    this.groupCard();
    this.fileCount();
    this.secCount();
    if (this.results.innerHTML) this.search(this.input.value);
  }

  showGroup(g: string, focus = false) {
    const G = groups(this.inkItems), e = G.get(g);
    if (!e) return;
    const others = [...G.keys()].filter((k) => k && k !== g);
    const list = others.length ? `<datalist id="gnames">${others.map((k) => `<option value="${esc(k)}">`).join('')}</datalist>` : '';
    const tail = `<div class="act"><input data-gn="${esc(g)}" maxlength="${MAX_NAME}" value="${esc(g)}" placeholder="Name this drawing" aria-label="Drawing name" autocomplete="off"${list ? ' list="gnames"' : ''}><button data-gsave>Save</button><button data-gdel>Delete</button></div>${list}`;
    this.open(squig(e.c), g || 'New drawing', g ? 'Drawing' : 'Not saved', [`<dt>Contains</dt><dd class="gtally">${esc(tally(e))}</dd>`], '', tail, `g:${g}`);
    if (focus) { const i = this.card.querySelector<HTMLInputElement>('input[data-gn]')!; i.focus(); i.select(); }
  }

  private groupCard() {
    if (this.card.hidden || !this.cardKey.startsWith('g:')) return;
    const e = groups(this.inkItems).get(this.cardKey.slice(2));
    if (!e) { this.hide(); return; }
    const d = this.card.querySelector('.gtally');
    if (d) d.textContent = tally(e);
  }

  private saveGroupFromCard() {
    const i = this.card.querySelector<HTMLInputElement>('input[data-gn]');
    if (!i) return;
    if (!groupName(i.value)) { i.focus(); return; }
    this.hooks.saveGroup(i.dataset.gn ?? '', i.value);
  }

  private buildNotes() {
    for (const n of this.noteEls) n.el.remove();
    this.noteEls = [];
    const ed = this.ed;
    this.inkItems.forEach((it, i) => {
      if (!isNote(it) || this.inkHid.has(it.g ?? '') || ed?.i === i) return;
      const el = document.createElement('span');
      el.textContent = it.t;
      el.hidden = true;
      el.style.setProperty('--c', rgb(it.c));
      this.notesEl.appendChild(el);
      this.noteEls.push({ i, p: it.p, el, w: 0, h: 0 });
    });
    this.noteEp = -1;
    if (this.proj) this.placeNotes(this.proj, this.notesOn);
  }

  placeNotes(toScreen: (x: number, y: number, z: number) => [number, number], on: boolean) {
    this.proj = toScreen;
    this.notesOn = on;
    if (this.noteEp !== fontEpoch) {
      this.noteEp = fontEpoch;
      for (const n of this.noteEls) n.el.hidden = false;
      for (const n of this.noteEls) { n.w = n.el.offsetWidth; n.h = n.el.offsetHeight; }
    }
    const W = window.innerWidth, H = window.innerHeight;
    for (const n of this.noteEls) {
      const [sx, sy] = on ? toScreen(n.p[0], n.p[1], n.p[2]) : [NaN, NaN];
      const show = sx > -n.w && sy > -n.h && sx < W + n.w && sy < H + n.h;
      n.el.hidden = !show;
      if (show) n.el.style.transform = `translate(${Math.round(sx - n.w / 2)}px, ${Math.round(sy - n.h / 2)}px)`;
    }
    this.placeEd();
  }

  private placeEd() {
    const ed = this.ed, f = this.proj;
    if (!ed) return;
    const [sx, sy] = f ? f(ed.p[0], ed.p[1], ed.p[2]) : [NaN, NaN], ok = Number.isFinite(sx) && Number.isFinite(sy);
    ed.el.style.visibility = ok ? '' : 'hidden';
    if (ok) ed.el.style.transform = `translate(${Math.round(sx - ed.el.offsetWidth / 2)}px, ${Math.round(sy - ed.el.offsetHeight / 2)}px)`;
  }

  noteAt(x: number, y: number): number {
    if (!this.notesOn) return -1;
    for (let k = this.noteEls.length - 1; k >= 0; k--) {
      const n = this.noteEls[k];
      if (n.el.hidden) continue;
      const r = n.el.getBoundingClientRect();
      if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) return n.i;
    }
    return -1;
  }

  editNote(i: number, p: number[], c: number, t: string) {
    this.endNote(true);
    const el = document.createElement('input');
    el.className = 'noteed';
    el.maxLength = MAX_NOTE;
    el.value = t;
    el.placeholder = 'Type a note';
    el.autocomplete = 'off';
    el.spellcheck = false;
    el.enterKeyHint = 'done';
    el.setAttribute('aria-label', 'Note');
    el.style.setProperty('--c', rgb(c));
    this.ed = { el, i, p, c };
    this.notesEl.appendChild(el);
    el.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.endNote(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.endNote(false); }
    });
    el.addEventListener('input', () => this.sizeEd());
    el.addEventListener('blur', () => { if (this.ed?.el === el) this.endNote(true); });
    this.sizeEd();
    this.buildNotes();
    el.focus({ preventScroll: true });
    el.setSelectionRange(t.length, t.length);
  }

  endNote(commit: boolean): boolean {
    const ed = this.ed;
    if (!ed) return false;
    this.ed = null;
    const t = ed.el.value;
    ed.el.remove();
    if (commit) this.hooks.noteSave(ed.i, t, ed.p, ed.c);
    else this.buildNotes();
    return true;
  }

  noteColor(c: number) {
    if (!this.ed) return;
    this.ed.c = c;
    this.ed.el.style.setProperty('--c', rgb(c));
  }

  private sizeEd() {
    const ed = this.ed;
    if (!ed) return;
    const m = (this.measure ??= Object.assign(document.createElement('span'), { className: 'nm' }));
    if (!m.isConnected) this.notesEl.appendChild(m);
    m.style.font = getComputedStyle(ed.el).font;
    m.textContent = ed.el.value || ed.el.placeholder;
    ed.el.style.width = `${Math.min(260, Math.ceil(m.getBoundingClientRect().width) + 16)}px`;
    this.placeEd();
  }

  private menu(x: number, y: number, d: DOMStringMap) {
    this.menuD = d;
    const m = this.menuEl;
    m.innerHTML = '<button role="menuitem" data-m="show">Show on the map</button><button role="menuitem" data-m="del">Delete</button>';
    m.hidden = false;
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.transform = `translate(${Math.round(Math.max(8, Math.min(x, window.innerWidth - w - 8)))}px, ${Math.round(Math.max(8, Math.min(y, window.innerHeight - h - 8)))}px)`;
  }

  private closeMenu() {
    if (this.menuEl.hidden) return;
    this.menuEl.hidden = true;
    this.menuD = null;
  }

  private secCount() {
    this.root.querySelectorAll<HTMLDetailsElement>('details.sec').forEach((d) => {
      const n = d.open ? 0 : [...d.querySelectorAll<HTMLInputElement>('.row:not(.pt) > input:checked')].filter((el) => !el.closest('[hidden]')).length;
      const c = d.querySelector(':scope > summary .scount');
      if (c) c.textContent = n ? fmt(n) : '';
    });
  }

  private savedShown() {
    const sec = this.root.querySelector<HTMLElement>('.sec.mine');
    if (sec) sec.hidden = !(this.mine?.points.length || this.inkN);
  }

  private speedT = 0;
  private speedEl() { return this.root.querySelector<HTMLElement>('.speed')!; }

  speed(v: number) {
    const el = this.speedEl(), hint = this.root.querySelector<HTMLElement>('.hint')!;
    hint.hidden = true;
    el.innerHTML = `<b>${v < 10 ? v.toFixed(1) : fmt(Math.round(v))}</b> m/s`;
    const ox = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ox')) || 0;
    el.style.left = `${Math.round(window.innerWidth / 2 + ox - el.offsetWidth / 2)}px`;
    el.classList.add('on');
    clearTimeout(this.speedT);
    this.speedT = window.setTimeout(() => el.classList.remove('on'), 1200);
  }

  showLayouts() {
    const L = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`, ex = this.example(), seen = this.seenText();
    const lines = [
      L('Layouts', '12 have in-game maps, all shown here; the files hold 5 more without one'),
      L('Fixed', 'Rows A and B, the Shield Wall, are the same in every layout'),
      L('Change', 'Each week the Coriolis storm brings a new layout and clears your discovered map'),
      L('Order', "Chosen by Funcom's servers; it is not in the game files, so it can't be read ahead"),
      ...(seen ? [L('Seen', esc(seen))] : []),
      L('Find it', `Type the sectors of a testing station, wreck or cave from your in-game map${ex ? `, like <a href="#" class="link il" data-try="${ex}">${ex}</a>` : ''}`),
      L('Exact', 'After you leave the Deep Desert, read your game log: one layout matches every block in it; the file stays on your computer'),
    ];
    const tail = `<code class="path">%LOCALAPPDATA%\\<wbr>DuneSandbox\\<wbr>Saved\\<wbr>Logs\\<wbr>DuneSandbox.log</code><div class="act"><button data-log>Read game log</button><input type="file" accept=".log,.txt,text/plain" hidden></div><div class="logres" aria-live="polite"></div>`;
    this.open('<svg class="ico" viewBox="0 0 22 22" aria-hidden="true"><path d="M4 4h6v6H4zM12 4h6v6h-6zM4 12h6v6H4zM12 12h6v6h-6z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>', 'Weekly layout', 'Deep Desert', lines, '', tail, 'layouts');
    if (visits) this.renderLog(visits);
  }

  private seenText() {
    const s = this.data.seen ?? [], c = s.filter((x) => x[2] !== 'log'), log = s.filter((x) => x[2] === 'log').pop();
    const d = (t: number, y: boolean) => (y ? day(t) : day(t).replace(/ \d{4}$/, ''));
    let out = c.length ? `On Corrin, ${c.map(([l, t, how], k) => `layout ${l + 1} ${how} ${d(t, k === c.length - 1)}`).join(', then ')}` : '';
    const steps = c.slice(1).map((x, k) => (x[0] - c[k][0] + 12) % 12);
    if (steps.length && steps.every((v) => v === 1)) out += `: ${steps.length === 1 ? 'one step' : 'one step each time'} so far, not a confirmed rule`;
    if (log) out += `${out ? '. ' : ''}Your game log: layout ${log[0] + 1} on ${day(log[1])}`;
    return out;
  }

  private example() {
    const idx = this.data.index, kinds = ['ecolab', 'wreck', 'cave'];
    const me = idx ? Object.entries(idx).find(([n]) => +n === this.data.layout)?.[1] : undefined;
    if (!idx || !me) return '';
    const secs = [...new Set(kinds.flatMap((k) => me[k] ?? []))].filter((s) => /^[C-I][1-9]$/.test(s));
    const hits = (want: string[]) => Object.values(idx).filter((t) => want.every((s) => kinds.some((k) => t[k]?.includes(s)))).length;
    for (const a of secs) if (hits([a]) === 1) return a;
    for (let i = 0; i < secs.length; i++) for (let j = i + 1; j < secs.length; j++) if (hits([secs[i], secs[j]]) === 1) return `${secs[i]} ${secs[j]}`;
    return '';
  }

  dropLog(f: File) {
    if (!this.card.querySelector('.logres') || this.card.hidden) this.showLayouts();
    void this.gameLog(f);
  }

  private async gameLog(f: File) {
    const out = this.card.querySelector<HTMLElement>('.logres');
    if (!out) return;
    out.textContent = 'Reading\u2026';
    let vs;
    try { vs = await readLog(f); } catch { out.textContent = 'This file could not be read.'; return; }
    if (!vs.length) { out.textContent = 'No Deep Desert visit in this log. The game writes one when you leave the Deep Desert. Each game start begins a new log; older ones stay in the same folder as DuneSandbox-backup files.'; return; }
    visits = vs;
    this.renderLog(vs);
  }

  private renderLog(vs: Visit[]) {
    const out = this.card.querySelector<HTMLElement>('.logres');
    if (!out) return;
    out.innerHTML = vs.slice(0, 3).map((v) => {
      const when = Number.isFinite(v.t) ? `${day(v.t)}, ${clock(v.t)} UTC` : 'time not in the log';
      if (!v.exact) return `<p>${when}: no layout matches all ${fmt(v.n)} blocks (closest: layout ${v.best + 1}, ${fmt(v.same)}). The game may have changed since this map was made.</p>`;
      const go = v.best === this.data.layout ? '' : `<button class="link" data-layout="${v.best}">Show layout ${v.best + 1}</button>`;
      return `<p><b>Layout ${v.best + 1}</b> · all ${fmt(v.n)} blocks match, the next best ${fmt(v.next)} · ${when}${go}</p>`;
    }).join('');
    const top = vs[0];
    if (top.exact && Number.isFinite(top.t)) {
      saveSeen(top.best, top.t);
      this.root.querySelectorAll<HTMLElement>('.layouts [data-layout]').forEach((b) => {
        const on = +b.dataset.layout! === top.best;
        b.classList.toggle('live', on);
        if (on) b.title = `In your game log, ${day(top.t)}`; else b.removeAttribute('title');
      });
    }
  }

  private saveFromCard(i: number) {
    const input = this.card.querySelector<HTMLInputElement>('.act input');
    const name = (input?.value ?? '').trim().slice(0, 40);
    const pos = this.card.querySelector<HTMLElement>('.pos');
    let at: { x: number; y: number; z?: number } | undefined;
    if (pos) {
      const els = ['e', 's', 'z'].map((n) => pos.querySelector<HTMLInputElement>(`input[name="${n}"]`)!);
      if (els.some((el) => el.value.trim() !== el.dataset.v)) {
        const num = (el: HTMLInputElement) => { const t = el.value.trim().replace(',', '.'); return t === '' ? NaN : Number(t); };
        const [x, y, z] = els.map(num), free = els[2].value.trim() === '';
        const ok = x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M && (free || Math.abs(z) <= 10000);
        pos.classList.toggle('bad', !ok);
        if (!ok) return;
        at = { x, y, z: free ? undefined : z };
      }
    }
    if (!name) {
      if (i < 0 && at) this.hooks.pin(at.x, at.y, true, at.z);
      else input?.focus();
      return;
    }
    this.hooks.saveMark(name, i, at);
  }

  setCatalog(c: Catalog) {
    this.cat = c;
    const by = new Map<number, Map<string, number>>();
    for (const it of c.items) for (const j of it.s ?? []) { const m = by.get(j) ?? new Map<string, number>(); m.set(it.c, (m.get(it.c) ?? 0) + 1); by.set(j, m); }
    for (const [j, m] of by) this.sells.set(j, words([...m].sort((a, b) => b[1] - a[1])[0][0]));
    const L = this.layer('vendor');
    if (L) this.root.querySelectorAll<HTMLInputElement>('.pts input[data-pt^="vendor|"]').forEach((el) => {
      el.closest('.row')!.querySelector('.sub')!.textContent = this.where(L, L.points[+el.dataset.pt!.split('|')[1]]);
    });
    this.root.querySelectorAll<HTMLElement>('.pts').forEach((b) => b.classList.toggle('two', [...b.querySelectorAll('.sub')].some((s) => !!s.textContent)));
  }

  setPeople(P: Person[]) { this.P = P; }

  showPerson(i: number) {
    const e = this.P[i];
    if (!e) return;
    const geo = e.w === 'hagga' ? HAGGA : e.w === 'polar' ? POLAR : e.w === 'dd' ? DEEP : null;
    const lines = [`<dt>Where</dt><dd>${esc([WORLD_NAME[e.w] ?? e.w, e.at ?? (geo ? gridRef(e.x, e.y, geo) : '')].filter(Boolean).join(' · '))}</dd>`];
    if (e.f) lines.push(`<dt>Faction</dt><dd>${esc(e.f)}</dd>`);
    if (e.st) lines.push('<dt>Appears</dt><dd>Only while a quest needs them here</dd>');
    if (e.qs?.length) lines.push(`<dt>Quests</dt><dd>${e.qs.map((t) => `<button class="link" data-qt="${esc(t)}" data-who="${esc(e.n)}">${esc(clean(t))}</button>`).join('')}</dd>`);
    this.open(this.icon(e.i, 22), e.n, e.r, lines);
  }

  private place(e: CNpc) {
    const w = WORLD_NAME[e.w] ?? e.w;
    return e.at && !/representative$/i.test(e.at) ? e.at : e.w === 'hagga' ? gridRef(e.x, e.y, HAGGA) : e.w === 'polar' ? gridRef(e.x, e.y, POLAR) : w;
  }

  private showItem(k: number) {
    const c = this.cat, it = c?.items[k];
    if (!c || !it) return;
    const who = (it.s ?? []).map((j) => {
      const e = c.npcs[j];
      return `<button class="link" data-npc="${j}">${esc(e.n)} · ${esc(nb(this.place(e)))}</button>`;
    });
    const low = it.n.toLowerCase(), res = this.data.resources.find((r) => resLabel(r).toLowerCase() === low || r.name.toLowerCase() === low);
    const tok = ++this.itemTok;
    const show = (Q: Quests | null) => {
      if (tok !== this.itemTok) return;
      const from = (Q?.q ?? []).map((q, i) => [q, i] as const).filter(([q]) => !HIDE.test(q.t) && (q.ri ? q.ri.includes(it.id) : !!q.rw?.includes(it.n)));
      const lines: string[] = [];
      if (res) { const n = res.nodes[0] + res.nodes[1]; lines.push(`<dt>Found</dt><dd><button class="link" data-res="${res.id}">${n ? `${fmt(n)} spots on this map` : 'Show on this map'}</button></dd>`); }
      if (who.length) lines.push(`<dt>Sold by</dt><dd>${who.join('')}</dd>`);
      if (from.length) lines.push(`<dt>Reward from</dt><dd>${from.map(([q, i]) => `<button class="link" data-quest="${i}">${esc([clean(q.t), q.v, q.g].filter(Boolean).filter((x, k, a) => a.indexOf(x) === k).join(' · '))}</button>`).join('')}</dd>`);
      if (!lines.length) lines.push(`<dt>Source</dt><dd>${Q ? 'Not sold by a vendor or given by a quest' : 'Not sold by a vendor'}</dd>`);
      this.open(this.icon(c.icon, 22), itemName(it), words(it.c), lines);
    };
    void this.quests().then(show, () => show(null));
  }

  setMine(L: Layer) {
    this.mine = L;
    const grp = this.root.querySelector('input[data-layer="mine"]')?.closest<HTMLElement>('.pgrp'), pts = grp?.querySelector<HTMLElement>('.pts');
    if (grp) grp.hidden = !L.points.length;
    if (pts) { pts.innerHTML = ''; if (!pts.hidden) this.fillPts(L, pts); }
    this.syncPts('mine');
    this.savedShown();
    this.fileCount();
    if (this.results.innerHTML) this.search(this.input.value);
  }

  private actions(i: number, name: string, x: number, y: number, z: number, free: boolean) {
    const v = (n: number) => String(Math.round(n * 10) / 10);
    const box = (n: string, k: string, val: string, label: string, ph = '') => `<label><span>${k}</span><input name="${n}" inputmode="decimal" value="${val}" data-v="${val}"${ph ? ` placeholder="${ph}"` : ''} aria-label="${label}" autocomplete="off"></label>`;
    const pos = `<div class="pos">${box('e', 'E', v(x), 'East, metres')}${box('s', 'S', v(y), 'South, metres')}${box('z', 'H', free ? '' : v(z), 'Height, metres; empty sits on the surface', v(z))}</div>`;
    return `${pos}<div class="act"><input data-i="${i}" maxlength="40" value="${esc(name)}" placeholder="Name this spot" aria-label="Marker name" autocomplete="off"><button data-save="${i}">Save</button>${i >= 0 ? `<button data-del="${i}">Delete</button>` : ''}</div>`;
  }

  liftH(z: number) {
    const i = this.card.querySelector<HTMLInputElement>('.pos input[name="z"]');
    if (i && !i.value.trim()) i.placeholder = String(Math.round(z * 10) / 10);
  }

  private initTracker() {
    const T = this.track, names = new Map(this.data.tracker.map((t) => [t.id, t.name]));
    const rows = [...this.root.querySelectorAll<HTMLElement>('.trow')];
    const done = this.root.querySelector<HTMLElement>('.tracker .done'), undo = this.root.querySelector<HTMLButtonElement>('.tracker .undo');
    if (!done || !undo) return;
    const save = () => { try { localStorage.setItem(TRACK_KEY, JSON.stringify({ v: 2, counts: T.counts, done: T.done, hist: T.hist.slice(-50) })); } catch { /* storage blocked */ } };
    const paint = () => {
      let n = 0;
      for (const row of rows) {
        const id = row.dataset.id!, v = T.counts[id] ?? 0, full = !!T.done[id] || v >= GOAL;
        const input = row.querySelector<HTMLInputElement>('.amt')!, editing = document.activeElement === input;
        if (!editing) input.value = v ? fmt(v) : '';
        input.placeholder = editing ? '+' : '0';
        row.querySelector<HTMLElement>('.bar i')!.style.width = `${full ? 100 : Math.min(100, (v / GOAL) * 100)}%`;
        row.classList.toggle('full', full);
        row.querySelector('.tick')!.setAttribute('aria-pressed', String(!!T.done[id]));
        if (full) n++;
      }
      done.textContent = `${n} / ${rows.length}`;
      const last = T.hist[T.hist.length - 1];
      undo.hidden = !last;
      undo.title = last ? `Undo ${last.flip ? 'done mark' : (last.d > 0 ? '+' : '') + fmt(last.d)}, ${names.get(last.id) ?? ''}` : '';
    };
    const add = (id: string, d: number) => {
      const was = T.counts[id] ?? 0, now = Math.min(999999, Math.max(0, was + d));
      if (now === was) return;
      T.counts[id] = now; T.hist.push({ id, d: now - was }); save(); paint();
    };
    undo.addEventListener('click', (e) => {
      e.preventDefault();
      const h = T.hist.pop();
      if (!h) return;
      if (h.flip) T.done[h.id] = !T.done[h.id];
      else T.counts[h.id] = Math.max(0, (T.counts[h.id] ?? 0) - h.d);
      save(); paint();
    });
    for (const row of rows) {
      const input = row.querySelector<HTMLInputElement>('.amt')!, id = row.dataset.id!;
      const commit = () => {
        const s = input.value.trim();
        input.value = '';
        if (!s) return;
        const n = parseInt(s.replace(/[^0-9-]/g, ''), 10);
        if (Number.isNaN(n)) return;
        add(id, s.startsWith('=') ? n - (T.counts[id] ?? 0) : n);
      };
      input.addEventListener('focus', () => { input.value = ''; paint(); });
      input.addEventListener('blur', () => { commit(); paint(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        if (e.key === 'Escape') { input.value = ''; input.blur(); }
      });
      row.querySelector('.tick')!.addEventListener('click', () => {
        T.done[id] = !T.done[id]; T.hist.push({ id, d: 0, flip: true }); save(); paint();
      });
    }
    paint();
  }

  private showTab(id: string) {
    const d = this.root.querySelector<HTMLDetailsElement>(`details.tab[data-tab="${id}"]`), panel = this.root.querySelector<HTMLElement>('.panel');
    if (!d || !panel) return;
    const r = d.querySelector('summary')!.getBoundingClientRect(), p = panel.getBoundingClientRect();
    if (d.open && r.top >= p.top && r.bottom <= p.bottom) { d.open = false; return; }
    d.open = true;
    d.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  private initTabs() {
    const root = this.root;
    root.querySelectorAll<HTMLDetailsElement>('details.tab').forEach((d) => d.addEventListener('toggle', () => {
      const o = tabsOpen();
      if (d.open) o[d.dataset.tab!] = true; else delete o[d.dataset.tab!];
      saveTabs(o);
    }));
    root.querySelectorAll<HTMLDetailsElement>('details.sec').forEach((d) => d.addEventListener('toggle', () => {
      const o = tabsOpen(), k = `shut:${d.dataset.sec}`;
      if (d.open) delete o[k]; else o[k] = true;
      saveTabs(o);
      this.secCount();
    }));
    this.secCount();
    const ql = root.querySelector<HTMLDetailsElement>('details.tab.quests');
    if (ql) {
      const fill = () => { if (ql.open) void this.quests().then(() => this.paintLog(), () => {}); };
      ql.addEventListener('toggle', fill);
      fill();
      const box = ql.querySelector<HTMLElement>('.qlog')!;
      box.addEventListener('click', (e) => {
        const t = (e.target as HTMLElement).closest<HTMLElement>('button');
        if (!t || !box.contains(t)) return;
        if (t.dataset.quest) root.querySelector('.panel')?.classList.remove('tall');
        this.act({ ...t.dataset });
      });
      box.addEventListener('toggle', (e) => {
        const d = e.target as HTMLDetailsElement;
        if (!d.matches?.('details.qcat')) return;
        const o = tabsOpen(), k = `qc:${d.dataset.cat}`;
        if (d.open) o[k] = true; else delete o[k];
        saveTabs(o);
      }, true);
    }
    this.offProgress = onProgress(() => this.progressChanged());
    this.fileCount();
    root.querySelector('[data-fopen]')?.addEventListener('click', () => { void mf.pick().then((fs) => { if (fs.length) void this.importMarks(fs); }); });
    root.querySelector('[data-fsave]')?.addEventListener('click', () => {
      void mf.save({ ...FILE_PARTS }).then(({ r, name }) => { if (r !== 'cancelled') this.fileNote(r === 'saved' ? `Saved to ${name}` : r === 'blocked' ? 'This browser does not let the map store markers.' : 'Saved to your downloads'); });
    });
    root.querySelector('[data-fshare]')?.addEventListener('click', () => { void mf.share({ ...FILE_PARTS }); });
    const keys = root.querySelector<HTMLElement>('.tbody.keys');
    if (keys) {
      void readLayout().then(() => this.paintKeys());
      this.paintKeys();
      keys.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
        if (!b) return;
        if (b.classList.contains('kreset')) { this.stopListen(); resetKeys(); this.paintKeys(); return; }
        if (b.dataset.kb) { if (this.waiting === b) { this.stopListen(); this.paintKeys(); } else this.listen(b); }
      });
    }
    this.titles();
  }

  private fileCount() {
    const el = this.root.querySelector('.fcount');
    if (!el) return;
    const c = markCount(), n = c.marks + c.ink;
    el.textContent = n ? fmt(n) : '';
    for (const [k, v] of [['marks', c.marks], ['ink', c.ink]] as const) {
      const r = this.root.querySelector(`input[data-fpart="${k}"]`)?.closest('.row')?.querySelector('.count');
      if (r) r.textContent = v ? fmt(v) : '';
    }
    const none = !FILE_PARTS.marks && !FILE_PARTS.ink;
    this.root.querySelectorAll<HTMLButtonElement>('[data-fsave], [data-fshare]').forEach((b) => { b.disabled = none; });
  }

  private fileNote(t: string) {
    const el = this.root.querySelector<HTMLElement>('.fres');
    if (el) el.textContent = t;
  }

  async importMarks(files: File[]) {
    const r = await mf.readIn(files);
    const am = r.marksOk ? r.added : 0, al = r.inkOk ? r.lines : 0, an = r.inkOk ? r.notes : 0;
    if (am || al || an) this.hooks.marksChanged();
    this.fileCount();
    const d = this.root.querySelector<HTMLDetailsElement>('details.tab.file');
    if (d && !d.open) d.open = true;
    const n = (k: number, w: string) => `${fmt(k)} ${w}${k === 1 ? '' : 's'}`;
    const list = (xs: [number, string][]) => { const t = xs.filter(([k]) => k).map(([k, w]) => n(k, w)); return t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}` : t.join(''); };
    const parts: string[] = [], got = list([[am, 'marker'], [al, 'line'], [an, 'note']]), lost = list([[r.added - am, 'marker'], [r.lines - al, 'line'], [r.notes - an, 'note']]);
    if (r.files && (got || !lost)) parts.push(`${got ? `Added ${got}` : 'Nothing new'} from ${n(r.files, 'file')}${r.same ? `; ${fmt(r.same)} already here` : ''}.`);
    if (lost) parts.push(`${lost} could not be stored: this browser's storage is full or blocked.`);
    if (r.cut) parts.push(`${n(r.cut, 'marker')} past the first ${fmt(MAX_FILE)} in a file ${r.cut === 1 ? 'was' : 'were'} left out.`);
    if (r.inkCut) parts.push(`${fmt(r.inkCut)} ${r.inkCut === 1 ? 'line or note' : 'lines or notes'} past the first ${fmt(MAX_FILE * 10)} drawn points in a file ${r.inkCut === 1 ? 'was' : 'were'} left out.`);
    if (r.bad) parts.push(`${n(r.bad, 'file')} could not be read as a marker file.`);
    this.fileNote(parts.join(' '));
  }

  private waiting: HTMLButtonElement | null = null;
  private unlisten: (() => void) | null = null;
  get rebinding() { return !!this.waiting; }

  private paintKeys() {
    this.root.querySelectorAll<HTMLButtonElement>('[data-kb]').forEach((b) => {
      if (b === this.waiting) return;
      const [a, k] = b.dataset.kb!.split('|'), v = binds[a as Act][+k];
      b.textContent = v ? keyName(v) : '';
      b.classList.toggle('none', !v);
      b.setAttribute('aria-label', `${ACTS.find(([x]) => x === a)![1]}: ${v ? keyName(v) : 'no key'}`);
    });
    const r = this.root.querySelector<HTMLElement>('.kreset');
    if (r) r.hidden = isDefault();
    this.titles();
  }

  private titles() {
    const fly = this.root.querySelector<HTMLElement>('[data-fly]'), reset = this.root.querySelector<HTMLElement>('.reset');
    if (fly) fly.title = `Flight mode${first('fly') ? ` · ${first('fly')}` : ''}`;
    if (reset) reset.title = `Reset view${first('reset') ? ` · ${first('reset')}` : ''}`;
    const pen = this.root.querySelector<HTMLElement>('.pen');
    if (pen) pen.title = `Draw${first('draw') ? ` · ${first('draw')}` : ''}`;
  }

  private listen(b: HTMLButtonElement) {
    this.stopListen();
    this.waiting = b;
    b.classList.add('wait');
    b.textContent = 'Press a key';
    let mod = '';
    const held = HELD.includes(b.dataset.kb!.split('|')[0] as Act);
    const done = (v: string | null) => {
      const [a, k] = b.dataset.kb!.split('|');
      this.stopListen();
      if (v !== null) bind(a as Act, +k, v);
      this.paintKeys();
    };
    const down = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') { done(null); return; }
      if (e.code === 'Backspace' || e.code === 'Delete') { done(''); return; }
      if (isMod(e.code)) { mod = norm(e.code); return; }
      done(held ? norm(e.code) : chord(e));
    };
    const up = (e: KeyboardEvent) => { if (mod && norm(e.code) === mod) done(mod); };
    const away = (e: PointerEvent) => { if (e.target !== b) done(null); };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', away, true);
    this.unlisten = () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', away, true);
    };
  }

  private stopListen() {
    this.unlisten?.();
    this.unlisten = null;
    const b = this.waiting;
    this.waiting = null;
    b?.classList.remove('wait');
  }

  focusSearch() {
    this.input.focus();
    this.input.select();
  }

  toggleGrid() {
    const g = this.root.querySelector<HTMLInputElement>('input[data-grid]');
    if (!g) return;
    g.checked = !g.checked;
    this.hooks.toggleGrid(g.checked);
    this.secCount();
  }

  icon(i: number, px = 18) {
    const { cols, rows }: Icons = this.data.icons;
    return `<span class="ico" style="background-image:url('${this.atlas}');background-size:${cols * px}px ${rows * px}px;background-position:-${(i % cols) * px}px -${Math.floor(i / cols) * px}px"></span>`;
  }

  private row(attr: string, icon: string, name: string, count: string, on: boolean) {
    return `<label class="row"><input type="checkbox" ${attr} ${on ? 'checked' : ''}>${icon}<span class="name">${esc(name)}</span><span class="count">${count}</span></label>`;
  }

  setResource(id: string, on: boolean) {
    const box = this.root.querySelector<HTMLInputElement>(`input[data-res="${id}"]`);
    if (box) box.checked = on;
    const r = this.data.resources.find((x) => x.id === id);
    this.hooks.toggleOverlay(r?.overlay ?? `res/${id}`, on, 0.55);
    for (const l of [`res:${id}`, `nodes:${id}:f`, `nodes:${id}:s`]) this.hooks.toggleLayer(l, on);
    this.secCount();
  }

  setLayer(id: string, on: boolean) {
    const m = id.match(/^(?:res|nodes):([a-z]+)/);
    if (m) { this.setResource(m[1], on); return; }
    const box = this.root.querySelector<HTMLInputElement>(`input[data-layer="${id}"]`);
    if (box) box.checked = on;
    this.hooks.toggleLayer(id, on);
    const L = this.layer(id);
    if (L && (L.people || id === 'mine')) { L.off = undefined; this.hooks.points(id); this.syncPts(id); }
    if (on && L?.group === 'Containers' && !this.Q) void this.quests().catch(() => {});
    this.secCount();
  }

  private layer(id: string) { return id === 'mine' ? this.mine ?? undefined : this.data.layers.find((l) => l.id === id); }

  private expand(b: HTMLElement) {
    const id = b.dataset.more!, L = this.layer(id), box = b.closest('.pgrp')?.querySelector<HTMLElement>('.pts');
    if ((!L && id !== 'ink') || !box) return;
    const open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(open));
    box.hidden = !open;
    if (open && !box.childElementCount) { if (L) this.fillPts(L, box); else this.inkList(box); }
  }

  private fillPts(L: Layer, box: HTMLElement) {
    const bare = L.points.every((p) => (p.icon ?? L.icon) === L.icon), subs = L.points.map((p) => (L.id === 'mine' ? this.ref(p.x, p.y) : this.where(L, p)));
    box.classList.toggle('two', subs.some(Boolean));
    box.innerHTML = L.points.map((p, i) => {
      const nm = (p.name ?? SINGULAR[L.id] ?? L.name).replace(L.id === 'house' ? / representative$/i : /$^/, '');
      return `<label class="row pt"><input type="checkbox" data-pt="${L.id}|${i}">${bare ? '<span class="ico"></span>' : this.icon(p.icon ?? L.icon, 16)}<span class="name">${esc(nb(nm))}</span><span class="sub">${esc(nb(subs[i]))}</span><button class="loc" data-hit="${L.id}|${i}" title="Show on the map" aria-label="Show ${esc(nm)} on the map">${LOC}</button></label>`;
    }).join('');
    this.syncPts(L.id);
  }

  private inkList(box: HTMLElement) {
    const w = this.data.world ?? 'hagga', on = !!this.root.querySelector<HTMLInputElement>('input[data-layer="ink"]')?.checked;
    const G = [...groups(this.inkItems)].sort((a, b) => +!a[0] - +!b[0]);
    box.classList.add('two');
    const rows = G.map(([g, e]): [string, string] => {
      const nm = g || 'New drawing';
      return [g, `<label class="row pt"><input type="checkbox" data-gon="${esc(g)}"${on && !this.inkHid.has(g) ? ' checked' : ''}>${squig(e.c)}<span class="name">${esc(nm)}</span><span class="sub">${esc(g ? tally(e) : `Not saved · ${tally(e)}`)}</span><button class="loc" data-group="${w}|${esc(g)}" title="Show on the map" aria-label="Show ${esc(nm)} on the map">${LOC}</button></label>`];
    });
    const have = new Map<string, Element>();
    for (const el of [...box.children]) { const k = el.querySelector<HTMLInputElement>('input[data-gon]')?.dataset.gon; if (k !== undefined) have.set(k, el); }
    rows.forEach(([g, h], i) => {
      let el = have.get(g);
      if (!el || this.inkRows.get(g) !== h) {
        const t = document.createElement('template');
        t.innerHTML = h;
        const n = t.content.firstElementChild!;
        if (el) el.replaceWith(n);
        el = n;
      }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] ?? null);
    });
    while (box.children.length > rows.length) box.lastElementChild!.remove();
    this.inkRows = new Map(rows);
  }

  private setPoint(id: string, i: number, on: boolean) {
    const L = this.layer(id), box = this.root.querySelector<HTMLInputElement>(`input[data-layer="${id}"]`);
    if (!L || !box) return;
    if (on) {
      if (!box.checked) { L.off = new Set(L.points.keys()); box.checked = true; this.hooks.toggleLayer(id, true); }
      L.off?.delete(i);
    } else {
      if (!box.checked) return;
      (L.off ??= new Set()).add(i);
      if (L.off.size >= L.points.length) { L.off = undefined; box.checked = false; this.hooks.toggleLayer(id, false); }
    }
    if (L.off && !L.off.size) L.off = undefined;
    this.hooks.points(id);
    this.syncPts(id);
  }

  showPoint(id: string, i: number) {
    const L = this.layer(id);
    if (!L?.people && id !== 'mine') { this.setLayer(id, true); return; }
    this.setPoint(id, i, true);
  }

  private syncPts(id: string) {
    const L = this.layer(id), box = this.root.querySelector<HTMLInputElement>(`input[data-layer="${id}"]`);
    if (!L || !box) return;
    const n = L.points.length, shown = box.checked ? n - (L.off?.size ?? 0) : 0;
    const row = box.closest<HTMLElement>('.row')!;
    row.querySelector('.count')!.textContent = box.checked && shown < n ? `${fmt(shown)} of ${fmt(n)}` : fmt(n);
    row.closest('.pgrp')?.querySelectorAll<HTMLInputElement>('input[data-pt]').forEach((el) => {
      el.checked = box.checked && !L.off?.has(+el.dataset.pt!.split('|')[1]);
    });
  }

  private hub() { return this.data.world === 'arrakeen' || this.data.world === 'harko'; }

  private roleOf(L: Layer, p: Point) {
    const w = p.who ?? [];
    if (w.length === 1) { const e = this.P[w[0]]; if (e) return e.st ? `${e.r}, during a quest` : e.r; }
    if (w.length > 1 && L.id === 'house') return 'House representatives';
    if (!w.length && L.id === 'trainer') {
      const i = p.icon ?? L.icon, key = Object.entries(this.data.icons.keys ?? {}).find(([, v]) => v === i)?.[0];
      if (key && SCHOOL[key]) return SCHOOL[key];
    }
    return SINGULAR[L.id] ?? L.name;
  }

  private where(L: Layer, p: Point) {
    const at = this.at(L, p), r = this.ref(p.x, p.y);
    if (at === r || !p.name) return at;
    const twins = L.points.filter((o) => o.name === p.name && this.at(L, o) === at);
    return twins.length < 2 ? at : [at, this.hub() ? this.side(p, twins) ?? r : r].filter(Boolean).join(' · ');
  }

  private side(p: Point, ps: Point[]) {
    const cx = ps.reduce((s, o) => s + o.x, 0) / ps.length, cy = ps.reduce((s, o) => s + o.y, 0) / ps.length;
    const word = (o: Point) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][((Math.round(Math.atan2(o.x - cx, cy - o.y) / (Math.PI / 4)) % 8) + 8) % 8];
    const w = word(p);
    return ps.filter((o) => word(o) === w).length > 1 ? null : w;
  }

  private at(L: Layer, p: Point) {
    if (this.hub()) {
      const j = p.who?.find((k) => this.sells.has(k)), n = p.quests?.length ?? 0;
      if (L.id === 'questnpc') return clean(p.quests?.[0] ?? '');
      if (L.id === 'trainer') return this.roleOf(L, p).replace(/ trainer$/, '');
      if (j !== undefined) return this.sells.get(j)!;
      return p.faction ?? (n ? `${n} ${n === 1 ? 'quest' : 'quests'}` : '');
    }
    return p.region ?? (isGridded(this.data.world) ? gridRef(p.x, p.y) : '');
  }

  private act(d: DOMStringMap) {
    if (d.hit) { const [layer, idx] = d.hit.split('|'); this.hooks.select(layer, +idx, true); }
    else if (d.res) { this.setResource(d.res, true); const r = this.data.resources.find((x) => x.id === d.res)!; if (r.spots.length) this.hooks.select(`res:${r.id}`, 0, true); }
    else if (d.layer) { this.setLayer(d.layer, true); this.hooks.fit(d.layer); }
    else if (d.zone) this.showZone(d.zone);
    else if (d.go) { const [x, y, s] = d.go.split(',').map(Number); this.hooks.pin(x, y, true, undefined, s ? sectorBox(x, y) : undefined); }
    else if (d.try) { this.input.value = d.try; this.search(d.try); if (!phone()) this.input.focus(); }
    else if (d.layout) this.hooks.world('dd', +d.layout);
    else if (d.item) this.showItem(+d.item);
    else if (d.npc) this.hooks.npc(+d.npc);
    else if (d.mark) { const [w, i] = d.mark.split('|'); this.hooks.mark(w, +i); }
    else if (d.group !== undefined) { const k = d.group.indexOf('|'); this.hooks.group(d.group.slice(0, k), d.group.slice(k + 1)); }
    else if (d.note) { const [w, i] = d.note.split('|'); this.hooks.note(w, +i); }
    else if (d.goto) { const [w, layer, sub, region] = d.goto.split('|'); this.hooks.goto(w as WorldName, layer, sub, region || undefined); }
    else if (d.quest) {
      const [qi, si] = d.quest.split('|').map(Number);
      void this.quests().then((Q) => {
        const pi = si === undefined ? undefined : Q.q[qi]?.s[si]?.[2][0];
        if (pi !== undefined) this.hooks.place(pi, qi, si);
        else { this.hooks.unmark(); this.showQuest(qi, si ?? -1); this.frameRoute(); }
      }, () => {});
    }
    else if (d.place) { const [pi, qi, si] = d.place.split('|').map(Number); this.hooks.place(pi, qi, si); }
    else if (d.qd) { const Q = this.Q, i = +d.qd; if (Q?.q[i]) setDone(Q, i, !isDone(Q, i)); }
    else if (d.qt) {
      const t = d.qt, who = d.who ?? '';
      void this.quests().then((Q) => {
        const all = Q.q.map((q, i) => [q, i] as const).filter(([q]) => q.t === t);
        const hit = all.find(([q]) => q.g === who) ?? all[0];
        if (hit) { this.hooks.unmark(); this.showQuest(hit[1]); this.frameRoute(); }
      }, () => {});
    }
  }

  quests(): Promise<Quests> {
    if (this.Q) return Promise.resolve(this.Q);
    return (this.qWait ??= this.hooks.quests().then((Q) => { this.Q = Q; return Q; }, (e) => { this.qWait = null; throw e; }));
  }

  private refOf(w: string, x: number, y: number) {
    const geo = w === 'hagga' ? HAGGA : w === 'polar' ? POLAR : w === 'dd' ? DEEP : null;
    return geo ? gridRef(x, y, geo) : `E ${Math.round(x)} · S ${Math.round(y)}`;
  }

  private placeText(r: QPlace) {
    const [w, x, y, , label, , , note] = r;
    return nb(note ? `${note} entrance` : label || this.refOf(w, x, y));
  }

  private places(ps: number[], qi: number, s: number, si: number, pi: number, multi = false) {
    const Q = this.Q!, here = this.data.world ?? 'hagga';
    const rows = ps.map((p) => ({ p, r: Q.p[p], t: this.placeText(Q.p[p]) }));
    const base = rows.map((o) => o.t);
    rows.forEach((o, k) => {
      const same = rows.filter((b, j) => j !== k && b.r[0] === o.r[0] && base[j] === base[k]);
      const c = o.r[8];
      if (same.length) o.t += ` · ${c && !same.some((b) => b.r[8] === c) ? c : this.refOf(o.r[0], o.r[1], o.r[2])}`;
      if (o.r[0] === 'dd' && o.r[6] !== null) o.t += `, layout ${o.r[6] + 1}`;
      if (o.r[5] & 2) o.t += ' (likely)';
      if (o.r[5] & 1) o.t += ' (off by default)';
    });
    const btn = (o: (typeof rows)[number]) => `<button class="link${o.p === pi && s === si ? ' on' : ''}" data-place="${o.p}|${qi}|${s}">${esc(o.t)}</button>`;
    return [...new Set(rows.map((o) => o.r[0]))].map((w) => {
      const own = rows.filter((o) => o.r[0] === w);
      return `<span class="grp">${multi || w !== here ? `<span class="in">${esc(WORLD_NAME[w] ?? w)}</span>` : ''}${own.map(btn).join('')}</span>`;
    }).join('');
  }

  private questAt(name: string, side = '') {
    const Q = this.Q;
    if (!Q) return -1;
    const norm = (t: string) => t.toLowerCase().replace(/’/g, "'").replace(/&amp;/g, '&');
    const n = norm(name), by = (t: string) => {
      const all = Q.q.flatMap((x, i) => !HIDE.test(x.t) && norm(x.t) === t ? [i] : []);
      return all.find((i) => side && Q.q[i].v === side) ?? all[0] ?? -1;
    };
    const i = by(n);
    return i >= 0 ? i : by(n.split(': ').pop()!);
  }

  private stepTitle(t: string, side = '') {
    return nb(esc(clean(t)).replace(/&quot;([^&]+?)&quot;|“([^”]+)”/g, (_m, a?: string, b?: string) => {
      const name = a ?? b ?? '', j = this.questAt(name, side);
      return j >= 0 ? `“<a href="#" class="link il" data-quest="${j}">${name}</a>”` : `“${name}”`;
    }));
  }

  dispose() { this.offProgress(); this.ac.abort(); }

  private progressChanged() {
    const s = this.qShown;
    if (s && this.cardKey === `q${s[0]}` && !this.card.hidden) this.showQuest(s[0], s[1], s[2], true);
    this.paintLog();
  }

  private qTitle(i: number) {
    const q = this.Q!.q[i];
    return `${esc(nb(clean(q.t)))}${q.v ? `<span class="qv"> · ${esc(q.v)}</span>` : ''}`;
  }

  private qRef(i: number) {
    return `<button class="link qref ${stateOf(this.Q!, i)}" data-quest="${i}"><i class="qs"></i>${this.qTitle(i)}</button>`;
  }

  private qInline(i: number) {
    return `<a href="#" class="link il" data-quest="${i}">${this.qTitle(i)}</a>`;
  }

  private npcLink(n: string) {
    const j = this.P.findIndex((e) => e.n === n);
    return j >= 0 ? `<a href="#" class="link il" data-npc="${j}">${esc(n)}</a>` : esc(n);
  }

  private reqHtml(r: Req): string {
    if (typeof r === 'number') return this.qRef(r);
    if (typeof r === 'string') return `<span class="req">${esc(r)}</span>`;
    const k = r[0];
    if (k === 't') return `<span class="req">Take ${this.qInline(r[1] as number)}</span>`;
    if (k === 'w') return `<span class="req">While on ${this.qInline(r[1] as number)}</span>`;
    if (k === 'f') { const [, t, ...who] = r as string[]; return `<span class="req">${esc(t)}${who.length ? ` · ${who.map((n) => this.npcLink(n)).join(', ')}` : ''}</span>`; }
    const kids = (r.slice(1) as Req[]).map((x) => this.reqHtml(x)).join('');
    return k === 'a' ? kids : `<span class="req any"><span class="or">${k === 'o' ? 'One of' : 'None of'}</span>${kids}</span>`;
  }

  private unlocksOf(qi: number) {
    const Q = this.Q!;
    this.unlockIx ??= unlocks(Q);
    return this.unlockIx[qi].filter((i) => !Q.q[i].o && !HIDE.test(Q.q[i].t));
  }

  private treeRows(rows: ChainRow[], cur = -1) {
    const Q = this.Q!;
    let prev = '';
    return rows.map(([i, d, br]) => {
      const q = Q.q[i], s = stateOf(Q, i), g = q.g && (br || q.g !== prev) ? q.g : '';
      prev = q.g;
      return `<li class="qr ${s}${br ? ' br' : ''}${d ? ' sub' : ''}${i === cur ? ' on' : ''}" style="--d:${d}" data-qi="${i}"><button class="tick" data-qd="${i}" aria-pressed="${s === 'done'}" aria-label="${esc(clean(q.t))} done"></button><button class="qn" data-quest="${i}">${this.qTitle(i)}</button>${g ? `<span class="qg">${esc(g)}</span>` : ''}</li>`;
    }).join('');
  }

  private chainHtml(h: number, cur: number) {
    const Q = this.Q!, [title, rows] = Q.c[h];
    const n = rows.filter(([i]) => isDone(Q, i)).length;
    return `<div class="qchain"><div class="qhead"><span>${esc(clean(title))}</span><span class="count">${fmt(n)} / ${fmt(rows.length)}</span></div><ol class="qtree">${this.treeRows(rows, cur)}</ol></div>`;
  }

  private paintLog() {
    const Q = this.Q, box = this.root.querySelector<HTMLElement>('.qlog');
    if (!Q || !box) return;
    if (!box.firstElementChild) {
      const shown = (i: number) => !Q.q[i].o && !HIDE.test(Q.q[i].t);
      const inChain = new Set(Q.c.flatMap(([, rows]) => rows.map((r) => r[0])));
      const cats = new Map<string, { chains: number[]; singles: number[] }>();
      const get = (c: string) => { let e = cats.get(c); if (!e) cats.set(c, e = { chains: [], singles: [] }); return e; };
      Q.c.forEach(([, , c], h) => get(c).chains.push(h));
      Q.q.forEach((q, i) => { if (!inChain.has(i) && shown(i)) get(q.c).singles.push(i); });
      const rank = (c: string) => { const k = CAT_ORDER.indexOf(c); return k < 0 ? 99 : k; };
      const open = tabsOpen();
      box.innerHTML = [...cats].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([c, e]) => {
        const singles = e.singles.sort((a, b) => clean(Q.q[a].t).localeCompare(clean(Q.q[b].t))).map((i): ChainRow => [i, 0]);
        const chains = e.chains.map((h) => `<div class="qchain"><div class="qhead"><span>${esc(clean(Q.c[h][0]))}</span></div><ol class="qtree">${this.treeRows(Q.c[h][1])}</ol></div>`).join('');
        const rest = singles.length ? `<div class="qchain">${chains ? '<div class="qhead"><span>Standalone</span></div>' : ''}<ol class="qtree">${this.treeRows(singles)}</ol></div>` : '';
        return `<details class="qcat" data-cat="${esc(c)}"${open[`qc:${c}`] ? ' open' : ''}><summary><span>${esc(plural(c))}</span><span class="count"></span>${CHEV}</summary>${chains}${rest}</details>`;
      }).join('');
    }
    let all = 0, fin = 0;
    box.querySelectorAll<HTMLElement>('details.qcat').forEach((cat) => {
      let n = 0, d = 0;
      cat.querySelectorAll<HTMLElement>('li.qr').forEach((li) => {
        const i = +li.dataset.qi!, s = stateOf(Q, i);
        li.className = li.className.replace(/\b(done|open|locked|closed|off)\b/, s);
        li.querySelector('.tick')?.setAttribute('aria-pressed', String(s === 'done'));
        n++; if (s === 'done') d++;
      });
      cat.querySelector('summary .count')!.textContent = `${fmt(d)} / ${fmt(n)}`;
      all += n; fin += d;
    });
    const c = this.root.querySelector('.qcount');
    if (c) c.textContent = `${fmt(fin)} / ${fmt(all)}`;
  }

  private setRoute(pins: { x: number; y: number; z: number | null; nos: number[]; on: boolean; d: string }[]) {
    const el = this.routeEl;
    if (!el) return;
    if (!pins.length && !this.routePins.length) return;
    el.innerHTML = pins.map((p) => `<button class="rp${p.on ? ' on' : ''}" data-place="${p.d}" tabindex="-1" style="visibility:hidden">${spans(p.nos)}</button>`).join('');
    this.routePins = pins.map((p, k) => ({ x: p.x, y: p.y, z: p.z, nos: p.nos, on: p.on, el: el.children[k] as HTMLElement }));
    this.hooks.redraw();
  }

  private frameRoute() {
    if (this.routePins.length) this.hooks.frame(this.routePins.map((p) => ({ x: p.x, y: p.y, z: p.z ?? undefined })));
  }

  placeRoute(toScreen: (x: number, y: number, z?: number) => [number, number]) {
    const W = window.innerWidth, H = window.innerHeight;
    const shown: { x: number; y: number; w: number; el: HTMLElement; nos: number[]; on: boolean }[] = [];
    for (const p of this.routePins) {
      const [sx, sy] = toScreen(p.x, p.y, p.z ?? undefined);
      const ok = Number.isFinite(sx) && Number.isFinite(sy) && sx > -30 && sy > -30 && sx < W + 30 && sy < H + 30;
      const w = 10 + 6.5 * spans(p.nos).length;
      const c = ok ? shown.find((o) => Math.abs(o.y - sy) < 20 && Math.abs(o.x - sx) < (o.w + w) / 2 + 2) : undefined;
      if (!ok || c) {
        if (p.el.style.visibility !== 'hidden') p.el.style.visibility = 'hidden';
        if (c) { c.nos = [...new Set([...c.nos, ...p.nos])].sort((a, b) => a - b); c.on ||= p.on; c.w = 10 + 6.5 * spans(c.nos).length; }
        continue;
      }
      shown.push({ x: sx, y: sy, w, el: p.el, nos: p.nos, on: p.on });
    }
    for (const c of shown) {
      const t = spans(c.nos);
      if (c.el.textContent !== t) c.el.textContent = t;
      if (c.el.classList.contains('on') !== c.on) c.el.classList.toggle('on', c.on);
      if (c.el.style.visibility) c.el.style.visibility = '';
      c.el.style.transform = `translate(${Math.round(c.x)}px, ${Math.round(c.y)}px) translate(-50%, -50%)`;
    }
  }

  showQuest(qi: number, si = -1, pi = -1, stay = false) {
    const Q = this.Q, q: Quest | undefined = Q?.q[qi];
    if (!Q || !q) return;
    this.qShown = [qi, si, pi];
    const worlds = new Set([...q.gp, ...(q.ep ?? []), ...q.s.flatMap((x) => x[2])].map((p) => Q.p[p][0])), multi = worlds.size > 1;
    const lines: string[] = [];
    const st = stateOf(Q, qi);
    lines.push(`<dt>Status</dt><dd class="qstat"><button class="tick" data-qd="${qi}" aria-pressed="${st === 'done'}" aria-label="Done"></button><span>${STATE[st]}</span></dd>`);
    if (q.k === 'j') {
      if (q.gp.length || q.g) lines.push(`<dt>Starts</dt><dd class="pls">${q.gp.length ? this.places(q.gp, qi, -1, si, pi, multi) : esc(q.g)}</dd>`);
    } else {
      const named = !!q.g && q.gp.some((p) => Q.p[p][4] === q.g);
      if (q.g && !named) {
        const j = this.P.findIndex((e) => e.n === q.g);
        lines.push(`<dt>Giver</dt><dd>${j >= 0 ? `<button class="link" data-npc="${j}">${esc(q.g)}</button>` : esc(q.g)}</dd>`);
      }
      if (q.gp.length) lines.push(`<dt>${named ? 'Giver' : 'Offered at'}</dt><dd class="pls">${this.places(q.gp, qi, -1, si, pi, multi)}</dd>`);
    }
    if (q.ep?.length) lines.push(`<dt>Ends</dt><dd class="pls">${this.places(q.ep, qi, -2, si, pi, multi)}</dd>`);
    const need = needs(q.r), shut = closers(q.r), next = this.unlocksOf(qi);
    if (need.length) lines.push(`<dt>Needs</dt><dd class="reqs">${need.map((r) => this.reqHtml(r)).join('')}</dd>`);
    if (shut.length) lines.push(`<dt>Closed by</dt><dd class="reqs">${shut.map((r) => this.reqHtml(r)).join('')}</dd>`);
    if (next.length) lines.push(`<dt>Unlocks</dt><dd class="reqs">${next.map((i) => this.qRef(i)).join('')}</dd>`);
    if (q.rw?.length) lines.push(`<dt>Rewards</dt><dd>${q.rw.map(esc).join(', ')}</dd>`);
    const runs: { s: QStep; ks: number[] }[] = [];
    q.s.forEach((x, k) => {
      const m = runs[runs.length - 1];
      if (m && m.s[0] === x[0] && m.s[1] === x[1] && m.s[3] === x[3] && m.s[4] === x[4] && m.s[2].join() === x[2].join()) m.ks.push(k);
      else runs.push({ s: x, ks: [k] });
    });
    const here = this.data.world ?? 'hagga', pins = new Map<number, { nos: number[]; on: boolean; k: number }>();
    let no = 0;
    const steps = runs.map(({ s: x, ks }, m) => {
      const [d, title, ps, w, note] = x;
      const head = !ps.length && !w && (runs[m + 1]?.s[0] ?? -1) > d;
      const on = ks.includes(si), k = on ? si : ks[0], n = head ? 0 : ++no;
      for (const p of ps) {
        const r = Q.p[p];
        if (r[0] !== here || (here === 'dd' && r[6] !== null && r[6] !== this.data.layout)) continue;
        const e = pins.get(p) ?? { nos: [], on: false, k };
        if (n && !e.nos.includes(n)) e.nos.push(n);
        if (on) { e.on = true; e.k = k; }
        pins.set(p, e);
      }
      const where = ps.length ? `<span class="pl">${ps.length > 1 ? '<span class="or">One of</span>' : ''}${this.places(ps, qi, k, si, pi, multi)}</span>`
        : w === 'n' ? `<span class="wh">Somewhere in ${esc(note.split(', ').map((y) => WORLD_NAME[y] ?? y).join(' or '))}</span>` : WHERE[w] ? `<span class="wh">${WHERE[w]}</span>` : '';
      return `<li class="${head ? 'h' : ''}${on ? ' on' : ''}" style="--d:${d}">${n ? `<span class="no">${n}</span>` : ''}<span class="t">${this.stepTitle(title, sideOf(q))}</span>${ks.length > 1 ? `<span class="n">× ${ks.length}</span>` : ''}${where}</li>`;
    }).join('');
    const lead = q.d ? `<div class="lead"><p>${esc(q.d)}</p></div>` : '';
    const chain = q.h !== undefined && Q.c[q.h] ? this.chainHtml(q.h, qi) : '';
    this.open(this.icon(q.k === 'j' ? 72 : 18, 22), clean(q.t), [words(q.c), q.v === sideOf(q) && !q.c.includes(q.v) ? q.v : '', q.g].filter(Boolean).join(' · '), lines, lead, `${steps ? `<ol class="steps">${steps}</ol>` : ''}${chain}`, `q${qi}`);
    const near: { x: number; y: number; z: number | null; nos: number[]; on: boolean; d: string }[] = [];
    for (const [p, e] of pins) {
      if (!e.nos.length) continue;
      const [, x, y, z] = Q.p[p], d = `${p}|${qi}|${e.k}`;
      const m = near.find((o) => Math.hypot(o.x - x, o.y - y) < 25);
      if (!m) { near.push({ x, y, z, nos: [...e.nos], on: e.on, d }); continue; }
      for (const n of e.nos) if (!m.nos.includes(n)) m.nos.push(n);
      if (e.on && !m.on) { m.on = true; m.d = d; }
    }
    this.setRoute(near.map((o) => ({ x: o.x, y: o.y, z: o.z, nos: o.nos.sort((a, b) => a - b), on: o.on, d: o.d })));
    if (si >= 0 && !stay) this.card.querySelector('.steps li.on')?.scrollIntoView({ block: 'nearest' });
  }

  private search(raw: string) {
    const q = raw.trim().toLowerCase().replace(/’/g, "'");
    if (q.length < 2) { this.results.innerHTML = ''; return; }
    const hits: { html: string; key: string; rank: number; tier: number; n: number }[] = [];
    const add = (rank: number | null, tier: number, data: string, icon: string, name: string, meta: string) => {
      if (rank === null) return;
      hits.push({ html: `<button ${data}>${icon}<span class="name">${esc(nb(name))}</span><span class="count">${esc(nb(meta))}</span></button>`, key: `${name}\n${meta}`.toLowerCase(), rank, tier, n: hits.length });
    };
    const qb = q.replace(/^the\s+/, ''), word = new RegExp(`(^|[^a-z0-9])${reEsc(qb)}`);
    const norm = (t: string) => t.toLowerCase().replace(/’/g, "'");
    const best = (names: string[], more = ''): number | null => {
      let r: number | null = null;
      for (const nm of names) {
        if (!nm) continue;
        const t = norm(nm).replace(/^the\s+/, '');
        const k = t === qb ? 0 : t.startsWith(qb) ? 1 : word.test(t) ? 2 : t.includes(qb) ? 3 : null;
        if (k !== null && (r === null || k < r)) r = k;
      }
      return r ?? (more && norm(more).includes(q) ? 4 : null);
    };
    const gridded = isGridded(this.data.world), pin = this.icon(this.data.icons.pin);
    const g = gridded ? parseGrid(q) : null;
    const whole = /^[a-z]\s*-?\s*\d$/i.test(q);
    if (g) add(-1, 0, `data-go="${g[0]},${g[1]}${whole ? ',1' : ''}"`, pin, whole ? q.replace(/[\s-]/g, '').toUpperCase() : gridRef(g[0], g[1]), whole ? 'Sector' : 'Grid');
    const em = q.match(/^e?\s*(\d{1,5})\s*(?:m)?\s*[,·\s]\s*s?\s*(\d{1,5})\s*(?:m)?$/i);
    if (em && +em[1] <= MAP_M && +em[2] <= MAP_M) add(-1, 0, `data-go="${+em[1]},${+em[2]}"`, pin, `E ${em[1]} · S ${em[2]}`, gridded ? gridRef(+em[1], +em[2]) : 'Position');
    const idx = this.data.index, toks = q.toUpperCase().match(/[A-I][1-9]/g);
    let none = '';
    const ws = q.replace(/[a-i][1-9]/gi, ' ').split(/[\s,;]+/).filter(Boolean), only = ws.map((w) => KIND_WORD[w]);
    if (idx && toks && only.every(Boolean)) {
      const want = [...new Set(toks)], kinds = only.length ? [...new Set(only)] : ['ecolab', 'wreck', 'cave'];
      const name: Record<string, string> = { ecolab: 'testing station', wreck: 'wreck', cave: 'cave' };
      const found: [string, string[]][] = [];
      for (const [n, t] of Object.entries(idx)) {
        const why = want.map((sct) => { const k = kinds.find((x) => t[x]?.includes(sct)); return k ? `${name[k]} ${sct}` : ''; });
        if (why.every(Boolean)) found.push([n, why]);
      }
      if (!found.length) none = `No layout has a ${kinds.map((k) => name[k]).join(', ').replace(/, ([^,]*)$/, ' or $1')} in ${want.join(' and ')}`;
      const every = found.length > 1 && found.length === Object.keys(idx).length;
      for (const [n, why] of every ? [found.find(([n]) => +n === this.data.layout) ?? found[0]] : found) {
        const L = this.data.layers.find((l) => l.id === kinds.find((x) => why[0].startsWith(name[x])));
        add(-1, 0, `data-layout="${n}"`, this.icon(L?.icon ?? this.data.icons.pin), `${every ? 'Every layout' : `Layout ${+n + 1}`} · ${why.join(', ')}`, '');
      }
    }
    const resNames = new Set<string>();
    for (const r of this.data.resources) {
      const k = best([resLabel(r), r.name, ...r.aliases]);
      if (k === null) continue;
      resNames.add(resLabel(r).toLowerCase()); resNames.add(r.name.toLowerCase());
      const nn = r.nodes[0] + r.nodes[1];
      add(k, 3, `data-res="${r.id}"`, this.icon(r.icon), resLabel(r), nn ? `${fmt(nn)} spots` : 'Resource');
      r.spots.slice(0, 6).forEach((sp, i) => add(k, 3.5, `data-hit="res:${r.id}|${i}"`, this.icon(r.icon), sp.near ? `Near ${sp.near}` : gridRef(sp.x, sp.y), sp.n ? `About ${Math.max(1, Math.round(sp.n))} nodes` : sp.region ?? gridRef(sp.x, sp.y)));
    }
    this.mine?.points.forEach((p, i) => add(best([p.name ?? '']), 0.5, `data-hit="mine|${i}"`, this.icon(this.mine!.icon), p.name ?? '', this.ref(p.x, p.y)));
    const mk = this.icon(this.mine?.icon ?? this.data.icons.mark ?? this.data.icons.pin);
    for (const [w, ms] of Object.entries(allMarks())) {
      if (w === (this.data.world ?? 'hagga')) continue;
      const geo = w === 'hagga' ? HAGGA : w === 'polar' ? POLAR : w === 'dd' ? DEEP : null;
      ms.forEach((m, i) => add(best([m.name]), 0.6, `data-mark="${w}|${i}"`, mk, m.name, [WORLD_NAME[w] ?? w, geo ? gridRef(m.x, m.y, geo) : ''].filter(Boolean).join(' · ')));
    }
    const inkW = this.data.world ?? 'hagga';
    for (const [w, its] of Object.entries({ ...allInk(), [inkW]: this.inkItems })) {
      const away = w !== inkW, where = WORLD_NAME[w] ?? w;
      for (const [g, e] of groups(its)) if (g) add(best([g], 'drawing'), 0.55, `data-group="${w}|${esc(g)}"`, squig(e.c), g, `Drawing · ${away ? where : tally(e)}`);
      its.forEach((it, i) => { if (isNote(it)) add(best([it.t], `${it.g ?? ''} note`), 0.65, `data-note="${w}|${i}"`, noteIco(it.c), it.t, [it.g || 'Note', away ? where : this.ref(it.p[0], it.p[1])].join(' · ')); });
    }
    for (const [id, name] of Object.entries(ZONES[zoneKey(this.data.world)] ?? {})) {
      if (id.startsWith('haz:') && !this.data.hazards) continue;
      add(best([name], KEYWORDS[id] ?? ''), 7, `data-zone="${id}"`, swatch(id), name, id.startsWith('haz:') ? 'Hazard' : 'Zone');
    }
    for (const L of this.data.layers) if (L.points.length && !L.hidden) add(best([L.name, ...(ALIAS[L.id] ?? [])]), 6, `data-layer="${L.id}"`, this.icon(L.icon), L.name, fmt(L.points.length));
    for (const L of this.data.layers) {
      if (L.group !== 'Locations' && L.group !== 'Overland') continue;
      L.points.forEach((p, i) => {
        const ref = this.ref(p.x, p.y);
        add(best([p.name ?? ''], `${p.region ?? ''} ${p.faction ?? ''} ${p.sub ?? ''}`), 1, `data-hit="${L.id}|${i}"`, this.icon(p.icon ?? L.icon), p.name ?? SINGULAR[L.id] ?? L.name, p.name ? p.region ?? L.name : [p.region, ref].filter(Boolean).join(' · '));
      });
    }
    const c = this.cat, here = this.data.world ?? 'hagga', mine = new Set<number>();
    if (q.length >= 3) {
      if (c) {
        const its: [number, number, number][] = [];
        c.items.forEach((it, k) => { if (!resNames.has(it.n.toLowerCase())) { const r = best([it.n]); if (r !== null) its.push([r, it.s?.length ? 0 : 1, k]); } });
        its.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
        for (const [r, , k] of its.slice(0, 12)) {
          const it = c.items[k], n = it.s?.length ?? 0;
          add(r, 4, `data-item="${k}"`, this.icon(c.icon), itemName(it), n ? `${n} vendor${n === 1 ? '' : 's'}` : words(it.c));
        }
      }
      for (const L of this.data.layers) {
        L.points.forEach((p, i) => {
          if (!L.people && !p.who) return;
          for (const j of p.who ?? []) mine.add(j);
          const role = this.roleOf(L, p);
          const r = best([p.name ?? role, ...(p.who ?? []).map((j) => this.P[j]?.n ?? '')], `${role} ${p.faction ?? ''} ${p.region ?? ''} ${(p.quests ?? []).join(' ')}`);
          if (r === null) return;
          add(r, (p.who ?? []).some((j) => this.P[j]?.st) ? 2.5 : 2, `data-hit="${L.id}|${i}"`, this.icon(p.icon ?? L.icon), p.name ?? role, this.where(L, p) || role);
        });
      }
      this.P.forEach((e, j) => {
        if (e.w === here || mine.has(j)) return;
        add(best([e.n], `${e.r} ${e.f ?? ''} ${e.at ?? ''} ${(e.qs ?? []).join(' ')}`), e.st ? 2.7 : 2.6, `data-npc="${j}"`, this.icon(e.i), e.n, WORLD_NAME[e.w] ?? e.w);
      });
      if (!this.Q) void this.quests().then(() => { if (this.input.value.trim().length >= 3) this.search(this.input.value); }, () => {});
      else {
        let ns = 0;
        this.Q.q.forEach((x, qi) => {
          if (HIDE.test(x.t)) return;
          const r = best([clean(x.t)], x.g);
          if (r !== null) { add(r, 5, `data-quest="${qi}"`, this.icon(x.k === 'j' ? 72 : 18), clean(x.t), [words(x.c), x.v].filter(Boolean).join(' · ')); return; }
          x.s.forEach((st, si) => {
            if (ns >= 8) return;
            const rs = best([clean(st[1])]);
            if (rs === null) return;
            ns++;
            add(rs, 8, `data-quest="${qi}|${si}"`, this.icon(x.k === 'j' ? 72 : 18), clean(st[1]), [`Step · ${clean(x.t)}`, x.v].filter(Boolean).join(' · '));
          });
        });
      }
    }
    hits.sort((a, b) => a.rank - b.rank || a.tier - b.tier || a.n - b.n);
    const seen = new Set<string>(), out: string[] = [];
    for (const h of hits) if (!seen.has(h.key)) { seen.add(h.key); out.push(h.html); }
    const MAX = 40;
    const html = (none ? `<div class="rmore">${esc(none)}</div>` : '') + out.slice(0, MAX).join('') + (out.length > MAX ? `<div class="rmore">${fmt(out.length - MAX)} more</div>` : '');
    if (html !== this.resHtml || !this.results.firstChild) { this.results.innerHTML = html; this.results.scrollTop = 0; }
    this.resHtml = html;
  }

  private resOf(L: Layer) {
    const m = L.id.match(/^(?:res|nodes):([a-z]+)/);
    return m ? this.data.resources.find((r) => r.id === m[1]) : undefined;
  }

  label(L: Layer, p: Point): [string, string] {
    const res = this.resOf(L);
    if (res) {
      const kind = L.id.startsWith('res:') ? (p.n ? 'Best area' : 'Resource zone') : L.id.endsWith(':f') ? 'Fixed spot' : p.c !== undefined ? `Shared spot · ${pct(p.c)}` : 'Shared spot';
      return [resLabel(res), [kind, p.region].filter(Boolean).join(' · ')];
    }
    if (L.id === 'mine') return [p.name ?? 'Marker', 'My marker'];
    if (L.people) return [p.name ?? this.roleOf(L, p), [this.roleOf(L, p), p.region ?? this.ref(p.x, p.y)].filter((v, k, a) => v && a.indexOf(v) === k).join(' · ')];
    const type = SINGULAR[L.id] ?? L.name;
    if (L.group === 'Containers') return [p.name ?? type, [p.sub, p.region ?? this.ref(p.x, p.y)].filter(Boolean).join(' · ')];
    return p.name ? [p.name, [type, p.region].filter(Boolean).join(' · ')] : [type, this.ref(p.x, p.y)];
  }

  show(L: Layer, p: Point) {
    const res = this.resOf(L), om = this.data.world === 'om';
    const [title, meta0] = this.label(L, p), ref = this.ref(p.x, p.y);
    const meta = isGridded(this.data.world) ? meta0.split(' · ').filter((x) => x !== ref).join(' · ') : meta0;
    const lines = om ? [] : this.coords(p.x, p.y, p.z, p.g, L.id === 'mine');
    const region = this.data.world === 'dd' ? 'DeepDesert1' : this.data.world === 'polar' ? 'PolarCap' : 'Survival1';
    const rname = (r?: string) => (r === 'DeepDesert1' ? 'Deep Desert' : r === 'PolarCap' ? 'Polar Cap' : 'Hagga Basin');
    const wkey = (r?: string) => (r === 'DeepDesert1' ? 'dd' : r === 'PolarCap' ? 'polar' : 'hagga');
    const link = (goto: string, text: string) => `<button class="link" data-goto="${goto}">${esc(text)}</button>`;
    if (L.id === 'gate' && p.to) lines.push(`<dt>Arrive</dt><dd>${link(`${wkey(p.to)}|arrive|${p.sub}`, `${rname(p.to)} · ${p.dest ?? ''}`)}</dd>`);
    if (L.id === 'gate' && p.pvp) lines.push('<dt>Mode</dt><dd>Pick the PvE or PvP map at the gate</dd>');
    if (L.id === 'landing' && p.from) lines.push(`<dt>From</dt><dd>${link(`${wkey(p.from)}|exit|${p.sub}`, `${rname(p.from)} edge, gate ${p.sub}`)}</dd>`);
    if (!om && L.id === 'arrive') lines.push(`<dt>Overland</dt><dd>${link(`om|gate|${p.sub}|${region}`, `Gate ${p.sub} on the overland map`)}</dd>`);
    if (!om && L.id === 'exit') lines.push(`<dt>Lands at</dt><dd>${link(`om|landing|${p.sub}|${region}`, `Overland, ${p.sub} side`)}</dd>`);
    if (res && L.id.startsWith('nodes:')) {
      if (!L.id.endsWith(':f') && p.c !== undefined) lines.push(`<dt>Chance</dt><dd>${pct(p.c)}</dd>`);
      lines.push(`<dt>Spawns</dt><dd>${L.id.endsWith(':f') ? `Always ${esc(resLabel(res))}` : 'One of several resources, chosen by the game'}</dd>`);
    }
    if (res && L.id.startsWith('res:')) {
      if (p.near) lines.push(`<dt>Near</dt><dd>${esc(p.near)}</dd>`);
      if (p.area_km2) lines.push(`<dt>Size</dt><dd>${p.area_km2} km²</dd>`);
      if (p.n) lines.push(`<dt>Nodes</dt><dd>about ${Math.max(1, Math.round(p.n))} here at a time</dd>`);
      if (res.spots.length > 1) lines.push(`<dt>Others</dt><dd>${res.spots.map((s, i) => s === p ? '' : `<button class="link" data-hit="${L.id}|${i}">${esc(s.near ?? gridRef(s.x, s.y))}</button>`).filter(Boolean).join('')}</dd>`);
    }
    if (L.id === 'treasure') {
      if (p.area_km2) lines.push(`<dt>Size</dt><dd>${p.area_km2} km²</dd>`);
      if (p.tier) lines.push(`<dt>Loot</dt><dd>${esc(loot(p.tier))}</dd>`);
    }
    const r = L.rule;
    if (r) {
      const one = r.max === 1, parts: string[] = [];
      if (r.max) parts.push(one ? 'one at a time' : `up to ${r.max} at once`);
      if (r.every) parts.push(one ? `the next about ${r.every} min after the last ends` : `one new every ${r.every} min`);
      if (r.life) parts.push(`${r.every ? 'switches off after' : 'lasts'} ${r.life} min${r.every ? ' untouched' : ''}`);
      if (r.cd) parts.push(`${r.cd} min between spawns`);
      if (r.near === false) parts.push('spawns with nobody near');
      lines.push(`<dt>Spawns</dt><dd>${parts.join(' · ')}</dd>`);
      if (r.warn) lines.push(`<dt>Warning</dt><dd>bubbling sand and geysers for up to ${r.warn} min before the blow</dd>`);
    }
    for (const [k, v] of L.notes ?? []) lines.push(`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`);
    if (p.who?.length) {
      const ps = p.who.map((j) => [this.P[j], j] as const).filter(([e]) => e);
      if (!L.people) lines.push(`<dt>NPC</dt><dd>${esc(ps.map(([e]) => e.n).join(', '))}</dd>`);
      if (p.faction) lines.push(`<dt>Faction</dt><dd>${esc(p.faction)}</dd>`);
      if (ps.some(([e]) => e.st)) lines.push('<dt>Appears</dt><dd>only while a quest needs them here</dd>');
      const c = this.cat;
      for (const [e, j] of ps) {
        const n = c && e.v ? c.items.filter((it) => it.s?.includes(j)).length : 0;
        if (n) lines.push(`<dt>Sells</dt><dd>${n} item${n === 1 ? '' : 's'}${this.sells.has(j) ? `, mostly ${esc(this.sells.get(j)!.toLowerCase())}` : ''}</dd>`);
      }
      const who = ps[0]?.[0].n ?? '';
      if (p.quests?.length) lines.push(`<dt>Quests</dt><dd>${p.quests.map((t) => `<button class="link" data-qt="${esc(t)}" data-who="${esc(who)}">${esc(clean(t))}</button>`).join('')}</dd>`);
    }
    const lead = p.desc || p.img ? `<div class="lead">${p.img ? `<img src="${esc(p.img)}" alt="">` : ''}${p.desc ? `<p>${esc(p.desc)}</p>` : ''}</div>` : '';
    const i = L.id === 'mine' ? L.points.indexOf(p) : -2;
    const box = L.group === 'Containers';
    if (box && this.Q) lines.push(...this.usedBy(p));
    this.open(this.icon(p.icon ?? L.icon, 22), title, meta, lines, lead, i >= 0 ? this.actions(i, p.name ?? '', p.x, p.y, p.z, !!p.free) : '');
    if (box && !this.Q) {
      const k = this.opened;
      void this.quests().then(() => { const more = this.usedBy(p); if (k === this.opened && more.length) this.card.querySelector('dl')?.insertAdjacentHTML('beforeend', more.join('')); }, () => {});
    }
  }

  private usedBy(p: Point): string[] {
    const Q = this.Q!, w = this.data.world ?? 'hagga', here = new Set<number>();
    Q.p.forEach((r, i) => { if (r[0] === w && r[3] !== null && Math.hypot(r[1] - p.x, r[2] - p.y, r[3] - (p.z ?? r[3])) <= 3) here.add(i); });
    if (!here.size) return [];
    const out: string[] = [];
    Q.q.forEach((q, qi) => {
      if (q.o || HIDE.test(q.t)) return;
      const si = q.s.findIndex((s) => s[2].some((j) => here.has(j)));
      if (si >= 0) out.push(`<button class="link qref ${stateOf(Q, qi)}" data-quest="${qi}|${si}"><i class="qs"></i>${this.qTitle(qi)}</button>`);
    });
    return out.length ? [`<dt>Quest</dt><dd>${out.join('')}</dd>`] : [];
  }

  private showZone(id: string) {
    const box = this.root.querySelector<HTMLInputElement>(`input[data-overlay="${id}"]`);
    if (box && !box.checked) { box.checked = true; box.dispatchEvent(new Event('change')); }
    const name = ZONES[zoneKey(this.data.world)]?.[id] ?? id;
    this.open(swatch(id), name, `${id.startsWith('haz:') ? 'Hazard' : 'Zone'} · ${WORLD_NAME[zoneKey(this.data.world)]}`, (ZONE_NOTES[id] ?? []).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`));
  }

  showPin(x: number, y: number, h: number, g = h, free = false) {
    const om = this.data.world === 'om', lines = this.coords(x, y, h, g, !om), m = hazardAt(this.data.hazards, x, y);
    if (m & 1) lines.push(`<dt>Hazard</dt><dd>Quicksand · ${QUICK}</dd>`);
    if (m & 2) lines.push(`<dt>Hazard</dt><dd>Drumsand · ${DRUM}</dd>`);
    this.open(this.icon(this.data.icons.pin, 22), this.ref(x, y), 'Pinned spot', lines, '', om ? '' : this.actions(-1, '', x, y, h, free));
  }

  tip(t: { L: Layer; p: Point; x: number; y: number; r: number } | null) {
    if (!t) { this.tipEl.hidden = true; return; }
    const [title, meta] = this.label(t.L, t.p);
    this.tipEl.innerHTML = `${this.icon(t.p.icon ?? t.L.icon, 20)}<span class="txt"><b>${esc(title)}</b><span>${esc(meta)}</span></span>`;
    this.tipEl.hidden = false;
    this.tipEl.style.width = '';
    const w = Math.ceil(this.tipEl.getBoundingClientRect().width), h = this.tipEl.offsetHeight;
    this.tipEl.style.width = `${w}px`;
    const x = Math.min(Math.max(t.x - w / 2, 8), window.innerWidth - w - 8);
    const above = t.y - t.r - 6 - h;
    const y = above < 8 ? t.y + t.r + 6 : above;
    this.tipEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private ref(x: number, y: number) {
    const w = this.data.world;
    return isGridded(w) ? gridRef(x, y) : `E ${Math.round(x)} m · S ${Math.round(y)} m`;
  }

  private coords(x: number, y: number, z: number, g: number, edit = false) {
    const gridded = isGridded(this.data.world);
    const lines = gridded ? [`<dt>Grid</dt><dd>${gridRef(x, y)}</dd>`] : [];
    if (edit) {
      if (Math.abs(z - g) > 3) lines.push(`<dt>Ground</dt><dd>${Math.round(g)} m</dd>`);
      return lines;
    }
    lines.push(`<dt>Position</dt><dd>E ${Math.round(x)} m · S ${Math.round(y)} m</dd>`);
    lines.push(`<dt>Elevation</dt><dd>${Math.round(z)} m${Math.abs(z - g) > 3 ? ` · ground ${Math.round(g)} m` : ''}</dd>`);
    return lines;
  }

  private open(icon: string, title: string, meta: string, lines: string[], lead = '', tail = '', key = '') {
    const was = this.card.querySelector<HTMLElement>('.body'), keep = key && key === this.cardKey && !this.card.hidden && was ? was.scrollTop : 0;
    this.setRoute([]);
    this.card.innerHTML = `<button class="x" aria-label="Close">${XMARK}</button><div class="body"><h3>${icon}<span>${esc(nb(title))}</span></h3><div class="meta">${esc(nb(meta))}</div>${lead}<dl>${lines.join('')}</dl>${tail}</div>`;
    this.cardKey = key;
    this.opened++;
    this.card.hidden = false;
    if (keep) this.card.querySelector<HTMLElement>('.body')!.scrollTop = keep;
  }

  hide() { this.card.hidden = true; this.cardKey = ''; this.qShown = null; this.setRoute([]); }

  cursor(x: number, y: number, h: number | null) {
    if (!(x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M)) { this.readout.textContent = ''; return; }
    const p = (v: number) => String(Math.round(v)).padStart(4, '\u2007');
    const t = `${isGridded(this.data.world) ? `${gridRef(x, y)}   ` : ''}E ${p(x)} m · S ${p(y)} m${h === null || !Number.isFinite(h) ? '' : `   Elevation ${p(h)} m`}`;
    this.readout.textContent = t;
    const shape = t.replace(/\d/g, '0');
    if (shape !== this.roShape) {
      this.roShape = shape;
      this.readout.style.width = '';
      this.readout.style.width = `${Math.ceil(this.readout.getBoundingClientRect().width)}px`;
    }
  }

  private fresh() {
    if (this.boxEpoch === fontEpoch) return;
    this.boxEpoch = fontEpoch;
    this.labelBox = null;
    this.gridBox = null;
  }

  placeLabels(toScreen: (x: number, y: number) => [number, number], on: boolean, k = 0, shown?: Set<string>, view?: number[]) {
    const L = this.data.labels ?? [], els = this.mapLabels;
    if (!on || !els.length) { for (const el of els) el.hidden = true; return; }
    this.fresh();
    if (!this.labelBox) { for (const el of els) el.hidden = false; this.labelBox = els.map((el) => [el.offsetWidth, el.offsetHeight]); }
    const order = (this.labelOrder ??= L.map((_, i) => i).sort((a, b) => +!!L[b].big - +!!L[a].big || a - b));
    const [V0, V1, V2, V3] = view ?? [0, 0, window.innerWidth, window.innerHeight], taken: number[][] = [], icons: number[][] = [];
    const at = (this.labelAt ??= L.map((l) => {
      let best: [number, number, number] | null = null, bd = 50;
      for (const Ly of this.data.layers) for (const p of Ly.points) { const d = Math.hypot(p.x - l.x, p.y - l.y); if (d < bd) { bd = d; best = [p.x, p.y, Ly.size]; } }
      return best;
    }));
    const meet = (a: number[], b: number[], g = 0) => a[0] < b[2] + g && a[2] > b[0] - g && a[1] < b[3] + g && a[3] > b[1] - g;
    if (k) for (const Ly of this.data.layers) if (!shown || shown.has(Ly.id)) for (const p of Ly.points) {
      const [x, y] = toScreen(p.x, p.y), s = (Ly.size * k) / 2;
      icons.push([x - s, y - s, x + s, y + s]);
    }
    const cluster = (b: number[]) => {
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, R = (b[2] - b[0]) * 2;
      let u = b, grown = true;
      while (grown) {
        grown = false;
        for (const t of icons) {
          if (Math.hypot((t[0] + t[2]) / 2 - cx, (t[1] + t[3]) / 2 - cy) > R || !meet(u, t, 3) || (t[0] >= u[0] && t[1] >= u[1] && t[2] <= u[2] && t[3] <= u[3])) continue;
          u = [Math.min(u[0], t[0]), Math.min(u[1], t[1]), Math.max(u[2], t[2]), Math.max(u[3], t[3])];
          grown = true;
        }
      }
      return u;
    };
    for (const i of order) {
      const el = els[i], [w, h] = this.labelBox[i], [sx, sy] = toScreen(L[i].x, L[i].y), a = k ? at[i] : null;
      let spots = [[sx - w / 2, sy - h / 2]];
      if (a) {
        const [ax, ay] = toScreen(a[0], a[1]), s = (a[2] * k) / 2, own = [ax - s, ay - s, ax + s, ay + s];
        const ring = (b: number[]) => {
          const below = [ax - w / 2, b[3] + 2], above = [ax - w / 2, b[1] - 2 - h], right = [b[2] + 4, ay - h / 2], left = [b[0] - 4 - w, ay - h / 2];
          return L[i].big ? [below, above, right, left] : [right, left, below, above];
        };
        spots = [...ring(own), ...ring(cluster(own))];
      }
      let pick: number[] | null = null, fall: number[] | null = null, least = Infinity;
      for (const whole of k ? [true] : [true, false]) {
        for (const [cx, cy] of spots) {
          const x = Math.round(cx), y = Math.round(cy), r = [x - 4, y - 4, x + w + 4, y + h + 4], c = [x - 2, y - 2, x + w + 2, y + h + 2];
          if (!Number.isFinite(x + y) || taken.some((t) => meet(r, t))) continue;
          if (whole ? x < V0 || y < V1 || x + w > V2 || y + h > V3 : x + w <= V0 || y + h <= V1 || x >= V2 || y >= V3) continue;
          const n = icons.filter((t) => meet(c, t)).length;
          if (!n) { pick = r; break; }
          if (L[i].big && n < least) { least = n; fall = r; }
        }
        if (pick || fall) break;
      }
      const r = pick ?? fall;
      el.hidden = !r;
      if (!r) continue;
      taken.push(r);
      el.style.transform = `translate(${r[0] + 4}px, ${r[1] + 4}px)`;
    }
  }

  placeGrid(toScreen: (x: number, y: number) => [number, number] | [number, number, number], on: boolean) {
    const n = Math.round(MAP_M / SECTOR_M), W = window.innerWidth, H = window.innerHeight, d = SECTOR_M * 0.05;
    if (on) {
      this.fresh();
      if (!this.gridBox) { for (const el of this.labels) el.hidden = false; this.gridBox = this.labels.map((el) => [el.offsetWidth, el.offsetHeight]); }
    }
    this.labels.forEach((el, i) => {
      const [cx, cy] = sectorCorner(i % n, Math.floor(i / n));
      const [sx, sy, a = 1] = on ? toScreen(cx, cy) : [NaN, NaN, 0];
      const show = a >= 0.25 && sx > -60 && sy > -60 && sx < W + 60 && sy < H + 60;
      el.hidden = !show;
      if (!show) return;
      const [tx, ty] = toScreen(cx + d, cy + d);
      let dx = tx - sx, dy = ty - sy, len = Math.hypot(dx, dy);
      if (!(len > 0.5)) { dx = 1; dy = 1; len = Math.SQRT2; }
      const [w, h] = this.gridBox![i];
      el.style.transform = `translate(${Math.round(sx + (dx / len) * 16 - w / 2)}px, ${Math.round(sy + (dy / len) * 16 - h / 2)}px)`;
      el.style.opacity = a < 1 ? a.toFixed(2) : '';
    });
  }

  flash(x: number, y: number, z: number, px: number) {
    const el = this.flashEl;
    this.flashAt = [x, y, z, px];
    el.hidden = true;
    void el.offsetWidth;
    el.style.setProperty('--d', `${Math.round(px * 1.9)}px`);
    el.hidden = false;
    clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => this.unflash(), 1500);
  }

  unflash() { this.flashAt = null; this.flashEl.hidden = true; clearTimeout(this.flashTimer); }

  placeFlash(toScreen: (x: number, y: number, z: number) => [number, number], lift: number) {
    const f = this.flashAt;
    if (!f) return;
    const [sx, sy] = toScreen(f[0], f[1], f[2]);
    this.flashEl.style.visibility = Number.isFinite(sx) ? '' : 'hidden';
    this.flashEl.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy - lift * (f[3] / 2 + 3))}px)`;
  }
}
