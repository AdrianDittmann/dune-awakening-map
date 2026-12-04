import './style.css';
import { Map2D } from './map2d';
import { View3D, type Cam } from './view3d';
import { Flight } from './flight';
import { Terrain, MAP_M, setGeo, HAGGA, DEEP, POLAR, OVERLAND } from './coords';
import { Markers } from './markers';
import { UI, initialLayers, resLabel, measureSbw, keyboard, type UIHooks, type UIState } from './ui';
import { fileTiles, bundleTiles, resetGL, type TileSource } from './gl';
import { json, shared, fromB64, prefetch, LOCAL } from './data';
import type { Layer, MapData, Point } from './types';
import { loadMarks, saveMarks, markLayer, markPoints, worldKey, allMarks, loadInk, saveInk, groups, groupName, noteText, isNote, groupOf, MARKS_KEY, INK_KEY, INK_COLORS, MAX_STROKE, type Mark, type Stroke, type Item } from './marks';
import { Ink } from './ink';
import { binds, pressed, held as keyHeld, norm, type Act } from './keys';
import { seenLog, day } from './ddlog';
import type { Catalog, Quests } from './types';
import { people, withPeople } from './people';

interface NodeFile { scale: number; res: Record<string, { b64_fixed: string; b64_shared: string; b64_chance?: string }> }
type World = 'hagga' | 'dd' | 'om' | 'arrakeen' | 'harko' | 'polar';
const HUBS = new Set<string>(['arrakeen', 'harko']);
interface WorldId { w: World; layout: number; t?: number }
type After = (m: Mounted) => void;
interface Carry { w: string; mode: '2d' | '3d'; grid?: boolean; c2: number[]; cam: Cam; layers: string[]; ui: UIState }
interface View { mode: '2d' | '3d'; c2: number[]; cam: Cam }
interface Mounted { destroy: () => void; selectBy: (layer: string, pred: (p: Point) => boolean) => void; npc: (i: number) => void; place: (pi: number, qi: number, si: number) => void; group: (g: string) => void; note: (i: number) => void; carry: () => Carry }
interface Loaded { id: WorldId; data: MapData; terrain: Terrain; all: Layer[]; src: TileSource }
const ROOFS_KEY = 'dune-map-roofs';
const roofsPref = () => { try { return localStorage.getItem(ROOFS_KEY) === '1'; } catch { return false; } };
const cutOf = (L: Loaded) => (L.data.tiles.cut ? bundleTiles(L.data.tiles.cut) : null);
interface Seed { z: number; x: number; y: number; img: ImageBitmap }

const KEY = 'hagga-world';
let catalogP: Promise<Catalog> | null = null;
const catalog = () => (catalogP ??= json<Catalog>('./data/catalog.json').catch((e) => { catalogP = null; throw e; }));
let questsP: Promise<Quests> | null = null;
const quests = () => (questsP ??= json<Quests>('./data/quests.json').catch((e) => { questsP = null; throw e; }));
let LIVE = { layout: 4, since: Date.parse('2026-11-24T00:00:00Z') };
const SEEN: [number, string, string][] = [[3, '2026-11-21T00:00:00Z', 'on'], [4, '2026-11-24T00:00:00Z', 'from']];
const TOP_PHONE = 58;
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i] || Math.abs(v - b[i]) < 1e-9 || (Number.isNaN(v) && Number.isNaN(b[i])));
const LIVE_URL = 'https://raw.githubusercontent.com/AdrianDittmann/dune-awakening-map/main/live.json';
const WEEK = 7 * 864e5;
const MIN_CHANCE = 0.01;
const KEEP_WORLDS = 4;
const PRELOAD_MS = 700;
const SHEET = 0.44;
const VIEWS_KEY = 'dune-map-views';
const MOVE: Act[] = ['fwd', 'back', 'left', 'right', 'fast', 'rotl', 'rotr', 'zin', 'zout'];

const views: Record<string, View> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? '{}') as Record<string, View>, out: Record<string, View> = {};
    for (const [k, x] of Object.entries(v ?? {})) {
      const ok = x && (x.mode === '2d' || x.mode === '3d') && Array.isArray(x.c2) && x.c2.length === 3 && x.c2.every(Number.isFinite) && Array.isArray(x.cam) && x.cam.length === 7;
      if (ok) out[k] = { mode: x.mode, c2: x.c2, cam: x.cam.map((n) => (n === null ? NaN : n)) as Cam };
    }
    return out;
  } catch { return {}; }
})();

function keepView(w: string, v: View) {
  views[w] = { mode: v.mode, c2: v.c2, cam: v.cam };
  try { localStorage.setItem(VIEWS_KEY, JSON.stringify(views)); } catch { /* storage blocked */ }
}

function saved(): WorldId {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as WorldId | null;
    if (v && (v.w === 'hagga' || v.w === 'dd' || v.w === 'om' || v.w === 'polar' || HUBS.has(v.w))) return { w: v.w, layout: Number.isInteger(v.layout) && (v.t ?? 0) >= LIVE.since ? v.layout : LIVE.layout, t: v.t };
  } catch { /* storage blocked */ }
  return { w: 'hagga', layout: LIVE.layout };
}

function remember(id: WorldId) { try { localStorage.setItem(KEY, JSON.stringify(id)); } catch { /* storage blocked */ } }

const u16 = (b64: string) => { const b = fromB64(b64); return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2); };
const n2 = (layout: number) => String(layout).padStart(2, '0');

function resourceLayers(data: MapData, nodes: Map<string, [Point[], Point[]]>): Layer[] {
  for (const r of data.resources) r.nodes ??= [0, 0];
  const zones: Layer[] = data.resources.map((r) => ({ id: `res:${r.id}`, name: resLabel(r), group: 'Resources', rule: null, icon: r.icon, size: 22, points: r.spots, hidden: true }));
  const spots: Layer[] = data.resources.filter((r) => nodes.has(r.id)).flatMap((r) => {
    const [fixed, shared] = nodes.get(r.id)!;
    r.nodes = [fixed.length, shared.length];
    return [
      { id: `nodes:${r.id}:s`, name: resLabel(r), group: 'Resources', rule: null, icon: r.icon, size: 9, points: shared },
      { id: `nodes:${r.id}:f`, name: resLabel(r), group: 'Resources', rule: null, icon: r.icon, size: 14, points: fixed },
    ];
  });
  return [...zones, ...spots];
}

function fileNodes(nf: NodeFile, terrain: Terrain): Map<string, [Point[], Point[]]> {
  const nodes = new Map<string, [Point[], Point[]]>();
  for (const [rid, v] of Object.entries(nf.res)) {
    const pts = (b64: string, chance?: Uint8Array): Point[] => {
      const u = u16(b64), out: Point[] = [];
      for (let i = 0, k = 0; i < u.length; i += 2, k++) {
        const x = u[i] / nf.scale, y = u[i + 1] / nf.scale, h = terrain.at(x, y);
        out.push(chance ? { x, y, z: h, g: h, c: chance[k] / 255 } : { x, y, z: h, g: h });
      }
      return out;
    };
    nodes.set(rid, [pts(v.b64_fixed), pts(v.b64_shared, v.b64_chance ? fromB64(v.b64_chance) : undefined)]);
  }
  return nodes;
}

async function loadFlatFile(id: WorldId, base: string, tiles: (d: MapData) => TileSource): Promise<Loaded> {
  const data = await json<MapData>(`./${base}map.json`);
  const [terrain, nf] = await Promise.all([
    Terrain.load(`./${data.terrain.file}`, data.terrain.shape[0], data.terrain.step_m),
    json<NodeFile>(`./${base}nodes.json`),
  ]);
  const nodes = fileNodes(nf, terrain);
  for (const L of data.layers) for (const p of L.points) { p.g ??= terrain.at(p.x, p.y); if (L.ground) p.z = p.g; }
  for (const r of data.resources) for (const p of r.spots) { p.g ??= terrain.at(p.x, p.y); p.z = p.g; }
  return { id, data, terrain, all: [...data.layers, ...resourceLayers(data, nodes)], src: tiles(data) };
}

const loadHagga = (id: WorldId) => loadFlatFile(id, 'data/', (d) => fileTiles(d.tiles.ext));
const loadPolar = (id: WorldId) => loadFlatFile(id, 'data/polar/', (d) => bundleTiles(d.tiles.bundle!));

async function loadDeep(id: WorldId): Promise<Loaded> {
  const [data, index] = await Promise.all([
    json<MapData>(`./data/dd/layout_${n2(id.layout)}.json`),
    shared<Record<string, Record<string, string[]>>>('./data/dd/index.json'),
  ]);
  data.index = index;
  const seen = seenLog(), now = Date.now();
  if (seen && seen.t > LIVE.since && now < seen.t + WEEK) { data.live = seen.layout; data.liveNote = `In your game log, ${day(seen.t)}`; }
  else if (now < LIVE.since + WEEK) { data.live = LIVE.layout; data.liveNote = `Seen live on Corrin, week of ${day(LIVE.since)}`; }
  else {
    const log = !!seen && seen.t > LIVE.since, s = log ? seen! : { layout: LIVE.layout, t: LIVE.since };
    data.last = s.layout;
    data.liveNote = `Last seen ${log ? 'in your game log' : 'on Corrin'}, ${log ? '' : 'week of '}${day(s.t)}; this week's layout is not known yet`;
  }
  const list: [number, number, string][] = SEEN.map(([l, d, how]) => [l, Date.parse(d), how]);
  if (LIVE.since > list[list.length - 1][1]) list.push([LIVE.layout, LIVE.since, 'from']);
  if (seen && seen.t > list[list.length - 1][1]) list.push([seen.layout, seen.t, 'log']);
  data.seen = list;
  const t = data.terrain;
  const terrain = await Terrain.compose(`./${t.file}`, t.grid!, t.off!, t.tiles!, t.land ? './data/dd/land.json' : undefined, t.land, t.origin, t.shape[0], t.fix);
  const nd = data.nodes!, groups: Record<string, Uint16Array> = { Minerals: u16(nd.Minerals), Scrap: u16(nd.Scrap) };
  const nodes = new Map<string, [Point[], Point[]]>();
  for (const r of data.resources) {
    const fixed: Point[] = [], shared: Point[] = [];
    const f = nd.fixed[r.id];
    if (f) { const u = u16(f); for (let i = 0; i < u.length; i += 3) fixed.push({ x: u[i] / nd.scale, y: u[i + 1] / nd.scale, z: u[i + 2] - 1000, g: terrain.at(u[i] / nd.scale, u[i + 1] / nd.scale) }); }
    const c = nd.chance[r.id], g = r.group ? groups[r.group] : undefined;
    if (c && g) {
      const ch = fromB64(c);
      for (let k = 0, i = 0; k < ch.length; k++, i += 3) {
        if (ch[k] / 255 < MIN_CHANCE) continue;
        const x = g[i] / nd.scale, y = g[i + 1] / nd.scale;
        shared.push({ x, y, z: g[i + 2] - 1000, g: terrain.at(x, y), c: ch[k] / 255 });
      }
    }
    if (fixed.length || shared.length) nodes.set(r.id, [fixed, shared]);
  }
  for (const L of data.layers) for (const p of L.points) { p.g ??= terrain.at(p.x, p.y); if (L.ground) p.z = p.g; }
  for (const r of data.resources) for (const p of r.spots) { p.g ??= terrain.at(p.x, p.y); p.z = p.g; }
  return { id, data, terrain, all: [...data.layers, ...resourceLayers(data, nodes)], src: bundleTiles(data.tiles.bundle!) };
}

async function loadHub(id: WorldId): Promise<Loaded> {
  const data = await json<MapData>(`./data/hub/${id.w}/map.json`);
  const t = data.terrain;
  const terrain = t.file ? await Terrain.load(`./${t.file}`, t.shape[0], t.step_m) : new Terrain(new Float32Array(4), 2, data.size_m);
  return { id, data, terrain, all: [...data.layers], src: bundleTiles(data.tiles.bundle!) };
}

async function loadOverland(id: WorldId): Promise<Loaded> {
  const data = await json<MapData>('./data/om/map.json');
  return { id, data, terrain: new Terrain(new Float32Array(4), 2, data.size_m), all: [...data.layers], src: bundleTiles(data.tiles.bundle!) };
}

const keyOf = (id: WorldId) => (id.w === 'dd' ? `dd:${id.layout}` : id.w);
const worlds = new Map<string, Promise<Loaded>>();

function world(id: WorldId): Promise<Loaded> {
  const k = keyOf(id);
  let p = worlds.get(k);
  if (p) worlds.delete(k);
  else {
    const load = id.w === 'dd' ? loadDeep(id) : id.w === 'om' ? loadOverland(id) : id.w === 'polar' ? loadPolar(id) : HUBS.has(id.w) ? loadHub(id) : loadHagga(id);
    p = load.then((L) => people(catalog).then((P) => {
      const extra = L.all.filter((l) => !L.data.layers.includes(l));
      withPeople(L.data.layers, P, id.w, HUBS.has(id.w) ? () => NaN : (x, y) => L.terrain.at(x, y), HUBS.has(id.w) ? L.data.name : undefined);
      return { ...L, all: [...L.data.layers, ...extra] };
    }, () => L));
    p.catch(() => worlds.delete(k));
  }
  worlds.set(k, p);
  while (worlds.size > KEEP_WORLDS) worlds.delete(worlds.keys().next().value!);
  return p;
}

function firstView(id: WorldId): string[] {
  if (id.w === 'dd') return [`./data/dd/layout_${n2(id.layout)}.json`, './data/dd/index.json', './data/dd/terrain.json', './data/dd/land.json', ...bundleTiles(`data/dd/tiles_${n2(id.layout)}`).files(3)];
  if (id.w === 'om') return ['./data/om/map.json', ...bundleTiles('data/om/tiles_00').files(3)];
  if (id.w === 'polar') return ['./data/polar/map.json', './data/polar/terrain_4m.json', './data/polar/nodes.json', ...bundleTiles('data/polar/tiles_00').files(3)];
  if (HUBS.has(id.w)) return [`./data/hub/${id.w}/map.json`, `./data/hub/${id.w}/surface_2m.json`, ...bundleTiles(`data/hub/${id.w}/${roofsPref() ? 'tiles_00' : 'tiles_01'}`).files(3)];
  return ['./data/map.json', './data/terrain_8m.json', './data/nodes.json', ...fileTiles('webp').files(3)];
}

async function preload(L: Loaded): Promise<Seed[]> {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), { tile, levels } = L.data.tiles;
  const top = Math.min(levels - 1, Math.max(0, Math.ceil(Math.log2((Math.min(window.innerWidth, window.innerHeight) * 0.94 * dpr) / tile))));
  const seeds: Seed[] = [];
  let late = false;
  const jobs: Promise<void>[] = [];
  for (let z = 0; z <= top; z++) for (let y = 0; y < 2 ** z; y++) for (let x = 0; x < 2 ** z; x++) {
    jobs.push(((!roofsPref() && cutOf(L)) || L.src).tile(z, x, y).then((img) => { if (late) img.close(); else seeds.push({ z, x, y, img }); }, () => undefined));
  }
  await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, PRELOAD_MS))]);
  late = true;
  return seeds;
}

const INK_COLOR = 'dune-map-ink-color';
const HIDDEN = new Map<string, Set<string>>();

function inkPref(): number {
  try { const c = Number(localStorage.getItem(INK_COLOR) ?? 0); return Number.isInteger(c) && c >= 0 && c < INK_COLORS ? c : 0; } catch { return 0; }
}

function mount(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, L: Loaded, seeds: Seed[], switchTo: (id: WorldId, after?: After) => void, carry?: Carry): Mounted {
  const { data, terrain, src } = L;
  const markIcon = data.icons.mark ?? data.icons.pin;
  const wk = worldKey(data), mine = markLayer(markIcon), all = [...L.all, mine];
  for (const Lr of all) Lr.off = undefined;
  const marks = loadMarks(wk), items = loadInk(wk), hid = HIDDEN.get(wk) ?? new Set<string>();
  HIDDEN.set(wk, hid);
  const drawn = () => items.filter((it): it is Stroke => !isNote(it) && !hid.has(groupOf(it)));
  const lifted = new Map<string, number>(), recheck = new Set<string>();
  let liftAt = 0;
  const marked = () => markPoints(marks, (x, y) => terrain.at(x, y), (x, y) => { const t = lifted.get(`${x},${y}`); return t === undefined || t === -Infinity ? undefined : t; });
  mine.points = marked();
  const flat = data.world === 'om' || HUBS.has(data.world ?? '');
  setGeo(data.world === 'dd' ? DEEP : data.world === 'polar' ? POLAR : flat ? { ...OVERLAND, size: data.size_m } : HAGGA);
  const ac = new AbortController(), sig = { signal: ac.signal };
  const ui0 = document.getElementById('ui')!;
  let dirty = true, alive = true;
  const redraw = () => { dirty = true; };
  const markers = new Markers(gl, data.icons, all, redraw);
  const map = new Map2D(gl, data, all, markers, src, redraw, cutOf(L));
  map.roofs = HUBS.has(data.world ?? '') && roofsPref();
  const v3 = new View3D(gl, data, terrain, all, markers, src, redraw);
  v3.roofs = map.roofs;
  v3.overlays = map.overlays;
  v3.haz = map.haz;
  v3.overlayTex = (name) => map.overlay(name);
  v3.patchTex = (ids, whole) => map.patches3d(ids, whole);
  for (const s of seeds) { map.seed(s.z, s.x, s.y, s.img); s.img.close(); }
  const height = (x: number, y: number) => terrain.at(Math.min(Math.max(x, 0), MAP_M), Math.min(Math.max(y, 0), MAP_M));
  const ink = new Ink(gl);
  ink.set(drawn(), height);
  map.ink = (view) => ink.draw2d(view, map.w, map.h, map.dpr);
  v3.ink = (vp, eye) => ink.draw3d(vp, eye, v3.w, v3.h, v3.dpr);
  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__map = { map, v3, gl, data };
  let mode: '2d' | '3d' = '2d';
  let drapeLoaded = false;
  const visible = initialLayers(data.world);
  visible.add('mine');
  visible.add('ink');
  let inkOn = false, inkTool: 'pen' | 'erase' | 'text' = 'pen', inkColor = inkPref(), inkOk = true;
  let stroke: { p: number[]; s: number[] } | null = null, erased: { was: Item[]; n: number } | null = null, textDown: { ed: boolean } | null = null;
  const undo: Item[][] = [];
  const snap = (was: Item[] = [...items]) => { undo.push(was); if (undo.length > 200) undo.shift(); };
  let here: { x: number; y: number; z?: number } | null = null, pinUp = false, pinOwn = false;
  let kept: { cam: Cam; c2: number[] } | null = null, came: { cam: Cam; c2: number[] } | null = null;
  if (flat) map.grid = false;
  v3.grid = map.grid;
  const arrival = (ppm: number, top: number) => {
    const lo = Math.max(0.45, (Math.min(map.w - map.inset, map.h - map.insetBottom - top) / MAP_M) * 2.8);
    return Math.min(Math.max(ppm, lo), Math.max(2, lo));
  };
  const insets = () => {
    const w = window.innerWidth, h = window.innerHeight, panel = document.querySelector<HTMLElement>('.panel'), box = panel?.getBoundingClientRect();
    map.inset = v3.inset = w > 720 && box ? Math.round(box.right) + 12 : 0;
    map.insetBottom = v3.insetBottom = w > 720 || !box || !panel ? 0 : Math.round(h - box.bottom - keyboard() + Math.min(panel.scrollHeight, h * SHEET)) + 8;
    map.insetTop = w > 720 ? 0 : TOP_PHONE;
    document.documentElement.style.setProperty('--ox', `${map.inset / 2}px`);
    document.documentElement.style.setProperty('--oy', `${map.insetBottom / 2}px`);
  };
  const topInset = () => {
    const c = document.querySelector<HTMLElement>('.card');
    return window.innerWidth <= 720 && c && !c.hidden && c.getClientRects().length ? Math.round(c.getBoundingClientRect().bottom) + 8 : 0;
  };
  const rightInset = () => {
    const c = document.querySelector<HTMLElement>('.card');
    return window.innerWidth > 720 && c && !c.hidden && c.getClientRects().length ? Math.max(0, window.innerWidth - Math.round(c.getBoundingClientRect().left) + 12) : 0;
  };
  let aim: number[] | null = null;
  const goTo = (x: number, y: number, z: number | undefined, px: number, want?: (top: number) => number, right = 0) => {
    ui.tip(null);
    ui.cursor(-1, -1, null);
    insets();
    const top = topInset(), ppm = want ? want(top) : arrival(mode === '2d' ? map.ppm : v3.ppm, top);
    const at = [x, y, z ?? terrain.at(x, y)];
    aim = at;
    const done = () => { if (px) ui.flash(x, y, at[2], px * (mode === '2d' ? map.iconScale() : v3.iconScale())); redraw(); };
    if (mode === '2d') map.flyTo(x, y, ppm, done, top, right);
    else v3.flyTo(x, y, z, ppm, done, top, right);
    redraw();
  };
  const fitTo = (b: number[]) => (top: number) => Math.min((map.w - map.inset) / (b[2] - b[0]), (map.h - map.insetBottom - top) / (b[3] - b[1])) * 0.9;
  const fitAll = (ps: { x: number; y: number; z?: number }[]) => {
    if (!ps.length) return;
    if (ps.length === 1) { goTo(ps[0].x, ps[0].y, ps[0].z, 0); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of ps) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const m = Math.max(80, (x1 - x0) * 0.05, (y1 - y0) * 0.05), b = [x0 - m, y0 - m, x1 + m, y1 + m], right = rightInset();
    goTo((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, undefined, 0, (top) => Math.min((map.w - map.inset - right) / (b[2] - b[0]), (map.h - map.insetBottom - top) / (b[3] - b[1])) * 0.9, right);
  };
  map.layers = visible;
  v3.layers = visible;

  const select = (layer: string, index: number, fly: boolean) => {
    const Lr = all.find((l) => l.id === layer)!;
    const p = Lr.points[index];
    map.selected = { layer, index };
    map.pin = null;
    v3.pin = null;
    v3.selected = { layer, index };
    if (!visible.has(layer) || Lr.off?.has(index)) ui.showPoint(layer, index);
    ui.show(Lr, p);
    if (fly) goTo(p.x, p.y, p.z, Math.max(30, Lr.size * 1.45));
    redraw();
  };
  const top = (x: number, y: number) => { const t = v3.topAt(x, y); return t === null || Number.isNaN(t) ? undefined : t; };
  const settle = (x: number, y: number, z: number | undefined, tol = 0.25) => z === undefined || !Number.isFinite(z) || Math.abs(z - (top(x, y) ?? terrain.at(x, y))) < tol ? undefined : z;
  const hitAt = (sx: number, sy: number) => {
    const s = v3.surfaceAt(sx, sy);
    if (s) return s[3] < 0 ? [s[0], s[1], terrain.at(s[0], s[1]), 0.25] : [s[0], s[1], s[2], Math.max(0.25, s[3] * 0.005)];
    const g = v3.groundAt(sx, sy);
    return g ? [g[0], g[1], g[2], 0.25] : null;
  };
  const pin = (x: number, y: number, fly: boolean, z?: number, box?: number[], own = true) => {
    const g = terrain.at(x, y), t = z === undefined ? v3.topAt(x, y) : null, at = z ?? (t !== null && !Number.isNaN(t) ? t : g);
    here = { x, y, z };
    pinUp = z === undefined && t === null;
    pinOwn = own;
    map.selected = null;
    v3.selected = null;
    map.pin = { x, y };
    v3.pin = { x, y, z: at };
    ui.showPin(x, y, at, g, z === undefined);
    if (fly && box) {
      const hw = Math.max(x - box[0], box[2] - x), hh = Math.max(y - box[1], box[3] - y);
      goTo(x, y, at, 30, fitTo([x - hw, y - hh, x + hw, y + hh]));
    } else if (fly) goTo(x, y, at, 30);
    redraw();
  };
  const refreshMarks = () => {
    saveMarks(wk, marks);
    liftAt = 0;
    mine.points = marked();
    markers.set(mine);
    ui.setMine(mine);
    redraw();
  };
  const clear = () => { map.selected = null; map.pin = null; v3.selected = null; v3.pin = null; ui.hide(); redraw(); };
  const can3d = !(data.world === 'om' || (HUBS.has(data.world ?? '') && !data.geo));

  const hooks: UIHooks = {
    toggleLayer: (id, on) => {
      on ? visible.add(id) : visible.delete(id);
      if (!on && (v3.selected?.layer === id || (id === 'mine' && v3.pin && pinOwn))) clear();
      if (id === 'ink') { if (!on && inkOn) setInk(false); hid.clear(); inkSync(); }
      redraw();
    },
    toggleOverlay: (name, on, alpha) => {
      if (name === 'haz:q') map.haz.q = on;
      else if (name === 'haz:d') map.haz.d = on;
      else if (on) map.overlays.set(name, alpha);
      else map.overlays.delete(name);
      redraw();
    },
    toggleGrid: (on) => { map.grid = v3.grid = on; redraw(); },
    roofs: roofsPref(),
    toggleRoofs: (on) => {
      map.roofs = v3.roofs = on;
      try { localStorage.setItem(ROOFS_KEY, on ? '1' : '0'); } catch { /* storage blocked */ }
      redraw();
    },
    select, clear,
    pin: (x, y, fly, z, box) => pin(x, y, fly, settle(x, y, z), box),
    fit: (id) => {
      const Lr = all.find((l) => l.id === id), ps = Lr ? Lr.points.filter((_, i) => !Lr.off?.has(i)) : [];
      if (!Lr || !ps.length) return;
      if (ps.length === 1) select(id, Lr.points.indexOf(ps[0]), true);
      else fitAll(ps);
    },
    frame: (ps) => fitAll(ps),
    unmark: () => { map.selected = null; v3.selected = null; map.pin = null; v3.pin = null; redraw(); },
    saveMark: (name, i, at) => {
      const put = (m: Mark, p: { x: number; y: number; z?: number }) => {
        m.x = Math.round(p.x * 10) / 10; m.y = Math.round(p.y * 10) / 10;
        const z = settle(m.x, m.y, p.z);
        if (z === undefined) delete m.z; else m.z = Math.round(z * 10) / 10;
        liftOne(m);
      };
      if (i >= 0 && marks[i]) { marks[i].name = name; if (at) put(marks[i], at); }
      else if (here) { const m: Mark = { name, x: 0, y: 0 }; put(m, at ?? here); marks.push(m); i = marks.length - 1; }
      else return;
      refreshMarks();
      select('mine', i, false);
    },
    deleteMark: (i) => {
      if (!marks[i]) return;
      const s = v3.selected?.layer === 'mine' ? v3.selected.index : -1;
      marks.splice(i, 1);
      if (mine.off) {
        const o = new Set<number>();
        for (const k of mine.off) if (k !== i) o.add(k > i ? k - 1 : k);
        mine.off = o.size ? o : undefined;
      }
      refreshMarks();
      if (s === i) clear();
      else if (s > i) select('mine', s - 1, false);
      if (mine.off && mine.off.size >= marks.length) ui.setLayer('mine', false);
    },
    mark: (w, i) => {
      const m = allMarks()[w]?.[i];
      if (!m) return;
      const same = (p: Point) => p.name === m.name && Math.abs(p.x - m.x) < 0.05 && Math.abs(p.y - m.y) < 0.05;
      if (w === wk) { const k = mine.points.findIndex(same); if (k >= 0) select('mine', k, true); return; }
      switchTo({ w: w as World, layout: L.id.layout, t: L.id.t }, (mm) => mm.selectBy('mine', same));
    },
    ink: (on) => setInk(on),
    inkTool: (t) => { ui.endNote(true); inkTool = t; toolClass(); ui.inking(inkOn, inkTool, inkColor); },
    inkColor: (c) => {
      inkColor = c;
      if (inkTool === 'erase') inkTool = 'pen';
      try { localStorage.setItem(INK_COLOR, String(c)); } catch { /* storage blocked */ }
      ui.noteColor(c);
      toolClass();
      ui.inking(inkOn, inkTool, inkColor);
    },
    inkUndo: () => inkUndo(),
    inkClear: () => { ui.endNote(true); hooks.deleteGroup(''); },
    inkSave: () => { ui.endNote(true); showGroup('', false, true); },
    group: (w, g) => { if (w === wk) showGroup(g, true); else switchTo({ w: w as World, layout: L.id.layout, t: L.id.t }, (mm) => mm.group(g)); },
    note: (w, i) => { if (w === wk) showNote(i); else switchTo({ w: w as World, layout: L.id.layout, t: L.id.t }, (mm) => mm.note(i)); },
    groupOn: (g, on) => {
      const all = [...groups(items).keys()];
      if (on) {
        if (!visible.has('ink')) { ui.setLayer('ink', true); for (const k of all) if (k !== g) hid.add(k); }
        hid.delete(g);
      } else {
        hid.add(g);
        if (all.every((k) => hid.has(k))) { ui.setLayer('ink', false); return; }
      }
      inkSync();
    },
    saveGroup: (from, to) => {
      const n = groupName(to), G = groups(items);
      if (!n || !G.has(from)) return;
      const ex = [...G.keys()].find((k) => k && k !== from && k.toLowerCase() === n.toLowerCase()) ?? n;
      if (ex !== from) {
        snap();
        items.forEach((it, k) => { if (groupOf(it) === from) items[k] = { ...it, g: ex }; });
        hid.delete(from);
        hid.delete(ex);
        inkSaved();
      }
      showGroup(ex, false);
    },
    deleteGroup: (g) => {
      if (!items.some((it) => groupOf(it) === g)) return;
      ui.endNote(false);
      snap();
      for (let k = items.length - 1; k >= 0; k--) if (groupOf(items[k]) === g) items.splice(k, 1);
      hid.delete(g);
      inkSaved();
    },
    noteSave: (i, raw, p, c) => {
      const t = noteText(raw), old = i >= 0 ? items[i] : undefined;
      if (old && isNote(old)) {
        if (t !== old.t || c !== old.c) { snap(); if (t) items[i] = { ...old, t, c }; else items.splice(i, 1); inkSaved(); return; }
      } else if (i < 0 && t) { snap(); hid.delete(''); items.push({ c, t, p }); inkSaved(); return; }
      inkSync();
    },
    npc: (i) => {
      people(catalog).then((P) => {
        const e = P[i];
        if (!e || !alive) return;
        if ((data.world ?? 'hagga') !== e.w) { switchTo({ w: e.w as World, layout: L.id.layout, t: L.id.t }, (m) => m.npc(i)); return; }
        for (const Lr of all) {
          const k = Lr.points.findIndex((p) => p.who?.includes(i));
          if (k >= 0) { select(Lr.id, k, true); return; }
        }
        map.selected = null; v3.selected = null;
        map.pin = { x: e.x, y: e.y }; v3.pin = { x: e.x, y: e.y, z: e.z }; pinOwn = false;
        ui.showPerson(i);
        goTo(e.x, e.y, e.z, 30);
      }, () => {});
    },
    points: (id) => {
      const Lr = all.find((l) => l.id === id), s = v3.selected;
      if (!Lr) return;
      markers.set(Lr);
      if (s?.layer === id && Lr.off?.has(s.index)) clear();
      redraw();
    },
    quests,
    place: (pi, qi, si) => {
      quests().then((Q) => {
        const r = Q.p[pi];
        if (!r || !alive) return;
        const [w, x, y, z, , , lay] = r;
        const here = (data.world ?? 'hagga') === w && (w !== 'dd' || lay === null || lay === L.id.layout);
        if (!here) {
          if (w === 'om' || w === 'dd' || w === 'polar' || w === 'hagga' || HUBS.has(w)) switchTo(w === 'dd' && lay !== null ? { w: 'dd', layout: lay, t: Date.now() } : { w: w as World, layout: L.id.layout, t: L.id.t }, (m) => m.place(pi, qi, si));
          return;
        }
        pin(x, y, false, z ?? undefined, undefined, false);
        void ui.quests().then(() => { if (alive) ui.showQuest(qi, si, pi); }, () => {}).then(() => { if (alive) goTo(x, y, z ?? undefined, 30); });
      }, () => {});
    },
    mode: (m) => {
      if (m === mode) return;
      if (stroke) { stroke = null; ink.live(null, height); }
      textDown = null;
      mode = m;
      map.stop(); v3.stop();
      ui.tip(null);
      ui.cursor(-1, -1, null);
      if (m === '3d') {
        if (!drapeLoaded) { v3.loadDrape(); drapeLoaded = true; }
        const c2 = [map.cx, map.cy, map.ppm];
        if (kept && same(kept.c2, c2)) v3.setCam(kept.cam);
        else { const [x, y] = map.center(); v3.topDown(x, y, map.ppm); }
        came = { cam: v3.cam(), c2 };
      } else {
        if (came && same(came.cam, v3.cam())) map.setView(came.c2);
        else { const [x, y, ppm] = v3.centre(); map.setCenter(x, y, ppm); }
        kept = { cam: v3.cam(), c2: [map.cx, map.cy, map.ppm] };
      }
      ui.unflash();
      redraw();
    },
    fly: () => {},
    reset: () => {
      if (flight.on) flight.exit();
      map.stop(); v3.stop();
      ui.tip(null);
      ui.unflash();
      kept = null; came = null;
      if (mode === '2d') map.home(); else v3.home(undefined, map.insetTop);
      redraw();
    },
    redraw: () => redraw(),
    marksChanged: () => {
      const ni = loadInk(wk), nm = loadMarks(wk);
      if (JSON.stringify(ni) !== JSON.stringify(items)) {
        erased = null;
        ui.endNote(false);
        items.splice(0, items.length, ...ni);
        undo.length = 0;
        inkOk = true;
        inkSync();
      }
      if (JSON.stringify(nm) !== JSON.stringify(marks)) {
        const s = v3.selected?.layer === 'mine' ? marks[v3.selected.index] : undefined;
        marks.splice(0, marks.length, ...nm);
        mine.off = undefined;
        liftAt = 0;
        mine.points = marked();
        markers.set(mine);
        ui.setMine(mine);
        if (s) {
          const k = marks.findIndex((m) => m.name === s.name && Math.abs(m.x - s.x) < 0.05 && Math.abs(m.y - s.y) < 0.05);
          if (k >= 0) select('mine', k, false); else clear();
        }
      }
      redraw();
    },
    world: (w, layout) => switchTo(layout === undefined ? { w, layout: L.id.layout, t: L.id.t } : { w, layout, t: Date.now() }),
    goto: (w, layer, sub, region) => switchTo({ w, layout: L.id.layout }, (m) => m.selectBy(layer, (p) => p.sub === sub && (!region || p.to === region || p.from === region))),
  };
  const ui = new UI(ui0, data, hooks);
  const flight = new Flight(v3, terrain, canvas, (on) => {
    ui.flying(on);
    if (!on) ui.cursor(-1, -1, null);
    redraw();
  }, (s) => ui.speed(s));
  if (import.meta.env.DEV) Object.assign((window as unknown as { __map: object }).__map, { flight });
  const canFly = !(data.world === 'om' || (HUBS.has(data.world ?? '') && !data.geo)) && !matchMedia('(pointer: coarse)').matches;
  hooks.fly = () => {
    if (flight.on) { flight.exit(); return; }
    if (!canFly) return;
    setInk(false);
    if (mode === '2d') { ui.setMode('3d'); hooks.mode('3d'); }
    flight.enter();
  };
  const inkSync = () => {
    const G = groups(items);
    for (const k of [...hid]) if (!G.has(k)) hid.delete(k);
    if (!inkOn && visible.has('ink') && G.size && [...G.keys()].every((k) => hid.has(k))) { ui.setLayer('ink', false); return; }
    ink.set(drawn(), height);
    ui.setDrawings(items, hid, inkOk, undo.length > 0);
    redraw();
  };
  const inkSaved = () => { inkOk = saveInk(wk, items); inkSync(); };
  const toolClass = () => canvas.classList.toggle('text', inkOn && inkTool === 'text');
  const reveal = (g: string) => {
    if (!visible.has('ink')) {
      ui.setLayer('ink', true);
      const G = groups(items);
      if (G.has(g)) for (const k of G.keys()) if (k !== g) hid.add(k);
      inkSync();
    } else if (hid.delete(g)) inkSync();
  };
  const groupPts = (g: string) => {
    const ps: { x: number; y: number; z: number }[] = [];
    for (const it of items) if (groupOf(it) === g) for (let k = 0; k < it.p.length; k += 3) ps.push({ x: it.p[k], y: it.p[k + 1], z: it.p[k + 2] });
    return ps;
  };
  const showGroup = (g: string, fly: boolean, focus = false) => {
    const ps = groupPts(g);
    if (!ps.length) return;
    reveal(g);
    map.selected = null; v3.selected = null; map.pin = null; v3.pin = null;
    ui.showGroup(g, focus);
    if (fly) fitAll(ps);
    redraw();
  };
  const showNote = (i: number) => {
    const it = items[i];
    if (!it || !isNote(it)) return;
    if (it.g) showGroup(it.g, false); else { reveal(''); clear(); }
    goTo(it.p[0], it.p[1], it.p[2], 24);
  };
  const setInk = (on: boolean) => {
    if (on === inkOn) return;
    if (on && flight.on) flight.exit();
    inkOn = on;
    if (stroke) { stroke = null; ink.live(null, height); }
    eraseEnd();
    ui.endNote(true);
    textDown = null;
    canvas.classList.toggle('ink', on);
    toolClass();
    ui.inking(on, inkTool, inkColor);
    if (!on) inkSync();
    else if (!visible.has('ink')) ui.setLayer('ink', true);
    else if (hid.delete('')) inkSync();
    redraw();
  };
  ui.setMine(mine);
  inkSync();
  people(catalog).then((P) => { if (alive) ui.setPeople(P); }, () => {});
  catalog().then((c) => { if (alive) ui.setCatalog(c); }, () => {});

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight, cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    measureSbw();
    insets();
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    map.resize(w, h, dpr); v3.resize(w, h, dpr);
    ui.placeBar();
    redraw();
  };
  window.addEventListener('resize', resize, sig);
  window.visualViewport?.addEventListener('resize', resize, sig);
  const ro = new ResizeObserver(resize);
  ro.observe(document.documentElement);
  resize();
  const home = !!carry && carry.w === wk;
  if (carry) ui.apply(home ? new Set(carry.layers) : null, home ? carry.ui : { grid: flat ? undefined : carry.grid });
  const back = home ? carry! : views[wk];
  if (back) {
    if (back.mode === '3d' && can3d && back.cam.every((n, i) => i === 2 || Number.isFinite(n))) {
      v3.setCam(back.cam);
      const [x, y, ppm] = v3.centre();
      map.setCenter(x, y, ppm);
      kept = { cam: back.cam, c2: [map.cx, map.cy, map.ppm] };
    } else map.setView(back.c2);
  }
  if (carry?.mode === '3d' && can3d) { ui.setMode('3d'); hooks.mode('3d'); }
  if (data.cut3d?.file) v3.warm(MAP_M / 2, MAP_M / 2, map.ppm);

  const pointers = new Map<number, { x: number; y: number }>();
  let moved = 0, pinch = 0, button = 0;
  const pinCross = () => {
    const h = hitAt((v3.w + v3.inset) / 2, (v3.h - v3.insetBottom) / 2);
    if (h) pin(h[0], h[1], false, settle(h[0], h[1], h[2], h[3]));
  };
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const inkPoint = (sx: number, sy: number): number[] | null => {
    if (mode === '3d') { const s = v3.surfaceAt(sx, sy); return s && [s[0], s[1], s[3] < 0 ? height(s[0], s[1]) : s[2]]; }
    const [x, y] = map.toWorld(sx, sy);
    return x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M ? [x, y, top(x, y) ?? height(x, y)] : null;
  };
  const inkAdd = (sx: number, sy: number) => {
    if (!stroke) return;
    const s = stroke.s, n = s.length;
    if ((n && Math.hypot(sx - s[n - 2], sy - s[n - 1]) < 3) || n >= MAX_STROKE * 8) return;
    const q = inkPoint(sx, sy);
    if (!q) return;
    stroke.p.push(r1(q[0]), r1(q[1]), r1(q[2]));
    s.push(sx, sy);
    ink.live(stroke.p.length >= 6 ? { c: inkColor, p: stroke.p } : null, height);
    redraw();
  };
  const simplify = (p: number[], s: number[]): number[] => {
    const n = p.length / 3, keep = new Uint8Array(n);
    let mpp = Infinity;
    for (let i = 1; i < n; i++) {
      const w = Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2], p[i * 3 + 2] - p[i * 3 - 1]), q = Math.hypot(s[i * 2] - s[i * 2 - 2], s[i * 2 + 1] - s[i * 2 - 1]);
      if (q > 0.5 && w > 0) mpp = Math.min(mpp, w / q);
    }
    const tol = Number.isFinite(mpp) ? mpp * 0.8 : 0.05, stack: number[][] = [[0, n - 1]];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop()!, A = [p[a * 3], p[a * 3 + 1], p[a * 3 + 2]], d = [p[b * 3] - A[0], p[b * 3 + 1] - A[1], p[b * 3 + 2] - A[2]], L = Math.hypot(d[0], d[1], d[2]);
      let far = -1, fd = tol;
      for (let i = a + 1; i < b; i++) {
        const q = [p[i * 3] - A[0], p[i * 3 + 1] - A[1], p[i * 3 + 2] - A[2]];
        const e = L > 1e-9 ? Math.hypot(q[1] * d[2] - q[2] * d[1], q[2] * d[0] - q[0] * d[2], q[0] * d[1] - q[1] * d[0]) / L : Math.hypot(q[0], q[1], q[2]);
        if (e > fd) { fd = e; far = i; }
      }
      if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
    }
    let out: number[] = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    if (out.length > MAX_STROKE * 3) { const k = Math.ceil((out.length / 3 - 1) / (MAX_STROKE - 1)), o: number[] = []; for (let i = 0; i < out.length / 3; i++) if (i % k === 0 || i === out.length / 3 - 1) o.push(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]); out = o; }
    return out;
  };
  const inkEnd = () => {
    const s = stroke;
    stroke = null;
    ink.live(null, height);
    if (s && s.p.length >= 6) {
      snap();
      hid.delete('');
      items.push({ c: inkColor, p: simplify(s.p, s.s) });
      inkSaved();
    } else redraw();
  };
  const segDist = (px: number, py: number, a: number[], b: number[]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / L)) : 0;
    return Math.hypot(a[0] + dx * t - px, a[1] + dy * t - py);
  };
  const touches = (st: Stroke, sx: number, sy: number) => {
    let a: number[] | null = null;
    for (let i = 0; i < st.p.length; i += 3) {
      const b = mode === '2d' ? map.toScreen(st.p[i], st.p[i + 1]) : v3.screen(st.p[i], st.p[i + 1], st.p[i + 2]);
      if (!Number.isFinite(b[0]) || !Number.isFinite(b[1])) { a = null; continue; }
      if ((a ? segDist(sx, sy, a, b) : Math.hypot(b[0] - sx, b[1] - sy)) <= 10) return true;
      a = b;
    }
    return false;
  };
  const inkErase = (sx: number, sy: number) => {
    if (!erased) return;
    const hit = new Set<number>();
    items.forEach((it, k) => { if (!isNote(it) && !hid.has(groupOf(it)) && touches(it, sx, sy)) hit.add(k); });
    const nk = ui.noteAt(sx, sy);
    if (nk >= 0) hit.add(nk);
    if (!hit.size) return;
    for (const k of [...hit].sort((a, b) => b - a)) items.splice(k, 1);
    erased.n += hit.size;
    inkSync();
  };
  const eraseEnd = () => {
    if (erased?.n) { snap(erased.was); inkSaved(); }
    erased = null;
  };
  const inkUndo = () => {
    if (stroke || erased || ui.endNote(false)) return;
    const was = undo.pop();
    if (!was) return;
    items.splice(0, items.length, ...was);
    inkSaved();
  };
  canvas.addEventListener('pointerdown', (e) => {
    map.stop(); v3.stop();
    const ed = ui.endNote(true);
    if (flight.on && flight.locked) { if (e.button === 0) pinCross(); return; }
    if (flight.on) flight.relock();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* lock pending */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0; button = e.button;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y);
      if (stroke) { stroke = null; ink.live(null, height); redraw(); }
      eraseEnd();
      textDown = null;
    }
    if (inkOn && pointers.size === 1 && e.button === 0 && !flight.on) {
      if (inkTool === 'erase') { erased = { was: [...items], n: 0 }; inkErase(e.clientX, e.clientY); }
      else if (inkTool === 'text') textDown = { ed };
      else { stroke = { p: [], s: [] }; inkAdd(e.clientX, e.clientY); }
    }
  }, sig);
  const hover = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || pointers.size || flight.on || inkOn) { ui.tip(null); if (inkOn) canvas.style.cursor = ''; return; }
    const hit = mode === '2d' ? map.pick(e.clientX, e.clientY) : v3.pick(e.clientX, e.clientY);
    const Lr = hit ? all.find((l) => l.id === hit.layer) : undefined;
    canvas.style.cursor = Lr ? 'pointer' : '';
    if (!hit || !Lr) { ui.tip(null); return; }
    const [x, y, r] = (mode === '2d' ? map : v3).screenOf(Lr, hit.index);
    ui.tip({ L: Lr, p: Lr.points[hit.index], x, y, r });
  };
  canvas.addEventListener('pointerleave', () => { ui.tip(null); if (!flight.on) ui.cursor(-1, -1, null); }, sig);
  canvas.addEventListener('pointermove', (e) => {
    hover(e);
    if (flight.on && flight.locked) { flight.look(e.movementX, e.movementY); return; }
    const prev = pointers.get(e.pointerId);
    if (mode === '2d') {
      const [wx, wy] = map.toWorld(e.clientX, e.clientY);
      ui.cursor(wx, wy, wx >= 0 && wy >= 0 && wx <= MAP_M && wy <= MAP_M ? terrain.at(wx, wy) : null);
    } else if (!flight.on && e.pointerType === 'mouse') {
      const g = v3.groundAt(e.clientX, e.clientY);
      if (g) ui.cursor(g[0], g[1], g[2]); else ui.cursor(-1, -1, null);
    }
    if (!prev) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved += Math.abs(dx) + Math.abs(dy);
    if (stroke) { inkAdd(e.clientX, e.clientY); return; }
    if (erased) { inkErase(e.clientX, e.clientY); return; }
    if (flight.on) { flight.look(dx, dy, 0.004); return; }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pinch > 0) {
        if (mode === '2d') map.zoomAt(mx, my, d / pinch); else v3.zoomAt(mx, my, pinch / d);
      }
      pinch = d;
      if (mode === '2d') map.pan(dx / 2, dy / 2); else v3.pan(dx / 2, dy / 2);
    } else if (mode === '2d') {
      map.pan(dx, dy);
    } else if (button === 2 || e.shiftKey) {
      v3.pan(dx, dy);
    } else {
      v3.orbit(dx, dy);
    }
    redraw();
  }, sig);
  canvas.addEventListener('pointerup', (e) => {
    if (stroke) inkEnd();
    else if (erased) eraseEnd();
    else if (textDown) {
      if (pointers.size === 1 && moved < 6 && !flight.on) {
        const k = ui.noteAt(e.clientX, e.clientY), it = k >= 0 ? items[k] : undefined, q = k < 0 && !textDown.ed ? inkPoint(e.clientX, e.clientY) : null;
        if (it && isNote(it)) ui.editNote(k, it.p, it.c, it.t);
        else if (q) ui.editNote(-1, q.map(r1), inkColor, '');
      }
      textDown = null;
    }
    else if (pointers.size === 1 && moved < 6 && !flight.on && !inkOn) {
      const hit = mode === '2d' ? map.pick(e.clientX, e.clientY) : v3.pick(e.clientX, e.clientY);
      if (hit) select(hit.layer, hit.index, false);
      else if (mode === '2d') {
        const [wx, wy] = map.toWorld(e.clientX, e.clientY);
        wx >= 0 && wy >= 0 && wx <= MAP_M && wy <= MAP_M ? pin(wx, wy, false) : clear();
      } else {
        const h = hitAt(e.clientX, e.clientY);
        if (h) pin(h[0], h[1], false, settle(h[0], h[1], h[2], h[3])); else clear();
      }
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
  }, sig);
  canvas.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId); pinch = 0;
    if (stroke) { stroke = null; ink.live(null, height); redraw(); }
    eraseEnd();
    textDown = null;
  }, sig);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    ui.tip(null);
    if (flight.on) { flight.zoom(2 ** (e.deltaY / (e.deltaMode === 1 ? 6 : e.deltaMode === 2 ? 1 : 200))); return; }
    map.stop(); v3.stop();
    const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016));
    if (mode === '2d') map.zoomAt(e.clientX, e.clientY, f); else v3.zoomAt(e.clientX, e.clientY, 1 / f);
    redraw();
  }, { passive: false, signal: ac.signal });
  const down = new Set<string>();
  let keyT = 0;
  const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement ||
    (t instanceof HTMLInputElement && /^(text|search|number|email|password|tel|url)$/.test(t.type)));
  const modOk = (m: string) => MOVE.some((a) => binds[a].includes(m));
  window.addEventListener('keydown', (e) => {
    if (ui.rebinding || e.isComposing || e.keyCode === 229) return;
    const t = typing(e.target);
    if (!(t && !e.ctrlKey && !e.metaKey && !e.altKey) && pressed('fly', e)) { e.preventDefault(); if (!e.repeat) hooks.fly(); return; }
    if (flight.key(e, true)) return;
    if (e.key === 'Escape' && inkOn) { setInk(false); return; }
    if (e.key === 'Escape') { clear(); return; }
    if (t) return;
    if (inkOn && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'z' || (!/^[a-z]$/i.test(e.key) && e.code === 'KeyZ'))) { e.preventDefault(); inkUndo(); return; }
    const one = (a: Act, f: () => void) => { if (!pressed(a, e)) return false; e.preventDefault(); if (!e.repeat) f(); return true; };
    if (one('draw', () => setInk(!inkOn))) return;
    if (one('search', () => ui.focusSearch())) return;
    if (one('reset', () => hooks.reset())) return;
    if (one('mode', () => { if (!can3d) return; const m = mode === '2d' ? '3d' : '2d'; ui.setMode(m); hooks.mode(m); })) return;
    if (one('grid', () => ui.toggleGrid())) return;
    const c = norm(e.code);
    if ((!e.ctrlKey || modOk('Control')) && (!e.metaKey || modOk('Meta')) && (!e.altKey || modOk('Alt')) && MOVE.some((a) => binds[a].includes(c))) {
      e.preventDefault();
      if (!down.has(c)) { down.add(c); map.stop(); v3.stop(); redraw(); }
    }
  }, sig);
  window.addEventListener('keyup', (e) => { flight.key(e, false); down.delete(norm(e.code)); }, sig);
  window.addEventListener('storage', (e) => { if (e.key === MARKS_KEY || e.key === INK_KEY) hooks.marksChanged(); }, sig);
  window.addEventListener('blur', () => down.clear(), sig);
  const fileDrag = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  window.addEventListener('dragover', (e) => { if (fileDrag(e)) e.preventDefault(); }, sig);
  window.addEventListener('drop', (e) => {
    if (!fileDrag(e)) return;
    e.preventDefault();
    const fs = [...e.dataTransfer!.files], js = fs.filter((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
    if (js.length) { void ui.importMarks(js); return; }
    if (data.world === 'dd' && fs[0]) ui.dropLog(fs[0]);
  }, sig);
  document.addEventListener('pointerlockchange', () => flight.lockChanged(document.pointerLockElement === canvas), sig);
  document.addEventListener('fullscreenchange', () => flight.fullChanged(!!document.fullscreenElement), sig);
  window.addEventListener('blur', () => flight.exit(), sig);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flight.exit(); }, sig);

  const keys = (now: number) => {
    if (!down.size || flight.on) { keyT = 0; return; }
    const dt = keyT ? Math.min((now - keyT) / 1000, 0.05) : 0;
    keyT = now;
    const h = (a: Act) => +keyHeld(a, down), fast = keyHeld('fast', down) ? 2.5 : 1;
    const f = h('fwd') - h('back'), r = h('right') - h('left'), turn = h('rotl') - h('rotr'), z = h('zin') - h('zout');
    const sp = Math.min(map.w, map.h) * 0.6 * fast * dt, cx = (map.w + map.inset) / 2, cy = (map.h - map.insetBottom + map.insetTop) / 2;
    if (mode === '2d') {
      if (f || r) map.pan(-r * sp, f * sp);
      if (z) map.zoomAt(cx, cy, Math.exp(z * 1.5 * fast * dt));
    } else {
      if (f || r) v3.pan(-r * sp, f * sp);
      if (turn) v3.orbit(-turn * 320 * dt, 0);
      if (z) v3.zoomAt(cx, cy, Math.exp(-z * 1.5 * fast * dt));
    }
    if (f || r || z || (turn && mode === '3d')) { dirty = true; ui.tip(null); }
  };
  const liftOne = (m: Mark) => {
    const k = `${m.x},${m.y}`, t = m.z === undefined ? v3.topAt(m.x, m.y) : null;
    if (t === null) return false;
    recheck.delete(k);
    const o = lifted.get(k) ?? -Infinity, v = Number.isNaN(t) ? o : Math.max(o, t);
    lifted.set(k, v);
    return v !== o;
  };
  const raise = (x: number, y: number, from: number, to: number) => {
    if (v3.raise(x, y, from, to) && aim && aim[0] === x && aim[1] === y) aim[2] = to;
    ui.liftH(to);
  };
  const lift = () => {
    if (mode !== '3d' || !v3.geo.ready) return false;
    let moved = false;
    if (pinUp && here && v3.pin) {
      const t = v3.topAt(here.x, here.y);
      if (t !== null) {
        pinUp = false;
        if (!Number.isNaN(t)) { raise(here.x, here.y, v3.pin.z ?? terrain.at(here.x, here.y), t); v3.pin = { ...v3.pin, z: t }; moved = true; }
      }
    }
    if (liftAt >= marks.length) return moved;
    const s = v3.selected, from = s?.layer === 'mine' ? mine.points[s.index]?.z : undefined;
    let changed = false, t0 = 0;
    while (liftAt < marks.length) {
      const m = marks[liftAt++], k = `${m.x},${m.y}`;
      if (m.z !== undefined || (lifted.has(k) && !recheck.has(k))) continue;
      if (liftOne(m)) changed = true;
      const now = performance.now();
      if (!t0) t0 = now;
      else if (now - t0 > 3) break;
    }
    if (changed) {
      mine.points = marked();
      markers.set(mine);
      const p = s?.layer === 'mine' ? mine.points[s.index] : undefined;
      if (p && from !== undefined && Math.abs(p.z - from) > 0.01) raise(p.x, p.y, from, p.z);
    }
    return moved || changed;
  };
  v3.geo.onPack = (b) => {
    for (const m of marks) if (m.z === undefined && m.x >= b[0] && m.x <= b[2] && m.y >= b[1] && m.y <= b[3]) { recheck.add(`${m.x},${m.y}`); liftAt = 0; }
  };
  const tick = (now: number) => {
    keys(now);
    if (lift()) dirty = true;
    if (mode === '2d' ? map.step(now) : v3.step(now)) dirty = true;
    if (flight.step(now)) {
      dirty = true;
      const e = v3.eyeAt!;
      ui.cursor(e[0], e[2], e[1]);
    }
    if (dirty && !gl.isContextLost()) {
      dirty = false;
      if (mode === '2d') {
        map.draw();
        if (data.patches) { const [x, y] = map.center(); v3.warm(x, y, map.ppm); }
        ui.placeGrid((x, y) => map.toScreen(x, y), map.grid);
        ui.placeLabels((x, y) => map.toScreen(x, y), true, data.world === 'om' ? map.iconScale() : 0, visible, [map.inset, map.insetTop, map.w, map.h - map.insetBottom]);
        ui.placeFlash((x, y) => map.toScreen(x, y), 0);
        ui.placeRoute((x, y) => map.toScreen(x, y));
        ui.placeNotes((x, y) => map.toScreen(x, y), visible.has('ink'));
      } else {
        v3.draw();
        ui.placeGrid((x, y) => v3.label(x, y), v3.grid);
        ui.placeLabels((x, y) => v3.screen(x, y), true);
        ui.placeFlash((x, y, z) => v3.screen(x, y, z), v3.rise);
        ui.placeRoute((x, y, z) => v3.screen(x, y, z));
        ui.placeNotes((x, y, z) => v3.screen(x, y, z), visible.has('ink'));
      }
    }
  };
  const frame = (now: number) => {
    if (!alive) return;
    tick(now);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  if (import.meta.env.DEV) Object.assign((window as unknown as { __map: object }).__map, { ui, step: (now = performance.now()) => { if (alive) { dirty = true; tick(now); } } });
  return {
    carry: () => {
      if (flight.on) flight.exit();
      return { w: wk, mode, grid: flat ? undefined : map.grid, c2: [map.cx, map.cy, map.ppm], cam: v3.cam(), layers: [...visible], ui: ui.state() };
    },
    npc: (i) => hooks.npc(i),
    place: (pi, qi, si) => hooks.place(pi, qi, si),
    group: (g) => showGroup(g, true),
    note: (i) => showNote(i),
    selectBy: (layer, pred) => {
      const Lr = all.find((l) => l.id === layer);
      const i = Lr ? Lr.points.findIndex(pred) : -1;
      if (Lr && i >= 0) select(layer, i, true);
    },
    destroy: () => {
      ui.endNote(true);
      flight.exit();
      canvas.classList.remove('ink', 'text');
      alive = false;
      ui.dispose();
      ac.abort();
      ro.disconnect();
      if (!gl.isContextLost()) { map.dispose(); v3.dispose(); markers.dispose(); ink.dispose(); }
    },
  };
}

function keepAlive() {
  const ping = () => fetch('./__alive', { cache: 'no-store' }).then((r) => r.status === 204, () => false);
  ping().then((ok) => { if (ok) setInterval(ping, 20000); });
}

async function refreshLive() {
  try {
    const r = await fetch(LIVE_URL, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    const j = await r.json() as { layout: number; since: string };
    const since = Date.parse(j.since);
    if (Number.isInteger(j.layout) && j.layout >= 0 && j.layout < 12 && since > LIVE.since) LIVE = { layout: j.layout, since };
  } catch { /* offline */ }
}

async function boot() {
  if (LOCAL) { keepAlive(); await refreshLive(); }
  const [canvas, ...extra] = [...document.querySelectorAll<HTMLCanvasElement>('canvas.gl')];
  for (const c of extra) c.remove();
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: false })!;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  let current: Mounted | null = null, shown: Loaded | null = null, queued: { id: WorldId; after?: After } | null = null, running = false, warmed = false, lost: Carry | null = null;
  const switchTo = async (id: WorldId, after?: After) => {
    queued = { id, after };
    if (running) return;
    running = true;
    const slow = setTimeout(() => document.body.classList.add('busy'), 150);
    while (queued) {
      const req: { id: WorldId; after?: After } = queued;
      queued = null;
      try {
        const L = { ...(await world(req.id)), id: req.id };
        const seeds = await preload(L);
        if (queued) { for (const s of seeds) s.img.close(); continue; }
        const carry = current?.carry() ?? lost ?? undefined;
        lost = null;
        if (carry) keepView(carry.w, carry);
        current?.destroy();
        current = mount(gl, canvas, L, seeds, switchTo, carry);
        shown = L;
        remember(req.id);
        req.after?.(current);
      } catch (e) {
        console.error(e);
        if (!current && !queued && req.id.w !== 'hagga') queued = { id: { w: 'hagga', layout: LIVE.layout } };
      }
    }
    clearTimeout(slow);
    document.body.classList.remove('busy');
    running = false;
    if (!warmed && shown) {
      warmed = true;
      const others = (['hagga', 'dd', 'polar', 'om'] as World[]).filter((w) => w !== shown!.id.w);
      setTimeout(() => prefetch(others.flatMap((w) => firstView({ w, layout: LIVE.layout }))), 2500);
    }
  };
  const store = () => { const c = current?.carry(); if (c) keepView(c.w, c); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) store(); });
  window.addEventListener('pagehide', store);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = current?.carry() ?? null; if (lost) keepView(lost.w, lost); current?.destroy(); current = null; });
  canvas.addEventListener('webglcontextrestored', () => {
    resetGL(gl);
    if (shown) switchTo(shown.id);
  });
  await switchTo(saved());
}

boot();
