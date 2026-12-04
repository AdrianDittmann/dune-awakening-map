import { program, loadImage, bundleTiles, texture, PICK_GLSL, type TileSource } from './gl';
import { blob, pngRGB } from './data';
import { MAP_M, SECTOR_M, Terrain, gridShape, GRID_GLSL, setGrid, HAGGA } from './coords';
import { MAX_PPM } from './map2d';
import type { Layer, MapData, Pick } from './types';
import { iconScale, type Markers } from './markers';
import { Geo, type Caps } from './geo';
import { HAZ_GLSL, Lines, type HazOn } from './hazard';
import { Lod, mesh, tiles, INST_W, TILE } from './lod';
import { zoomPath, ease, type Path } from './fly';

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
uniform float u_fog;
uniform vec2 u_hf;
uniform float u_flat;
uniform sampler2D u_pt0;
uniform sampler2D u_pt1;
uniform sampler2D u_pt2;
uniform sampler2D u_pt3;
uniform vec4 u_pr[4];
uniform vec4 u_pa;
uniform mediump sampler2DArray u_nx;
uniform vec4 u_nf;
uniform vec4 u_nt[9];
in vec2 v_uv;
in vec3 v_nrm;
in vec3 v_w;
out vec4 o;
${GRID_GLSL}
${PICK_GLSL}
vec3 patched(sampler2D s, vec4 r, float a, vec3 b, vec2 dx, vec2 dy) {
  if (a <= 0.0) return b;
  vec2 q = (v_w.xz - r.xy) / r.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return b;
  vec2 e = min(q, 1.0 - q) * r.zw;
  return mix(b, textureGrad(s, q, dx / r.zw, dy / r.zw).rgb, a * smoothstep(0.0, 8.0, min(e.x, e.y)));
}
vec3 nearer(vec3 b, vec2 dx, vec2 dy) {
  if (u_nf.w <= 0.0) return b;
  float w = u_nf.w * (1.0 - smoothstep(0.7 * u_nf.z, u_nf.z, distance(v_w.xz, u_nf.xy)));
  if (w <= 0.0) return b;
  vec2 q = v_w.xz / u_nf.z, c = floor(q);
  for (int i = 0; i < 9; i++) {
    if (u_nt[i].z > 0.0 && u_nt[i].xy == c) return mix(b, textureGrad(u_nx, vec3(q - c, float(i)), dx / u_nf.z, dy / u_nf.z).rgb, w * u_nt[i].z);
  }
  return b;
}
void main() {
  if (cross(dFdx(v_w), dFdy(v_w)).y < 0.0) discard;
  vec2 hs = vec2(textureSize(u_hole, 0));
  if (hs.x > 1.0 && texture(u_hole, ((v_w.xz - u_hf.x) * (hs - 1.0) / u_hf.y + 0.5) / hs).r > 0.5) discard;
  if (u_pick > 0.5) { o = packd(-distance(v_w, u_eye)); return; }
  vec3 base = texture(u_tex, v_uv).rgb;
  vec2 dx = dFdx(v_w.xz), dy = dFdy(v_w.xz);
  base = nearer(base, dx, dy);
  base = patched(u_pt0, u_pr[0], u_pa.x, base, dx, dy);
  base = patched(u_pt1, u_pr[1], u_pa.y, base, dx, dy);
  base = patched(u_pt2, u_pr[2], u_pa.z, base, dx, dy);
  base = patched(u_pt3, u_pr[3], u_pa.w, base, dx, dy);
  float l = max(dot(normalize(v_nrm), vec3(0.5726, 0.3879, 0.5726)), 0.0);
  vec3 c = base * mix((0.84 + 0.26 * l) / 0.9409, 1.0, u_flat);
  vec4 ov = texture(u_ov, v_uv);
  c = c * (1.0 - ov.a) + ov.rgb;
  if (u_hazOn.x + u_hazOn.y > 0.5) {
    vec4 hz = hazard(v_w.xz, v_uv, max(length(dFdx(v_w.xz)), length(dFdy(v_w.xz))));
    c = c * (1.0 - hz.a) + hz.rgb;
  }
  float f = (1.0 - exp(-distance(v_w, u_eye) / (u_fog * 1.1))) * 0.55 * (1.0 - u_flat);
  o = vec4(gridded(mix(c, vec3(0.80, 0.70, 0.58), f), v_w.xz), 1.0);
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
function view(e: number[], yaw: number, pitch: number): M4 {
  const cp = Math.cos(pitch), z = [cp * Math.sin(yaw), Math.sin(pitch), cp * Math.cos(yaw)], x = [Math.cos(yaw), 0, -Math.sin(yaw)], y = cross(z, x);
  const o = new Float32Array(16);
  o.set([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  return o;
}
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const FOV = 0.75, TAN = Math.tan(FOV / 2), TAU = Math.PI * 2, MIN_DIST = 40, FOV_TOP = 0.2, PATCH_NEAR = 4000, NEAR_LAYERS = 9, NEAR_FADE = 250;
export const TOP = Math.PI / 2;
export type Cam = [number, number, number, number, number, number, number];
const smooth = (a: number, b: number, x: number) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

export class View3D {
  tx = MAP_M / 2;
  ty = MAP_M / 2;
  tz = NaN;
  dist = MAP_M * 0.935;
  yaw = 0.35;
  pitch = 0.62;
  inset = 0;
  insetBottom = 0;
  eyeAt: number[] | null = null;
  flySpeed = 50;
  h0 = 0;
  w = 1;
  h = 1;
  dpr = 1;
  layers = new Set<string>();
  selected: Pick | null = null;
  pin: { x: number; y: number; z?: number } | null = null;
  overlays?: Map<string, number>;
  overlayTex?: (name: string) => WebGLTexture | undefined;
  patchTex?: (ids: number[], whole: Set<number>) => ([WebGLTexture, number] | undefined)[];
  haz: HazOn = { q: true, d: true };
  grid = true;
  roofs = true;
  private wide = 0;
  private cutTex = new Map<string, { tex: WebGLTexture; caps: Caps | null } | 'loading' | 'failed'>();
  private wholeIds: Set<number> | null = null;
  private gridOf: ReturnType<typeof gridShape> | null = null;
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
  private nearTex: WebGLTexture | null = null;
  private nearKey: string[] = Array(NEAR_LAYERS).fill('');
  private nearAt = new Float64Array(NEAR_LAYERS);
  private nearWant = new Set<string>();
  private nearBusy = new Set<string>();
  private nearMip = false;
  private nearCell = '';
  private nearNt = new Float32Array(NEAR_LAYERS * 4);
  private holeTex!: WebGLTexture;
  private idx: WebGLBuffer | null = null;
  private instTex: WebGLTexture | null = null;
  private lod: Lod | null = null;
  private bare = false;
  private landed: number[] | null = null;
  private clr = [NaN, 0, 0, 0];
  private clrPacks = -1;
  private emptyVao!: WebGLVertexArrayObject;
  private inited = false;
  private order: Layer[];
  private pending = 0;
  private eye = [0, 0, 0];
  readonly geo: Geo;
  private disposed = false;
  private anim: { t0: number; path: Path; z0: number; z1: number; yaw0: number; yaw1: number; p0: number; p1: number; w0: number; done?: () => void } | null = null;
  private pickFbo: WebGLFramebuffer | null = null;
  private pickBufs: [WebGLTexture, WebGLRenderbuffer] | null = null;
  private peak = NaN;
  ink: ((vp: Float32Array, eye: number[]) => void) | null = null;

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
    if (geo) this.geo.load(geo, this.redraw, { layout: +n2, masks: !this.data.world, clip: [0, 0, MAP_M, MAP_M], polar: this.data.world === 'polar' });
    const c3 = this.data.cut3d;
    this.geo.soft = (c3?.soft ?? []).reduce((m, s) => m | (1 << s), 0);
    this.geo.big = c3?.big ?? 0;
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
    if (this.nearTex) gl.deleteTexture(this.nearTex);
    gl.deleteTexture(this.holeTex);
    gl.deleteTexture(this.ovTex);
    if (this.hazTex) gl.deleteTexture(this.hazTex);
    gl.deleteFramebuffer(this.ovFbo);
    if (this.idx) gl.deleteBuffer(this.idx);
    if (this.instTex) gl.deleteTexture(this.instTex);
    gl.deleteVertexArray(this.emptyVao);
    if (this.pickFbo) gl.deleteFramebuffer(this.pickFbo);
    if (this.pickBufs) { gl.deleteTexture(this.pickBufs[0]); gl.deleteRenderbuffer(this.pickBufs[1]); }
    for (const t of this.cutTex.values()) if (typeof t !== 'string') { gl.deleteTexture(t.tex); if (t.caps) this.geo.freeCaps(t.caps); }
  }

  private bindPatches() {
    const gl = this.gl, ps = this.data.patches, pr = new Float32Array(16), pa = [0, 0, 0, 0];
    if (ps && this.patchTex && !this.data.terrain.none) {
      const near = ps.map((p, i) => [Math.hypot(Math.max(p.x - this.tx, 0, this.tx - p.x - p.w), Math.max(p.y - this.ty, 0, this.ty - p.y - p.h)), i])
        .filter(([d, i]) => Math.min(ps[i].w, ps[i].h) * this.ppm >= 48 && d < Math.max(1500, 3 * this.dist))
        .sort((a, b) => a[0] - b[0]).slice(0, 4).map(([, i]) => i);
      const got = this.patchTex(near, this.whole()), now = performance.now();
      got.forEach((e, k) => {
        if (!e) return;
        const p = ps[near[k]], a = Math.min(1, (now - e[1]) / 180);
        if (a < 1) this.redraw();
        gl.activeTexture(gl.TEXTURE9 + k);
        gl.bindTexture(gl.TEXTURE_2D, e[0]);
        pr.set([p.x, p.y, p.w, p.h], k * 4);
        pa[k] = a;
      });
    }
    for (let k = 0; k < 4; k++) gl.uniform1i(gl.getUniformLocation(this.tProg, `u_pt${k}`), 9 + k);
    gl.uniform4fv(gl.getUniformLocation(this.tProg, 'u_pr'), pr);
    gl.uniform4fv(gl.getUniformLocation(this.tProg, 'u_pa'), pa);
    gl.activeTexture(gl.TEXTURE0);
  }

  private nearFocus(): number[] {
    const e = this.eye, th = this.tanHalf(), cp = Math.cos(this.pitch), px = (2 * th) / (this.h * this.dpr);
    const X = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)], Z = [cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)], Y = cross(Z, X);
    const d = [0, 1, 2].map((i) => Y[i] * -0.4 * th - Z[i]);
    const gh = this.eyeAt ? this.ground(e[0], e[2]) : Number.isFinite(this.tz) ? this.tz : this.ground(this.tx, this.ty), agl = Math.max(e[1] - gh, 1);
    if (d[1] > -1e-3) return [e[0], e[2], agl * px];
    const t = Math.min(agl / -d[1], MAP_M * 2);
    return [e[0] + d[0] * t, e[2] + d[2] * t, t * Math.hypot(d[0], d[1], d[2]) * px];
  }

  private nearLoad(want: string[]) {
    const gl = this.gl, T = this.data.tiles, z = T.levels - 1, own = new Set(T.drape3), src = T.drape3Bundle ? bundleTiles(T.drape3Bundle) : null;
    if (!this.nearTex) {
      this.nearTex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.nearTex);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1 + Math.log2(T.tile), gl.RGBA8, T.tile, T.tile, NEAR_LAYERS);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    this.nearWant = new Set(want);
    for (const key of want) {
      if (this.nearKey.includes(key) || this.nearBusy.has(key)) continue;
      this.nearBusy.add(key);
      const [x, y] = key.split('_').map(Number);
      (src && own.has(key) ? src.tile(z, x, y) : this.src.tile(z, x, y)).then((img) => {
        this.nearBusy.delete(key);
        const free = this.nearKey.indexOf(''), i = free >= 0 ? free : this.nearKey.findIndex((k) => !this.nearWant.has(k));
        if (!this.disposed && this.nearTex && this.nearWant.has(key) && !this.nearKey.includes(key) && i >= 0) {
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.nearTex);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, T.tile, T.tile, 1, gl.RGBA, gl.UNSIGNED_BYTE, img);
          this.nearKey[i] = key;
          this.nearAt[i] = performance.now();
          this.nearNt.set([x, y, 0, 0], i * 4);
          this.nearMip = true;
          this.redraw();
        }
        img.close();
      }, () => this.nearBusy.delete(key));
    }
  }

  private bindNear() {
    const gl = this.gl, T = this.data.tiles, n = 1 << (T.levels - 1), size = MAP_M / n, nf = [0, 0, size, 0], nt = this.nearNt;
    if (T.drape3 && !this.data.terrain.none) {
      const [fx, fy, mpp] = this.nearFocus(), k = 1 - smooth(2, 3, mpp);
      if (k > 0) {
        const cx = Math.min(Math.max(Math.floor(fx / size), 0), n - 1), cy = Math.min(Math.max(Math.floor(fy / size), 0), n - 1), cell = `${cx}_${cy}`;
        if (cell !== this.nearCell) {
          const want: string[] = [];
          for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) if (x >= 0 && y >= 0 && x < n && y < n) want.push(`${x}_${y}`);
          this.nearCell = cell;
          this.nearLoad(want);
        }
        nf[0] = fx; nf[1] = fy; nf[3] = k;
      }
    }
    const now = performance.now();
    for (let i = 0; i < NEAR_LAYERS; i++) {
      if (!this.nearKey[i]) continue;
      const a = Math.min(1, (now - this.nearAt[i]) / NEAR_FADE);
      if (a < 1 && nf[3] > 0) this.redraw();
      nt[i * 4 + 2] = a;
    }
    gl.activeTexture(gl.TEXTURE13);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.nearTex);
    if (this.nearMip && this.nearTex) { gl.generateMipmap(gl.TEXTURE_2D_ARRAY); this.nearMip = false; }
    gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_nx'), 13);
    gl.uniform4fv(gl.getUniformLocation(this.tProg, 'u_nf'), nf);
    gl.uniform4fv(gl.getUniformLocation(this.tProg, 'u_nt'), nt);
    gl.activeTexture(gl.TEXTURE0);
  }

  private lowest(): number {
    let lo = Infinity;
    for (const v of this.terrain.h) if (v > -1000 && v < lo) lo = v;
    return lo;
  }

  warm(x: number, y: number, ppm: number) {
    const c3 = this.data.cut3d;
    if (this.roofs || !c3) return;
    if (c3.file) { this.loadCut(c3.file, [0, 0, c3.mpp]); return; }
    const dist = this.distFor(ppm);
    if (!this.data.patches || dist >= PATCH_NEAR) return;
    const W = this.whole();
    this.data.patches.forEach((p, i) => {
      if (p.c3 && !W.has(i) && Math.hypot(Math.max(p.x - x, 0, x - p.x - p.w), Math.max(p.y - y, 0, y - p.y - p.h)) < Math.max(300, dist) * 1.5) this.loadCut(p.c3, [p.x, p.y, c3.mpp]);
    });
  }

  private whole(): Set<number> {
    if (!this.wholeIds) {
      const T = this.data.layers.find((l) => l.id === 'trade')?.points ?? [];
      this.wholeIds = new Set();
      (this.data.patches ?? []).forEach((p, i) => { if (T.some((q) => q.x >= p.x && q.y >= p.y && q.x <= p.x + p.w && q.y <= p.y + p.h)) this.wholeIds!.add(i); });
    }
    return this.wholeIds;
  }

  private cutFor(): Geo['cut'] {
    const c3 = this.data.cut3d;
    if (this.roofs || !c3 || this.bare) return null;
    let key = '', r: number[] = [], hold: number[] = [];
    if (c3.file) { key = c3.file; r = [0, 0, c3.mpp]; hold = [MAP_M, MAP_M]; }
    else if (this.data.patches && this.dist < PATCH_NEAR) {
      let best = Infinity;
      const W = this.whole();
      for (const [i, p] of this.data.patches.entries()) {
        if (!p.c3 || W.has(i)) continue;
        const d = Math.hypot(Math.max(p.x - this.tx, 0, this.tx - p.x - p.w), Math.max(p.y - this.ty, 0, this.ty - p.y - p.h));
        if (d < best && d < Math.max(300, this.dist)) { best = d; key = p.c3; r = [p.x, p.y, c3.mpp]; hold = [p.w, p.h]; }
      }
    }
    if (!key) return null;
    const t = this.loadCut(key, r);
    if (t === 'failed') return null;
    return t === 'loading' ? { tex: null, r, caps: null, hold } : { tex: t.tex, r, caps: t.caps };
  }

  private loadCut(key: string, r: number[]) {
    const t = this.cutTex.get(key);
    if (t === undefined) {
      this.cutTex.set(key, 'loading');
      blob(`./${key}`).then(pngRGB).then(({ w, h, px }) => {
        if (this.disposed) return;
        const gl = this.gl, tx = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tx);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, px);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.cutTex.set(key, { tex: tx, caps: this.geo.caps(px, w, h, r[0], r[1], r[2], this.data.terrain.none ? this.lowest() : null) });
        this.redraw();
      }).catch(() => { this.cutTex.set(key, 'failed'); this.redraw(); });
      return 'loading' as const;
    }
    return t;
  }

  resize(w: number, h: number, dpr: number) {
    if (w < 2 || h < 2) return;
    this.w = w; this.h = h; this.dpr = dpr;
    if (this.h0 && !this.eyeAt && Math.abs(h - this.h0) < 1) this.h0 = 0;
  }

  private flat() { return this.eyeAt ? 0 : (1 - this.wide) * smooth(1.2, TOP, this.pitch); }

  get rise() { return 1 - this.flat(); }

  private tanHalf() { return this.h0 ? (TAN * this.h) / this.h0 : Math.tan((FOV + (FOV_TOP - FOV) * this.flat()) / 2); }

  private reach() { return (this.dist * TAN) / this.tanHalf(); }

  iconScale() { return iconScale(this.ppm, this.w, this.h); }

  flightEye(): number[] { this.wide = 1; return this.eyeNow(); }

  private ground(x: number, y: number) { return this.terrain.at(Math.min(Math.max(x, 0), MAP_M), Math.min(Math.max(y, 0), MAP_M)); }

  eyeNow(): number[] {
    if (this.eyeAt) return [...this.eyeAt];
    const th = Number.isFinite(this.tz) ? this.tz : this.terrain.at(this.tx, this.ty), cp = Math.cos(this.pitch), R = this.reach();
    return [this.tx + R * cp * Math.sin(this.yaw), th + R * Math.sin(this.pitch), this.ty + R * cp * Math.cos(this.yaw)];
  }

  land(under = 150) {
    const e = this.eyeAt;
    if (!e) return;
    this.eyeAt = null;
    const cp = Math.cos(this.pitch), d = [cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)];
    const over = e[1] - this.ground(e[0], e[2]), agl = Math.max(over, 1), step = Math.max(1, agl * 0.02), far = MAP_M * 2;
    const below = (t: number) => {
      const x = e[0] - d[0] * t, y = e[2] - d[2] * t;
      return x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M && e[1] - d[1] * t <= this.terrain.at(x, y);
    };
    let D = 0;
    if (over > 0) for (let t = step, prev = 0; t <= far; prev = t, t += Math.max(step, t * 0.01)) {
      if (!below(t)) continue;
      let lo = prev, hi = t;
      for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (below(m)) hi = m; else lo = m; }
      D = hi;
      break;
    }
    if (!D) D = over > 0 ? Math.min(Math.max(agl, 150), 3000) : under;
    this.wide = 1;
    this.tx = e[0] - d[0] * D; this.tz = e[1] - d[1] * D; this.ty = e[2] - d[2] * D; this.dist = (D * this.tanHalf()) / TAN;
  }

  get ppm() { return this.h / (2 * this.dist * TAN); }

  maxDist() { return this.h / (2 * TAN * (Math.min(this.w, this.h) / MAP_M) * 0.6); }

  private minDist() { return Math.max(MIN_DIST, this.h / (2 * MAX_PPM * TAN)); }

  private distFor(ppm: number) { return Math.min(Math.max(this.h / (2 * ppm * TAN), this.minDist()), this.maxDist()); }

  centre(): [number, number, number] {
    const g = this.groundAt((this.w + this.inset) / 2, (this.h - this.insetBottom) / 2);
    if (!g) return [this.tx, this.ty, this.ppm];
    const e = this.eyeNow(), D = Math.hypot(g[0] - e[0], g[2] - e[1], g[1] - e[2]);
    return [g[0], g[1], this.h / (2 * D * this.tanHalf())];
  }

  cam(): Cam { return [this.tx, this.ty, this.tz, this.dist, this.yaw, this.pitch, this.wide]; }

  setCam(c: Cam) { this.stop(); [this.tx, this.ty, this.tz, this.dist, this.yaw, this.pitch, this.wide] = c; }

  topDown(x: number, y: number, ppm: number) {
    this.stop();
    this.tx = x; this.ty = y; this.yaw = 0; this.pitch = TOP; this.wide = 0;
    this.dist = this.distFor(ppm);
    this.tz = this.level(x, y, this.dist);
  }

  private level(x: number, y: number, d: number) {
    const k = this.h / (2 * d * TAN), hw = ((this.w - this.inset) / k) * 0.4, hh = ((this.h - this.insetBottom) / k) * 0.4;
    let s = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) s += this.ground(x + (i / 2) * hw, y + (j / 2) * hh);
    return s / 25;
  }

  flyTo(x: number, y: number, z: number | undefined, ppm: number, done?: () => void, top = 0, right = 0) {
    this.eyeAt = null;
    const d1 = this.distFor(ppm), z0 = Number.isFinite(this.tz) ? this.tz : this.terrain.at(this.tx, this.ty), z1 = z ?? this.terrain.at(x, y);
    const path = zoomPath([this.tx, this.ty, 2 * this.dist * TAN], [x + (right * d1 * TAN) / this.h, y - (top * d1 * TAN) / this.h, 2 * d1 * TAN]);
    this.anim = { t0: performance.now(), path, z0, z1, yaw0: this.yaw, yaw1: Math.round(this.yaw / TAU) * TAU, p0: this.pitch, p1: TOP, w0: this.wide, done };
  }

  raise(x: number, y: number, from: number, to: number): boolean {
    const a = this.anim;
    if (a) {
      const u = ease(Math.min(1, (performance.now() - a.t0) / a.path.ms));
      if (Math.abs(a.z1 - from) > 0.5 || u >= 1) return false;
      a.z0 = (this.tz - to * u) / (1 - u);
      a.z1 = to;
      return true;
    }
    const L = this.landed;
    if (!L || this.eyeAt || this.wide || this.tx !== L[0] || this.ty !== L[1] || Math.abs(this.tz - from) > 0.5 || Math.hypot(this.tx - x, this.ty - y) > this.dist) return false;
    const w = 2 * this.dist * TAN;
    this.anim = { t0: performance.now(), path: Object.assign((): [number, number, number] => [L[0], L[1], w], { ms: 450 }), z0: this.tz, z1: to, yaw0: this.yaw, yaw1: this.yaw, p0: this.pitch, p1: this.pitch, w0: 0 };
    return true;
  }

  home(done?: () => void, top = 0) {
    const ppm = (Math.min(this.w - this.inset, this.h - this.insetBottom - top) / MAP_M) * 0.94, x = MAP_M / 2, y = MAP_M / 2 - top / 2 / ppm;
    this.flyTo(x, y, this.level(x, y, this.distFor(ppm)), ppm, done);
  }

  groundAt(sx: number, sy: number): [number, number, number] | null {
    const e = this.eyeNow(), th = this.tanHalf(), cp = Math.cos(this.pitch);
    const a = ((sx / this.w) * 2 - 1 - this.inset / this.w) * th * (this.w / this.h), b = (1 - (sy / this.h) * 2 - this.insetBottom / this.h) * th;
    const X = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)], Z = [cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)], Y = cross(Z, X);
    const d = [0, 1, 2].map((i) => X[i] * a + Y[i] * b - Z[i]), n = Math.hypot(d[0], d[1], d[2]);
    for (let i = 0; i < 3; i++) d[i] /= n;
    const below = (t: number) => {
      const x = e[0] + d[0] * t, y = e[2] + d[2] * t;
      return x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M && e[1] + d[1] * t <= this.terrain.at(x, y);
    };
    const agl = Math.max(e[1] - this.ground(e[0], e[2]), 1), far = MAP_M * 2 + agl * 4;
    for (let t = Math.max(1, agl * 0.01), prev = 0; t <= far; prev = t, t += Math.max(1, t * 0.01)) {
      if (!below(t)) continue;
      let lo = prev, hi = t;
      for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (below(m)) hi = m; else lo = m; }
      const x = e[0] + d[0] * hi, y = e[2] + d[2] * hi;
      return [x, y, this.terrain.at(x, y)];
    }
    return null;
  }

  step(now: number): boolean {
    const a = this.anim;
    if (!a) return false;
    const t = Math.min(1, (now - a.t0) / a.path.ms), u = ease(t), [x, y, w] = a.path(u);
    this.tx = x; this.ty = y; this.dist = w / (2 * TAN); this.tz = a.z0 + (a.z1 - a.z0) * u;
    this.yaw = a.yaw0 + (a.yaw1 - a.yaw0) * u; this.pitch = a.p0 + (a.p1 - a.p0) * u; this.wide = a.w0 * (1 - u);
    this.clearGround();
    if (t >= 1) { this.anim = null; this.landed = [this.tx, this.ty, this.tz]; a.done?.(); }
    return true;
  }

  stop() { this.anim = null; }

  private clearGround() {
    const cp = Math.cos(this.pitch), R = this.reach(), ex = this.tx + R * cp * Math.sin(this.yaw), ey = this.ty + R * cp * Math.cos(this.yaw);
    const floor = this.terrain.at(Math.min(Math.max(ex, 0), MAP_M), Math.min(Math.max(ey, 0), MAP_M)) + 10, eh = this.tz + R * Math.sin(this.pitch);
    if (eh < floor) this.tz += floor - eh;
  }

  orbit(dx: number, dy: number) {
    this.yaw -= dx * 0.005;
    this.pitch = Math.min(TOP, Math.max(Math.min(0.12, this.pitch), this.pitch + dy * 0.004));
    if (this.pitch <= 1.2) this.wide = 0;
  }

  pan(dx: number, dy: number) {
    if (!Number.isFinite(this.tz)) this.tz = this.terrain.at(this.tx, this.ty);
    const k = (2 * TAN * this.dist) / this.h, sx = k, sy = k / Math.max(Math.sin(this.pitch), 0.35);
    const c = Math.cos(this.yaw), si = Math.sin(this.yaw);
    this.tx = Math.min(Math.max(this.tx - dx * c * sx - dy * si * sy, 0), MAP_M);
    this.ty = Math.min(Math.max(this.ty + dx * si * sx - dy * c * sy, 0), MAP_M);
    this.settle();
  }

  private settle() {
    const at = (x: number, y: number) => this.terrain.at(Math.min(Math.max(x, 0), MAP_M), Math.min(Math.max(y, 0), MAP_M));
    const cp = Math.cos(this.pitch), d = [cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)], R = this.reach();
    const e = [this.tx + R * d[0], this.tz + R * d[1], this.ty + R * d[2]];
    const floor = at(e[0], e[2]) + Math.max(15, R * 0.04);
    if (e[1] < floor) { this.tz += floor - e[1]; e[1] = floor; }
    const step = Math.max(4, R / 256), far = Math.min(R * 3, (MAP_M * 1.72 * R) / this.dist);
    const below = (t: number) => {
      const x = e[0] - d[0] * t, y = e[2] - d[2] * t;
      return x >= 0 && y >= 0 && x <= MAP_M && y <= MAP_M && e[1] - d[1] * t <= this.terrain.at(x, y);
    };
    for (let t = step, prev = 0; t <= far; prev = t, t += step) {
      if (!below(t)) continue;
      let lo = prev, hi = t;
      for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (below(m)) hi = m; else lo = m; }
      this.tx = e[0] - d[0] * hi; this.tz = e[1] - d[1] * hi; this.ty = e[2] - d[2] * hi; this.dist = (hi * this.tanHalf()) / TAN;
      return;
    }
  }

  private zoomed(f: number) { return Math.min(Math.max(this.dist * f, Math.min(this.minDist(), this.dist)), Math.max(this.maxDist(), this.dist)); }

  zoom(f: number) { this.dist = this.zoomed(f); this.settle(); }

  zoomAt(sx: number, sy: number, f: number) {
    const g = this.groundAt(sx, sy);
    if (!g) { this.zoom(f); return; }
    if (!Number.isFinite(this.tz)) this.tz = this.terrain.at(this.tx, this.ty);
    const to = this.zoomed(f), k = to / this.dist;
    this.tx = Math.min(Math.max(g[0] + (this.tx - g[0]) * k, 0), MAP_M);
    this.ty = Math.min(Math.max(g[1] + (this.ty - g[1]) * k, 0), MAP_M);
    this.tz = g[2] + (this.tz - g[2]) * k;
    this.dist = to;
    this.settle();
  }

  private matrix(): M4 {
    const e = this.eyeNow(), agl = e[1] - this.ground(e[0], e[2]), R = this.reach();
    const near = this.eyeAt ? Math.min(Math.max(this.clearAt(e) * 0.25, Math.min(this.flySpeed * 0.02, agl > 0 ? agl * 0.25 : Infinity), 0.1), 20) : Math.max(0.5, Math.min(Math.max(5, R * 0.02), agl * 0.5));
    const far = this.eyeAt ? MAP_M * 2.5 : R * 6 + MAP_M * 1.5;
    this.eye = e;
    const p = persp(2 * Math.atan(this.tanHalf()), this.w / this.h, near, far);
    p[8] = -this.inset / this.w; p[9] = -this.insetBottom / this.h;
    return mul(p, view(e, this.yaw, this.pitch));
  }

  screen(x: number, y: number, z?: number): [number, number] {
    const [sx, sy, w] = this.project(x, y, z ?? this.ground(x, y));
    return w > 0 ? [sx, sy] : [NaN, NaN];
  }

  label(x: number, y: number): [number, number, number] {
    const z = this.ground(x, y), [sx, sy, w] = this.project(x, y, z), e = this.eye;
    if (w <= 0) return [NaN, NaN, 0];
    const T = Math.max((e[1] - this.ground(e[0], e[2])) * 2.5, SECTOR_M * 1.6), d = Math.hypot(x - e[0], z - e[1], y - e[2]);
    return [sx, sy, Math.min(Math.max((T - d) / (0.35 * T), 0), 1)];
  }

  project(x: number, y: number, z: number): [number, number, number] {
    const m = this.vp;
    const cx = m[0] * x + m[4] * z + m[8] * y + m[12];
    const cy = m[1] * x + m[5] * z + m[9] * y + m[13];
    const cw = m[3] * x + m[7] * z + m[11] * y + m[15];
    return [(cx / cw * 0.5 + 0.5) * this.w, (1 - (cy / cw * 0.5 + 0.5)) * this.h, cw];
  }

  private px(L: Layer) { return L.size * this.iconScale(); }

  screenOf(L: Layer, i: number): [number, number, number] {
    const p = L.points[i], s = this.px(L), [x, y] = this.project(p.x, p.y, p.z);
    return [x, y - (s / 2 + 3) * this.rise, s / 2];
  }

  pick(sx: number, sy: number): Pick | null {
    let best: Pick | null = null, bd = Infinity;
    const rise = this.rise;
    for (const L of this.order) {
      if (!this.layers.has(L.id) || L.hidden) continue;
      const s = this.px(L), r = Math.max(10, s / 2 + 2);
      L.points.forEach((p, i) => {
        if (L.off?.has(i)) return;
        const [px, py, w] = this.project(p.x, p.y, p.z);
        if (w <= 0) return;
        const d = (px - sx) ** 2 + (py - (s / 2 + 3) * rise - sy) ** 2;
        if (d < r * r && d <= bd) { bd = d; best = { layer: L.id, index: i }; }
      });
    }
    return best;
  }

  private geoDist() { const fe = this.eyeAt; return fe ? Math.max(fe[1] - this.ground(fe[0], fe[2]), 60) : this.dist; }

  private scene(vp: M4, eye: number[], f: number, gd: number, flat: number, pick: number) {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.tProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.tProg, 'u_vp'), false, vp);
    const fog = Math.max(MAP_M, HAGGA.size);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_size'), MAP_M);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_fog'), fog);
    gl.uniform2f(gl.getUniformLocation(this.tProg, 'u_hg'), this.terrain.step, this.terrain.n);
    gl.uniform2f(gl.getUniformLocation(this.tProg, 'u_hf'), this.data.terrain.holes_x0 ?? 0, (this.terrain.n - 1) * this.terrain.step);
    gl.uniform3fv(gl.getUniformLocation(this.tProg, 'u_eye'), eye);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_pick'), pick);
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
    const gs = this.grid ? (this.gridOf ??= gridShape()) : null;
    setGrid(gl, this.tProg, gs, MAP_M);
    gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_flat'), flat);
    this.bindPatches();
    this.bindNear();
    gl.bindVertexArray(this.emptyVao);
    const lod = this.lod;
    if (lod && !this.data.terrain.none) {
      const W = this.w * this.dpr, H = this.h * this.dpr, fd = f * this.dpr, q = (this.terrain.n > 2048 ? 1.5 : 1) * Math.max(1, Math.sqrt((W * H) / 3e6));
      const c = lod.select(eye, vp, fd, q), M = lod.M;
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, this.instTex);
      if (c) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, INST_W, Math.ceil(c / INST_W), gl.RG_INTEGER, gl.UNSIGNED_SHORT, lod.inst);
      gl.uniform1i(gl.getUniformLocation(this.tProg, 'u_inst'), 7);
      gl.uniform1f(gl.getUniformLocation(this.tProg, 'u_lam'), q / (this.terrain.step * fd));
      const uLod = gl.getUniformLocation(this.tProg, 'u_lod'), uAt = gl.getUniformLocation(this.tProg, 'u_at');
      for (const b of lod.batches) {
        const g = b.lv * 16 + b.mask;
        gl.uniform4i(uLod, (TILE >> b.lv) + 1, 1 << b.lv, b.lv, b.mask);
        gl.uniform2i(uAt, b.start, lod.T.top);
        gl.drawElementsInstanced(gl.TRIANGLES, M.len[g], gl.UNSIGNED_SHORT, M.at[g] * 2, b.count);
      }
    }
    gl.activeTexture(gl.TEXTURE0);
    this.geo.flat = flat;
    this.geo.grid = gs;
    this.geo.cut = this.cutFor();
    this.geo.fog = fog;
    this.geo.pick = pick;
    this.geo.draw(vp, eye, f, MAP_M, gd);
    this.geo.pick = 0;
  }

  private clearAt(e: number[]): number {
    const c = this.clr, m = Math.hypot(e[0] - c[0], e[1] - c[1], e[2] - c[2]);
    if (this.clrPacks === this.geo.packs && m < Math.max(c[3] * 0.25, 2)) return Math.max(c[3] - m, 0);
    const lim = 80, lod = this.lod;
    let d = this.geo.clear(e[0], e[1], e[2], lim);
    if (lod && !this.data.terrain.none) {
      const T = lod.T, ts = TILE * lod.sp, r = Math.ceil(lim / ts), tx = Math.floor(e[0] / ts), ty = Math.floor(e[2] / ts);
      for (let j = Math.max(0, ty - r); j <= Math.min(T.nt - 1, ty + r); j++) for (let i = Math.max(0, tx - r); i <= Math.min(T.nt - 1, tx + r); i++) {
        const t = j * T.nt + i;
        d = Math.min(d, Math.hypot(Math.max(i * ts - e[0], 0, e[0] - (i + 1) * ts), Math.max(j * ts - e[2], 0, e[2] - (j + 1) * ts), Math.max(T.lo[t] - e[1], 0, e[1] - T.hi[t])));
      }
    }
    this.clr = [e[0], e[1], e[2], d];
    this.clrPacks = this.geo.packs;
    return d;
  }

  private pickDist(vp: M4, eye: number[], f: number, gd: number): number {
    const gl = this.gl;
    if (!this.pickFbo || !this.pickBufs) {
      const t = gl.createTexture()!, d = gl.createRenderbuffer()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
      gl.bindRenderbuffer(gl.RENDERBUFFER, d);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 1, 1);
      this.pickFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
      this.pickBufs = [t, d];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.viewport(0, 0, 1, 1);
    gl.disable(gl.DITHER);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.scene(vp, eye, f, gd, this.flat(), 1);
    const px = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DITHER);
    gl.bindVertexArray(null);
    this.redraw();
    const d = new Float32Array(px.buffer)[0];
    return d !== 0 && Number.isFinite(d) ? d : NaN;
  }

  private ray(sx: number, sy: number): number[] {
    const th = this.tanHalf(), cp = Math.cos(this.pitch);
    const a = ((sx / this.w) * 2 - 1 - this.inset / this.w) * th * (this.w / this.h), b = (1 - (sy / this.h) * 2 - this.insetBottom / this.h) * th;
    const X = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)], Z = [cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)], Y = cross(Z, X);
    const d = [0, 1, 2].map((i) => X[i] * a + Y[i] * b - Z[i]), n = Math.hypot(d[0], d[1], d[2]);
    return d.map((v) => v / n);
  }

  surfaceAt(sx: number, sy: number): [number, number, number, number] | null {
    if (!this.inited || this.gl.isContextLost()) return null;
    const vp = this.matrix(), W = this.w * this.dpr, H = this.h * this.dpr, nx = (sx / this.w) * 2 - 1, ny = 1 - (sy / this.h) * 2;
    const q = new Float32Array(vp);
    for (let c = 0; c < 4; c++) { q[c * 4] = (vp[c * 4] - nx * vp[c * 4 + 3]) * W; q[c * 4 + 1] = (vp[c * 4 + 1] - ny * vp[c * 4 + 3]) * H; }
    const e = this.eye, s = this.pickDist(q, e, this.h / (2 * this.tanHalf()), this.geoDist()), d = Math.abs(s);
    if (!(d > 0)) return null;
    const r = this.ray(sx, sy);
    return [e[0] + r[0] * d, e[2] + r[2] * d, e[1] + r[1] * d, s];
  }

  topAt(x: number, y: number): number | null {
    if (!this.inited || !this.geo.ready || this.gl.isContextLost()) return null;
    if (Number.isNaN(this.peak)) { let hi = -Infinity; for (const v of this.terrain.h) if (v > hi) hi = v; this.peak = Math.max(hi, 0) + 1500; }
    const top = this.peak, depth = 6000, r = 0.05, m = new Float32Array(16);
    m[0] = 1 / r; m[6] = -2 / depth; m[9] = -1 / r; m[12] = -x / r; m[13] = y / r; m[14] = (2 * top) / depth - 1; m[15] = 1;
    this.bare = true;
    const d = this.pickDist(m, [x, top, y], 1e7, 0);
    this.bare = false;
    return d > 0 ? top - d : NaN;
  }

  draw() {
    const gl = this.gl;
    if (!this.inited) return;
    this.vp = this.matrix();
    if (!this.data.terrain.none) this.composeOverlays();
    gl.viewport(0, 0, Math.round(this.w * this.dpr), Math.round(this.h * this.dpr));
    gl.clearColor(0.09, 0.075, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const flat = this.flat(), fe = this.eyeAt, gd = this.geoDist();
    this.geo.update(fe ? fe[0] : this.tx, fe ? fe[2] : this.ty, gd);
    this.scene(this.vp, this.eye, this.h / (2 * this.tanHalf()), gd, flat, 0);
    if (this.lines && this.layers.has('exit') && !this.data.terrain.none) {
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      this.lines.draw3d(this.vp, this.w, this.h, this.dpr, Math.max(5, this.dist * 0.02), (x, y) => this.terrain.at(x, y));
    }
    if (this.ink && this.layers.has('ink')) this.ink(this.vp, this.eye);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const m = this.markers, d = this.dpr, H = this.h * d, k = this.iconScale(), rise = 1 - flat;
    const lift = (px: number) => (((px / 2 + 3 * d) * 2) / H) * rise;
    if (m.begin3d(this.vp)) {
      for (const L of this.order) if (this.layers.has(L.id) && !L.hidden) { const px = this.px(L) * d; m.layer(L.id, px, lift(px)); }
      if (this.pin) { const px = 30 * k * d; m.single(this.pin.x, this.pin.y, this.pin.z ?? this.terrain.at(this.pin.x, this.pin.y), this.data.icons.pin, px, lift(px)); }
      if (this.selected) {
        const L = this.all.find((l) => l.id === this.selected!.layer);
        const p = L?.points[this.selected.index];
        if (L && p && this.layers.has(L.id) && !L.off?.has(this.selected.index)) { const px = Math.max(30, L.size * 1.45) * k * d; m.single(p.x, p.y, p.z, p.icon ?? L.icon, px, lift(px)); }
      }
      m.end();
    }
    gl.bindVertexArray(null);
  }
}
