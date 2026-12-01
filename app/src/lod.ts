export const TILE = 32;
export const INST_W = 128;

export interface Tiles { n: number; top: number; nt: number; lo: Float32Array; hi: Float32Array; err: Float32Array }
export interface Batch { lv: number; mask: number; start: number; count: number }
export interface Mesh { idx: Uint16Array; at: Int32Array; len: Int32Array; verts: Int32Array }

export function tiles(h: Float32Array, n: number): Tiles {
  const last = n - 1, nt = Math.max(1, Math.ceil(last / TILE));
  let top = 0;
  while (top < 3 && last % (2 << top) === 0) top++;
  const lo = new Float32Array(nt * nt), hi = new Float32Array(nt * nt), err = new Float32Array(nt * nt * Math.max(top, 1));
  for (let ty = 0; ty < nt; ty++) for (let tx = 0; tx < nt; tx++) {
    const t = ty * nt + tx, x0 = tx * TILE, y0 = ty * TILE, x1 = Math.min(x0 + TILE, last), y1 = Math.min(y0 + TILE, last);
    let a = Infinity, b = -Infinity, e = 0;
    for (let y = y0; y <= y1; y++) for (let i = y * n + x0, j = y * n + x1; i <= j; i++) { const v = h[i]; if (v < a) a = v; if (v > b) b = v; }
    lo[t] = a; hi[t] = b;
    for (let l = 0, s = 1; l < top; l++, s *= 2) {
      let d = 0;
      for (let y = y0; y <= y1; y += s) for (let x = x0; x <= x1; x += s) {
        const ox = x & s, oy = y & s;
        if (!ox && !oy) continue;
        const k = (oy ? (ox ? -s : s) * n : 0) + (ox ? s : 0), i = y * n + x, q = Math.abs(h[i] - (h[i + k] + h[i - k]) / 2);
        if (q > d) d = q;
      }
      err[t * top + l] = e += d;
    }
  }
  return { n, top, nt, lo, hi, err };
}

export function mesh(top: number): Mesh {
  const parts: number[][] = [], verts: number[] = [];
  for (let l = 0; l <= top; l++) {
    const n = TILE >> l, side = n + 1;
    for (let mask = 0; mask < 16; mask++) {
      const id = (i: number, j: number) => {
        if (i & 1 && ((mask & 4 && j === 0) || (mask & 8 && j === n))) i += j ? 1 : -1;
        if (j & 1 && ((mask & 1 && i === 0) || (mask & 2 && i === n))) j += i ? 1 : -1;
        return j * side + i;
      };
      const out: number[] = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = id(i, j), b = id(i + 1, j), d = id(i, j + 1), e = id(i + 1, j + 1);
        if (a !== b && a !== d && b !== d) out.push(a, d, b);
        if (b !== d && b !== e && d !== e) out.push(b, d, e);
      }
      parts.push(out);
      verts.push(new Set(out).size);
    }
  }
  const at = new Int32Array(parts.length), len = new Int32Array(parts.length);
  let k = 0;
  parts.forEach((p, i) => { at[i] = k; len[i] = p.length; k += p.length; });
  const idx = new Uint16Array(k);
  parts.forEach((p, i) => idx.set(p, at[i]));
  return { idx, at, len, verts: Int32Array.from(verts) };
}

export class Lod {
  readonly inst: Uint16Array;
  batches: Batch[] = [];
  verts = 0;
  tris = 0;
  readonly lv: Int8Array;
  readonly vis: Uint8Array;
  private key: Int16Array;

  constructor(readonly T: Tiles, readonly sp: number, readonly M: Mesh) {
    const c = T.nt * T.nt;
    this.inst = new Uint16Array(Math.ceil(c / INST_W) * INST_W * 2);
    this.lv = new Int8Array(c);
    this.vis = new Uint8Array(c);
    this.key = new Int16Array(c);
  }

  select(eye: number[], vp: Float32Array, f: number, q: number) {
    const { nt, top, lo, hi, err, n } = this.T, sp = this.sp, last = n - 1, lv = this.lv, vis = this.vis;
    const pl: number[][] = [];
    for (const [i, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) pl.push([vp[3] + s * vp[i], vp[7] + s * vp[4 + i], vp[11] + s * vp[8 + i], vp[15] + s * vp[12 + i]]);
    const [ex, eh, ey] = eye;
    for (let ty = 0, t = 0; ty < nt; ty++) {
      const y0 = ty * TILE * sp, y1 = Math.min((ty + 1) * TILE, last) * sp;
      for (let tx = 0; tx < nt; tx++, t++) {
        const x0 = tx * TILE * sp, x1 = Math.min((tx + 1) * TILE, last) * sp, a = lo[t], b = hi[t];
        let ok = 1;
        for (const p of pl) if (p[0] * (p[0] > 0 ? x1 : x0) + p[1] * (p[1] > 0 ? b : a) + p[2] * (p[2] > 0 ? y1 : y0) + p[3] < 0) { ok = 0; break; }
        vis[t] = ok;
        const dx = Math.max(x0 - ex, 0, ex - x1), dy = Math.max(y0 - ey, 0, ey - y1), dz = Math.max(a - eh, 0, eh - b);
        const k = f / Math.max(Math.hypot(dx, dy, dz), 1e-3);
        let L = 0;
        if (sp * k < 2 * q) {
          L = Math.min(top, Math.max(0, Math.ceil(Math.log2(q / (sp * k)))));
          let e = 0;
          while (e < top && err[t * top + e] * k <= q / 2) e++;
          if (e > L) L = e;
        }
        lv[t] = L;
      }
    }
    for (let ty = 0, t = 0; ty < nt; ty++) for (let tx = 0; tx < nt; tx++, t++) {
      if (tx && lv[t - 1] + 1 < lv[t]) lv[t] = lv[t - 1] + 1;
      if (ty && lv[t - nt] + 1 < lv[t]) lv[t] = lv[t - nt] + 1;
    }
    for (let ty = nt - 1, t = nt * nt - 1; ty >= 0; ty--) for (let tx = nt - 1; tx >= 0; tx--, t--) {
      if (tx < nt - 1 && lv[t + 1] + 1 < lv[t]) lv[t] = lv[t + 1] + 1;
      if (ty < nt - 1 && lv[t + nt] + 1 < lv[t]) lv[t] = lv[t + nt] + 1;
    }
    const groups = (top + 1) * 16, cnt = new Int32Array(groups + 1), key = this.key;
    for (let ty = 0, t = 0; ty < nt; ty++) for (let tx = 0; tx < nt; tx++, t++) {
      if (!vis[t]) continue;
      const L = lv[t] + 1;
      const m = (tx > 0 && lv[t - 1] === L ? 1 : 0) | (tx < nt - 1 && lv[t + 1] === L ? 2 : 0) | (ty > 0 && lv[t - nt] === L ? 4 : 0) | (ty < nt - 1 && lv[t + nt] === L ? 8 : 0);
      key[t] = lv[t] * 16 + m;
      cnt[key[t] + 1]++;
    }
    for (let g = 0; g < groups; g++) cnt[g + 1] += cnt[g];
    const pos = cnt.slice(0, groups), inst = this.inst;
    for (let ty = 0, t = 0; ty < nt; ty++) for (let tx = 0; tx < nt; tx++, t++) {
      if (!vis[t]) continue;
      const j = pos[key[t]]++ * 2;
      inst[j] = tx * TILE; inst[j + 1] = ty * TILE;
    }
    this.batches = [];
    this.verts = this.tris = 0;
    for (let g = 0; g < groups; g++) {
      const c = cnt[g + 1] - cnt[g];
      if (!c) continue;
      this.batches.push({ lv: g >> 4, mask: g & 15, start: cnt[g], count: c });
      this.verts += c * this.M.verts[g];
      this.tris += (c * this.M.len[g]) / 3;
    }
    return cnt[groups];
  }
}
