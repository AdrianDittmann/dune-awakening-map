import type { Layer, MapData, Point } from './types';

const KEY = 'dune-map-marks';

export interface Mark { name: string; x: number; y: number; z?: number }

function readAll(): Record<string, Mark[]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

export function worldKey(d: MapData): string { return d.world ?? 'hagga'; }

export function loadMarks(k: string): Mark[] {
  const v = readAll()[k];
  return Array.isArray(v) ? v.filter((m) => m && typeof m.name === 'string' && Number.isFinite(m.x) && Number.isFinite(m.y)) : [];
}

export function saveMarks(k: string, marks: Mark[]) {
  try {
    const all = readAll();
    if (marks.length) all[k] = marks; else delete all[k];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage blocked */ }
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
