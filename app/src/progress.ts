import type { Quests, Req } from './types';

const KEY = 'dune-map-done';
export type QState = 'done' | 'open' | 'locked' | 'closed' | 'off';

function load(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 120) : []);
  } catch { return new Set(); }
}

let done = load();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

export function onProgress(f: () => void): () => void {
  subs.add(f);
  return () => { subs.delete(f); };
}

window.addEventListener('storage', (e) => { if (e.key === KEY) { done = load(); tell(); } });

export const isDone = (Q: Quests, i: number) => done.has(Q.q[i]?.id ?? '');

const list = (r: Req): Req[] => (Array.isArray(r) && (r[0] === 'a' || r[0] === 'o' || r[0] === 'n') ? (r.slice(1) as Req[]) : []);
const op = (r: Req) => (Array.isArray(r) ? r[0] : '');

function musts(Q: Quests, r: Req | undefined): number[] {
  if (r === undefined) return [];
  if (typeof r === 'number') return [r];
  if (op(r) === 'a') return list(r).flatMap((k) => musts(Q, k));
  if (op(r) === 'o') {
    const live = list(r).filter((k) => typeof k !== 'number' || !Q.q[k]?.o);
    return live.length === 1 ? musts(Q, live[0]) : [];
  }
  return [];
}

export function setDone(Q: Quests, qi: number, on: boolean): number {
  const ids: number[] = [];
  if (on) {
    const seen = new Set<number>();
    const walk = (i: number) => {
      if (seen.has(i) || !Q.q[i]) return;
      seen.add(i); ids.push(i);
      for (const p of musts(Q, Q.q[i].r)) walk(p);
    };
    walk(qi);
  } else ids.push(qi);
  let extra = 0;
  for (const i of ids) {
    const id = Q.q[i].id;
    if (on) { if (i !== qi && !done.has(id)) extra++; done.add(id); } else done.delete(id);
  }
  try { if (done.size) localStorage.setItem(KEY, JSON.stringify([...done])); else localStorage.removeItem(KEY); } catch { /* storage blocked */ }
  tell();
  return extra;
}

type Tri = 0 | 1 | 2;

function ev(Q: Quests, r: Req): Tri {
  if (typeof r === 'number') return isDone(Q, r) ? 1 : 0;
  if (typeof r === 'string') return 2;
  const k = r[0];
  if (k === 't') return isDone(Q, r[1] as number) ? 1 : 2;
  if (k === 'w') return isDone(Q, r[1] as number) ? 0 : 2;
  if (k === 'f') return 2;
  const v = list(r).map((x) => ev(Q, x));
  if (k === 'a') return v.includes(0) ? 0 : v.every((x) => x === 1) ? 1 : 2;
  const any: Tri = v.includes(1) ? 1 : v.every((x) => x === 0) ? 0 : 2;
  return k === 'o' ? any : any === 1 ? 0 : any === 0 ? 1 : 2;
}

export function stateOf(Q: Quests, qi: number): QState {
  const q = Q.q[qi];
  if (done.has(q.id)) return 'done';
  if (q.o) return 'off';
  if (q.r === undefined || ev(Q, q.r) !== 0) return 'open';
  const parts = op(q.r) === 'a' ? list(q.r) : [q.r];
  return parts.some((p) => op(p) === 'n' && ev(Q, p) === 0) ? 'closed' : 'locked';
}

export function needs(r: Req | undefined): Req[] {
  if (r === undefined) return [];
  if (op(r) === 'n') return [];
  if (op(r) === 'a') return list(r).filter((k) => op(k) !== 'n');
  return [r];
}

export function closers(r: Req | undefined): Req[] {
  if (r === undefined) return [];
  const parts = op(r) === 'a' ? list(r) : [r];
  return parts.filter((p) => op(p) === 'n').flatMap((p) => list(p)).filter((k) => op(k) !== 'w');
}

export function unlocks(Q: Quests): number[][] {
  const out: number[][] = Q.q.map(() => []);
  const walk = (r: Req, i: number) => {
    if (typeof r === 'number') { if (!out[r].includes(i)) out[r].push(i); return; }
    if (op(r) === 'a' || op(r) === 'o') list(r).forEach((k) => walk(k, i));
  };
  Q.q.forEach((q, i) => { if (q.r !== undefined) walk(q.r, i); });
  Q.q.forEach((q, i) => { if (q.nx !== undefined && !out[i].includes(q.nx)) out[i].push(q.nx); });
  return out;
}
