import { program, loadImage, texture, type TileSource } from './gl';
import { MAP_M, gridLines } from './coords';
import { iconScale, type Markers } from './markers';
import type { Layer, MapData, Pick } from './types';
import { HAZ_GLSL, Lines, type HazOn } from './hazard';
import { zoomPath, ease, type Path } from './fly';
import { shared, fromB64 } from './data';

const QUAD_VS = `#version 300 es
in vec2 a;
uniform vec4 u_rect;
uniform vec4 u_view;
out vec2 v_uv;
void main() {
  vec2 w = u_rect.xy + a * u_rect.zw;
  gl_Position = vec4((w.x - u_view.x) * u_view.z, -(w.y - u_view.y) * u_view.w, 0.0, 1.0);
  v_uv = a;
}`;

const QUAD_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_alpha;
in vec2 v_uv;
out vec4 o;
void main() { o = texture(u_tex, v_uv) * u_alpha; }`;

const LINE_VS = `#version 300 es
in vec2 a;
uniform vec4 u_view;
void main() { gl_Position = vec4((a.x - u_view.x) * u_view.z, -(a.y - u_view.y) * u_view.w, 0.0, 1.0); }`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 o;
void main() { o = u_color; }`;

const HAZ_FS = `#version 300 es
precision highp float;
${HAZ_GLSL}
uniform float u_mpp;
uniform float u_size;
in vec2 v_uv;
out vec4 o;
void main() { o = hazard(v_uv * u_size, v_uv, u_mpp); }`;

interface Tile { tex?: WebGLTexture; loading: boolean; z: number; used: number }
interface PatchTex { tex: Partial<Record<'cut' | 'roofs', WebGLTexture | 'loading'>>; t: number; used: number; b?: Record<'cut' | 'roofs', string> }
const KEEP_TILES = 40, KEEP_PATCHES = 4, FADE_MS = 180;
export const MAX_PPM = 16;

export class Map2D {
  cx = MAP_M / 2;
  cy = MAP_M / 2;
  ppm = 0.1;
  w = 1;
  h = 1;
  dpr = 1;
  layers = new Set<string>();
  overlays = new Map<string, number>();
  selected: Pick | null = null;
  pin: { x: number; y: number } | null = null;
  ink: ((view: number[]) => void) | null = null;
  grid = true;
  roofs = true;
  haz: HazOn = { q: true, d: true };
  private patchTex = new Map<number, PatchTex | 'loading'>();
  private hazTex: WebGLTexture | null = null;
  private hazProg: WebGLProgram | null = null;
  private lines: Lines | null = null;
  private tiles = new Map<string, Tile>();
  private tick = 0;
  private overTex = new Map<string, WebGLTexture | 'loading'>();
  private quadProg: WebGLProgram;
  private lineProg: WebGLProgram;
  private quadVao: WebGLVertexArrayObject;
  private lineVao: WebGLVertexArrayObject;
  private lineCount = 0;
  private buffers: WebGLBuffer[] = [];
  private disposed = false;
  private order: Layer[];

  constructor(private gl: WebGL2RenderingContext, private data: MapData, private all: Layer[], private markers: Markers, private src: TileSource, private redraw: () => void, private cutSrc: TileSource | null = null) {
    this.quadProg = program(gl, QUAD_VS, QUAD_FS);
    this.lineProg = program(gl, LINE_VS, LINE_FS);
    this.order = [...all].sort((a, b) => a.size - b.size);
    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    const qb = gl.createBuffer()!;
    this.buffers.push(qb);
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const qa = gl.getAttribLocation(this.quadProg, 'a');
    gl.enableVertexAttribArray(qa);
    gl.vertexAttribPointer(qa, 2, gl.FLOAT, false, 0, 0);
    const lines = gridLines();
    this.lineCount = lines.length / 2;
    this.lineVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.lineVao);
    const lb = gl.createBuffer()!;
    this.buffers.push(lb);
    gl.bindBuffer(gl.ARRAY_BUFFER, lb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
    const la = gl.getAttribLocation(this.lineProg, 'a');
    gl.enableVertexAttribArray(la);
    gl.vertexAttribPointer(la, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    if (data.exits?.length) this.lines = new Lines(gl, data.exits.map((e) => e.path));
    const hz = data.hazards;
    if (hz) {
      this.hazProg = program(gl, QUAD_VS, HAZ_FS);
      loadImage(`./${hz.tex}`).then((img) => {
        if (this.disposed) return;
        this.hazTex = texture(gl, img, false);
        this.redraw();
      }, () => {});
    }
  }

  private fitted = false;
  private anim: { t0: number; path: Path; done?: () => void } | null = null;
  inset = 0;
  insetBottom = 0;
  insetTop = 0;

  resize(w: number, h: number, dpr: number) {
    if (w < 2 || h < 2) return;
    this.w = w; this.h = h; this.dpr = dpr;
    if (!this.fitted) {
      this.ppm = (Math.min(w - this.inset, h - this.insetBottom - this.insetTop) / MAP_M) * 0.94;
      this.cx = MAP_M / 2 - this.inset / 2 / this.ppm;
      this.cy = MAP_M / 2 + (this.insetBottom - this.insetTop) / 2 / this.ppm;
      this.fitted = true;
    }
  }

  minPpm() { return (Math.min(this.w, this.h) / MAP_M) * 0.6; }

  clamp() {
    this.ppm = Math.min(Math.max(this.ppm, this.minPpm()), MAX_PPM);
    this.cx = Math.min(Math.max(this.cx, -this.inset / 2 / this.ppm), MAP_M);
    this.cy = Math.min(Math.max(this.cy, 0), MAP_M + this.insetBottom / 2 / this.ppm);
  }

  toWorld(sx: number, sy: number): [number, number] {
    return [this.cx + (sx - this.w / 2) / this.ppm, this.cy + (sy - this.h / 2) / this.ppm];
  }

  toScreen(x: number, y: number): [number, number] {
    return [(x - this.cx) * this.ppm + this.w / 2, (y - this.cy) * this.ppm + this.h / 2];
  }

  zoomAt(sx: number, sy: number, factor: number) {
    const [wx, wy] = this.toWorld(sx, sy);
    this.ppm *= factor;
    this.clamp();
    this.cx = wx - (sx - this.w / 2) / this.ppm;
    this.cy = wy - (sy - this.h / 2) / this.ppm;
    this.clamp();
  }

  pan(dx: number, dy: number) {
    this.cx -= dx / this.ppm;
    this.cy -= dy / this.ppm;
    this.clamp();
  }

  center(): [number, number] { return [this.cx + this.inset / 2 / this.ppm, this.cy - this.insetBottom / 2 / this.ppm]; }

  setView(v: number[]) { this.cx = v[0]; this.cy = v[1]; this.ppm = v[2]; this.fitted = true; this.clamp(); }

  setCenter(x: number, y: number, ppm = this.ppm) {
    this.ppm = Math.min(Math.max(ppm, this.minPpm()), MAX_PPM);
    this.cx = x - this.inset / 2 / this.ppm;
    this.cy = y + this.insetBottom / 2 / this.ppm;
    this.clamp();
  }

  flyTo(x: number, y: number, ppm = this.ppm, done?: () => void, top = 0, right = 0) {
    const [ux, uy] = this.center(), to = Math.min(Math.max(ppm, this.minPpm()), MAX_PPM);
    this.anim = { t0: performance.now(), path: zoomPath([ux, uy, this.h / this.ppm], [x + right / (2 * to), y - top / (2 * to), this.h / to]), done };
  }

  home(done?: () => void) {
    const ppm = (Math.min(this.w - this.inset, this.h - this.insetBottom - this.insetTop) / MAP_M) * 0.94;
    this.flyTo(MAP_M / 2, MAP_M / 2 - this.insetTop / 2 / ppm, ppm, done);
  }

  step(now: number): boolean {
    const a = this.anim;
    if (!a) return false;
    const t = Math.min(1, (now - a.t0) / a.path.ms), [x, y, w] = a.path(ease(t));
    this.setCenter(x, y, this.h / w);
    if (t >= 1) { this.anim = null; a.done?.(); }
    return true;
  }

  stop() { this.anim = null; }

  screenOf(L: Layer, i: number): [number, number, number] {
    const p = L.points[i], [x, y] = this.toScreen(p.x, p.y);
    return [x, y, (L.size * this.iconScale()) / 2];
  }

  iconScale() { return iconScale(this.ppm, this.w, this.h); }

  pick(sx: number, sy: number): Pick | null {
    let best: Pick | null = null, bd = Infinity;
    const k = this.iconScale();
    for (const L of this.order) {
      if (!this.layers.has(L.id) || L.hidden) continue;
      const r = Math.max(10, (L.size * k) / 2 + 2), pts = L.points;
      for (let i = 0; i < pts.length; i++) {
        if (L.off?.has(i)) continue;
        const [px, py] = this.toScreen(pts[i].x, pts[i].y);
        const d = (px - sx) ** 2 + (py - sy) ** 2;
        if (d < r * r && d <= bd) { bd = d; best = { layer: L.id, index: i }; }
      }
    }
    return best;
  }

  get variant(): '' | 'c' { return this.cutSrc && !this.roofs ? 'c' : ''; }

  patches3d(ids: number[], whole: Set<number>): ([WebGLTexture, number] | undefined)[] {
    this.tick++;
    const kind = this.roofs ? 'roofs' : 'cut', out = ids.map((i) => this.patch(i, whole.has(i) ? 'roofs' : kind));
    this.evictPatches();
    return out;
  }

  get hasRoofs() { return !!this.cutSrc || !!this.data.patches?.length; }

  private peek(v: string, z: number, x: number, y: number): WebGLTexture | undefined {
    const t = this.tiles.get(`${v}${z}/${x}_${y}`);
    if (t) t.used = this.tick;
    return t?.tex;
  }

  private tile(v: '' | 'c', z: number, x: number, y: number): WebGLTexture | undefined {
    const key = `${v}${z}/${x}_${y}`;
    let t = this.tiles.get(key);
    if (!t) {
      t = { loading: true, z, used: this.tick };
      this.tiles.set(key, t);
      const tt = t;
      (v === 'c' ? this.cutSrc! : this.src).tile(z, x, y).then((img) => {
        if (this.disposed || this.tiles.get(key) !== tt) { img.close(); return; }
        tt.tex = texture(this.gl, img);
        img.close();
        tt.loading = false;
        this.redraw();
      }).catch(() => { tt.loading = false; });
    }
    t.used = this.tick;
    return t.tex;
  }

  level(): number {
    return Math.min(this.data.tiles.levels - 1, Math.max(0, Math.ceil(Math.log2((this.ppm * this.dpr * MAP_M) / this.data.tiles.tile))));
  }

  seed(z: number, x: number, y: number, img: ImageBitmap) {
    this.tiles.set(`${this.variant}${z}/${x}_${y}`, { tex: texture(this.gl, img), loading: false, z, used: this.tick });
  }

  private patch(i: number, kind: 'cut' | 'roofs'): [WebGLTexture, number] | undefined {
    const p = this.data.patches![i];
    let e = this.patchTex.get(i);
    if (!e) {
      this.patchTex.set(i, 'loading');
      shared<Record<'cut' | 'roofs', string>>(`./${p.file}`).then((b) => {
        if (this.disposed) return;
        this.patchTex.set(i, { tex: {}, t: 0, used: this.tick, b });
        this.redraw();
      }).catch(() => this.patchTex.delete(i));
      return undefined;
    }
    if (e === 'loading') return undefined;
    e.used = this.tick;
    const t = e.tex[kind];
    if (t && t !== 'loading') return [t, e.t];
    if (!t && e.b) {
      const ee = e;
      ee.tex[kind] = 'loading';
      createImageBitmap(new Blob([fromB64(e.b[kind])], { type: 'image/webp' })).then((img) => {
        if (this.disposed || this.patchTex.get(i) !== ee) { img.close(); return; }
        ee.tex[kind] = texture(this.gl, img);
        img.close();
        if (!ee.t) ee.t = performance.now();
        this.redraw();
      }).catch(() => { delete ee.tex[kind]; });
    }
    const other = e.tex[kind === 'cut' ? 'roofs' : 'cut'];
    return other && other !== 'loading' ? [other, e.t] : undefined;
  }

  private evictPatches() {
    if (this.patchTex.size <= KEEP_PATCHES) return;
    const old = [...this.patchTex].filter(([, e]) => e !== 'loading' && e.used < this.tick).sort((a, b) => (a[1] as PatchTex).used - (b[1] as PatchTex).used);
    for (const [i, e] of old) {
      if (this.patchTex.size <= KEEP_PATCHES) break;
      for (const t of Object.values((e as PatchTex).tex)) if (t && t !== 'loading') this.gl.deleteTexture(t);
      this.patchTex.delete(i);
    }
  }

  dispose() {
    const gl = this.gl;
    this.disposed = true;
    for (const t of this.tiles.values()) if (t.tex) gl.deleteTexture(t.tex);
    for (const t of this.overTex.values()) if (t !== 'loading') gl.deleteTexture(t);
    for (const e of this.patchTex.values()) if (e !== 'loading') for (const t of Object.values(e.tex)) if (t && t !== 'loading') gl.deleteTexture(t);
    this.patchTex.clear();
    if (this.hazTex) gl.deleteTexture(this.hazTex);
    this.lines?.dispose();
    for (const b of this.buffers) gl.deleteBuffer(b);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteVertexArray(this.lineVao);
    this.tiles.clear();
    this.overTex.clear();
  }

  private evict() {
    if (this.tiles.size <= KEEP_TILES) return;
    const old = [...this.tiles].filter(([, t]) => t.z >= 2 && !t.loading && t.used < this.tick).sort((a, b) => a[1].used - b[1].used);
    for (const [key, t] of old) {
      if (this.tiles.size <= KEEP_TILES) break;
      if (t.tex) this.gl.deleteTexture(t.tex);
      this.tiles.delete(key);
    }
  }

  overlay(name: string): WebGLTexture | undefined {
    const t = this.overTex.get(name);
    if (t === 'loading') return undefined;
    if (t) return t;
    this.overTex.set(name, 'loading');
    loadImage(`./data/${name}.png`).then((img) => {
      if (this.disposed) return;
      this.overTex.set(name, texture(this.gl, img));
      this.redraw();
    }).catch(() => this.overTex.delete(name));
    return undefined;
  }

  draw() {
    const gl = this.gl;
    this.tick++;
    gl.viewport(0, 0, Math.round(this.w * this.dpr), Math.round(this.h * this.dpr));
    gl.clearColor(0.09, 0.075, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    const view = [this.cx, this.cy, (2 * this.ppm) / this.w, (2 * this.ppm) / this.h];
    gl.useProgram(this.quadProg);
    gl.bindVertexArray(this.quadVao);
    gl.uniform4fv(gl.getUniformLocation(this.quadProg, 'u_view'), view);
    const uRect = gl.getUniformLocation(this.quadProg, 'u_rect');
    const uAlpha = gl.getUniformLocation(this.quadProg, 'u_alpha');
    gl.activeTexture(gl.TEXTURE0);
    const want = this.level();
    const [x0, y0] = this.toWorld(0, 0);
    const [x1, y1] = this.toWorld(this.w, this.h);
    gl.uniform1f(uAlpha, 1);
    const v = this.variant, o = v ? '' : 'c';
    for (let z = 0; z <= want; z++) {
      const n = 2 ** z, tm = MAP_M / n;
      const a0 = Math.max(0, Math.floor(x0 / tm)), a1 = Math.min(n - 1, Math.floor(x1 / tm));
      const b0 = Math.max(0, Math.floor(y0 / tm)), b1 = Math.min(n - 1, Math.floor(y1 / tm));
      for (let ty = b0; ty <= b1; ty++) {
        for (let tx = a0; tx <= a1; tx++) {
          const t = this.tile(v, z, tx, ty) ?? (this.cutSrc ? this.peek(o, z, tx, ty) : undefined);
          if (!t) continue;
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.uniform4f(uRect, tx * tm, ty * tm, tm, tm);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
    }
    this.evict();
    const ps = this.data.patches;
    if (ps) {
      const now = performance.now(), kind = this.roofs ? 'roofs' : 'cut';
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.x > x1 || p.y > y1 || p.x + p.w < x0 || p.y + p.h < y0 || Math.min(p.w, p.h) * this.ppm < 48) continue;
        const e = this.patch(i, kind);
        if (!e) continue;
        const a = Math.min(1, (now - e[1]) / FADE_MS);
        if (a < 1) this.redraw();
        gl.bindTexture(gl.TEXTURE_2D, e[0]);
        gl.uniform1f(uAlpha, a);
        gl.uniform4f(uRect, p.x, p.y, p.w, p.h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.uniform1f(uAlpha, 1);
      this.evictPatches();
    }
    for (const [name, alpha] of this.overlays) {
      const t = this.overlay(name);
      if (!t) continue;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1f(uAlpha, alpha);
      gl.uniform4f(uRect, 0, 0, MAP_M, MAP_M);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (this.hazTex && this.hazProg && this.data.hazards && (this.haz.q || this.haz.d)) {
      const p = this.hazProg, u = (n: string) => gl.getUniformLocation(p, n);
      gl.useProgram(p);
      gl.uniform4fv(u('u_view'), view);
      gl.uniform4f(u('u_rect'), 0, 0, MAP_M, MAP_M);
      gl.bindTexture(gl.TEXTURE_2D, this.hazTex);
      gl.uniform1i(u('u_haz'), 0);
      gl.uniform2f(u('u_hazOn'), this.haz.q ? 1 : 0, this.haz.d ? 1 : 0);
      gl.uniform1f(u('u_hazRange'), this.data.hazards.range);
      gl.uniform1f(u('u_dpr'), this.dpr);
      gl.uniform1f(u('u_mpp'), 1 / (this.ppm * this.dpr));
      gl.uniform1f(u('u_size'), MAP_M);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (this.grid) {
      gl.useProgram(this.lineProg);
      gl.bindVertexArray(this.lineVao);
      const uv = gl.getUniformLocation(this.lineProg, 'u_view'), uc = gl.getUniformLocation(this.lineProg, 'u_color'), o = 1 / (this.ppm * this.dpr);
      gl.uniform4fv(uv, [view[0] - o, view[1] - o, view[2], view[3]]);
      gl.uniform4f(uc, 0, 0, 0, 0.28);
      gl.drawArrays(gl.LINES, 0, this.lineCount);
      gl.uniform4fv(uv, view);
      gl.uniform4f(uc, 0.24, 0.24, 0.24, 0.24);
      gl.drawArrays(gl.LINES, 0, this.lineCount);
    }
    if (this.lines && this.layers.has('exit')) this.lines.draw2d(view, this.w, this.h, this.dpr);
    if (this.ink && this.layers.has('ink')) this.ink(view);
    gl.enable(gl.BLEND);
    const k = this.iconScale(), d = this.dpr, m = this.markers;
    if (m.begin2d(view)) {
      for (const L of this.order) if (this.layers.has(L.id) && !L.hidden) m.layer(L.id, L.size * k * d);
      if (this.pin) m.single(this.pin.x, this.pin.y, 0, this.data.icons.pin, 30 * k * d);
      if (this.selected) {
        const L = this.all.find((l) => l.id === this.selected!.layer);
        const p = L?.points[this.selected.index];
        if (L && p && this.layers.has(L.id) && !L.off?.has(this.selected.index)) m.single(p.x, p.y, p.z, p.icon ?? L.icon, Math.max(30, L.size * 1.45) * k * d);
      }
      m.end();
    }
    gl.bindVertexArray(null);
  }
}
