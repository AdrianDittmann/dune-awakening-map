import { program } from './gl';

export interface HazOn { q: boolean; d: boolean }

export const HAZ_GLSL = `
uniform sampler2D u_haz;
uniform vec2 u_hazOn;
uniform float u_hazRange;
uniform float u_dpr;
float hzStripes(vec2 w, float p, float px) {
  float c = abs(fract((w.x + w.y) * 0.70710678 / p + 0.5) - 0.5) * p;
  float hw = 2.2 * u_dpr * px;
  return 1.0 - smoothstep(hw - 0.7 * px, hw + 0.7 * px, c);
}
float hzDots(vec2 w, float p, float px) {
  float r = length(fract(w / p + 0.5) - 0.5) * p, rd = 1.5 * u_dpr * px;
  return 1.0 - smoothstep(rd - 0.7 * px, rd + 0.7 * px, r);
}
float hzPattern(vec2 w, float px, bool dots) {
  float L = log2((dots ? 9.0 : 11.0) * u_dpr * px), L0 = floor(L), f = L - L0;
  float p0 = exp2(L0), p1 = 2.0 * p0;
  float a = dots ? hzDots(w, p0, px) : hzStripes(w, p0, px);
  float b = dots ? hzDots(w, p1, px) : hzStripes(w, p1, px);
  return mix(a, b, f);
}
vec4 hzLayer(vec3 c, float a) { return vec4(c * a, a); }
vec4 hzOver(vec4 t, vec4 b) { return t + b * (1.0 - t.a); }
vec4 hzOne(float d, vec2 w, float px, bool dots) {
  float s = d / px;
  float cov = clamp(0.5 - s, 0.0, 1.0) * (1.0 - smoothstep(0.75 * u_hazRange, u_hazRange, d));
  if (cov <= 0.0) return vec4(0.0);
  float pat = hzPattern(w, px, dots);
  float edge = clamp(s + 1.4 * u_dpr + 0.5, 0.0, 1.0);
  vec4 o = dots
    ? hzOver(hzLayer(vec3(0.99, 0.84, 0.80), 0.80 * pat), hzLayer(vec3(0.78, 0.24, 0.24), 0.30))
    : hzOver(hzLayer(vec3(0.91, 0.37, 0.44), 0.62 * pat), hzLayer(vec3(0.72, 0.17, 0.23), 0.16));
  o = hzOver(hzLayer(dots ? vec3(0.66, 0.15, 0.14) : vec3(0.70, 0.15, 0.21), 0.9 * edge), o);
  return o * cov;
}
vec4 hazard(vec2 w, vec2 uv, float px) {
  vec4 t = texture(u_haz, uv);
  vec4 o = vec4(0.0);
  if (u_hazOn.x > 0.5) o = hzOne((0.5 - t.r) * 2.0 * u_hazRange, w, px, false);
  if (u_hazOn.y > 0.5) o = hzOver(hzOne((0.5 - t.g) * 2.0 * u_hazRange, w, px, true), o);
  return o;
}`;

function ringSd(rings: number[][], x: number, y: number): number {
  let d = Infinity, inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1], vx = bx - ax, vy = by - ay;
      if (ay !== by && (ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      const t = Math.min(Math.max(((x - ax) * vx + (y - ay) * vy) / Math.max(vx * vx + vy * vy, 1e-12), 0), 1);
      d = Math.min(d, Math.hypot(ax + t * vx - x, ay + t * vy - y));
    }
  }
  return inside ? -d : d;
}

export function hazardAt(hz: { shapes: number[][]; k?: number; range: number; clip?: Record<string, number[][]> } | undefined, x: number, y: number): number {
  if (!hz) return 0;
  const k = hz.k ?? 20, d = [hz.range * 4, hz.range * 4];
  for (let i = 0; i < hz.shapes.length; i++) {
    const s = hz.shapes[i], dx = x - s[1], dy = y - s[2], rings = hz.clip?.[i];
    let sd: number;
    if (s.length === 4) sd = Math.hypot(dx, dy) - s[3];
    else {
      const t = (s[5] * Math.PI) / 180, c = Math.cos(t), n = Math.sin(t);
      const qx = Math.abs(dx * c + dy * n) - s[3], qy = Math.abs(-dx * n + dy * c) - s[4];
      sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
    }
    if (rings) sd = Math.max(sd, ringSd(rings, x, y));
    const a = d[s[0]], h = Math.min(Math.max(0.5 + (0.5 * (sd - a)) / k, 0), 1);
    d[s[0]] = sd + (a - sd) * h - k * h * (1 - h);
  }
  return (d[0] <= 0 ? 1 : 0) | (d[1] <= 0 ? 2 : 0);
}

const LINE2_VS = `#version 300 es
in vec4 a_seg;
in vec2 a_ts;
uniform vec4 u_view;
uniform vec2 u_px;
uniform float u_w;
void main() {
  vec2 A = vec2((a_seg.x - u_view.x) * u_view.z, -(a_seg.y - u_view.y) * u_view.w);
  vec2 B = vec2((a_seg.z - u_view.x) * u_view.z, -(a_seg.w - u_view.y) * u_view.w);
  vec2 dp = (B - A) / u_px;
  vec2 dir = length(dp) > 1e-6 ? normalize(dp) : vec2(1.0, 0.0);
  vec2 off = (vec2(-dir.y, dir.x) * a_ts.y + dir * (a_ts.x * 2.0 - 1.0)) * u_w;
  gl_Position = vec4(mix(A, B, a_ts.x) + off * u_px, 0.0, 1.0);
}`;

const LINE3_VS = `#version 300 es
in vec3 a_a;
in vec3 a_b;
in vec2 a_ts;
uniform mat4 u_vp;
uniform vec2 u_px;
uniform float u_w;
uniform float u_near;
void main() {
  vec4 A = u_vp * vec4(a_a, 1.0), B = u_vp * vec4(a_b, 1.0);
  if (A.w <= 0.0 || B.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 dp = (B.xy / B.w - A.xy / A.w) / u_px;
  vec2 dir = length(dp) > 1e-6 ? normalize(dp) : vec2(1.0, 0.0);
  vec4 P = mix(A, B, a_ts.x);
  P.xy += (vec2(-dir.y, dir.x) * a_ts.y + dir * (a_ts.x * 2.0 - 1.0)) * u_w * u_px * P.w;
  P.z -= 0.01 * u_near;
  gl_Position = P;
}`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 o;
void main() { o = u_color; }`;

const CORNERS = [[0, -1], [1, -1], [0, 1], [0, 1], [1, -1], [1, 1]];
const HALO: [number, number, number, number] = [0.17, 0.12, 0.13, 1.0];
const CORE: [number, number, number, number] = [0.80, 0.72, 0.76, 1.0];

export class Lines {
  private vao2: WebGLVertexArrayObject;
  private vao3: WebGLVertexArrayObject | null = null;
  private bufs: WebGLBuffer[] = [];
  private n2 = 0;
  private n3 = 0;
  private p2: WebGLProgram;
  private p3: WebGLProgram;

  constructor(private gl: WebGL2RenderingContext, private paths: number[][][]) {
    this.p2 = program(gl, LINE2_VS, LINE_FS);
    this.p3 = program(gl, LINE3_VS, LINE_FS);
    const v: number[] = [];
    for (const p of paths) for (let i = 1; i < p.length; i++) for (const [t, s] of CORNERS) v.push(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1], t, s);
    this.n2 = v.length / 6;
    this.vao2 = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao2);
    const b = gl.createBuffer()!;
    this.bufs.push(b);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    const as = gl.getAttribLocation(this.p2, 'a_seg'), at = gl.getAttribLocation(this.p2, 'a_ts');
    gl.enableVertexAttribArray(as); gl.vertexAttribPointer(as, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 24, 16);
    gl.bindVertexArray(null);
  }

  private build3(height: (x: number, y: number) => number) {
    const gl = this.gl, v: number[] = [], step = 12;
    for (const p of this.paths) {
      const pts: number[][] = [];
      for (let i = 1; i < p.length; i++) {
        const [ax, ay, az] = p[i - 1], [bx, by, bz] = p[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
        for (let k = i === 1 ? 0 : 1; k <= n; k++) {
          const t = k / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t, g = height(x, y);
          pts.push([x, (az === undefined || bz === undefined ? g : Math.max(az + (bz - az) * t, g)) + 1.5, y]);
        }
      }
      for (let i = 1; i < pts.length; i++) for (const [t, s] of CORNERS) v.push(...pts[i - 1], ...pts[i], t, s);
    }
    this.n3 = v.length / 8;
    this.vao3 = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao3);
    const b = gl.createBuffer()!;
    this.bufs.push(b);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    const la = gl.getAttribLocation(this.p3, 'a_a'), lb = gl.getAttribLocation(this.p3, 'a_b'), lt = gl.getAttribLocation(this.p3, 'a_ts');
    gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(lb); gl.vertexAttribPointer(lb, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(lt); gl.vertexAttribPointer(lt, 2, gl.FLOAT, false, 32, 24);
    gl.bindVertexArray(null);
  }

  draw2d(view: number[], w: number, h: number, dpr: number) {
    if (!this.n2) return;
    const gl = this.gl, p = this.p2;
    gl.useProgram(p);
    gl.bindVertexArray(this.vao2);
    gl.uniform4fv(gl.getUniformLocation(p, 'u_view'), view);
    gl.uniform2f(gl.getUniformLocation(p, 'u_px'), 2 / (w * dpr), 2 / (h * dpr));
    this.pass(p, this.n2, dpr);
  }

  draw3d(vp: Float32Array, w: number, h: number, dpr: number, near: number, height: (x: number, y: number) => number) {
    if (!this.vao3) this.build3(height);
    if (!this.n3) return;
    const gl = this.gl, p = this.p3;
    gl.useProgram(p);
    gl.bindVertexArray(this.vao3);
    gl.uniformMatrix4fv(gl.getUniformLocation(p, 'u_vp'), false, vp);
    gl.uniform1f(gl.getUniformLocation(p, 'u_near'), near);
    gl.uniform2f(gl.getUniformLocation(p, 'u_px'), 2 / (w * dpr), 2 / (h * dpr));
    gl.depthMask(false);
    this.pass(p, this.n3, dpr);
    gl.depthMask(true);
  }

  private pass(p: WebGLProgram, n: number, dpr: number) {
    const gl = this.gl, uw = gl.getUniformLocation(p, 'u_w'), uc = gl.getUniformLocation(p, 'u_color');
    for (const [w, c] of [[2.2, HALO], [1.4, CORE]] as const) {
      gl.uniform1f(uw, w * dpr);
      gl.uniform4f(uc, c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]);
      gl.drawArrays(gl.TRIANGLES, 0, n);
    }
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    for (const b of this.bufs) gl.deleteBuffer(b);
    gl.deleteVertexArray(this.vao2);
    if (this.vao3) gl.deleteVertexArray(this.vao3);
  }
}
