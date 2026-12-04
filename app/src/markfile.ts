import { fileText, parseFile, mergeIn, storageOk, type Mark, type Item, type Parts } from './marks';

interface Writable { write(d: string): Promise<void>; close(): Promise<void> }
interface Handle { name: string; getFile(): Promise<File>; createWritable(): Promise<Writable>; queryPermission?(o: object): Promise<string>; requestPermission?(o: object): Promise<string> }
interface Pickers { showOpenFilePicker?: (o: object) => Promise<Handle[]>; showSaveFilePicker?: (o: object) => Promise<Handle> }

const NAME = 'dune-map-markers.json';
const ALL: Parts = { marks: true, ink: true };
const nameOf = (p: Parts) => (p.marks && p.ink ? NAME : p.marks ? 'dune-map-markers-only.json' : 'dune-map-drawings.json');
const TYPES = [{ description: 'Map markers', accept: { 'application/json': ['.json'] } }];
const W = window as unknown as Pickers;
const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();
const pickers = () => !framed && typeof W.showOpenFilePicker === 'function' && typeof W.showSaveFilePicker === 'function';
const aborted = (e: unknown) => (e as DOMException)?.name === 'AbortError';
let linked: Handle | null = null, picked: Handle | null = null;

export function canShare(): boolean {
  try { return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [new File(['{}'], NAME, { type: 'application/json' })] }); } catch { return false; }
}

export async function pick(): Promise<File[]> {
  picked = null;
  if (pickers()) {
    try {
      const hs = await W.showOpenFilePicker!({ multiple: true, types: TYPES });
      picked = hs.length === 1 ? hs[0] : null;
      return await Promise.all(hs.map((h) => h.getFile()));
    } catch (e) { if (aborted(e)) return []; }
  }
  return new Promise((done) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.json,application/json'; i.multiple = true;
    i.addEventListener('change', () => done([...(i.files ?? [])]));
    i.addEventListener('cancel', () => done([]));
    i.click();
  });
}

export async function readIn(files: File[]): Promise<{ files: number; bad: number; cut: number; inkCut: number; added: number; same: number; lines: number; notes: number; marksOk: boolean; inkOk: boolean }> {
  const all: Record<string, Mark[]> = {}, ink: Record<string, Item[]> = {}, handle = picked;
  picked = null;
  let ok = 0, bad = 0, cut = 0, inkCut = 0;
  for (const f of files) {
    try {
      if (f.size > 32e6) throw new Error('too big');
      const m = parseFile(await f.text());
      for (const [w, ms] of Object.entries(m.maps)) (all[w] ??= []).push(...ms);
      for (const [w, ss] of Object.entries(m.ink)) (ink[w] ??= []).push(...ss);
      cut += m.cut;
      inkCut += m.inkCut;
      ok++;
    } catch { bad++; }
  }
  const r = mergeIn(all, ink);
  if (handle && files.length === 1 && ok === 1 && !cut && !inkCut && r.marksOk && r.inkOk) linked = handle;
  return { files: ok, bad, cut, inkCut, ...r };
}

export async function save(p: Parts = ALL): Promise<{ r: 'saved' | 'downloaded' | 'cancelled' | 'blocked'; name: string }> {
  if (!storageOk()) return { r: 'blocked', name: '' };
  const text = fileText(p), whole = p.marks && p.ink, name = nameOf(p);
  if (pickers()) {
    try {
      const h = (whole ? linked : null) ?? await W.showSaveFilePicker!({ suggestedName: name, types: TYPES });
      if (whole) linked = h;
      const want = { mode: 'readwrite' };
      if (h.queryPermission && (await h.queryPermission(want)) !== 'granted' && h.requestPermission && (await h.requestPermission(want)) !== 'granted') throw new Error('denied');
      const w = await h.createWritable();
      await w.write(text);
      await w.close();
      return { r: 'saved', name: h.name };
    } catch (e) {
      if (aborted(e)) return { r: 'cancelled', name: '' };
      if (whole) linked = null;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return { r: 'downloaded', name };
}

export async function share(p: Parts = ALL): Promise<boolean> {
  if (!storageOk()) return false;
  try {
    await navigator.share({ files: [new File([fileText(p)], nameOf(p), { type: 'application/json' })] });
    return true;
  } catch { return false; }
}
