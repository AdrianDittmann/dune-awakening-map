import type { Layer, MapData, Point } from './types';

const KEY = 'dune-map-marks';
export const MARKS_KEY = KEY;
const WORLDS = ['hagga', 'dd', 'polar', 'om', 'arrakeen', 'harko'];
const APP = 'dune-awakening-map';
export const MAX_FILE = 50000;

export interface Mark { name: string; x: number; y: number; z?: number }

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

export function allMarks(): Record<string, Mark[]> {
  const all = readAll(), out: Record<string, Mark[]> = {};
  for (const w of WORLDS) { const v = Array.isArray(all[w]) ? all[w].filter(valid) : []; if (v.length) out[w] = v; }
  return out;
}

export function markCount(all = allMarks()) {
  const ws = Object.values(all).filter((v) => v.length);
  return { marks: ws.reduce((s, v) => s + v.length, 0), maps: ws.length };
}

export function fileText(): string {
  const maps = allMarks();
  return `${JSON.stringify({ app: APP, kind: 'markers', v: 1, maps }, null, 1)}\n`;
}

export function storageOk(): boolean {
  try { localStorage.getItem(KEY); return true; } catch { return false; }
}

export function parseFile(text: string): { maps: Record<string, Mark[]>; cut: number } {
  const j = JSON.parse(text) as { app?: string; kind?: string; maps?: Record<string, unknown> };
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
  return { maps: out, cut };
}

const twin = (a: Mark, b: Mark) => Math.hypot(a.x - b.x, a.y - b.y) < 1 && a.name.toLowerCase() === b.name.toLowerCase() && Math.abs((a.z ?? 0) - (b.z ?? 0)) < 1;

export function mergeIn(add: Record<string, Mark[]>): { added: number; same: number; saved: boolean } {
  const all = readAll();
  let added = 0, same = 0;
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
  if (!added) return { added, same, saved: true };
  try { localStorage.setItem(KEY, JSON.stringify(all)); return { added, same, saved: true }; } catch { return { added, same, saved: false }; }
}

export function markPoints(marks: Mark[], ground: (x: number, y: number) => number): Point[] {
  return marks.map((m) => {
    const g = ground(m.x, m.y);
    return { x: m.x, y: m.y, z: m.z ?? g, g, name: m.name } as Point;
  });
}

export function markLayer(icon: number): Layer {
  return { id: 'mine', name: 'My markers', group: 'Mine', rule: null, icon, size: 30, points: [] };
}
