import { program, loadImage } from './gl';
import { binary, json } from './data';
import { MAP_M, GRID_GLSL, setGrid, type GridShape } from './coords';

interface GLod { v: number; n: number; i: number; c: number; min: number[]; scale: number[] }
interface GMesh { name: string; mat: number; lods: GLod[]; ctr: number[]; r: number; b?: number }
interface GBundle { file: string; vbytes: number; ibytes: number }
interface GPart { file: string; count: number; b: number[] }
interface GSet extends GPart { ctr: number[]; r: number }
interface GDetail { cell: number; meshes: GMesh[]; bundles: GBundle[]; sectors: Record<string, GPart>; sets?: Record<string, GSet> }
interface Bufs { vbo: WebGLBuffer; ibo: WebGLBuffer }
export interface Caps { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; runs: number[][] }
interface GMeta { vbytes: number; ibytes: number; count: number; cell: number; chunks: string[]; meshes: GMesh[]; fixed?: number[]; sets?: number[][]; place?: Record<string, number[][]>; detail?: GDetail }

const LIGHT = `
const vec3 SUN = vec3(0.5572, 0.6157, 0.5572);
vec3 srgb(vec3 l) {
  l = clamp(l, 0.0, 1.0);
  return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, l));
}
vec3 shade(vec3 alb, vec3 n, vec3 w, vec3 eye, float span) {
  vec3 c = srgb(alb * (1.2175 * max(dot(n, SUN), 0.0) + vec3(0.5009, 0.4099, 0.3279)));
  float f = 1.0 - exp(-distance(w, eye) / (span * 1.1));
  return mix(c, vec3(0.80, 0.70, 0.58), f * 0.55 * (1.0 - u_flat));
}`;

const ROCK = [0.05, 0.035, 0.025, 0.40, 0.29, 0.20], POLAR_ROCK = [0.030, 0.023, 0.019, 0.34, 0.29, 0.25];

const VS = `#version 300 es
in vec3 a_pos;
in vec4 a_r0;
in vec4 a_r1;
in vec4 a_r2;
uniform vec3 u_min;
uniform vec3 u_scale;
uniform mat4 u_vp;
uniform float u_mr;
out vec3 v_map;
out vec3 v_w;
flat out float v_r;
void main() {
  vec4 l = vec4(u_min + (a_pos * 0.5 + 0.5) * u_scale, 1.0);
  vec3 m = vec3(dot(a_r0, l), dot(a_r1, l), dot(a_r2, l));
  v_r = u_mr * max(length(vec3(a_r0.x, a_r1.x, a_r2.x)), max(length(vec3(a_r0.y, a_r1.y, a_r2.y)), length(vec3(a_r0.z, a_r1.z, a_r2.z))));
  v_map = m;
  v_w = vec3(m.x, m.z, m.y);
  gl_Position = u_vp * vec4(v_w, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D u_red;
uniform sampler2D u_rad;
uniform int u_mat;
uniform vec3 u_eye;
uniform float u_span;
uniform float u_fog;
uniform vec4 u_clip;
uniform sampler2D u_cut;
uniform vec4 u_cutr;
uniform vec4 u_cutm;
uniform float u_flat;
uniform vec3 u_rock[2];
in vec3 v_map;
in vec3 v_w;
flat in float v_r;
out vec4 o;
${LIGHT}
${GRID_GLSL}
void main() {
  if (u_clip.z > u_clip.x && (v_map.x < u_clip.x || v_map.y < u_clip.y || v_map.x > u_clip.z || v_map.y > u_clip.w)) discard;
  if (u_cutr.w > 1.5) {
    vec2 q = v_map.xy - u_cutr.xy;
    if (u_mat != 0 && q.x >= 0.0 && q.y >= 0.0 && q.x <= u_cutm.z && q.y <= u_cutm.w) discard;
  } else if (u_cutr.w > 0.5) {
    ivec2 q = ivec2(floor((v_map.xy - u_cutr.xy) / u_cutr.z)), sz = textureSize(u_cut, 0);
    if (q.x >= 0 && q.y >= 0 && q.x < sz.x && q.y < sz.y) {
      vec3 t = floor(texelFetch(u_cut, q, 0).rgb * 255.0 + 0.5);
      float c = t.r * 256.0 + t.g;
      int f = int(t.b) & 3;
      bool soft = ((int(u_cutm.x) >> u_mat) & 1) != 0, big = u_cutm.y > 0.0 && 2.0 * v_r > u_cutm.y;
      if (c < 65535.0 && (!soft || (f & (big ? 2 : 1)) != 0) && v_map.z >= c / 16.0 - 2048.0) discard;
    }
  }
  vec3 n = normalize(cross(dFdx(v_w), dFdy(v_w)));
  vec2 uv = v_map.xy / 10160.0 + 0.0503937;
  float rv = texture(u_red, uv).r;
  vec3 alb;
  if (u_mat == 0) {
    float h = clamp(n.y * 0.6 + 0.4, 0.0, 1.0);
    alb = mix(mix(u_rock[0], u_rock[1], h), mix(vec3(0.07, 0.025, 0.012), vec3(0.44, 0.19, 0.09), h), rv);
  } else if (u_mat == 1) {
    alb = vec3(0.3185, 0.2961, 0.2623);
  } else if (u_mat == 2) {
    alb = vec3(0.4200, 0.3434, 0.2519);
  } else if (u_mat == 3) {
    alb = vec3(0.40, 0.41, 0.42);
  } else if (u_mat == 4) {
    alb = vec3(0.4470, 0.2961, 0.1470);
  } else if (u_mat == 5) {
    alb = mix(vec3(0.72, 0.52, 0.33), vec3(0.58, 0.17, 0.05), rv);
  } else {
    alb = vec3(0.6105, 0.7230, 0.8228);
  }
  alb += 0.3 * texture(u_rad, uv).r * (vec3(0.62, 0.68, 0.30) - alb);
  o = vec4(gridded(shade(alb, n, v_w, u_eye, u_fog), v_w.xz), 1.0);
}`;

const NEAR_MAX_M = 2600;
const NEAR_KEEP = 12;

interface Lib { meta: GMeta; all: Uint8Array; T: Float32Array; R: Float32Array; MI: Uint16Array }
const libs = new Map<string, Promise<Lib>>();
let halfs: Float32Array | undefined;

function half(): Float32Array {
  if (halfs) return halfs;
  halfs = new Float32Array(65536);
  for (let h = 0; h < 65536; h++) {
    const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
    halfs[h] = e === 0 ? s * f * 5.960464477539063e-8 : e === 31 ? s * Infinity : s * (1 + f / 1024) * 2 ** (e - 15);
  }
  return halfs;
}

function records(all: Uint8Array, at: number, nr: number) {
  const dv = new DataView(all.buffer, all.byteOffset + at, nr * 32), hf = half();
  const T = new Float32Array(nr * 3), R = new Float32Array(nr * 9), MI = new Uint16Array(nr);
  for (let k = 0; k < nr; k++) {
    const o = k * 32;
    T[k * 3] = dv.getFloat32(o, true); T[k * 3 + 1] = dv.getFloat32(o + 4, true); T[k * 3 + 2] = dv.getFloat32(o + 8, true);
    for (let j = 0; j < 9; j++) R[k * 9 + j] = hf[dv.getUint16(o + 12 + j * 2, true)];
    MI[k] = dv.getUint16(o + 30, true);
  }
  return { T, R, MI };
}

async function readLib(url: string): Promise<Lib> {
  const meta = await json<GMeta>(url);
  const parts = await Promise.all(meta.chunks.map((c) => binary(`./data/${c}`)));
  const all = new Uint8Array(parts.reduce((a, q) => a + q.length, 0));
  let at = 0;
  for (const q of parts) { all.set(q, at); at += q.length; }
  return { meta, all, ...records(all, meta.vbytes + meta.ibytes, meta.count) };
}

function library(url: string): Promise<Lib> {
  let p = libs.get(url);
  if (!p) {
    p = readLib(url);
    libs.set(url, p);
    p.catch(() => libs.delete(url));
  }
  return p;
}

type Loc = Record<string, number>;
type Uni = Record<string, WebGLUniformLocation | null>;

class Pack {
  readonly meta: GMeta;
  private rows: Float32Array;
  private sph: Float32Array;
  private cells: number[][] = [];
  private mesh: Uint16Array;
  private stage: Float32Array;
  private pick: Int32Array;
  private bufs: Bufs[];
  private owned: boolean;
  private ibuf: WebGLBuffer;
  private vao: WebGLVertexArrayObject;

  constructor(private gl: WebGL2RenderingContext, loc: Loc, lib: Lib, layout?: number, shared?: Bufs[]) {
    const { meta, all, T, R, MI } = lib;
    this.meta = meta;
    const runs: number[][] = meta.sets && meta.place && meta.fixed
      ? [[meta.fixed[0], meta.fixed[1], 0, 0, 0, 0], ...(meta.place[String(layout ?? 0).padStart(2, '0')] ?? []).map(([s, x, y, z, yaw]) => [meta.sets![s][0], meta.sets![s][1], x, y, z, yaw])]
      : [[0, meta.count, 0, 0, 0, 0]];
    const n = runs.reduce((a, r) => a + r[1], 0), cs = meta.cell, nc = Math.max(1, Math.ceil(MAP_M / cs));
    const rows = new Float32Array(n * 12), sph = new Float32Array(n * 4), mesh = new Uint16Array(n), cell = new Int32Array(n);
    let k = 0;
    for (const [start, count, X, Y, Z, yaw] of runs) {
      const a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      for (let i = start; i < start + count; i++, k++) {
        const t = i * 3, r = i * 9, M = meta.meshes[MI[i]], ct = M.ctr;
        const x0 = R[r] * c - R[r + 1] * s, y0 = R[r] * s + R[r + 1] * c, z0 = R[r + 2];
        const x1 = R[r + 3] * c - R[r + 4] * s, y1 = R[r + 3] * s + R[r + 4] * c, z1 = R[r + 5];
        const x2 = R[r + 6] * c - R[r + 7] * s, y2 = R[r + 6] * s + R[r + 7] * c, z2 = R[r + 8];
        const wx = T[t] * c - T[t + 1] * s + X, wy = T[t] * s + T[t + 1] * c + Y, wz = T[t + 2] + Z;
        const o = k * 12, b = k * 4;
        rows[o] = x0; rows[o + 1] = x1; rows[o + 2] = x2; rows[o + 3] = wx;
        rows[o + 4] = y0; rows[o + 5] = y1; rows[o + 6] = y2; rows[o + 7] = wy;
        rows[o + 8] = z0; rows[o + 9] = z1; rows[o + 10] = z2; rows[o + 11] = wz;
        const cx = x0 * ct[0] + x1 * ct[1] + x2 * ct[2] + wx;
        const cy = y0 * ct[0] + y1 * ct[1] + y2 * ct[2] + wy;
        sph[b] = cx; sph[b + 1] = cy; sph[b + 2] = z0 * ct[0] + z1 * ct[1] + z2 * ct[2] + wz;
        sph[b + 3] = M.r * Math.sqrt(Math.max(x0 * x0 + y0 * y0 + z0 * z0, x1 * x1 + y1 * y1 + z1 * z1, x2 * x2 + y2 * y2 + z2 * z2));
        mesh[k] = MI[i];
        cell[k] = Math.min(nc - 1, Math.max(0, Math.floor(cy / cs))) * nc + Math.min(nc - 1, Math.max(0, Math.floor(cx / cs)));
      }
    }
    const cnt = new Int32Array(nc * nc + 1);
    for (let j = 0; j < n; j++) cnt[cell[j] + 1]++;
    for (let j = 0; j < nc * nc; j++) cnt[j + 1] += cnt[j];
    const pos = cnt.slice(0, nc * nc);
    this.rows = new Float32Array(n * 12);
    this.sph = new Float32Array(n * 4);
    this.mesh = new Uint16Array(n);
    for (let j = 0; j < n; j++) {
      const d = pos[cell[j]]++;
      for (let q = 0; q < 12; q++) this.rows[d * 12 + q] = rows[j * 12 + q];
      for (let q = 0; q < 4; q++) this.sph[d * 4 + q] = sph[j * 4 + q];
      this.mesh[d] = mesh[j];
    }
    for (let j = 0; j < nc * nc; j++) {
      const a = cnt[j], b = cnt[j + 1];
      if (a === b) continue;
      let lo = Infinity, hi = -Infinity, rmax = 0;
      for (let e = a; e < b; e++) {
        const z = this.sph[e * 4 + 2], r = this.sph[e * 4 + 3];
        lo = Math.min(lo, z - r); hi = Math.max(hi, z + r); rmax = Math.max(rmax, r);
      }
      this.cells.push([(j % nc) * cs, Math.floor(j / nc) * cs, lo, hi, rmax, a, b - a]);
    }
    this.stage = new Float32Array(n * 12);
    this.pick = new Int32Array(n);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.owned = !shared;
    this.bufs = shared ?? [upload(gl, all, meta.vbytes, meta.ibytes)];
    const b0 = this.bufs.find(Boolean);
    if (b0) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b0.ibo);
    this.ibuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.stage.byteLength, gl.DYNAMIC_DRAW);
    for (const a of ['a_r0', 'a_r1', 'a_r2']) { gl.enableVertexAttribArray(loc[a]); gl.vertexAttribDivisor(loc[a], 1); }
    gl.enableVertexAttribArray(loc.a_pos);
    gl.bindVertexArray(null);
  }

  draw(loc: Loc, u: Uni, planes: number[][], eye: number[], focal: number, minPx: number): number {
    const gl = this.gl, M = this.meta, rows = this.rows, sph = this.sph, stage = this.stage, pick = this.pick;
    const nm = M.meshes.length, counts = new Int32Array(nm * 3);
    let vis = 0;
    for (const c of this.cells) {
      const cxm = c[0] + M.cell / 2, cym = c[1] + M.cell / 2, czm = (c[2] + c[3]) / 2;
      const rad = Math.hypot(M.cell / 2, M.cell / 2, (c[3] - c[2]) / 2) + c[4];
      let inside = true;
      for (const p of planes) if (p[0] * cxm + p[1] * czm + p[2] * cym + p[3] < -rad) { inside = false; break; }
      if (!inside) continue;
      const dc = Math.max(1, Math.hypot(cxm - eye[0], czm - eye[1], cym - eye[2]) - rad);
      if ((c[4] * focal) / dc < minPx) continue;
      for (let k = c[5], e = c[5] + c[6]; k < e; k++) {
        const b = k * 4, x = sph[b], y = sph[b + 2], z = sph[b + 1], r = sph[b + 3];
        let ok = true;
        for (const p of planes) if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) { ok = false; break; }
        if (!ok) continue;
        const d = Math.max(1, Math.hypot(x - eye[0], y - eye[1], z - eye[2]) - r), s = (r * focal) / d;
        if (s < minPx) continue;
        const m = this.mesh[k], nl = M.meshes[m].lods.length;
        const lod = Math.min(nl - 1, s > 160 ? 0 : s > 40 ? 1 : 2);
        pick[vis++] = k * 4 + lod;
        counts[m * 3 + lod]++;
      }
    }
    if (!vis) return 0;
    const starts = new Int32Array(nm * 3);
    let acc = 0;
    for (let i = 0; i < nm * 3; i++) { starts[i] = acc; acc += counts[i]; }
    const fill = starts.slice();
    for (let j = 0; j < vis; j++) {
      const k = pick[j] >> 2, lod = pick[j] & 3, slot = fill[this.mesh[k] * 3 + lod]++;
      stage.set(rows.subarray(k * 12, k * 12 + 12), slot * 12);
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, stage, 0, acc * 12);
    let tris = 0, bound = -1;
    for (let i = 0; i < nm * 3; i++) {
      const cnt = counts[i];
      if (!cnt) continue;
      const mesh = M.meshes[(i / 3) | 0], L = mesh.lods[i % 3], B = this.bufs[mesh.b ?? 0];
      if ((mesh.b ?? 0) !== bound) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.ibo); bound = mesh.b ?? 0; }
      gl.bindBuffer(gl.ARRAY_BUFFER, B.vbo);
      gl.vertexAttribPointer(loc.a_pos, 3, gl.SHORT, true, 8, L.v);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
      const base = starts[i] * 48;
      gl.vertexAttribPointer(loc.a_r0, 4, gl.FLOAT, false, 48, base);
      gl.vertexAttribPointer(loc.a_r1, 4, gl.FLOAT, false, 48, base + 16);
      gl.vertexAttribPointer(loc.a_r2, 4, gl.FLOAT, false, 48, base + 32);
      gl.uniform3fv(u.u_min, L.min);
      gl.uniform3fv(u.u_scale, L.scale);
      gl.uniform1i(u.u_mat, mesh.mat);
      gl.uniform1f(u.u_mr, mesh.r);
      gl.drawElementsInstanced(gl.TRIANGLES, L.c, gl.UNSIGNED_SHORT, L.i, cnt);
      tris += (L.c / 3) * cnt;
    }
    gl.bindVertexArray(null);
    return tris;
  }

  dispose() {
    const gl = this.gl;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.ibuf);
    if (this.owned) for (const b of this.bufs) { gl.deleteBuffer(b.vbo); gl.deleteBuffer(b.ibo); }
  }
}

function upload(gl: WebGL2RenderingContext, all: Uint8Array, vbytes: number, ibytes: number): Bufs {
  const vbo = gl.createBuffer()!, ibo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(all.buffer, all.byteOffset, vbytes), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(all.buffer, all.byteOffset + vbytes, ibytes), gl.STATIC_DRAW);
  return { vbo, ibo };
}

export class Geo {
  ready = false;
  drawn = 0;
  private disposed = false;
  private base?: Pack;
  private near = new Map<string, Pack | null>();
  private failed = new Map<string, number>();
  private detail?: GDetail;
  private place: number[][] = [];
  private bundles = new Map<number, Promise<Bufs>>();
  private shared: Bufs[] = [];
  private redraw: () => void = () => {};
  private prog: WebGLProgram;
  private red?: WebGLTexture;
  private rad?: WebGLTexture;
  private loc: Loc = {};
  private u: Uni = {};
  private clip = [0, 0, 0, 0];
  private rock = ROCK;
  flat = 0;
  grid: GridShape | null = null;
  cut: { tex: WebGLTexture | null; r: number[]; caps: Caps | null; hold?: number[] } | null = null;
  fog = 0;
  soft = 0;
  big = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = program(gl, VS, FS);
    for (const a of ['a_pos', 'a_r0', 'a_r1', 'a_r2']) this.loc[a] = gl.getAttribLocation(this.prog, a);
    for (const n of ['u_min', 'u_scale', 'u_vp', 'u_mat', 'u_red', 'u_rad', 'u_eye', 'u_span', 'u_fog', 'u_clip', 'u_mr', 'u_cut', 'u_cutr', 'u_cutm', 'u_flat', 'u_rock']) this.u[n] = gl.getUniformLocation(this.prog, n);
  }

  async load(url: string, onReady: () => void, opts: { layout?: number; masks?: boolean; clip?: number[]; polar?: boolean } = {}) {
    const gl = this.gl, masks = opts.masks !== false;
    this.clip = opts.clip ?? [0, 0, MAP_M, MAP_M];
    this.rock = opts.polar ? POLAR_ROCK : ROCK;
    const [lib, red, rad] = await Promise.all([
      library(url),
      masks ? loadImage('./data/redness_mask.png') : null,
      masks ? loadImage('./data/radiation_mask.png') : null,
    ]);
    if (this.disposed) return;
    this.base = new Pack(gl, this.loc, lib, opts.layout);
    this.detail = lib.meta.detail;
    this.place = lib.meta.place?.[String(opts.layout ?? 0).padStart(2, '0')] ?? [];
    this.redraw = onReady;
    const mask = (img: HTMLImageElement | null) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.red = mask(red);
    this.rad = mask(rad);
    this.ready = true;
    onReady();
  }

  update(x: number, y: number, dist: number) {
    const D = this.detail;
    if (!D || this.disposed || dist > NEAR_MAX_M) return;
    const reach = Math.min(Math.max(dist * 0.9, 350), 1400), n = Math.max(1, Math.round(MAP_M / D.cell));
    const want: [string, number][] = [];
    for (let cy = 0; cy < n; cy++) for (let cx = 0; cx < n; cx++) {
      const key = `${cx}_${cy}`;
      if (!D.sectors[key]) continue;
      const dx = Math.max(cx * D.cell - x, 0, x - (cx + 1) * D.cell), dy = Math.max(cy * D.cell - y, 0, y - (cy + 1) * D.cell);
      const d = Math.hypot(dx, dy);
      if (d <= reach) want.push([key, d]);
    }
    if (D.sets) this.place.forEach(([s, X, Y, , yaw], i) => {
      const S = D.sets![String(s)];
      if (!S) return;
      const a = (yaw * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
      const d = Math.max(0, Math.hypot(X + S.ctr[0] * c - S.ctr[1] * sn - x, Y + S.ctr[0] * sn + S.ctr[1] * c - y) - S.r);
      if (d <= reach) want.push([`p${i}`, d]);
    });
    want.sort((a, b) => a[1] - b[1]);
    const now = performance.now();
    for (const [key] of want) {
      if (this.near.has(key) || now - (this.failed.get(key) ?? -Infinity) < 15000) continue;
      this.near.set(key, null);
      const at = key[0] === 'p' ? this.place[+key.slice(1)] : null;
      const S = at ? D.sets![String(at[0])] : D.sectors[key];
      Promise.all([binary(`./data/${S.file}`), ...S.b.map((b) => this.bundle(b))]).then(([raw]) => {
        if (this.disposed || this.near.get(key) !== null) return;
        const r = records(raw as Uint8Array, 0, S.count);
        const meta: GMeta = { vbytes: 0, ibytes: 0, count: S.count, cell: 100, chunks: [], meshes: D.meshes, ...(at ? { fixed: [0, 0], sets: [[0, S.count]], place: { '00': [[0, at[1], at[2], at[3], at[4]]] } } : {}) };
        this.near.set(key, new Pack(this.gl, this.loc, { meta, all: raw as Uint8Array, ...r }, 0, this.shared));
        this.redraw();
      }, () => {
        if (this.near.get(key) === null) this.near.delete(key);
        this.failed.set(key, performance.now());
      });
    }
    if (this.near.size > NEAR_KEEP) {
      const keep = new Set(want.map((w) => w[0]));
      for (const [key, p] of this.near) {
        if (this.near.size <= NEAR_KEEP) break;
        if (keep.has(key) || !p) continue;
        p.dispose();
        this.near.delete(key);
      }
    }
  }

  private bundle(b: number): Promise<Bufs> {
    let p = this.bundles.get(b);
    if (!p) {
      const B = this.detail!.bundles[b];
      p = binary(`./data/${B.file}`).then((all) => {
        if (this.disposed) throw new Error('disposed');
        const bufs = upload(this.gl, all, B.vbytes, B.ibytes);
        this.shared[b] = bufs;
        return bufs;
      });
      this.bundles.set(b, p);
      p.catch(() => this.bundles.delete(b));
    }
    return p;
  }

  caps(px: Uint8Array, w: number, h: number, x0: number, y0: number, mpp: number, fill: number | null): Caps | null {
    const out: number[][] = [[], [], [], [], [], [], [], []];
    let lo = Infinity;
    const emit = (q: number[], j1: number) => {
      const ax = x0 + q[0] * mpp, bx = x0 + q[1] * mpp, ay = y0 + q[2] * mpp, by = y0 + j1 * mpp, z = q[3] / 16 - 2048;
      out[q[4]].push(ax, ay, z, bx, ay, z, bx, by, z, ax, ay, z, bx, by, z, ax, by, z);
    };
    let open = new Map<number, number[]>();
    for (let j = 0; j < h; j++) {
      const next = new Map<number, number[]>();
      for (let i = 0; i < w;) {
        const k = (j * w + i) * 3, b = px[k + 2];
        if (px[k] !== 255 || px[k + 1] !== 255) lo = Math.min(lo, (px[k] << 8) | px[k + 1]);
        if (!(b & 4)) { i++; continue; }
        const c = (px[k] << 8) | px[k + 1];
        let e = i + 1;
        for (; e < w; e++) { const q = (j * w + e) * 3; if ((px[q + 2] & 0xfc) !== (b & 0xfc) || ((px[q] << 8) | px[q + 1]) !== c) break; }
        const key = ((i * 16384 + e) * 65536 + c) * 8 + ((b >> 3) & 7), q = open.get(key);
        if (q) { open.delete(key); next.set(key, q); } else next.set(key, [i, e, j, c, (b >> 3) & 7]);
        i = e;
      }
      for (const q of open.values()) emit(q, j);
      open = next;
    }
    for (const q of open.values()) emit(q, h);
    const base: number[] = [];
    if (fill !== null && lo < Infinity) {
      const z = Math.min(fill, lo / 16 - 2048 - 1.5) - 1, ax = x0, bx = x0 + w * mpp, ay = y0, by = y0 + h * mpp;
      base.push(ax, ay, z, bx, ay, z, bx, by, z, ax, ay, z, bx, by, z, ax, by, z);
    }
    const total = out.reduce((a, v) => a + v.length, base.length);
    if (!total) return null;
    const all = new Float32Array(total), runs: number[][] = [];
    let at = 0;
    out.forEach((v, m) => { if (v.length) { all.set(v, at); runs.push([m, at / 3, v.length / 3, 0]); at += v.length; } });
    if (base.length) { all.set(base, at); runs.push([5, at / 3, base.length / 3, 1]); }
    const gl = this.gl, vao = gl.createVertexArray()!, vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(this.loc.a_pos);
    gl.vertexAttribPointer(this.loc.a_pos, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    return { vao, vbo, runs };
  }

  freeCaps(c: Caps) {
    this.gl.deleteVertexArray(c.vao);
    this.gl.deleteBuffer(c.vbo);
  }

  dispose() {
    const gl = this.gl;
    this.disposed = true;
    this.ready = false;
    this.base?.dispose();
    for (const p of this.near.values()) p?.dispose();
    this.near.clear();
    for (const b of this.shared) if (b) { gl.deleteBuffer(b.vbo); gl.deleteBuffer(b.ibo); }
    this.shared = [];
    for (const t of [this.red, this.rad]) if (t) gl.deleteTexture(t);
  }

  draw(vp: Float32Array, eye: number[], focal: number, span: number, dist = 0) {
    if (!this.ready || !this.base) return;
    const gl = this.gl;
    const planes: number[][] = [];
    const row = (i: number) => [vp[i], vp[4 + i], vp[8 + i], vp[12 + i]];
    const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
    for (const [a, s] of [[r0, 1], [r0, -1], [r1, 1], [r1, -1], [r2, 1], [r2, -1]] as [number[], number][]) {
      const p = [r3[0] + s * a[0], r3[1] + s * a[1], r3[2] + s * a[2], r3[3] + s * a[3]];
      const len = Math.hypot(p[0], p[1], p[2]);
      planes.push(p.map((x) => x / len));
    }
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.u_vp, false, vp);
    gl.uniform3fv(this.u.u_eye, eye);
    gl.uniform1f(this.u.u_span, span);
    gl.uniform1f(this.u.u_fog, this.fog || span);
    gl.uniform4fv(this.u.u_clip, this.clip);
    gl.uniform1f(this.u.u_flat, this.flat);
    gl.uniform3fv(this.u.u_rock, this.rock);
    setGrid(gl, this.prog, this.grid, span);
    const c = this.cut;
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, c?.tex ?? null);
    gl.uniform1i(this.u.u_cut, 8);
    gl.uniform4f(this.u.u_cutr, c ? c.r[0] : 0, c ? c.r[1] : 0, c ? c.r[2] : 1, c ? (c.tex ? 1 : 2) : 0);
    gl.uniform4f(this.u.u_cutm, this.soft, this.big, c?.hold?.[0] ?? 0, c?.hold?.[1] ?? 0);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.red!);
    gl.uniform1i(this.u.u_red, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.rad!);
    gl.uniform1i(this.u.u_rad, 3);
    gl.activeTexture(gl.TEXTURE0);
    let tris = this.base.draw(this.loc, this.u, planes, eye, focal, 1.5);
    if (dist <= NEAR_MAX_M) for (const p of this.near.values()) if (p) tris += p.draw(this.loc, this.u, planes, eye, focal, 2);
    if (c?.caps) {
      gl.uniform4f(this.u.u_cutr, 0, 0, 1, 0);
      gl.uniform3f(this.u.u_min, -1, -1, -1);
      gl.uniform3f(this.u.u_scale, 2, 2, 2);
      gl.uniform1f(this.u.u_mr, 0);
      gl.bindVertexArray(c.caps.vao);
      gl.vertexAttrib4f(this.loc.a_r0, 1, 0, 0, 0);
      gl.vertexAttrib4f(this.loc.a_r1, 0, 1, 0, 0);
      gl.vertexAttrib4f(this.loc.a_r2, 0, 0, 1, 0);
      for (const [m, first, count, base] of c.caps.runs) {
        if (base) setGrid(gl, this.prog, null, span);
        gl.uniform1i(this.u.u_mat, m);
        gl.drawArrays(gl.TRIANGLES, first, count);
        tris += count / 3;
      }
      gl.bindVertexArray(null);
    }
    this.drawn = tris;
  }
}
