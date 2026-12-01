import { program, loadImage, bundleTiles, texture, type TileSource } from './gl';
import { blob } from './data';
import { MAP_M, Terrain } from './coords';
import type { Layer, MapData, Pick } from './types';
import type { Markers } from './markers';
import { Geo } from './geo';
import { HAZ_GLSL, Lines, type HazOn } from './hazard';
import { Lod, mesh, tiles, INST_W, TILE } from './lod';

const TERRAIN_VS = `#version 300 es
uniform highp sampler2D u_h;
uniform highp usampler2D u_inst;
uniform mat4 u_vp;
uniform float u_size;
uniform vec3 u_eye;
uniform vec2 u_hg;
uniform ivec4 u_lod;
uniform ivec2 u_at;
uniform float u_lam;
out vec2 v_uv;
out vec3 v_nrm;
out vec3 v_w;
int last;
float node(ivec2 q) { return texelFetch(u_h, clamp(q, ivec2(0), ivec2(last)), 0).r; }
vec2 slope(ivec2 q) {
  ivec2 a = max(q - 1, ivec2(0)), b = min(q + 1, ivec2(last));
  return vec2(node(ivec2(b.x, q.y)) - node(ivec2(a.x, q.y)), node(ivec2(q.x, b.y)) - node(ivec2(q.x, a.y))) / (vec2(b - a) * u_hg.x);
}
void main() {
  last = int(u_hg.y) - 1;
  int k = u_at.x + gl_InstanceID, side = u_lod.x, s = u_lod.y, lv = u_lod.z, mask = u_lod.w;
  ivec2 l = ivec2(gl_VertexID % side, gl_VertexID / side);
  ivec2 p = min(ivec2(texelFetch(u_inst, ivec2(k & ${INST_W - 1}, k >> ${Math.log2(INST_W)}), 0).xy) + l * s, ivec2(last));
  float h = node(p);
  vec2 g = slope(p);
  vec3 w = vec3(float(p.x) * u_hg.x, h, float(p.y) * u_hg.x);
  bool e = (l.x == 0 && (mask & 1) != 0) || (l.x == side - 1 && (mask & 2) != 0) || (l.y == 0 && (mask & 4) != 0) || (l.y == side - 1 && (mask & 8) != 0);
  int m = e ? 2 * s : s;
  if (e) lv++;
  ivec2 o = ivec2(notEqual(p & m, ivec2(0)));
  if (lv < u_at.y && o.x + o.y > 0) {
    float t = clamp(2.0 * (log2(max(distance(w, u_eye) * u_lam, 1e-6)) - float(lv)) + 1.0, 0.0, 1.0);
    if (t > 0.0) {
      ivec2 d = o.x == 1 ? ivec2(m, -m * o.y) : ivec2(0, m);
      w.y = mix(h, 0.5 * (node(p + d) + node(p - d)), t);
      g = mix(g, 0.5 * (slope(p + d) + slope(p - d)), t);
    }
  }
  v_nrm = normalize(vec3(-g.x, 1.0, -g.y));
  v_uv = w.xz / u_size;
  v_w = w;
  gl_Position = u_vp * vec4(w, 1.0);
}`;

const TERRAIN_FS = `#version 300 es
precision highp float;
${HAZ_GLSL}
uniform sampler2D u_tex;
uniform sampler2D u_hole;
uniform sampler2D u_ov;
uniform vec3 u_eye;
uniform float u_size;
uniform vec2 u_hf;
in vec2 v_uv;
in vec3 v_nrm;
in vec3 v_w;
out vec4 o;
void main() {
  vec2 hs = vec2(textureSize(u_hole, 0));
  if (hs.x > 1.0 && texture(u_hole, ((v_w.xz - u_hf.x) * (hs - 1.0) / u_hf.y + 0.5) / hs).r > 0.5) discard;
  vec3 base = texture(u_tex, v_uv).rgb;
  float l = max(dot(normalize(v_nrm), vec3(0.5726, 0.3879, 0.5726)), 0.0);
  vec3 c = base * (0.84 + 0.26 * l);
  vec4 ov = texture(u_ov, v_uv);
  c = c * (1.0 - ov.a) + ov.rgb;
  if (u_hazOn.x + u_hazOn.y > 0.5) {
    vec4 hz = hazard(v_w.xz, v_uv, max(length(dFdx(v_w.xz)), length(dFdy(v_w.xz))));
    c = c * (1.0 - hz.a) + hz.rgb;
  }
  float f = 1.0 - exp(-distance(v_w, u_eye) / (u_size * 1.1));
  o = vec4(mix(c, vec3(0.80, 0.70, 0.58), f * 0.55), 1.0);
}`;

const OV_VS = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const OV_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_alpha;
in vec2 v_uv;
out vec4 o;
void main() { o = texture(u_tex, v_uv) * u_alpha; }`;

const OV_SIZE = 2048;

type M4 = Float32Array;
function mul(a: M4, b: M4): M4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function persp(fov: number, asp: number, n: number, f: number): M4 {
  const t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
  o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
  return o;
}
function lookAt(e: number[], c: number[]): M4 {
  const z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]);
  const x = norm(cross([0, 1, 0], z));
  const y = cross(z, x);
  const o = new Float32Array(16);
  o.set([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  return o;
}
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

export class View3D {
  tx = MAP_M / 2;
  ty = MAP_M / 2;
  tz = NaN;
  dist = MAP_M * 0.935;
  yaw = 0.35;
  pitch = 0.62;
  w = 1;
  h = 1;
  dpr = 1;
  layers = new Set<string>();
  selected: Pick | null = null;
  pin: { x: number; y: number; z?: number } | null = null;
  overlays?: Map<string, number>;
  overlayTex?: (name: string) => WebGLTexture | undefined;
  haz: HazOn = { q: true, d: true };
  private hazTex: WebGLTexture | null = null;
  private lines: Lines | null = null;
  private ovProg!: WebGLProgram;
  private ovTex!: WebGLTexture;
  private ovFbo!: WebGLFramebuffer;
  private ovKey = '';
  private vp: M4 = new Float32Array(16);
  private tProg!: WebGLProgram;
  private hTex!: WebGLTexture;
  private drape!: WebGLTexture;
  private holeTex!: WebGLTexture;
  private idx: WebGLBuffer | null = null;
  private instTex: WebGLTexture | null = null;
  private lod: Lod | null = null;
  private emptyVao!: WebGLVertexArrayObject;
  private inited = false;
  private order: Layer[];
  private pending = 0;
  private eye = [0, 0, 0];
  readonly geo: Geo;
  private disposed = false;

  constructor(private gl: WebGL2RenderingContext, private data: MapData, private terrain: Terrain, private all: Layer[], private markers: Markers, private src: TileSource, private redraw: () => void) {
    this.geo = new Geo(gl);
    this.order = [...all].sort((a, b) => a.size - b.size);
  }

  get drawn() { return { verts: this.lod?.verts ?? 0, tris: this.lod?.tris ?? 0, draws: this.lod?.batches.length ?? 0 }; }

  private init() {
    const gl = this.gl, terrain = this.terrain;
    this.tProg = program(gl, TERRAIN_VS, TERRAIN_FS);
    this.hTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.hTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, terrain.n, terrain.n, 0, gl.RED, gl.FLOAT, terrain.h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.emptyVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.emptyVao);
    if (!this.data.terrain.none) {
      const T = tiles(terrain.h, terrain.n), M = mesh(T.top);
      this.lod = new Lod(T, terrain.step, M);
      this.idx = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, M.idx, gl.STATIC_DRAW);
      this.instTex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.instTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16UI, INST_W, this.lod.inst.length / (2 * INST_W));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    this.holeTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.holeTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const size = 4096;
    this.drape = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.drape);
    gl.texStorage2D(gl.TEXTURE_2D, 1 + Math.log2(size), gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.ovProg = program(gl, OV_VS, OV_FS);
    if (this.data.exits?.length) this.lines = new Lines(gl, this.data.exits.map((e) => e.path));
    this.ovTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.ovTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, OV_SIZE, OV_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.ovFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ovFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.ovTex, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    this.inited = true;
  }

  private composeOverlays() {
    const gl = this.gl, list = [...(this.overlays ?? [])].map(([n, a]) => [n, a, this.overlayTex?.(n)] as const);
    const key = list.map(([n, a, t]) => `${n}:${a}:${t ? 1 : 0}`).join('|');
    if (key === this.ovKey) return;
    this.ovKey = key;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ovFbo);
    gl.viewport(0, 0, OV_SIZE, OV_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.ovProg);
    gl.bindVertexArray(this.emptyVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(this.ovProg, 'u_tex'), 0);
    const uA = gl.getUniformLocation(this.ovProg, 'u_alpha');
    for (const [, a, t] of list) {
      if (!t) continue;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1f(uA, a);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
  }

  loadDrape() {
    if (!this.inited) this.init();
    const dd = this.data.world === 'dd', n2 = String(this.data.layout ?? 0).padStart(2, '0');
    const geo = this.data.geo ? `./${this.data.geo}` : this.data.terrain.none ? '' : dd ? './data/geo/dd.json' : './data/geo/hagga.json';
    if (geo) this.geo.load(geo, this.redraw, { layout: +n2, masks: !this.data.world, clip: this.data.terrain.none ? [0, 0, MAP_M, MAP_M] : undefined });
    if (this.data.terrain.none) return;
    const hz = this.data.hazards;
    if (hz) loadImage(`./${hz.tex}`).then((img) => {
      if (this.disposed) return;
      this.hazTex = texture(this.gl, img, false);
      this.redraw();
    }, () => {});
    const holes = this.data.terrain.holes;
    if (holes) loadImage('./' + holes).then((img) => {
      if (this.disposed) return;
      gl.bindTexture(gl.TEXTURE_2D, this.holeTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, img);
      this.redraw();
    }, () => {});
    const t = this.data.tiles.tile, n = 4096 / t, z = Math.round(Math.log2(n)), gl = this.gl;
    this.pending = n * n;
    const own = new Set(this.data.tiles.drape ?? []), dsrc = this.data.tiles.drapeBundle ? bundleTiles(this.data.tiles.drapeBundle) : null;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const tile = dsrc ? dsrc.tile(z, x, y) : own.has(`${x}_${y}`) ? blob(`./tiles/drape/${z}/${x}_${y}.webp`).then((b) => createImageBitmap(b)) : this.src.tile(z, x, y);
      tile.then((img) => {
        if (!this.disposed) {
          gl.bindTexture(gl.TEXTURE_2D, this.drape);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x * t, y * t, gl.RGBA, gl.UNSIGNED_BYTE, img);
          if (--this.pending === 0) gl.generateMipmap(gl.TEXTURE_2D);
          this.redraw();
        }
        img.close();
      });
    }
  }

  dispose() {
    const gl = this.gl;
    this.disposed = true;
    this.geo.dispose();
    this.lines?.dispose();
    if (!this.inited) return;
    gl.deleteTexture(this.hTex);
    gl.deleteTexture(this.drape);
    gl.deleteTexture(this.holeTex);
    gl.deleteTexture(this.ovTex);
    if (this.hazTex) gl.deleteTexture(this.hazTex);
    gl.deleteFramebuffer(this.ovFbo);
    if (this.idx) gl.deleteBuffer(this.idx);
    if (this.instTex) gl.deleteTexture(this.instTex);
    gl.deleteVertexArray(this.emptyVao);
  }

  resize(w: number, h: number, dpr: number) {
    if (w < 2 || h < 2) return;
    this.w = w; this.h = h; this.dpr = dpr;
  }

  focus(x: number, y: number, z?: number) { this.tx = x; this.ty = y; this.tz = z ?? NaN; }

  orbit(dx: number, dy: number) {
    this.yaw -= dx * 0.005;
    this.pitch = Math.min(1.45, Math.max(0.12, this.pitch + dy * 0.004));
  }

  pan(dx: number, dy: number) {
    if (!Number.isFinite(this.tz)) this.tz = this.terrain.at(this.tx, this.ty);
    const s = (Math.max(this.dist, 150) / this.h) * 0.9;
    const c = Math.cos(this.yaw), si = Math.sin(this.yaw);
    this.tx = Math.min(Math.max(this.tx - (dx * c + dy * si) * s, 0), MAP_M);
    this.ty = Math.min(Math.max(this.ty + (dx * si - dy * c) * s, 0), MAP_M);
    this.settle();
  }

  private settle() {
    const at = (x: number, y: number) => this.terrain.at(Math.min(Math.max(x, 0), MAP_M), Math.min(Math.max(y, 0), MAP_M));
    const cp = Math.cos(this.pitch), d = [cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)];
    const e = [this.tx + this.dist * d[0], this.tz + this.dist * d[1], this.ty + this.dist * d[2]];
    const floor = at(e[0], e[2]) + Math.max(15, this.dist * 0.04);
    if (e[1] < floor) { this.tz += floor - e[1]; e[1] = floor; }
    const step = Math.max(4, this.dist / 256), far = Math.min(this.dist * 3, MAP_M * 1.72);
    const below = (t: number) => {
      const x = e[0] - d[0] * t, y = e[2] - d[2] * t;
      return x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M && e[1] - d[1] * t <= this.terrain.at(x, y);
    };
    for (let t = step, prev = 0; t <= far; prev = t, t += step) {
      if (!below(t)) continue;
      let lo = prev, hi = t;
      for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (below(m)) hi = m; else lo = m; }
      this.tx = e[0] - d[0] * hi; this.tz = e[1] - d[1] * hi; this.ty = e[2] - d[2] * hi; this.dist = hi;
      return;
    }
  }

  zoom(f: number) { this.dist = Math.min(Math.max(this.dist * f, Math.min(150, this.dist)), MAP_M * 1.72); }

  private matrix(): M4 {
    const th = Number.isFinite(this.tz) ? this.tz : this.terrain.at(this.tx, this.ty);
    const e = [this.tx + this.dist * Math.cos(this.pitch) * Math.sin(this.yaw), th + this.dist * Math.sin(this.pitch), this.ty + this.dist * Math.cos(this.pitch) * Math.cos(this.yaw)];
    this.eye = e;
    const p = persp(0.75, this.w / this.h, Math.max(5, this.dist * 0.02), this.dist * 6 + MAP_M * 1.5);
    return mul(p, lookAt(e, [this.tx, th, this.ty]));
  }

  project(x: number, y: number, z: number): [number, number, number] {
    const m = this.vp;
    const cx = m[0] * x + m[4] * z + m[8] * y + m[12];
    const cy = m[1] * x + m[5] * z + m[9] * y + m[13];
    const cw = m[3] * x + m[7] * z + m[11] * y + m[15];
    return [(cx / cw * 0.5 + 0.5) * this.w, (1 - (cy / cw * 0.5 + 0.5)) * this.h, cw];
  }

  private px(L: Layer) { return L.size * 0.9; }

  screenOf(L: Layer, i: number): [number, number, number] {
    const p = L.points[i], s = this.px(L), [x, y] = this.project(p.x, p.y, p.z);
    return [x, y - s / 2 - 3, s / 2];
  }

  pick(sx: number, sy: number): Pick | null {
    let best: Pick | null = null, bd = Infinity;
    for (const L of this.order) {
      if (!this.layers.has(L.id) || L.hidden) continue;
      const s = this.px(L), r = Math.max(10, s / 2 + 2);
      L.points.forEach((p, i) => {
        const [px, py, w] = this.project(p.x, p.y, p.z);
        if (w <= 0) return;
        const d = (px - sx) ** 2 + (py - s / 2 - 3 - sy) ** 2;
        if (d < r * r && d <= bd) { bd = d; best = { layer: L.id, index: i }; }
      });
    }
    return best;
  }

  draw() {
    const gl = this.gl;
    if (!this.inited) return;
    this.vp = this.matrix();
    if (!this.data.terrain.none) this.composeOverlays();
    gl.viewport(0, 0, Math.round(this.w * this.dpr), Math.round(this.h * this.dpr));
    gl.clearColor(0.09, 0.075, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.tProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.tProg, 'u_vp'), false, this.vp);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_size'), MAP_M);
    gl.uniform2f(gl.getUniformLocation(this.tProg, 'u_hg'), this.terrain.step, this.terrain.n);
    gl.uniform2f(gl.getUniformLocation(this.tProg, 'u_hf'), this.data.terrain.holes_x0 ?? 0, (this.terrain.n - 1) * this.terrain.step);
    gl.uniform3fv(gl.getUniformLocation(this.tProg, 'u_eye'), this.eye);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.hTex);
    gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_h'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.drape);
    gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_tex'), 1);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.holeTex);
    gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_hole'), 4);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.ovTex);
    gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_ov'), 5);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.hazTex ?? this.holeTex);
    gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_haz'), 6);
    const hzOn = !!this.hazTex && !!this.data.hazards;
    gl.uniform2f(gl.getUniformLocation(this.tProg, 'u_hazOn'), hzOn && this.haz.q ? 1 : 0, hzOn && this.haz.d ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_hazRange'), this.data.hazards?.range ?? 32);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_dpr'), this.dpr);
    gl.bindVertexArray(this.emptyVao);
    const lod = this.lod;
    if (lod && !this.data.terrain.none) {
      const W = this.w * this.dpr, H = this.h * this.dpr, f = H / (2 * Math.tan(0.375)), q = (this.terrain.n > 2048 ? 1.5 : 1) * Math.max(1, Math.sqrt((W * H) / 3e6));
      const c = lod.select(this.eye, this.vp, f, q), M = lod.M;
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, this.instTex);
      if (c) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, INST_W, Math.ceil(c / INST_W), gl.RG_INTEGER, gl.UNSIGNED_SHORT, lod.inst);
      gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_inst'), 7);
      gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_lam'), q / (this.terrain.step * f));
      const uLod = gl.getUniformLocation(this.tProg, 'u_lod'), uAt = gl.getUniformLocation(this.tProg, 'u_at');
      for (const b of lod.batches) {
        const g = b.lv * 16 + b.mask;
        gl.uniform4i(uLod, (TILE >> b.lv) + 1, 1 << b.lv, b.lv, b.mask);
        gl.uniform2i(uAt, b.start, lod.T.top);
        gl.drawElementsInstanced(gl.TRIANGLES, M.len[g], gl.UNSIGNED_SHORT, M.at[g] * 2, b.count);
      }
    }
    gl.activeTexture(gl.TEXTURE0);
    this.geo.update(this.tx, this.ty, this.dist);
    this.geo.draw(this.vp, this.eye, this.h / (2 * Math.tan(0.375)), MAP_M, this.dist);
    if (this.lines && this.layers.has('exit') && !this.data.terrain.none) {
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      this.lines.draw3d(this.vp, this.w, this.h, this.dpr, Math.max(5, this.dist * 0.02), (x, y) => this.terrain.at(x, y));
    }
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const m = this.markers, d = this.dpr, H = this.h * d;
    const lift = (px: number) => (px / 2 + 3 * d) * 2 / H;
    if (m.begin3d(this.vp)) {
      for (const L of this.order) if (this.layers.has(L.id) && !L.hidden) { const px = this.px(L) * d; m.layer(L.id, px, lift(px)); }
      if (this.pin) { const px = 30 * d; m.single(this.pin.x, this.pin.y, this.pin.z ?? this.terrain.at(this.pin.x, this.pin.y), this.data.icons.pin, px, lift(px)); }
      if (this.selected) {
        const L = this.all.find((l) => l.id === this.selected!.layer);
        const p = L?.points[this.selected.index];
        if (L && p) { const px = Math.max(30, L.size * 1.45) * d; m.single(p.x, p.y, p.z, p.icon ?? L.icon, px, lift(px)); }
      }
      m.end();
    }
    gl.bindVertexArray(null);
  }
}
