import type { Layer, MapData, Point } from './types';

const KEY = 'dune-map-marks';
export const MARKS_KEY = KEY;
const INK = 'dune-map-ink';
export const INK_KEY = INK;
export const WORLDS = ['hagga', 'dd', 'polar', 'om', 'arrakeen', 'harko'];
const APP = 'dune-awakening-map';
export const MAX_FILE = 50000;
export const INK_COLORS = 5;
export const MAX_STROKE = 4000;
export const MAX_NOTE = 120;
export const MAX_NAME = 40;

export interface Mark { name: string; x: number; y: number; z?: number }
export interface Stroke { c: number; p: number[]; g?: string }
export interface Note { c: number; t: string; p: number[]; g?: string }
export type Item = Stroke | Note;
export interface Group { lines: number; notes: number; c: number }
export interface Parts { marks: boolean; ink: boolean }

const r1 = (v: number) => Math.round(v * 10) / 10;
const tidy = (s: string, n: number) => s.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().slice(0, n).trim();
export const groupName = (s: unknown) => (typeof s === 'string' ? tidy(s, MAX_NAME) : '');
export const noteText = (s: unknown) => (typeof s === 'string' ? tidy(s, MAX_NOTE) : '');
export const isNote = (i: Item): i is Note => typeof (i as Note).t === 'string';
export const groupOf = (i: Item) => i.g ?? '';

const num = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 30000;

function item(v: unknown, round = false): Item | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>, c = o.c, p = o.p;
  if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= INK_COLORS || !Array.isArray(p) || !p.every(num)) return null;
  const g = groupName(o.g), q = round ? (p as number[]).map(r1) : (p as number[]), tail = g ? { g } : {};
  if (o.t !== undefined) {
    const t = noteText(o.t);
    return t && p.length === 3 ? { c, t, p: q, ...tail } : null;
  }
  return p.length >= 6 && p.length % 3 === 0 && p.length <= MAX_STROKE * 3 ? { c, p: q, ...tail } : null;
}

const itemsOf = (v: unknown, round = false) => (Array.isArray(v) ? v.map((x) => item(x, round)).filter((x): x is Item => !!x) : []);

function readInk(): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(INK) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

export function loadInk(k: string): Item[] { return itemsOf(readInk()[k]); }

export function saveInk(k: string, items: Item[]): boolean {
  try {
    const all = readInk();
    if (items.length) all[k] = items; else delete all[k];
    localStorage.setItem(INK, JSON.stringify(all));
    return true;
  } catch { return false; }
}

let inkMemo: { raw: string | null; v: Record<string, Item[]> } | undefined;
export function allInk(): Record<string, Item[]> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(INK); } catch { /* storage blocked */ }
  if (inkMemo && inkMemo.raw === raw) return inkMemo.v;
  let all: Record<string, unknown> = {};
  try { const v = JSON.parse(raw ?? '{}'); if (v && typeof v === 'object') all = v; } catch { /* bad JSON */ }
  const out: Record<string, Item[]> = {};
  for (const w of WORLDS) { const v = itemsOf(all[w]); if (v.length) out[w] = v; }
  inkMemo = { raw, v: out };
  return out;
}

export function groups(items: Item[]): Map<string, Group> {
  const m = new Map<string, Group>();
  for (const it of items) {
    const k = groupOf(it), e = m.get(k) ?? { lines: 0, notes: 0, c: it.c };
    if (isNote(it)) e.notes++; else e.lines++;
    m.set(k, e);
  }
  return m;
}

export const inkKey = (s: Item) => `${isNote(s) ? `n|${s.t}|` : ''}${s.c}|${s.p.join(',')}|${s.g ?? ''}`;

function readAll(): Record<string, Mark[]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

export function worldKey(d: MapData): string { return d.world ?? 'hagga'; }

const valid = (m: unknown): m is Mark => {
  const o = m as Mark;
  return !!o && typeof o.name === 'string' && Number.isFinite(o.x) && Number.isFinite(o.y) && (o.z === undefined || Number.isFinite(o.z));
};

export function loadMarks(k: string): Mark[] {
  const v = readAll()[k];
  return Array.isArray(v) ? v.filter(valid) : [];
}

export function saveMarks(k: string, marks: Mark[]) {
  try {
    const all = readAll();
    if (marks.length) all[k] = marks; else delete all[k];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage blocked */ }
}

let marksMemo: { raw: string | null; v: Record<string, Mark[]> } | undefined;
export function allMarks(): Record<string, Mark[]> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (marksMemo && marksMemo.raw === raw) return marksMemo.v;
  let all: Record<string, Mark[]> = {};
  try { const v = JSON.parse(raw ?? '{}'); if (v && typeof v === 'object') all = v; } catch { /* bad JSON */ }
  const out: Record<string, Mark[]> = {};
  for (const w of WORLDS) { const v = Array.isArray(all[w]) ? all[w].filter(valid) : []; if (v.length) out[w] = v; }
  marksMemo = { raw, v: out };
  return out;
}

export function markCount(all = allMarks(), ink = allInk()) {
  const ws = Object.values(all).filter((v) => v.length);
  return { marks: ws.reduce((s, v) => s + v.length, 0), maps: ws.length, ink: Object.values(ink).reduce((s, v) => s + groups(v).size, 0) };
}

export function fileText(p: Parts = { marks: true, ink: true }): string {
  const maps = p.marks ? allMarks() : {}, ink = p.ink ? allInk() : {};
  return `${JSON.stringify({ app: APP, kind: 'markers', v: 1, maps, ...(Object.keys(ink).length ? { ink } : {}) }, null, 1)}\n`;
}

export function storageOk(): boolean {
  try { localStorage.getItem(KEY); return true; } catch { return false; }
}

export function parseFile(text: string): { maps: Record<string, Mark[]>; ink: Record<string, Item[]>; cut: number; inkCut: number } {
  const j = JSON.parse(text) as { app?: string; kind?: string; maps?: Record<string, unknown>; ink?: Record<string, unknown> };
  if (!j || j.app !== APP || j.kind !== 'markers' || !j.maps || typeof j.maps !== 'object') throw new Error('not a marker file');
  const out: Record<string, Mark[]> = {};
  let n = 0, cut = 0;
  for (const w of WORLDS) {
    const v = j.maps[w];
    if (!Array.isArray(v)) continue;
    const ms: Mark[] = [];
    for (const m of v) {
      if (!valid(m)) continue;
      if (n >= MAX_FILE) { cut++; continue; }
      const name = m.name.trim().slice(0, 40);
      if (!name) continue;
      ms.push({ name, x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10, ...(m.z === undefined ? {} : { z: Math.round(m.z * 10) / 10 }) });
      n++;
    }
    if (ms.length) out[w] = ms;
  }
  const ink: Record<string, Item[]> = {};
  let pts = 0, inkCut = 0;
  if (j.ink && typeof j.ink === 'object') for (const w of WORLDS) {
    const ss: Item[] = [];
    for (const s of itemsOf(j.ink[w], true)) {
      if (pts + s.p.length > MAX_FILE * 30) { inkCut++; continue; }
      pts += s.p.length;
      ss.push(s);
    }
    if (ss.length) ink[w] = ss;
  }
  return { maps: out, ink, cut, inkCut };
}

const twin = (a: Mark, b: Mark) => Math.hypot(a.x - b.x, a.y - b.y) < 1 && a.name.toLowerCase() === b.name.toLowerCase() && Math.abs((a.z ?? 0) - (b.z ?? 0)) < 1;

export function mergeIn(add: Record<string, Mark[]>, addInk: Record<string, Item[]> = {}): { added: number; same: number; lines: number; notes: number; marksOk: boolean; inkOk: boolean } {
  const all = readAll();
  let added = 0, same = 0, lines = 0, notes = 0;
  for (const [w, ms] of Object.entries(add)) {
    const cur = Array.isArray(all[w]) ? all[w].filter(valid) : [], names = new Map<string, Mark[]>();
    const put = (m: Mark) => { const k = m.name.toLowerCase(), l = names.get(k); if (l) l.push(m); else names.set(k, [m]); };
    cur.forEach(put);
    for (const m of ms) {
      if (names.get(m.name.toLowerCase())?.some((c) => twin(c, m))) { same++; continue; }
      cur.push(m);
      put(m);
      added++;
    }
    if (cur.length) all[w] = cur;
  }
  const ink = readInk();
  for (const [w, ss] of Object.entries(addInk)) {
    const cur = itemsOf(ink[w]), seen = new Set(cur.map(inkKey)), names = new Map<string, string>();
    for (const it of cur) if (it.g && !names.has(it.g.toLowerCase())) names.set(it.g.toLowerCase(), it.g);
    for (const s0 of ss) {
      let s = s0;
      if (s.g) {
        const lo = s.g.toLowerCase(), e = names.get(lo);
        if (e === undefined) names.set(lo, s.g); else if (e !== s.g) s = { ...s, g: e };
      }
      const k = inkKey(s);
      if (seen.has(k)) { same++; continue; }
      seen.add(k);
      cur.push(s);
      if (isNote(s)) notes++; else lines++;
    }
    if (cur.length) ink[w] = cur;
  }
  let marksOk = true, inkOk = true;
  if (added) try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { marksOk = false; }
  if (lines + notes) try { localStorage.setItem(INK, JSON.stringify(ink)); } catch { inkOk = false; }
  return { added, same, lines, notes, marksOk, inkOk };
}

export function markPoints(marks: Mark[], ground: (x: number, y: number) => number, surface: (x: number, y: number) => number | undefined = () => undefined): Point[] {
  return marks.map((m) => {
    const g = ground(m.x, m.y);
    return { x: m.x, y: m.y, z: m.z ?? surface(m.x, m.y) ?? g, g, free: m.z === undefined, name: m.name } as Point;
  });
}

export function markLayer(icon: number): Layer {
  return { id: 'mine', name: 'My markers', group: 'Mine', rule: null, icon, size: 30, points: [] };
}
