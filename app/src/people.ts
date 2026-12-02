import { json } from './data';
import type { Catalog, Layer, Person, Point } from './types';

export const PEOPLE: [string, string, number, number][] = [
  ['vendor', 'Vendors', 2, 26], ['quarter', 'Quartermasters', 40, 30], ['house', 'House representatives', 1, 30],
  ['trainer', 'Trainers', 3, 30], ['giver', 'Contract givers', 86, 26], ['questnpc', 'Quest NPCs', 72, 24],
];
export const PEOPLE_IDS = new Set(PEOPLE.map((p) => p[0]));
const ROLE_KIND: Record<string, string> = { Vendor: 'vendor', 'House representative': 'house', Quartermaster: 'quarter' };
const NPC_KIND: Record<string, string> = { trainer: 'trainer', giver: 'giver', quest: 'questnpc' };
const SHARED = new Set(['taxi', 'control']);
const PLACES = new Set(['trade', 'outpost', 'fortress', 'wreck', 'ecolab', 'poi', 'cave', 'dungeon', 'taxi', 'control', 'altar']);
const NEAR = 6, SAME = 1, AT = 200;
const REP = /representative$/i;
const split = (n: string) => n.replace(/^([A-Z][a-z]{2,})([A-Z][a-z]{2,})$/, '$1 $2');

interface Raw { n: string; r: string; k: string; w: string; x: number; y: number; z: number; icon?: number; f?: string; q?: string[]; st?: number }

let peopleP: Promise<Person[]> | null = null;

export function people(cat: () => Promise<Catalog>): Promise<Person[]> {
  return (peopleP ??= Promise.all([cat(), json<Raw[]>('./data/npcs.json')]).then(([c, raw]) => [
    ...c.npcs.map((e): Person => ({
      n: e.h && e.n === 'Landsraad Representative' ? `${e.h} representative` : split(e.n), r: e.r, k: ROLE_KIND[e.r] ?? 'vendor',
      w: e.w, x: e.x, y: e.y, z: e.z, i: e.i, ...(e.at && !REP.test(e.at) ? { at: e.at } : {}), ...(e.h ? { h: e.h } : {}), ...(e.v ? { v: e.v } : {}),
    })),
    ...raw.map((e): Person => ({
      n: e.n, r: e.r, k: NPC_KIND[e.k] ?? 'questnpc', w: e.w, x: e.x, y: e.y, z: e.z,
      i: e.icon ?? (e.k === 'giver' ? 86 : 72),
      ...(e.f && e.f !== 'Unaffiliated' ? { f: e.f } : {}), ...(e.q?.length ? { qs: e.q } : {}), ...(e.st ? { st: 1 } : {}),
    })),
  ]).catch((err) => { peopleP = null; throw err; }));
}

const d2 = (p: { x: number; y: number }, e: { x: number; y: number }) => Math.hypot(p.x - e.x, p.y - e.y);

export function withPeople(layers: Layer[], P: Person[], world: string, ground: (x: number, y: number) => number, home?: string) {
  const by = new Map(layers.map((L) => [L.id, L]));
  for (const L of layers) if (PEOPLE_IDS.has(L.id)) { L.group = 'NPCs'; L.people = true; }
  const ctl = by.get('control'), reps = ctl?.points.filter((p) => REP.test(p.name ?? '')) ?? [];
  if (ctl && reps.length) {
    let H = by.get('house');
    if (!H) {
      const [id, name, icon, size] = PEOPLE.find((p) => p[0] === 'house')!;
      H = { id, name, group: 'NPCs', rule: null, icon, size, points: [], people: true };
      layers.push(H); by.set(id, H);
    }
    ctl.points = ctl.points.filter((p) => !reps.includes(p));
    H.points.push(...reps.map((p) => ({ ...p, icon: p.icon ?? ctl.icon })));
    if (!ctl.points.length) layers.splice(layers.indexOf(ctl), 1);
  }
  const base = new Map(layers.map((L) => [L, L.points.length]));
  const places = layers.filter((L) => PLACES.has(L.id)).flatMap((L) => L.points.filter((p) => p.name && !REP.test(p.name)));
  const nearest = (e: { x: number; y: number }) => places.map((p) => [p, d2(p, e)] as const).filter(([, d]) => d <= AT).sort((a, b) => a[1] - b[1])[0]?.[0].name;
  const taken = new Set<Point>();
  P.forEach((e, i) => {
    if (e.w !== world) return;
    let L = by.get(e.k), hit: Point | undefined;
    if (L) {
      const c = L.points.slice(0, base.get(L)).map((p) => [p, d2(p, e)] as const).filter(([, d]) => d <= NEAR).sort((a, b) => a[1] - b[1]);
      const named = (p: Point) => (p.name ?? '').toLowerCase() === e.n.toLowerCase();
      hit = (c.find(([p]) => !taken.has(p) && named(p)) ?? c.find(([p]) => !taken.has(p)) ?? c[0])?.[0];
    }
    if (!hit) {
      for (const M of layers) {
        if (!M.people && !SHARED.has(M.id)) continue;
        hit = M.points.slice(0, base.get(M) ?? 0).find((p) => d2(p, e) <= SAME);
        if (hit) break;
      }
    }
    if (!hit) {
      if (!L) {
        const [id, name, icon, size] = PEOPLE.find((p) => p[0] === e.k)!;
        L = { id, name, group: 'NPCs', rule: null, icon, size, points: [], people: true };
        layers.push(L); by.set(id, L); base.set(L, 0);
      }
      const g = ground(e.x, e.y);
      hit = { x: e.x, y: e.y, z: e.z, g: Number.isFinite(g) ? g : e.z, name: e.n, icon: e.i };
      hit.region = e.at ?? nearest(e) ?? home;
      if (!hit.region) delete hit.region;
      L.points.push(hit);
    }
    taken.add(hit);
    (hit.who ??= []).push(i);
    if (e.qs) hit.quests = [...new Set([...(hit.quests ?? []), ...e.qs])].sort();
    if (!hit.faction && e.f) hit.faction = e.f;
    if (!hit.region && e.at) hit.region = e.at;
  });
  for (const L of layers) if (L.people) for (const p of L.points) {
    const e = p.who?.length === 1 ? P[p.who[0]] : undefined;
    const bare = (t: string) => t.toLowerCase().replace(/[^a-z]/g, '');
    if (!e || !p.name || p.name === e.n) continue;
    if (!p.region && !bare(`${e.n} ${e.r}`).includes(bare(p.name))) p.region = p.name;
    p.name = e.n;
  }
  for (const L of layers) if (L.people) for (const p of L.points) p.region ??= nearest(p) ?? home;
  for (const L of layers) if (L.people) L.points.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
}
