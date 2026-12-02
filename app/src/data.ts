declare const __DATA_VERSION__: string;

const PREFIX = 'dune-map-';
const NAME = PREFIX + __DATA_VERSION__;
export const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const BUDGET = 160e6;

const nativeB64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;

export function fromB64(s: string): Uint8Array {
  if (nativeB64) return nativeB64.call(Uint8Array, s);
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let store: Promise<Cache | null> | undefined;

function disk(): Promise<Cache | null> {
  store ??= (async () => {
    if (LOCAL || typeof caches === 'undefined') return null;
    try {
      for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== NAME) await caches.delete(k);
      return await caches.open(NAME);
    } catch {
      return null;
    }
  })();
  return store;
}

async function get(url: string, low = false): Promise<Response> {
  const abs = new URL(url, document.baseURI).href;
  const c = await disk();
  if (c) {
    const hit = await c.match(abs).catch(() => undefined);
    if (hit) return hit;
  }
  const r = await fetch(abs, low ? ({ priority: 'low' } as RequestInit) : undefined);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  if (c) c.put(abs, r.clone()).catch(() => undefined);
  return r;
}

interface Entry { value: Promise<unknown>; size: number; used: number }
const mem = new Map<string, Entry>();
let total = 0, tick = 0;

function memo<T>(key: string, make: () => Promise<[T, number]>): Promise<T> {
  const hit = mem.get(key);
  if (hit) { hit.used = ++tick; return hit.value as Promise<T>; }
  const e: Entry = { value: Promise.resolve(), size: 0, used: ++tick };
  e.value = make().then(([v, size]) => {
    if (mem.get(key) === e) { e.size = size; total += size; trim(); }
    return v;
  }, (err) => { mem.delete(key); throw err; });
  mem.set(key, e);
  return e.value as Promise<T>;
}

function trim() {
  if (total <= BUDGET) return;
  for (const [k, e] of [...mem].filter(([, e]) => e.size).sort((a, b) => a[1].used - b[1].used)) {
    if (total <= BUDGET) break;
    mem.delete(k);
    total -= e.size;
  }
}

const text = (url: string) => get(url).then((r) => r.text());

export const json = <T>(url: string): Promise<T> => text(url).then((t) => JSON.parse(t) as T);

export const binary = (url: string): Promise<Uint8Array> => json<{ b64: string }>(url).then((j) => fromB64(j.b64));

export const shared = <T>(url: string): Promise<T> => memo<T>(url, () => text(url).then((t) => [JSON.parse(t) as T, t.length]));

export const blob = (url: string): Promise<Blob> => memo<Blob>(url, () => get(url).then((r) => r.blob()).then((b) => [b, b.size]));

export async function pngRGB(b: Blob): Promise<{ w: number; h: number; px: Uint8Array }> {
  const u = new Uint8Array(await b.arrayBuffer()), dv = new DataView(u.buffer, u.byteOffset, u.byteLength), idat: Uint8Array[] = [];
  let at = 8, w = 0, h = 0;
  while (at + 8 <= u.length) {
    const len = dv.getUint32(at), type = String.fromCharCode(u[at + 4], u[at + 5], u[at + 6], u[at + 7]);
    if (type === 'IHDR') {
      w = dv.getUint32(at + 8); h = dv.getUint32(at + 12);
      if (u[at + 16] !== 8 || u[at + 17] !== 2 || u[at + 20] !== 0) throw new Error('png: not 8-bit RGB');
    } else if (type === 'IDAT') idat.push(u.slice(at + 8, at + 8 + len));
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  const z = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const s = w * 3, px = new Uint8Array(s * h);
  if (z.length < (s + 1) * h) throw new Error('png: short data');
  for (let y = 0; y < h; y++) {
    const f = z[y * (s + 1)], r = y * (s + 1) + 1, o = y * s, p = o - s;
    if (f === 0) px.set(z.subarray(r, r + s), o);
    else if (f === 1) for (let i = 0; i < s; i++) px[o + i] = z[r + i] + (i >= 3 ? px[o + i - 3] : 0);
    else if (f === 2) for (let i = 0; i < s; i++) px[o + i] = z[r + i] + (y ? px[p + i] : 0);
    else if (f === 3) for (let i = 0; i < s; i++) px[o + i] = z[r + i] + (((i >= 3 ? px[o + i - 3] : 0) + (y ? px[p + i] : 0)) >> 1);
    else if (f === 4) for (let i = 0; i < s; i++) {
      const a = i >= 3 ? px[o + i - 3] : 0, b2 = y ? px[p + i] : 0, c = i >= 3 && y ? px[p + i - 3] : 0;
      const q = a + b2 - c, pa = Math.abs(q - a), pb = Math.abs(q - b2), pc = Math.abs(q - c);
      px[o + i] = z[r + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b2 : c);
    }
    else throw new Error('png: bad filter');
  }
  return { w, h, px };
}

export async function prefetch(urls: string[]) {
  if (!(await disk())) return;
  for (const u of urls) {
    try { await (await get(u, true)).arrayBuffer(); } catch { /* skipped */ }
  }
}
