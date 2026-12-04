export interface Point {
  x: number;
  y: number;
  z: number;
  g: number;
  free?: boolean;
  name?: string;
  region?: string;
  faction?: string;
  sub?: string;
  icon?: number;
  near?: string;
  area_km2?: number;
  tier?: number;
  c?: number;
  n?: number;
  to?: string;
  from?: string;
  pvp?: boolean;
  desc?: string;
  img?: string;
  dest?: string;
  who?: number[];
  quests?: string[];
}

export interface Rule {
  max?: number | null;
  life?: number | null;
  cd?: number | null;
  every?: number;
  grow?: number;
  warn?: number;
  near?: boolean;
}

export interface Layer {
  id: string;
  name: string;
  group: string;
  rule: Rule | null;
  icon: number;
  size: number;
  points: Point[];
  hidden?: boolean;
  ground?: boolean;
  notes?: [string, string][];
  off?: Set<number>;
  people?: boolean;
}

export interface Resource {
  id: string;
  name: string;
  game: string | null;
  aliases: string[];
  icon: number;
  color: string;
  spots: Point[];
  nodes: [number, number];
  overlay?: string;
  group?: string;
  k?: number;
}

export interface CNpc { n: string; r: string; w: string; x: number; y: number; z: number; h?: string; v?: string; q?: number; at?: string; i: number }
export interface Person { n: string; r: string; k: string; w: string; x: number; y: number; z: number; i: number; at?: string; h?: string; v?: string; f?: string; qs?: string[]; st?: number }
export type QPlace = [string, number, number, number | null, string, number, number | null, string, string];
export type QStep = [number, string, number[], string, string];
export type Req = number | string | ['t' | 'w', number] | ['f', string, ...string[]] | ['a' | 'o' | 'n', ...Req[]];
export interface Quest { id: string; t: string; k: string; c: string; d: string; g: string; gp: number[]; s: QStep[]; ep?: number[]; rw?: string[]; ri?: string[]; v?: string; r?: Req; o?: 1; nx?: number; h?: number }
export type ChainRow = [number, number] | [number, number, 1];
export interface Quests { p: QPlace[]; q: Quest[]; c: [string, ChainRow[], string][] }
export interface CItem { id: string; n: string; c: string; s?: number[] }
export interface Catalog { icon: number; npcs: CNpc[]; items: CItem[] }

export interface Icons {
  file: string;
  cell: number;
  cols: number;
  rows: number;
  pin: number;
  player: number;
  mark?: number;
  keys?: Record<string, number>;
}

export interface DDNodes {
  scale: number;
  Minerals: string;
  Scrap: string;
  chance: Record<string, string>;
  fixed: Record<string, string>;
}

export interface Patch { x: number; y: number; w: number; h: number; file: string; c3?: string }

export interface MapData {
  world?: 'dd' | 'om' | 'arrakeen' | 'harko' | 'polar';
  name?: string;
  geo?: string;
  layout?: number;
  layouts?: number[];
  live?: number;
  last?: number;
  liveNote?: string;
  seen?: [number, number, string][];
  size_m: number;
  tiles: { levels: number; tile: number; ext: string; bundle?: string; cut?: string; drape?: string[]; drapeBundle?: string; drape3?: string[]; drape3Bundle?: string };
  patches?: Patch[];
  cut3d?: { file?: string; mpp: number; soft: number[]; big?: number };
  terrain: { file: string; shape: [number, number]; step_m: number; tiles?: number; grid?: number[]; off?: number[]; land?: number[][]; origin?: number; holes?: string; holes_x0?: number; none?: boolean; fix?: { idx: string; val: string } };
  nodes?: DDNodes;
  index?: Record<string, Record<string, string[]>>;
  labels?: { text: string; x: number; y: number; big?: boolean }[];
  icons: Icons;
  resources: Resource[];
  tracker: { id: string; icon: number; name: string }[];
  masks: string[];
  layers: Layer[];
  hazards?: { tex: string; range: number; k?: number; shapes: number[][]; clip?: Record<string, number[][]>; buried?: number[][] };
  exits?: { sec: string; path: number[][] }[];
}

export interface Pick { layer: string; index: number }
