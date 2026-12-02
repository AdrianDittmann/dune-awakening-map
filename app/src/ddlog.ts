const LINE = 'Destroying terrain block DeepDesert_1_CB_WL_';
const BLOCK = /DeepDesert_1_CB_WL_(\d+)__([A-Za-z0-9_]+?)__/;
const STAMP = /^\[(\d{4})\.(\d\d)\.(\d\d)-(\d\d)\.(\d\d)\.(\d\d)/;
const SEEN_KEY = 'dd-seen';

export interface Visit { t: number; n: number; best: number; same: number; exact: boolean; next: number }
interface Blocks { names: string[]; layouts: number[][] }

export const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

export function seenLog(): { layout: number; t: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as { layout: number; t: number } | null;
    return v && Number.isInteger(v.layout) && v.t > 0 ? v : null;
  } catch { return null; }
}

export function saveSeen(layout: number, t: number) {
  const s = seenLog();
  if (s && s.t > t) return;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ layout, t })); } catch { /* storage blocked */ }
}

export async function readLog(file: File): Promise<Visit[]> {
  const [text, blocks] = await Promise.all([
    file.text(),
    fetch(new URL('data/dd/blocks.json', document.baseURI)).then((r) => r.json() as Promise<Blocks>),
  ]);
  const runs: { t: number; seq: string[] }[] = [];
  let cur: { t: number; seq: string[] } | null = null, last = -1;
  for (const line of text.split('\n')) {
    if (!line.includes(LINE)) continue;
    const m = BLOCK.exec(line);
    if (!m) continue;
    const i = +m[1];
    if (!cur || i <= last) {
      const s = STAMP.exec(line);
      cur = { t: s ? Date.UTC(+s[1], +s[2] - 1, +s[3], +s[4], +s[5], +s[6]) : NaN, seq: [] };
      runs.push(cur);
    }
    cur.seq[i] = m[2];
    last = i;
  }
  return runs.map(({ t, seq }) => {
    const n = seq.length, whole = seq.filter(Boolean).length === n;
    const score = blocks.layouts.map((L) => L.reduce((a, k, i) => a + +(blocks.names[k] === seq[i]), 0));
    const order = score.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]);
    const [same, best] = order[0];
    return { t, n, best, same, exact: whole && same === n && blocks.layouts[best].length === n, next: order[1][0] };
  }).reverse();
}
