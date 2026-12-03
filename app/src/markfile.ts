import { fileText, parseFile, mergeIn, storageOk, type Mark } from './marks';

interface Writable { write(d: string): Promise<void>; close(): Promise<void> }
interface Handle { name: string; getFile(): Promise<File>; createWritable(): Promise<Writable>; queryPermission?(o: object): Promise<string>; requestPermission?(o: object): Promise<string> }
interface Pickers { showOpenFilePicker?: (o: object) => Promise<Handle[]>; showSaveFilePicker?: (o: object) => Promise<Handle> }

const NAME = 'dune-map-markers.json';
const TYPES = [{ description: 'Map markers', accept: { 'application/json': ['.json'] } }];
const W = window as unknown as Pickers;
const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();
const pickers = () => !framed && typeof W.showOpenFilePicker === 'function' && typeof W.showSaveFilePicker === 'function';
const aborted = (e: unknown) => (e as DOMException)?.name === 'AbortError';
let linked: Handle | null = null, picked: Handle | null = null;

export const linkedName = () => linked?.name ?? '';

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

export async function readIn(files: File[]): Promise<{ files: number; bad: number; cut: number; added: number; same: number; saved: boolean }> {
  const all: Record<string, Mark[]> = {}, handle = picked;
  picked = null;
  let ok = 0, bad = 0, cut = 0;
  for (const f of files) {
    try {
      if (f.size > 32e6) throw new Error('too big');
      const m = parseFile(await f.text());
      for (const [w, ms] of Object.entries(m.maps)) (all[w] ??= []).push(...ms);
      cut += m.cut;
      ok++;
    } catch { bad++; }
  }
  const r = mergeIn(all);
  if (handle && files.length === 1 && ok === 1 && !cut && r.saved) linked = handle;
  return { files: ok, bad, cut, ...r };
}

export async function save(): Promise<'saved' | 'downloaded' | 'cancelled' | 'blocked'> {
  if (!storageOk()) return 'blocked';
  const text = fileText();
  if (pickers()) {
    try {
      if (!linked) linked = await W.showSaveFilePicker!({ suggestedName: NAME, types: TYPES });
      const want = { mode: 'readwrite' };
      if (linked.queryPermission && (await linked.queryPermission(want)) !== 'granted' && linked.requestPermission && (await linked.requestPermission(want)) !== 'granted') throw new Error('denied');
      const w = await linked.createWritable();
      await w.write(text);
      await w.close();
      return 'saved';
    } catch (e) {
      if (aborted(e)) return 'cancelled';
      linked = null;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = NAME;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return 'downloaded';
}

export async function share(): Promise<boolean> {
  if (!storageOk()) return false;
  try {
    await navigator.share({ files: [new File([fileText()], NAME, { type: 'application/json' })] });
    return true;
  } catch { return false; }
}
