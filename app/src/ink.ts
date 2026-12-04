import { program } from './gl';
import type { Stroke } from './marks';

export const INK_RGB: [number, number, number][] = [[226, 197, 135], [231, 117, 87], [125, 184, 237], [148, 204, 115], [242, 239, 233]];
export const INK_NAMES = ['Gold', 'Red', 'Blue', 'Green', 'White'];

const V2 = `#version 300 es
in vec4 a_seg;
in vec3 a_tc;
uniform vec4 u_view;
uniform vec2 u_px;
uniform float u_w;
uniform int u_pass;
uniform vec3 u_cols[5];
out vec3 v_c;
void main() {
  vec2 A = vec2((a_seg.x - u_view.x) * u_view.z, -(a_seg.y - u_view.y) * u_view.w);
  vec2 B = vec2((a_seg.z - u_view.x) * u_view.z, -(a_seg.w - u_view.y) * u_view.w);
  vec2 dp = (B - A) / u_px;
  vec2 dir = length(dp) > 1e-6 ? normalize(dp) : vec2(1.0, 0.0);
  vec2 off = (vec2(-dir.y, dir.x) * a_tc.y + dir * (a_tc.x * 2.0 - 1.0)) * u_w;
  v_c = u_pass == 0 ? vec3(0.09, 0.07, 0.055) : u_cols[int(a_tc.z + 0.5)];
  gl_Position = vec4(mix(A, B, a_tc.x) + off * u_px, 0.0, 1.0);
}`;

const V3 = `#version 300 es
in vec3 a_a;
in vec3 a_b;
in vec3 a_tc;
uniform mat4 u_vp;
uniform vec3 u_eye;
uniform vec2 u_px;
uniform float u_w;
uniform int u_pass;
uniform vec3 u_cols[5];
out vec3 v_c;
void main() {
  vec4 A = u_vp * vec4(a_a + (u_eye - a_a) * 0.004, 1.0), B = u_vp * vec4(a_b + (u_eye - a_b) * 0.004, 1.0);
  const float n = 0.05;
  if (A.w < n && B.w < n) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (A.w < n) A = mix(A, B, (n - A.w) / (B.w - A.w));
  if (B.w < n) B = mix(B, A, (n - B.w) / (A.w - B.w));
  vec2 dp = (B.xy / B.w - A.xy / A.w) / u_px;
  vec2 dir = length(dp) > 1e-6 ? normalize(dp) : vec2(1.0, 0.0);
  vec4 P = mix(A, B, a_tc.x);
  P.xy += (vec2(-dir.y, dir.x) * a_tc.y + dir * (a_tc.x * 2.0 - 1.0)) * u_w * u_px * P.w;
  vec3 c = u_cols[int(a_tc.z + 0.5)];
  v_c = u_pass == 0 ? vec3(0.09, 0.07, 0.055) : u_pass == 2 ? mix(c, vec3(0.16, 0.13, 0.11), 0.5) : c;
  gl_Position = P;
}`;

const FS = `#version 300 es
precision highp float;
in vec3 v_c;
out vec4 o;
void main() { o = vec4(v_c, 1.0); }`;

const CORNERS = [[0, -1], [1, -1], [0, 1], [0, 1], [1, -1], [1, 1]];
const STEP = 6;

interface Buf { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; n: number }

export class Ink {
  private p2: WebGLProgram;
  private p3: WebGLProgram;
  private b2: Buf[];
  private b3: Buf[];
  private cols: Float32Array;

  constructor(private gl: WebGL2RenderingContext) {
    this.p2 = program(gl, V2, FS);
    this.p3 = program(gl, V3, FS);
    this.b2 = [0, 1].map(() => this.buf(this.p2, [['a_seg', 4], ['a_tc', 3]]));
    this.b3 = [0, 1].map(() => this.buf(this.p3, [['a_a', 3], ['a_b', 3], ['a_tc', 3]]));
    this.cols = new Float32Array(INK_RGB.flat().map((v) => v / 255));
  }

  private buf(p: WebGLProgram, attrs: [string, number][]): Buf {
    const gl = this.gl, vao = gl.createVertexArray()!, vbo = gl.createBuffer()!, stride = attrs.reduce((a, [, n]) => a + n, 0) * 4;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    let off = 0;
    for (const [name, n] of attrs) {
      const l = gl.getAttribLocation(p, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride, off);
      off += n * 4;
    }
    gl.bindVertexArray(null);
    return { vao, vbo, n: 0 };
  }

  private fill(b: Buf, v: number[], per: number) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
    b.n = v.length / per;
  }

  private build(k: number, ss: Stroke[], height: (x: number, y: number) => number) {
    const v2: number[] = [], v3: number[] = [];
    let budget = 200000;
    for (const s of ss) {
      const p = s.p, c = s.c;
      for (let i = 3; i < p.length; i += 3) for (const [t, sd] of CORNERS) v2.push(p[i - 3], p[i - 2], p[i], p[i + 1], t, sd, c);
      const pts: number[] = [];
      for (let i = 0; i < p.length; i += 3) {
        if (i) {
          const ax = p[i - 3], ay = p[i - 2], az = p[i - 1], bx = p[i], by = p[i + 1], bz = p[i + 2];
          const lay = Math.abs(az - height(ax, ay)) < 2 && Math.abs(bz - height(bx, by)) < 2, n = lay ? Math.max(1, Math.min(Math.ceil(Math.hypot(bx - ax, by - ay) / STEP), 2000, budget)) : 1;
          budget -= n - 1;
          for (let j = 1; j < n; j++) {
            const t = j / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
            pts.push(x, Math.max(az + (bz - az) * t, height(x, y)), y);
          }
        }
        pts.push(p[i], p[i + 2], p[i + 1]);
      }
      for (let i = 3; i < pts.length; i += 3) for (const [t, sd] of CORNERS) v3.push(pts[i - 3], pts[i - 2], pts[i - 1], pts[i], pts[i + 1], pts[i + 2], t, sd, c);
    }
    this.fill(this.b2[k], v2, 7);
    this.fill(this.b3[k], v3, 9);
  }

  set(ss: Stroke[], height: (x: number, y: number) => number) { this.build(0, ss, height); }

  live(s: Stroke | null, height: (x: number, y: number) => number) { this.build(1, s ? [s] : [], height); }

  private uniforms(p: WebGLProgram, w: number, h: number, dpr: number) {
    const gl = this.gl;
    gl.uniform2f(gl.getUniformLocation(p, 'u_px'), 2 / (w * dpr), 2 / (h * dpr));
    gl.uniform3fv(gl.getUniformLocation(p, 'u_cols'), this.cols);
  }

  private passes(p: WebGLProgram, bs: Buf[], list: [number, number][]) {
    const gl = this.gl, uw = gl.getUniformLocation(p, 'u_w'), up = gl.getUniformLocation(p, 'u_pass');
    for (const [pass, w] of list) {
      gl.uniform1i(up, pass);
      gl.uniform1f(uw, w);
      for (const b of bs) {
        if (!b.n) continue;
        gl.bindVertexArray(b.vao);
        gl.drawArrays(gl.TRIANGLES, 0, b.n);
      }
    }
    gl.bindVertexArray(null);
  }

  draw2d(view: number[], w: number, h: number, dpr: number) {
    if (!this.b2[0].n && !this.b2[1].n) return;
    const gl = this.gl, p = this.p2;
    gl.useProgram(p);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.uniform4fv(gl.getUniformLocation(p, 'u_view'), view);
    this.uniforms(p, w, h, dpr);
    this.passes(p, this.b2, [[0, 3.2 * dpr], [1, 2 * dpr]]);
  }

  draw3d(vp: Float32Array, eye: number[], w: number, h: number, dpr: number) {
    if (!this.b3[0].n && !this.b3[1].n) return;
    const gl = this.gl, p = this.p3;
    gl.useProgram(p);
    gl.uniformMatrix4fv(gl.getUniformLocation(p, 'u_vp'), false, vp);
    gl.uniform3fv(gl.getUniformLocation(p, 'u_eye'), eye);
    this.uniforms(p, w, h, dpr);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    gl.depthFunc(gl.GREATER);
    this.passes(p, this.b3, [[2, 1.4 * dpr]]);
    gl.depthFunc(gl.LEQUAL);
    this.passes(p, this.b3, [[0, 3.2 * dpr], [1, 2 * dpr]]);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
  }

  dispose() {
    const gl = this.gl;
    for (const b of [...this.b2, ...this.b3]) { gl.deleteVertexArray(b.vao); gl.deleteBuffer(b.vbo); }
  }
}
