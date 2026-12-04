export type Act = 'fly' | 'fwd' | 'back' | 'left' | 'right' | 'up' | 'down' | 'fast' | 'rotl' | 'rotr' | 'zin' | 'zout' | 'mode' | 'reset' | 'grid' | 'draw' | 'search';

export const ACTS: [Act, string][] = [
  ['fwd', 'Forward'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'],
  ['up', 'Up in flight'], ['down', 'Down in flight'], ['fast', 'Faster'],
  ['rotl', 'Turn left'], ['rotr', 'Turn right'], ['zin', 'Zoom in'], ['zout', 'Zoom out'],
  ['mode', '2D or 3D'], ['fly', 'Flight mode'], ['reset', 'Reset view'], ['grid', 'Grid'], ['draw', 'Draw'], ['search', 'Search'],
];

const DEFAULTS: Record<Act, string[]> = {
  fwd: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  up: ['Space', ''], down: ['Control', 'KeyC'], fast: ['Shift', ''],
  rotl: ['KeyQ', ''], rotr: ['KeyE', ''], zin: ['Equal', 'NumpadAdd'], zout: ['Minus', 'NumpadSubtract'],
  mode: ['KeyV', ''], fly: ['Ctrl+KeyF', ''], reset: ['KeyR', ''], grid: ['KeyG', ''], draw: ['KeyP', ''], search: ['Slash', ''],
};

const KEY = 'dune-map-keys';
const MODS = new Set(['Control', 'Shift', 'Alt', 'Meta']);
export const HELD: Act[] = ['fwd', 'back', 'left', 'right', 'up', 'down', 'fast', 'rotl', 'rotr', 'zin', 'zout'];

export const norm = (code: string) => code.replace(/(Left|Right)$/, (m) => (/^(Control|Shift|Alt|Meta)/.test(code) ? '' : m));

function load(): Record<Act, string[]> {
  const out = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, [...v]])) as Record<Act, string[]>;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    if (v && typeof v === 'object') for (const [a] of ACTS) {
      const b = v[a];
      if (Array.isArray(b) && b.length === 2 && b.every((x) => typeof x === 'string' && x.length < 40)) out[a] = b as string[];
    }
  } catch { /* storage blocked */ }
  return out;
}

export const binds = load();

function save() {
  try {
    const diff = Object.fromEntries(ACTS.filter(([a]) => binds[a].join() !== DEFAULTS[a].join()).map(([a]) => [a, binds[a]]));
    if (Object.keys(diff).length) localStorage.setItem(KEY, JSON.stringify(diff)); else localStorage.removeItem(KEY);
  } catch { /* storage blocked */ }
}

export const isDefault = () => ACTS.every(([a]) => binds[a].join() === DEFAULTS[a].join());

export function resetKeys() {
  for (const [a] of ACTS) binds[a] = [...DEFAULTS[a]];
  save();
}

export function bind(a: Act, slot: number, b: string) {
  const old = binds[a][slot];
  if (b) for (const [o] of ACTS) {
    const k = binds[o].indexOf(b);
    if (k < 0 || (o === a && k === slot)) continue;
    binds[o][k] = o === a || (old.includes('+') && HELD.includes(o)) ? '' : old;
  }
  binds[a][slot] = b;
  save();
}

export function chord(e: KeyboardEvent): string {
  const c = norm(e.code);
  if (MODS.has(c)) return c;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${c}`;
}

export const isMod = (code: string) => MODS.has(norm(code));

export function pressed(a: Act, e: KeyboardEvent): boolean {
  const c = norm(e.code), ctrl = e.ctrlKey || e.metaKey;
  return binds[a].some((b) => {
    if (!b) return false;
    if (MODS.has(b)) return b === c;
    if (b.includes('+')) { const parts = b.split('+'), key = parts.pop()!; return key === c && parts.includes('Ctrl') === ctrl && parts.includes('Alt') === e.altKey; }
    return b === c && !ctrl && !e.altKey;
  });
}

export function held(a: Act, down: Set<string>): boolean {
  return binds[a].some((b) => !!b && !b.includes('+') && down.has(b));
}

export function codes(acts: Act[]): string[] {
  const out = new Set<string>();
  for (const a of acts) for (const b of binds[a]) {
    if (!b || b.includes('+')) continue;
    if (MODS.has(b)) { out.add(`${b}Left`); out.add(`${b}Right`); } else out.add(b);
  }
  return [...out];
}

const NAMES: Record<string, string> = {
  Control: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Meta: 'Cmd', Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Equal: '=', Minus: '-', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .', NumpadEnter: 'Num Enter',
  Slash: '/', Backslash: '\\', Backquote: '`', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
  Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Home: 'Home', End: 'End', PageUp: 'Page Up', PageDown: 'Page Down', Insert: 'Insert', Delete: 'Delete',
  CapsLock: 'Caps Lock', ContextMenu: 'Menu', IntlBackslash: '<',
};

let layout: Map<string, string> | null = null;
export function readLayout(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
  if (!kb?.getLayoutMap) return Promise.resolve();
  return kb.getLayoutMap().then((m) => { layout = m; }, () => {});
}

function one(code: string): string {
  if (NAMES[code]) return NAMES[code];
  const l = layout?.get(code);
  if (l && /^\S$/.test(l)) return l.toUpperCase();
  const m = code.match(/^(?:Key|Digit)(.)$/);
  if (m) return m[1];
  const n = code.match(/^Numpad(\d)$/);
  if (n) return `Num ${n[1]}`;
  return code;
}

export function keyName(b: string): string {
  if (!b) return '';
  return b.split('+').map(one).join('+');
}

export const first = (a: Act) => keyName(binds[a].find(Boolean) ?? '');
