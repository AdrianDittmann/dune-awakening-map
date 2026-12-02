import { binary, fromB64, json } from './data';

export interface Geo { size: number; n: number; letters: string; lettersAreRows: boolean; nodes?: number[] }

const DD_NODES = [
  -464, -472.5, 2209.8, -474.1, 4982.2, -456.5, 7629.5, -437.4, 10389.3, -420.8, 13007.5, -438.8, 15738.2, -469.6, 18454.6, -471.2, 21076.2, -441.2, 23813.3, -438,
  -457, 2195.1, 2211.3, 2220.5, 4983.3, 2228.6, 7626.4, 2227, 10387.8, 2238.7, 13001.9, 2249.9, 15742.9, 2267.4, 18461.4, 2273.2, 21076.5, 2275.9, 23788.3, 2280.6,
  -417.8, 4920.8, 2210.6, 4926.5, 4982.7, 4937.7, 7622.5, 4934.2, 10385.3, 4928.7, 13002.7, 4948.5, 15743.8, 4964.3, 18460.4, 4968, 21078.4, 4967, 23799.7, 4972.8,
  -391.1, 7615.4, 2210.4, 7620.2, 4983.9, 7620.2, 7619.7, 7622.4, 10380.5, 7632.4, 12999.1, 7635, 15747.5, 7635.3, 18460.6, 7635.2, 21078.4, 7641.6, 23790.4, 7644.2,
  -401.3, 10278.1, 2216.1, 10278.5, 4988.1, 10279.5, 7617, 10282.1, 10376.9, 10307.8, 13015.5, 10308.2, 15747.4, 10337.4, 18447.1, 10340.2, 21086.9, 10343.9, 23799.3, 10343.7,
  -423.9, 12993.7, 2217.1, 12994.7, 4981.1, 12995.8, 7623.7, 12995.8, 10347.6, 13016.3, 13022.5, 13047.3, 15746.7, 13093.9, 18432.8, 13095.3, 21065.6, 13095.7, 23824.8, 13097.2,
  -433.1, 15735.8, 2220.7, 15745.8, 4973.7, 15742.8, 7616.2, 15748, 10358.9, 15746, 13002.1, 15739.4, 15746, 15746.7, 18436.3, 15738.3, 21064, 15739.3, 23822.6, 15742.4,
  -433.7, 18456, 2208.7, 18458, 4958.6, 18462.8, 7616.1, 18468.3, 10360.2, 18467.6, 13006.9, 18470.7, 15746.4, 18474.9, 18445, 18477.8, 21066.2, 18478.2, 23823, 18478.2,
  -439.3, 21108.9, 2204.2, 21114.3, 4949.9, 21114.5, 7625.7, 21114.8, 10349.4, 21115.5, 12997.1, 21116.7, 15735.3, 21116.9, 18449.9, 21119, 21072, 21116.8, 23793, 21115.6,
  -438.7, 23776.6, 2206.7, 23778.9, 4945.9, 23775.5, 7625.7, 23768.3, 10367, 23772.7, 12995.2, 23773, 15718.4, 23764.4, 18457.4, 23761.9, 21072.8, 23752.4, 23805.3, 23758.7,
];

export const HAGGA: Geo = { size: 8128, n: 8, letters: 'ABCDEFGH', lettersAreRows: false };
export const DEEP: Geo = { size: 24384, n: 9, letters: 'ABCDEFGHI', lettersAreRows: true, nodes: DD_NODES };
export const POLAR: Geo = { size: 4064, n: 8, letters: 'ABCDEFGH', lettersAreRows: false };
export const OVERLAND: Geo = { size: 3000, n: 1, letters: 'A', lettersAreRows: false };

export let MAP_M = HAGGA.size;
export let SECTOR_M = HAGGA.size / HAGGA.n;
let G = HAGGA;

export function setGeo(g: Geo) { G = g; MAP_M = g.size; SECTOR_M = g.size / g.n; }

export function sectorName(col: number, row: number, g: Geo = G): string {
  return g.lettersAreRows ? `${g.letters[g.n - 1 - row]}${col + 1}` : `${g.letters[col]}${row + 1}`;
}

function node(g: Geo, i: number, j: number): [number, number] {
  if (!g.nodes) return [i * (g.size / g.n), j * (g.size / g.n)];
  const k = (j * (g.n + 1) + i) * 2;
  return [g.nodes[k], g.nodes[k + 1]];
}

function quad(g: Geo, c: number, r: number): number[] {
  return [...node(g, c, r), ...node(g, c + 1, r), ...node(g, c + 1, r + 1), ...node(g, c, r + 1)];
}

function bilinear(q: number[], u: number, v: number): [number, number] {
  const [ax, ay, bx, by, cx, cy, dx, dy] = q;
  return [(1 - u) * (1 - v) * ax + u * (1 - v) * bx + u * v * cx + (1 - u) * v * dx, (1 - u) * (1 - v) * ay + u * (1 - v) * by + u * v * cy + (1 - u) * v * dy];
}

function quadUV(q: number[], x: number, y: number): [number, number] {
  const [ax, ay, bx, by, cx, cy, dx, dy] = q;
  let u = 0.5, v = 0.5;
  for (let k = 0; k < 8; k++) {
    const [px, py] = bilinear(q, u, v), ex = px - x, ey = py - y;
    const xu = (1 - v) * (bx - ax) + v * (cx - dx), yu = (1 - v) * (by - ay) + v * (cy - dy);
    const xv = (1 - u) * (dx - ax) + u * (cx - bx), yv = (1 - u) * (dy - ay) + u * (cy - by);
    const det = xu * yv - xv * yu;
    u -= (ex * yv - ey * xv) / det;
    v -= (ey * xu - ex * yu) / det;
  }
  return [u, v];
}

function locate(x: number, y: number, g: Geo): [number, number, number, number] {
  const n = g.n;
  if (!g.nodes) {
    const S = g.size / n, c = Math.min(Math.max(Math.floor(x / S), 0), n - 1), r = Math.min(Math.max(Math.floor(y / S), 0), n - 1);
    return [c, r, (x - c * S) / S, (y - r * S) / S];
  }
  let c0 = 0, r0 = 0;
  for (let i = 1; i < n; i++) if (x >= (node(g, i, 0)[0] + node(g, i, n)[0]) / 2) c0++;
  for (let j = 1; j < n; j++) if (y >= (node(g, 0, j)[1] + node(g, n, j)[1]) / 2) r0++;
  let best: number[] | null = null;
  for (let r = Math.max(r0 - 1, 0); r <= Math.min(r0 + 1, n - 1); r++) for (let c = Math.max(c0 - 1, 0); c <= Math.min(c0 + 1, n - 1); c++) {
    const [u, v] = quadUV(quad(g, c, r), x, y);
    if (u >= 0 && u < 1 && v >= 0 && v < 1) return [c, r, u, v];
    const d = Math.max(-u, u - 1, -v, v - 1);
    if (!best || d < best[0]) best = [d, c, r, u, v];
  }
  const [, c, r, u, v] = best!;
  return [c, r, Math.min(Math.max(u, 0), 0.9999), Math.min(Math.max(v, 0), 0.9999)];
}

export function gridRef(x: number, y: number, g: Geo = G): string {
  const [c, r, u, v] = locate(x, y, g);
  const sx = Math.min(99, Math.floor(u * 100)), sy = Math.min(99, Math.floor(v * 100));
  return `${sectorName(c, r, g)} ${String(sx).padStart(2, '0')} ${String(sy).padStart(2, '0')}`;
}

export function sectorBox(x: number, y: number, g: Geo = G): number[] {
  const [c, r] = locate(x, y, g), q = quad(g, c, r), xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
  return [Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)), Math.min(g.size, Math.max(...xs)), Math.min(g.size, Math.max(...ys))];
}

export function sectorCorner(c: number, r: number, g: Geo = G): [number, number] {
  const [x, y] = node(g, c, r);
  return [Math.min(Math.max(x, 0), g.size), Math.min(Math.max(y, 0), g.size)];
}

function clip(q: number[], M: number): number[] {
  const [x0, y0, x1, y1] = q, dx = x1 - x0, dy = y1 - y0;
  let t0 = 0, t1 = 1;
  for (const [p, d] of [[-dx, x0], [dx, M - x0], [-dy, y0], [dy, M - y0]]) {
    if (p === 0) { if (d < 0) return []; continue; }
    const t = d / p;
    if (p < 0) { if (t > t1) return []; t0 = Math.max(t0, t); } else { if (t < t0) return []; t1 = Math.min(t1, t); }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

export function gridLines(g: Geo = G): number[] {
  const out: number[] = [], n = g.n, M = g.size;
  if (!g.nodes) {
    for (let k = 0; k <= n; k++) { const v = k * (M / n); out.push(v, 0, v, M, 0, v, M, v); }
    return out;
  }
  out.push(0, 0, M, 0, M, 0, M, M, M, M, 0, M, 0, M, 0, 0);
  for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) out.push(...clip([...node(g, i, j), ...node(g, i, j + 1)], M));
  for (let j = 0; j <= n; j++) for (let i = 0; i < n; i++) out.push(...clip([...node(g, i, j), ...node(g, i + 1, j)], M));
  return out;
}

export function gridShape(g: Geo = G) {
  const n = g.n, nodes = new Float32Array(200);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const [x, y] = node(g, i, j), k = (j * (n + 1) + i) * 2; nodes[k] = x; nodes[k + 1] = y; }
  const [x0, y0] = node(g, 0, 0), [x1, y1] = node(g, n, n);
  return { n, nodes, fit: [x0, y0, (x1 - x0) / n, (y1 - y0) / n], border: !!g.nodes };
}

export type GridShape = ReturnType<typeof gridShape>;

export function setGrid(gl: WebGL2RenderingContext, p: WebGLProgram, gs: GridShape | null, size: number) {
  gl.uniform4f(gl.getUniformLocation(p, 'u_grid'), gs ? 1 : 0, gs?.n ?? 0, gs?.border ? 1 : 0, size);
  if (!gs) return;
  gl.uniform4fv(gl.getUniformLocation(p, 'u_gfit'), gs.fit);
  gl.uniform4fv(gl.getUniformLocation(p, 'u_gn'), gs.nodes);
}

export const GRID_GLSL = `
uniform vec4 u_grid;
uniform vec4 u_gfit;
uniform vec4 u_gn[50];
vec2 gnode(int i, int j, bool h) {
  int n1 = int(u_grid.y) + 1, k = h ? i * n1 + j : j * n1 + i;
  vec4 q = u_gn[k >> 1];
  vec2 v = (k & 1) == 0 ? q.xy : q.zw;
  return h ? v.yx : v;
}
float gdist(vec2 q, bool h) {
  int n = int(u_grid.y);
  vec2 o0 = h ? u_gfit.yx : u_gfit.xy, s = h ? u_gfit.wz : u_gfit.zw;
  int i0 = int(floor((q.x - o0.x) / s.x + 0.5)), j0 = clamp(int(floor((q.y - o0.y) / s.y)), 0, n - 1);
  float best = 1e9;
  for (int k = -1; k <= 1; k++) {
    int i = clamp(i0 + k, 0, n), j = j0;
    vec2 a = gnode(i, j, h), b = gnode(i, j + 1, h);
    if (q.y < a.y && j > 0) { j--; b = a; a = gnode(i, j, h); }
    else if (q.y > b.y && j < n - 1) { j++; a = b; b = gnode(i, j + 1, h); }
    float d = q.x - mix(a.x, b.x, clamp((q.y - a.y) / (b.y - a.y), 0.0, 1.0));
    if (abs(d) < abs(best)) best = d;
  }
  return best;
}
float gcov(float d, float fw) { return clamp(1.5 - abs(d) / fw, 0.0, 1.0); }
vec3 gridded(vec3 c, vec2 p) {
  if (u_grid.x < 0.5) return c;
  float S = u_grid.w, bx = p.x < S * 0.5 ? p.x : p.x - S, by = p.y < S * 0.5 ? p.y : p.y - S;
  float fx = max(length(vec2(dFdx(p.x), dFdy(p.x))), 1e-4), fy = max(length(vec2(dFdx(p.y), dFdy(p.y))), 1e-4);
  float g = max(gcov(gdist(p, false), fx), gcov(gdist(p.yx, true), fy));
  g = max(g, max(gcov(bx, fx), gcov(by, fy)) * u_grid.z);
  vec3 ink = mix(vec3(1.0), vec3(0.10, 0.07, 0.05), smoothstep(0.55, 0.70, dot(c, vec3(0.3, 0.6, 0.1))));
  return mix(c, ink, 0.30 * g);
}`;

export function parseGrid(q: string): [number, number] | null {
  const L = G.letters, last = L[L.length - 1];
  const m = q.trim().toUpperCase().match(new RegExp(`^([A-${last}])\\s*-?\\s*([1-${G.n}])(?:[\\s,.-]*(\\d{2})[\\s,.-]*(\\d{2}))?$`));
  if (!m) return null;
  const sx = m[3] ? +m[3] + 0.5 : 50, sy = m[4] ? +m[4] + 0.5 : 50;
  const a = L.indexOf(m[1]), b = +m[2] - 1;
  const col = G.lettersAreRows ? b : a, row = G.lettersAreRows ? G.n - 1 - a : b;
  return G.nodes ? bilinear(quad(G, col, row), sx / 100, sy / 100) : [(col + sx / 100) * SECTOR_M, (row + sy / 100) * SECTOR_M];
}

interface Patch { x0: number; y0: number; nx: number; ny: number; o: number; b: number }
interface Land { step: number; fixed: Patch | null; sets: Record<string, Patch>; raw: Uint16Array }
const lands = new Map<string, Promise<Land>>();

function land(url: string): Promise<Land> {
  let p = lands.get(url);
  if (!p) {
    p = json<{ step: number; fixed: Patch | null; sets: Record<string, Patch>; b64: string }>(url).then((t) => {
      const b = fromB64(t.b64);
      return { step: t.step, fixed: t.fixed, sets: t.sets, raw: new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2) };
    });
    lands.set(url, p);
    p.catch(() => lands.delete(url));
  }
  return p;
}

interface Library { names: string[]; n: number; step: number; phase: number; raw: Uint16Array }
const libraries = new Map<string, Promise<Library>>();

function library(url: string): Promise<Library> {
  let p = libraries.get(url);
  if (!p) {
    p = json<{ names: string[]; n: number; step: number; phase?: number; b64: string }>(url).then((t) => {
      const b = fromB64(t.b64);
      return { names: t.names, n: t.n, step: t.step, phase: t.phase ?? 0, raw: new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2) };
    });
    libraries.set(url, p);
    p.catch(() => libraries.delete(url));
  }
  return p;
}

export class Terrain {
  constructor(readonly h: Float32Array, readonly n: number, readonly step: number) {}

  static async load(url: string, n: number, step: number): Promise<Terrain> {
    const bytes = await binary(url);
    const raw = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
    const h = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) h[i] = raw[i] / 32 - 1024;
    return new Terrain(h, n, step);
  }

  static async compose(url: string, grid: number[], off: number[], tiles: number, landUrl?: string, places?: number[][], origin = 0, size = 0, fix?: { idx: string; val: string }): Promise<Terrain> {
    const [t, L] = await Promise.all([library(url), landUrl && places ? land(landUrl) : Promise.resolve(null)]);
    const k = size || tiles * t.n, g = Terrain.base(t.raw, t.n, tiles, k, Math.round((-origin - t.phase) / t.step), grid, off);
    if (L && places) {
      if (L.fixed) Terrain.patch(g, k, t.step, L, L.fixed, 0, 0, 0, 0);
      for (const [s, x, y, z, yaw] of places) { const P = L.sets[s]; if (P) Terrain.patch(g, k, t.step, L, P, x, y, z, yaw); }
    }
    if (fix) {
      const idx = fromB64(fix.idx), val = fromB64(fix.val);
      const I = new Uint32Array(idx.buffer, idx.byteOffset, idx.byteLength / 4), V = new Uint16Array(val.buffer, val.byteOffset, val.byteLength / 2);
      for (let i = 0; i < I.length; i++) g[I[i]] = V[i] / 32 - 1024;
    }
    return new Terrain(g, k, t.step);
  }

  private static base(raw: Uint16Array, m: number, tiles: number, k: number, s: number, grid: number[], off: number[]): Float32Array {
    const out = new Float32Array(k * k), w = tiles * m, per = m * m;
    const at = (i: number) => Math.min(Math.max(i + s, 0), w - 1);
    for (let r = 0; r < k; r++) {
      const R = at(r), ty = Math.floor(R / m), rr = R - ty * m;
      for (let c = 0; c < k; c++) {
        const C = at(c), tx = Math.floor(C / m), j = ty * tiles + tx;
        out[r * k + c] = (raw[grid[j] * per + rr * m + C - tx * m] - 32768) / 128 + off[j];
      }
    }
    return out;
  }

  private static patch(h: Float32Array, n: number, step: number, L: Land, P: Patch, X: number, Y: number, Z: number, yaw: number) {
    const a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), u = L.raw, ps = L.step;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const lx of [P.x0, P.x0 + (P.nx - 1) * ps]) for (const ly of [P.y0, P.y0 + (P.ny - 1) * ps]) {
      const wx = X + lx * c - ly * s, wy = Y + lx * s + ly * c;
      x0 = Math.min(x0, wx); x1 = Math.max(x1, wx); y0 = Math.min(y0, wy); y1 = Math.max(y1, wy);
    }
    const c0 = Math.max(0, Math.floor(x0 / step)), c1 = Math.min(n - 1, Math.ceil(x1 / step));
    const r0 = Math.max(0, Math.floor(y0 / step)), r1 = Math.min(n - 1, Math.ceil(y1 / step));
    for (let r = r0; r <= r1; r++) for (let col = c0; col <= c1; col++) {
      const dx = col * step - X, dy = r * step - Y;
      const fx = (dx * c + dy * s - P.x0) / ps, fy = (-dx * s + dy * c - P.y0) / ps;
      if (fx < 0 || fy < 0 || fx > P.nx - 1 || fy > P.ny - 1) continue;
      const ix = Math.min(Math.floor(fx), P.nx - 2), iy = Math.min(Math.floor(fy), P.ny - 2), tx = fx - ix, ty = fy - iy;
      const i = P.o + iy * P.nx + ix, q00 = u[i], q10 = u[i + 1], q01 = u[i + P.nx], q11 = u[i + P.nx + 1];
      if (!(tx < 0.5 ? (ty < 0.5 ? q00 : q01) : ty < 0.5 ? q10 : q11)) continue;
      const w00 = q00 ? (1 - tx) * (1 - ty) : 0, w10 = q10 ? tx * (1 - ty) : 0, w01 = q01 ? (1 - tx) * ty : 0, w11 = q11 ? tx * ty : 0;
      const v = P.b + (w00 * q00 + w10 * q10 + w01 * q01 + w11 * q11) / (w00 + w10 + w01 + w11) / 32 + Z, j = r * n + col;
      if (v > h[j]) h[j] = v;
    }
  }

  at(x: number, y: number): number {
    const fx = Math.min(Math.max(x / this.step, 0), this.n - 1.001);
    const fy = Math.min(Math.max(y / this.step, 0), this.n - 1.001);
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const i = iy * this.n + ix, h = this.h, n = this.n;
    const a = h[i] + (h[i + 1] - h[i]) * tx;
    const b = h[i + n] + (h[i + n + 1] - h[i + n]) * tx;
    return a + (b - a) * ty;
  }
}
