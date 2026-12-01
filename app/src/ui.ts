import { gridRef, parseGrid, sectorName, sectorCorner, MAP_M, SECTOR_M, HAGGA } from './coords';
import type { Catalog, CNpc, Icons, Layer, MapData, Point, Resource } from './types';
import { hazardAt } from './hazard';

export type WorldName = 'hagga' | 'dd' | 'om' | 'arrakeen' | 'harko';

export interface UIHooks {
  toggleLayer(id: string, on: boolean): void;
  toggleOverlay(name: string, on: boolean, alpha: number): void;
  toggleGrid(on: boolean): void;
  select(layer: string, index: number, fly: boolean): void;
  pin(x: number, y: number, fly: boolean, z?: number): void;
  saveMark(name: string, index: number): void;
  npc(index: number): void;
  deleteMark(index: number): void;
  clear(): void;
  mode(m: '2d' | '3d'): void;
  world(w: WorldName, layout?: number): void;
  goto(w: WorldName, layer: string, sub: string, region?: string): void;
}

const DEFAULT_ON = new Set(['trade', 'outpost', 'fortress', 'wreck', 'ecolab', 'poi', 'crash', 'spice', 'flour', 'treasure', 'quickcave', 'arrive', 'exit']);
const DEFAULT_ON_DD = new Set(['taxi', 'wreck', 'ecolab', 'spicem', 'spicel', 'quickcave', 'arrive', 'exit']);
const DEFAULT_ON_OM = new Set(['gate', 'poi', 'landing']);
const GROUP_ORDER = ['Overland', 'Locations', 'Dynamic events', 'Hazards', 'Travel'];
const LAYER_ORDER = ['taxi', 'trade', 'outpost', 'camp', 'fortress', 'wreck', 'ecolab', 'cave', 'altar', 'control', 'house', 'quarter', 'crash', 'spice', 'spicem', 'spicel', 'flour', 'quickcave', 'arrive', 'exit', 'desert', 'rock', 'orni', 'buggy', 'npc', 'contract', 'loot'];
const SINGULAR: Record<string, string> = {
  trade: 'Trading post', outpost: 'Enemy outpost', camp: 'Enemy camp', fortress: 'Fortress', wreck: 'Shipwreck', ecolab: 'Imperial Testing Station',
  cave: 'Cave', altar: 'Cave altar', control: 'Control point', house: 'House representative', quarter: 'Quartermaster', crash: 'Crashed-ship site',
  spice: 'Small spice field', flour: 'Flour sand field', treasure: 'Treasure hotspot', desert: 'Desert encounter slot', rock: 'Rock-island encounter slot', orni: 'Ornithopter spawn slot',
  buggy: 'Buggy spawn slot', npc: 'NPC spawn point', contract: 'Contract target', loot: 'Loot spawner',
  taxi: 'Taxi service', spicem: 'Medium spice field', spicel: 'Large spice field', arrive: 'Overmap arrival', exit: 'Exit to the overmap', quickcave: 'Quicksand in a cave',
  gate: 'Entry gate', landing: 'Exit landing', poi: 'Overland place',
};
const GOAL = 10000;
const TRACK_KEY = 'hagga-10k';
const SWATCH: Record<string, string> = { mask_radiation: '#aac846', mask_crashzone: '#5ab4ff', mask_spicezone: '#e67828', mask_flourzone: '#eeeae0', mask_treasure: '#e8b034', 'dd/mask_pve': '#6ec896', 'dd/mask_flourzone': '#eeeae0', 'dd/mask_treasure': '#e8b034' };
const ZONE_ON = new Set(['haz:q', 'haz:d']);
const ZONES: Record<string, Record<string, string>> = {
  hagga: { 'haz:q': 'Quicksand', 'haz:d': 'Drumsand', mask_radiation: 'Radiation zone', mask_crashzone: 'Crash spawn area', mask_spicezone: 'Spice spawn area', mask_flourzone: 'Flour sand area', mask_treasure: 'Treasure spawn area' },
  dd: { 'dd/mask_pve': 'Safe zone on the PvP map', 'dd/mask_flourzone': 'Flour sand area', 'dd/mask_treasure': 'Treasure spawn area' },
};
const KIND_WORD: Record<string, string> = { cave: 'cave', caves: 'cave', wreck: 'wreck', wrecks: 'wreck', shipwreck: 'wreck', shipwrecks: 'wreck', testing: 'ecolab', station: 'ecolab', stations: 'ecolab', lab: 'ecolab', ecolab: 'ecolab' };
const KEYWORDS: Record<string, string> = { 'haz:q': 'hazard danger quick sand', 'haz:d': 'hazard danger drum sand worm', mask_flourzone: 'flour sand silicone', 'dd/mask_flourzone': 'flour sand silicone', mask_treasure: 'buried treasure', 'dd/mask_treasure': 'buried treasure' };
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
};
const loot = (t: number) => `tier ${t} · 4 resource rolls, ${t === 6 ? '1-3 tier 6 components, 5-15' : '3-9'} Opafire Gems, 33% an item, 5% a jackpot`;
const pct = (c: number) => `${Math.max(1, Math.round(c * 100))}%`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmt = (n: number) => n.toLocaleString('en-US');

export const resLabel = (r: Resource) => r.game ?? r.name;

export function initialLayers(w?: string): Set<string> { return new Set(w === 'dd' ? DEFAULT_ON_DD : w === 'om' ? DEFAULT_ON_OM : w === 'arrakeen' || w === 'harko' ? ['vendor', 'quarter', 'house'] : DEFAULT_ON); }

interface Track { counts: Record<string, number>; done: Record<string, boolean>; hist: { id: string; d: number; flip?: boolean }[] }

function loadTrack(): Track {
  try {
    const v = JSON.parse(localStorage.getItem(TRACK_KEY) ?? '{}');
    if (v && v.v === 2) return { counts: v.counts ?? {}, done: v.done ?? {}, hist: v.hist ?? [] };
    return { counts: (v ?? {}) as Record<string, number>, done: {}, hist: [] };
  } catch { return { counts: {}, done: {}, hist: [] }; }
}

export class UI {
  private card: HTMLElement;
  private readout: HTMLElement;
  private results: HTMLElement;
  private input: HTMLInputElement;
  private tipEl: HTMLElement;
  private labels: HTMLElement[] = [];
  private mapLabels: HTMLElement[] = [];
  private atlas: string;
  private track = loadTrack();
  private mine: Layer | null = null;
  private cat: Catalog | null = null;
  private sells = new Map<number, string>();

  constructor(private root: HTMLElement, private data: MapData, private hooks: UIHooks) {
    this.atlas = new URL(data.icons.file, document.baseURI).href;
    const byGroup = new Map<string, Layer[]>();
    for (const L of data.layers) {
      if (!L.points.length) continue;
      if (!byGroup.has(L.group)) byGroup.set(L.group, []);
      byGroup.get(L.group)!.push(L);
    }
    for (const ls of byGroup.values()) ls.sort((a, b) => LAYER_ORDER.indexOf(a.id) - LAYER_ORDER.indexOf(b.id));
    const section = (title: string, body: string) => `<section><h2>${title}</h2>${body}</section>`;
    const dd = data.world === 'dd', om = data.world === 'om', hub = data.world === 'arrakeen' || data.world === 'harko', on = initialLayers(data.world);
    const layerRows = (ls: Layer[]) => ls.map((L) => this.row(`data-layer="${L.id}"`, this.icon(L.icon), L.name, String(L.points.length), on.has(L.id))).join('');
    const w0 = data.world ?? 'hagga';
    const worlds = `<div class="worlds">${[['hagga', 'Hagga Basin'], ['dd', 'Deep Desert'], ['om', 'Overland'], ['arrakeen', 'Arrakeen'], ['harko', 'Harko Village']].map(([k, nm]) => `<button data-world="${k}"${k === w0 ? ' class="on"' : ''}>${nm}</button>`).join('')}</div>`;
    const layouts = dd && data.layouts ? `<div class="kicker sub">Weekly layout</div><div class="layouts">${data.layouts.map((n) => `<button data-layout="${n}" class="${n === data.layout ? 'on' : ''}${n === data.live ? ' live' : ''}"${n === data.live ? ' title="Live in your game this week"' : ''}>${n + 1}</button>`).join('')}</div>` : '';
    let html = `<div class="gridlabels"></div><div class="maplabels"></div><aside class="panel"><header><div class="kicker">Dune: Awakening</div>${worlds}${layouts}</header>
      <div class="search"><input type="search" placeholder="${dd ? 'Search, or sectors to find the layout' : om ? 'Search places' : hub ? 'Search vendors and items' : 'Search places, resources or grid'}" spellcheck="false" autocomplete="off">${om ? '' : '<form class="at"><input name="e" inputmode="decimal" placeholder="East" aria-label="East, metres" autocomplete="off"><input name="s" inputmode="decimal" placeholder="South" aria-label="South, metres" autocomplete="off"><input name="z" inputmode="decimal" placeholder="Height" aria-label="Height, metres; empty follows the ground" autocomplete="off"><button aria-label="Pin this position">Pin</button></form>'}</div><div class="results"></div><div class="scroll">`;
    html += `<section class="mine" hidden><h2>Saved</h2>${this.row('data-layer="mine"', this.icon(data.icons.mark ?? data.icons.pin), 'My markers', '0', true)}</section>`;
    for (const g of GROUP_ORDER) if (byGroup.has(g)) html += section(g, layerRows(byGroup.get(g)!));
    if (data.resources.length) html += section('Resources', data.resources.map((r) => this.row(`data-res="${r.id}"`, this.icon(r.icon), resLabel(r), '', false)).join(''));
    html += `<section class="tracker"><h2><span>10,000 of each</span><span class="tools"><button class="undo" hidden>Undo</button><span class="done"></span></span></h2>${data.tracker.map((t) =>
      `<div class="trow" data-id="${t.id}">${this.icon(t.icon)}<span class="name">${esc(t.name)}</span><input class="amt" inputmode="numeric" enterkeyhint="done" aria-label="Add ${esc(t.name)}"><button class="tick" aria-label="${esc(t.name)} done" aria-pressed="false"></button><span class="bar"><i></i></span></div>`).join('')}</section>`;
    if (!om && !hub) html += section('Zones', [
      this.row('data-grid="1"', '<span class="swatch grid"></span>', 'Grid', '', true),
      ...Object.entries(ZONES[dd ? 'dd' : 'hagga'])
        .filter(([id]) => !id.startsWith('haz:') || !!data.hazards)
        .map(([id, name]) => this.row(`data-overlay="${id}"`, swatch(id), name, '', ZONE_ON.has(id))),
    ].join(''));
    const adv = [...byGroup.entries()].filter(([g]) => !GROUP_ORDER.includes(g)).map(([g, ls]) => section(g, layerRows(ls))).join('');
    html += `<details class="advanced"><summary>Advanced</summary>${adv}</details></div></aside>
      <div class="mode"${om || (hub && !data.geo) ? ' hidden' : ''}><div class="seg"><button data-mode="2d" class="on">2D</button><button data-mode="3d">3D</button></div></div>
      <div class="card" hidden></div><div class="readout"></div><div class="tip" hidden></div>`;
    root.innerHTML = html;
    this.card = root.querySelector('.card')!;
    this.readout = root.querySelector('.readout')!;
    this.results = root.querySelector('.results')!;
    this.input = root.querySelector<HTMLInputElement>('.search input')!;
    this.tipEl = root.querySelector('.tip')!;
    const panel = root.querySelector<HTMLElement>('.panel')!;
    panel.addEventListener('scroll', () => { if (panel.scrollTop) panel.scrollTop = 0; });
    this.initTracker();
    const gl = root.querySelector('.gridlabels')!;
    const n = om ? 0 : Math.round(MAP_M / SECTOR_M);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const el = document.createElement('span');
      el.textContent = sectorName(c, r);
      gl.appendChild(el);
      this.labels.push(el);
    }
    root.querySelectorAll<HTMLButtonElement>('[data-world]').forEach((b) => b.addEventListener('click', () => {
      if (!b.classList.contains('on')) hooks.world(b.dataset.world as WorldName);
    }));
    root.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((b) => b.addEventListener('click', () => {
      if (!b.classList.contains('on')) hooks.world('dd', +b.dataset.layout!);
    }));
    root.querySelectorAll<HTMLInputElement>('input[data-layer]').forEach((el) => el.addEventListener('change', () => hooks.toggleLayer(el.dataset.layer!, el.checked)));
    root.querySelectorAll<HTMLInputElement>('input[data-res]').forEach((el) => el.addEventListener('change', () => this.setResource(el.dataset.res!, el.checked)));
    root.querySelectorAll<HTMLInputElement>('input[data-overlay]').forEach((el) => {
      el.addEventListener('change', () => hooks.toggleOverlay(el.dataset.overlay!, el.checked, 0.75));
      if (el.checked) hooks.toggleOverlay(el.dataset.overlay!, true, 0.75);
    });
    root.querySelector<HTMLInputElement>('input[data-grid]')?.addEventListener('change', (e) => hooks.toggleGrid((e.target as HTMLInputElement).checked));
    const ml = root.querySelector('.maplabels')!;
    ml.classList.toggle('om', data.world === 'om');
    for (const l of data.labels ?? []) {
      const el = document.createElement('span');
      el.textContent = l.text;
      if (l.big) el.className = 'big';
      ml.appendChild(el);
      this.mapLabels.push(el);
    }
    root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      root.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      hooks.mode(b.dataset.mode as '2d' | '3d');
    }));
    this.input.addEventListener('input', () => this.search(this.input.value));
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
      this.act(t.dataset);
      this.input.value = '';
      this.search('');
    });
    this.card.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.classList.contains('x')) this.hooks.clear();
      else if (t.dataset.save !== undefined) this.saveFromCard(+t.dataset.save);
      else if (t.dataset.del !== undefined) this.hooks.deleteMark(+t.dataset.del);
      else this.act(t.dataset);
    });
    this.card.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Enter' && t.matches('.act input')) { e.preventDefault(); this.saveFromCard(+(t.dataset.i ?? -1)); }
    });
  }

  private saveFromCard(i: number) {
    const input = this.card.querySelector<HTMLInputElement>('.act input');
    const name = (input?.value ?? '').trim().slice(0, 40);
    if (!name) { input?.focus(); return; }
    this.hooks.saveMark(name, i);
  }

  setCatalog(c: Catalog) {
    this.cat = c;
    const by = new Map<number, Map<string, number>>();
    for (const it of c.items) for (const j of it.s ?? []) { const m = by.get(j) ?? new Map<string, number>(); m.set(it.c, (m.get(it.c) ?? 0) + 1); by.set(j, m); }
    for (const [j, m] of by) this.sells.set(j, [...m].sort((a, b) => b[1] - a[1])[0][0].replace(/([a-z])([A-Z])/g, '$1 $2').replace(/ (\w)/g, (_, ch: string) => ' ' + ch.toLowerCase()));
  }

  private place(e: CNpc) {
    const w = { hagga: 'Hagga Basin', arrakeen: 'Arrakeen', harko: 'Harko Village', dd: 'Deep Desert' }[e.w] ?? e.w;
    return e.at ?? (e.w === 'hagga' ? gridRef(e.x, e.y, HAGGA) : w);
  }

  npcTitle(e: CNpc): [string, string] {
    const role = e.h ? `${e.r}, ${e.h}` : e.r;
    return [e.h && e.n === 'Landsraad Representative' ? `${e.h} representative` : e.n, [role, this.place(e)].join(' · ')];
  }

  showNpc(i: number, here: boolean) {
    const c = this.cat, e = c?.npcs[i];
    if (!c || !e) return;
    const [title, meta] = this.npcTitle(e);
    const lines = here ? this.coords(e.x, e.y, e.z, e.z) : [`<dt>Where</dt><dd>${esc(this.place(e))}</dd>`];
    const n = e.v ? c.items.filter((it) => it.s?.includes(i)).length : 0;
    if (n) lines.push(`<dt>Sells</dt><dd>${n} item${n === 1 ? '' : 's'}</dd>`);
    this.open(this.icon(e.i, 22), title, meta, lines);
  }

  private showItem(k: number) {
    const c = this.cat, it = c?.items[k];
    if (!c || !it) return;
    const who = (it.s ?? []).map((j) => {
      const e = c.npcs[j];
      return `<button class="link" data-npc="${j}">${esc(e.n)} · ${esc(this.place(e))}</button>`;
    });
    const lines = [`<dt>Sold by</dt><dd>${who.length ? who.join('') : 'No vendor on these maps sells it'}</dd>`];
    this.open(this.icon(c.icon, 22), it.n, it.c, lines);
  }

  setMine(L: Layer) {
    this.mine = L;
    const sec = this.root.querySelector<HTMLElement>('section.mine');
    if (!sec) return;
    sec.hidden = !L.points.length;
    sec.querySelector('.count')!.textContent = String(L.points.length);
    if (this.results.innerHTML) this.search(this.input.value);
  }

  private actions(i: number, name: string) {
    return `<div class="act"><input data-i="${i}" maxlength="40" value="${esc(name)}" placeholder="Name this spot" aria-label="Marker name" autocomplete="off"><button data-save="${i}">Save</button>${i >= 0 ? `<button data-del="${i}">Delete</button>` : ''}</div>`;
  }

  private initTracker() {
    const T = this.track, names = new Map(this.data.tracker.map((t) => [t.id, t.name]));
    const rows = [...this.root.querySelectorAll<HTMLElement>('.trow')];
    const done = this.root.querySelector<HTMLElement>('.tracker .done')!;
    const undo = this.root.querySelector<HTMLButtonElement>('.tracker .undo')!;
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
    undo.addEventListener('click', () => {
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
  }

  setLayer(id: string, on: boolean) {
    const m = id.match(/^(?:res|nodes):([a-z]+)/);
    if (m) { this.setResource(m[1], on); return; }
    const box = this.root.querySelector<HTMLInputElement>(`input[data-layer="${id}"]`);
    if (box) box.checked = on;
    this.hooks.toggleLayer(id, on);
  }

  private act(d: DOMStringMap) {
    if (d.hit) { const [layer, idx] = d.hit.split('|'); this.hooks.select(layer, +idx, true); }
    else if (d.res) { this.setResource(d.res, true); const r = this.data.resources.find((x) => x.id === d.res)!; if (r.spots.length) this.hooks.select(`res:${r.id}`, 0, true); }
    else if (d.layer) this.setLayer(d.layer, true);
    else if (d.zone) this.showZone(d.zone);
    else if (d.go) { const [x, y] = d.go.split(',').map(Number); this.hooks.pin(x, y, true); }
    else if (d.layout) this.hooks.world('dd', +d.layout);
    else if (d.item) this.showItem(+d.item);
    else if (d.npc) this.hooks.npc(+d.npc);
    else if (d.goto) { const [w, layer, sub, region] = d.goto.split('|'); this.hooks.goto(w as WorldName, layer, sub, region || undefined); }
  }

  private search(q: string) {
    q = q.trim().toLowerCase();
    if (q.length < 2) { this.results.innerHTML = ''; return; }
    const out: string[] = [];
    const btn = (data: string, icon: string, name: string, meta: string) =>
      `<button ${data}>${icon}<span class="name">${esc(name)}</span><span class="count">${esc(meta)}</span></button>`;
    const gridded = !this.data.world || this.data.world === 'dd';
    const g = gridded ? parseGrid(q) : null;
    if (g) out.push(btn(`data-go="${g[0]},${g[1]}"`, this.icon(this.data.icons.pin), gridRef(g[0], g[1]), 'Grid'));
    const em = q.match(/^e?\s*(\d{1,5})\s*(?:m)?\s*[,·\s]\s*s?\s*(\d{1,5})\s*(?:m)?$/i);
    if (em && +em[1] <= MAP_M && +em[2] <= MAP_M) out.push(btn(`data-go="${+em[1]},${+em[2]}"`, this.icon(this.data.icons.pin), `E ${em[1]} · S ${em[2]}`, gridded ? gridRef(+em[1], +em[2]) : 'Position'));
    const idx = this.data.index, toks = q.toUpperCase().match(/[A-I][1-9]/g);
    const words = q.replace(/[a-i][1-9]/gi, ' ').split(/[\s,;]+/).filter(Boolean), only = words.map((w) => KIND_WORD[w]);
    if (idx && toks && only.every(Boolean)) {
      const want = [...new Set(toks)], kinds = only.length ? [...new Set(only)] : ['ecolab', 'wreck', 'cave'];
      const name: Record<string, string> = { ecolab: 'testing station', wreck: 'wreck', cave: 'cave' };
      const hits: [string, string[]][] = [];
      for (const [n, t] of Object.entries(idx)) {
        const why = want.map((sct) => { const k = kinds.find((x) => t[x]?.includes(sct)); return k ? `${name[k]} ${sct}` : ''; });
        if (why.every(Boolean)) hits.push([n, why]);
      }
      const every = hits.length > 1 && hits.length === Object.keys(idx).length;
      for (const [n, why] of every ? [hits.find(([n]) => +n === this.data.layout) ?? hits[0]] : hits) {
        const L = this.data.layers.find((l) => l.id === kinds.find((x) => why[0].startsWith(name[x])));
        out.push(btn(`data-layout="${n}"`, this.icon(L?.icon ?? this.data.icons.pin), `${every ? 'Every layout' : `Layout ${+n + 1}`} · ${why.join(', ')}`, ''));
      }
    }
    for (const r of this.data.resources) {
      const hay = [r.name, r.game ?? '', ...r.aliases].join(' ').toLowerCase();
      if (!hay.includes(q)) continue;
      const n = r.nodes[0] + r.nodes[1];
      out.push(btn(`data-res="${r.id}"`, this.icon(r.icon), resLabel(r), n ? `${fmt(n)} spots` : 'Resource'));
      r.spots.forEach((s, i) => out.push(btn(`data-hit="res:${r.id}|${i}"`, this.icon(r.icon), s.near ? `Near ${s.near}` : gridRef(s.x, s.y), s.n ? `about ${Math.max(1, Math.round(s.n))} nodes` : s.region ?? gridRef(s.x, s.y))));
    }
    this.mine?.points.forEach((p, i) => { if ((p.name ?? '').toLowerCase().includes(q)) out.push(btn(`data-hit="mine|${i}"`, this.icon(this.mine!.icon), p.name!, this.ref(p.x, p.y))); });
    const zw = this.data.world === 'dd' ? 'dd' : !this.data.world ? 'hagga' : '';
    for (const [id, name] of Object.entries(ZONES[zw] ?? {})) {
      if (id.startsWith('haz:') && !this.data.hazards) continue;
      if (`${name} ${KEYWORDS[id] ?? ''}`.toLowerCase().includes(q)) out.push(btn(`data-zone="${id}"`, swatch(id), name, id.startsWith('haz:') ? 'Hazard' : 'Zone'));
    }
    for (const L of this.data.layers) if (L.points.length && L.name.toLowerCase().includes(q)) out.push(btn(`data-layer="${L.id}"`, this.icon(L.icon), L.name, `${L.points.length}`));
    const c = this.cat;
    if (c && q.length >= 3) {
      let shown = 0;
      c.items.forEach((it, k) => {
        if (shown >= 6 || !it.n.toLowerCase().includes(q)) return;
        shown++;
        const n = it.s?.length ?? 0;
        out.push(btn(`data-item="${k}"`, this.icon(c.icon), it.n, n ? `${n} vendor${n === 1 ? '' : 's'}` : it.c));
      });
      const here = this.data.world ?? 'hagga';
      const npcs = c.npcs.map((e, j) => [e, j] as const).filter(([e]) => this.npcTitle(e).join(' ').toLowerCase().includes(q));
      npcs.sort((a, b) => +(a[0].w !== here) - +(b[0].w !== here));
      for (const [e, j] of npcs.slice(0, 6)) out.push(btn(`data-npc="${j}"`, this.icon(e.i), this.npcTitle(e)[0], [this.place(e), this.sells.get(j) ?? e.r].join(' · ')));
    }
    const hub = !!c && (this.data.world === 'arrakeen' || this.data.world === 'harko');
    for (const L of this.data.layers) {
      if (hub || (L.group !== 'Locations' && L.group !== 'Overland')) continue;
      L.points.forEach((p, i) => {
        const hay = `${p.name ?? ''} ${p.region ?? ''} ${p.faction ?? ''} ${p.sub ?? ''}`.toLowerCase();
        if (hay.includes(q)) out.push(btn(`data-hit="${L.id}|${i}"`, this.icon(p.icon ?? L.icon), p.name ?? L.name, p.region ?? L.name));
      });
    }
    this.results.innerHTML = out.slice(0, 12).join('');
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
    const type = SINGULAR[L.id] ?? L.name;
    return p.name ? [p.name, [type, p.region].filter(Boolean).join(' · ')] : [type, this.ref(p.x, p.y)];
  }

  show(L: Layer, p: Point) {
    const res = this.resOf(L), om = this.data.world === 'om';
    const [title, meta] = this.label(L, p);
    const lines = om ? [] : this.coords(p.x, p.y, p.z, p.g);
    const region = this.data.world === 'dd' ? 'DeepDesert1' : 'Survival1', rname = (r?: string) => (r === 'DeepDesert1' ? 'Deep Desert' : 'Hagga Basin');
    const link = (goto: string, text: string) => `<button class="link" data-goto="${goto}">${esc(text)}</button>`;
    if (L.id === 'gate' && p.to) lines.push(`<dt>Arrive</dt><dd>${link(`${p.to === 'DeepDesert1' ? 'dd' : 'hagga'}|arrive|${p.sub}`, `${rname(p.to)} · ${p.dest ?? ''}`)}</dd>`);
    if (L.id === 'gate' && p.pvp) lines.push('<dt>Mode</dt><dd>Pick the PvE or PvP map at the gate</dd>');
    if (L.id === 'landing' && p.from) lines.push(`<dt>From</dt><dd>${link(`${p.from === 'DeepDesert1' ? 'dd' : 'hagga'}|exit|${p.sub}`, `${rname(p.from)} edge, gate ${p.sub}`)}</dd>`);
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
    const lead = p.desc || p.img ? `<div class="lead">${p.img ? `<img src="${esc(p.img)}" alt="">` : ''}${p.desc ? `<p>${esc(p.desc)}</p>` : ''}</div>` : '';
    const i = L.id === 'mine' ? L.points.indexOf(p) : -2;
    this.open(this.icon(p.icon ?? L.icon, 22), title, meta, lines, lead, i >= 0 ? this.actions(i, p.name ?? '') : '');
  }

  private showZone(id: string) {
    const box = this.root.querySelector<HTMLInputElement>(`input[data-overlay="${id}"]`);
    if (box && !box.checked) { box.checked = true; box.dispatchEvent(new Event('change')); }
    const notes = ZONE_NOTES[id];
    if (!notes) return;
    const name = ZONES[this.data.world === 'dd' ? 'dd' : 'hagga'][id];
    this.open(swatch(id), name, `${id.startsWith('haz:') ? 'Hazard' : 'Zone'} · ${this.data.world === 'dd' ? 'Deep Desert' : 'Hagga Basin'}`, notes.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`));
  }

  showPin(x: number, y: number, h: number, g = h) {
    const lines = this.coords(x, y, h, g), m = hazardAt(this.data.hazards, x, y);
    if (m & 1) lines.push(`<dt>Hazard</dt><dd>Quicksand · ${QUICK}</dd>`);
    if (m & 2) lines.push(`<dt>Hazard</dt><dd>Drumsand · ${DRUM}</dd>`);
    this.open(this.icon(this.data.icons.pin, 22), this.ref(x, y), 'Pinned spot', lines, '', this.data.world === 'om' ? '' : this.actions(-1, ''));
  }

  tip(t: { L: Layer; p: Point; x: number; y: number; r: number } | null) {
    if (!t) { this.tipEl.hidden = true; return; }
    const [title, meta] = this.label(t.L, t.p);
    this.tipEl.innerHTML = `${this.icon(t.p.icon ?? t.L.icon, 20)}<span class="txt"><b>${esc(title)}</b><span>${esc(meta)}</span></span>`;
    this.tipEl.hidden = false;
    const w = this.tipEl.offsetWidth, h = this.tipEl.offsetHeight;
    const x = Math.min(Math.max(t.x - w / 2, 8), window.innerWidth - w - 8);
    const above = t.y - t.r - 6 - h;
    const y = above < 8 ? t.y + t.r + 6 : above;
    this.tipEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private ref(x: number, y: number) {
    const w = this.data.world;
    return !w || w === 'dd' ? gridRef(x, y) : `E ${Math.round(x)} m · S ${Math.round(y)} m`;
  }

  private coords(x: number, y: number, z: number, g: number) {
    const w = this.data.world, gridded = !w || w === 'dd';
    const lines = [...(gridded ? [`<dt>Grid</dt><dd>${gridRef(x, y)}</dd>`] : []), `<dt>Position</dt><dd>E ${Math.round(x)} m · S ${Math.round(y)} m</dd>`];
    lines.push(`<dt>Elevation</dt><dd>${Math.round(z)} m${Math.abs(z - g) > 3 ? ` · ground ${Math.round(g)} m` : ''}</dd>`);
    return lines;
  }

  private open(icon: string, title: string, meta: string, lines: string[], lead = '', tail = '') {
    this.card.innerHTML = `<button class="x" aria-label="Close">×</button><h3>${icon}<span>${esc(title)}</span></h3><div class="meta">${esc(meta)}</div>${lead}<dl>${lines.join('')}</dl>${tail}`;
    this.card.hidden = false;
  }

  hide() { this.card.hidden = true; }

  cursor(x: number, y: number, h: number | null) {
    if (x < 0 || y < 0 || x > MAP_M || y > MAP_M) { this.readout.textContent = ''; return; }
    const w = this.data.world;
    this.readout.textContent = `${!w || w === 'dd' ? `${gridRef(x, y)}   ` : ''}E ${Math.round(x)} · S ${Math.round(y)}${h === null ? '' : `   ${Math.round(h)} m`}`;
  }

  placeLabels(toScreen: (x: number, y: number) => [number, number], on: boolean) {
    const L = this.data.labels ?? [];
    this.mapLabels.forEach((el, i) => {
      el.hidden = !on;
      if (on) { const [sx, sy] = toScreen(L[i].x, L[i].y); el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -50%)`; }
    });
  }

  placeGrid(toScreen: (x: number, y: number) => [number, number], on: boolean) {
    this.labels.forEach((el, i) => {
      const n = Math.round(MAP_M / SECTOR_M), [sx, sy] = toScreen(...sectorCorner(i % n, Math.floor(i / n)));
      el.hidden = !on;
      if (on) el.style.transform = `translate(${Math.round(sx + 6)}px, ${Math.round(sy + 5)}px)`;
    });
  }
}
