import type { View3D, Cam } from './view3d';
import { MAP_M, type Terrain } from './coords';
import { held, codes, norm, HELD } from './keys';

const LOCK = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'KeyF', 'KeyR', 'KeyT', 'KeyN', 'KeyQ', 'KeyE', 'Space'];
const SENS = (2 * Math.PI) / 8000;
const PITCH = [-Math.PI / 2, Math.PI / 2];
const SPEED = [0.5, 2500];

interface KeyboardLock { lock?: (codes?: string[]) => Promise<void>; unlock?: () => void }
type Lockable = HTMLCanvasElement & { requestPointerLock(o?: { unadjustedMovement?: boolean }): Promise<void> | void };

export class Flight {
  on = false;
  locked = false;
  speed = 50;
  private keys = new Set<string>();
  private vel = [0, 0, 0];
  private t = 0;
  private full = false;
  private looked = false;
  private left: { cam: Cam; speed: number } | null = null;
  private guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };

  constructor(private v3: View3D, private terrain: Terrain, private canvas: HTMLCanvasElement, private changed: (on: boolean) => void, private sped: (speed: number) => void) {}

  private kb() { return (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard; }

  enter() {
    if (this.on) return;
    const v = this.v3, c = v.cam(), L = this.left;
    v.stop();
    v.h0 = v.h;
    v.eyeAt = v.flightEye();
    v.pitch = Math.min(Math.max(v.pitch, PITCH[0]), PITCH[1]);
    const e = v.eyeAt, same = !!L && [0, 1, 2, 4, 5].every((i) => L.cam[i] === c[i] || (Number.isNaN(L.cam[i]) && Number.isNaN(c[i])));
    this.speed = L && same ? L.speed : this.clamp(Math.max(e[1] - this.ground(e[0], e[2]), 0) * 0.9 + 12);
    v.flySpeed = this.speed;
    this.on = true;
    this.vel = [0, 0, 0];
    this.t = 0;
    this.keys.clear();
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.addEventListener('beforeunload', this.guard);
    this.changed(true);
    this.lock(() => this.fill());
  }

  relock() { if (this.on && !this.locked) this.lock(); }

  private lock(then?: () => void) {
    const c = this.canvas as Lockable, after = () => { if (this.on) then?.(); };
    const plain = (): Promise<void> => { try { return Promise.resolve(c.requestPointerLock()).catch(() => {}); } catch { return Promise.resolve(); } };
    let p: Promise<void> | void;
    try { p = c.requestPointerLock({ unadjustedMovement: true }); } catch { void plain().then(after); return; }
    if (p) p.catch(plain).then(after); else after();
  }

  private fill() {
    const kb = this.kb(), mac = /Mac|iPhone|iPad/.test(navigator.platform);
    if (!kb?.lock || mac || !document.fullscreenEnabled || document.fullscreenElement) return;
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      if (!this.on) { document.exitFullscreen().catch(() => {}); return; }
      this.full = true;
      return kb.lock!([...new Set([...LOCK, ...codes(HELD)])]);
    }).catch(() => {});
  }

  exit() {
    if (!this.on) return;
    this.on = false;
    this.keys.clear();
    this.v3.land(Math.min(Math.max(this.speed * 2, 10), 3000));
    if (!this.full) this.v3.h0 = 0;
    this.left = { cam: this.v3.cam(), speed: this.speed };
    window.removeEventListener('beforeunload', this.guard);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.kb()?.unlock?.();
    if (this.full && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.full = false;
    this.changed(false);
  }

  lockChanged(locked: boolean) {
    if (locked && !this.on) { document.exitPointerLock(); return; }
    const was = this.locked;
    this.locked = locked;
    if (was && !locked) this.exit();
  }

  fullChanged(full: boolean) { if (!full && this.full) { this.full = false; this.exit(); } }

  key(e: KeyboardEvent, down: boolean): boolean {
    if (!this.on) return false;
    if (e.code === 'Escape') { if (down) this.exit(); return true; }
    if (down) this.keys.add(norm(e.code)); else this.keys.delete(norm(e.code));
    if (!e.metaKey && !e.altKey) e.preventDefault();
    return true;
  }

  look(dx: number, dy: number, k = SENS) {
    const v = this.v3;
    v.yaw -= dx * k;
    v.pitch = Math.min(Math.max(v.pitch + dy * k, PITCH[0]), PITCH[1]);
    this.looked = true;
  }

  zoom(f: number) { if (this.on) this.setSpeed(this.speed * f); }

  private clamp(s: number) { return Math.min(Math.max(s, SPEED[0]), SPEED[1]); }

  private setSpeed(s: number) {
    const c = this.clamp(s);
    if (c === this.speed) return;
    this.speed = c;
    this.v3.flySpeed = c;
    this.looked = true;
    this.sped(c);
  }

  private ground(x: number, y: number) { return this.terrain.at(Math.min(Math.max(x, 0), MAP_M), Math.min(Math.max(y, 0), MAP_M)); }

  step(now: number): boolean {
    if (!this.on) return false;
    const dt = this.t ? Math.min((now - this.t) / 1000, 0.05) : 0;
    this.t = now;
    const v = this.v3, e = v.eyeAt!, k = this.keys;
    const turn = +held('rotl', k) - +held('rotr', k), z = +held('zin', k) - +held('zout', k);
    if (turn) { v.yaw += turn * 1.6 * dt; this.looked = true; }
    if (z && dt) this.setSpeed(this.speed * Math.exp(-z * 1.4 * dt));
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const f = +held('fwd', k) - +held('back', k), r = +held('right', k) - +held('left', k), u = +held('up', k) - +held('down', k);
    const s = this.speed * (held('fast', k) ? 4 : 1), a = 1 - Math.exp(-dt / 0.12);
    const m = [-cp * sy * f + cy * r, -sp * f, -cp * cy * f - sy * r], n = Math.hypot(m[0], m[1], m[2]);
    const want = [0, 1, 2].map((i) => (n ? (m[i] / n) * s : 0) + (i === 1 ? u * s : 0));
    for (let i = 0; i < 3; i++) this.vel[i] += (want[i] - this.vel[i]) * a;
    const moving = Math.hypot(this.vel[0], this.vel[1], this.vel[2]) > this.speed * 0.002;
    if (moving) {
      e[0] = Math.min(Math.max(e[0] + this.vel[0] * dt, -0.25 * MAP_M), 1.25 * MAP_M);
      e[2] = Math.min(Math.max(e[2] + this.vel[2] * dt, -0.25 * MAP_M), 1.25 * MAP_M);
      e[1] = Math.min(Math.max(e[1] + this.vel[1] * dt, -MAP_M), this.ground(e[0], e[2]) + MAP_M * 1.5);
    } else this.vel = [0, 0, 0];
    const out = moving || this.looked;
    this.looked = false;
    return out;
  }
}
