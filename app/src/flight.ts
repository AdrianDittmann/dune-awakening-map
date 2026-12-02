import type { View3D } from './view3d';
import { MAP_M, type Terrain } from './coords';

const LOCK = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'KeyF', 'KeyR', 'KeyT', 'KeyN', 'KeyQ', 'KeyE', 'Space'];
const SENS = (2 * Math.PI) / 8000;
const PITCH = [-1.5, Math.PI / 2];

interface KeyboardLock { lock?: (codes?: string[]) => Promise<void>; unlock?: () => void }
type Lockable = HTMLCanvasElement & { requestPointerLock(o?: { unadjustedMovement?: boolean }): Promise<void> | void };

export class Flight {
  on = false;
  locked = false;
  private keys = new Set<string>();
  private vel = [0, 0, 0];
  private t = 0;
  private full = false;
  private looked = false;
  private guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };

  constructor(private v3: View3D, private terrain: Terrain, private canvas: HTMLCanvasElement, private changed: (on: boolean) => void) {}

  private kb() { return (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard; }

  enter() {
    if (this.on) return;
    const v = this.v3;
    v.stop();
    v.h0 = v.h;
    v.eyeAt = v.flightEye();
    v.pitch = Math.min(Math.max(v.pitch, PITCH[0]), PITCH[1]);
    this.on = true;
    this.vel = [0, 0, 0];
    this.t = 0;
    this.keys.clear();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const kb = this.kb(), mac = /Mac|iPhone|iPad/.test(navigator.platform);
    if (kb?.lock && !mac && document.fullscreenEnabled && !document.fullscreenElement) {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => {
        if (!this.on) { document.exitFullscreen().catch(() => {}); return; }
        this.full = true;
        return kb.lock!(LOCK);
      }).catch(() => {});
    }
    window.addEventListener('beforeunload', this.guard);
    const c = this.canvas as Lockable;
    const plain = () => { try { const q = c.requestPointerLock(); if (q) q.catch(() => {}); } catch { /* no pointer lock */ } };
    try {
      const p = c.requestPointerLock({ unadjustedMovement: true });
      if (p) p.catch(plain);
    } catch { plain(); }
    this.changed(true);
  }

  exit() {
    if (!this.on) return;
    this.on = false;
    this.keys.clear();
    this.v3.land();
    if (!this.full) this.v3.h0 = 0;
    window.removeEventListener('beforeunload', this.guard);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.kb()?.unlock?.();
    if (this.full && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.full = false;
    this.changed(false);
  }

  lockChanged(locked: boolean) {
    const was = this.locked;
    this.locked = locked;
    if (was && !locked) this.exit();
  }

  fullChanged(full: boolean) { if (!full && this.full) { this.full = false; this.exit(); } }

  key(e: KeyboardEvent, down: boolean): boolean {
    if (!this.on) return false;
    if (e.code === 'Escape') { if (down) this.exit(); return true; }
    if (down) this.keys.add(e.code); else this.keys.delete(e.code);
    if (!e.metaKey && !e.altKey) e.preventDefault();
    return true;
  }

  look(dx: number, dy: number, k = SENS) {
    const v = this.v3;
    v.yaw -= dx * k;
    v.pitch = Math.min(Math.max(v.pitch + dy * k, PITCH[0]), PITCH[1]);
    this.looked = true;
  }

  private ground(x: number, y: number) { return this.terrain.at(Math.min(Math.max(x, 0), MAP_M), Math.min(Math.max(y, 0), MAP_M)); }

  step(now: number): boolean {
    if (!this.on) return false;
    const dt = this.t ? Math.min((now - this.t) / 1000, 0.05) : 0;
    this.t = now;
    const v = this.v3, e = v.eyeAt!, k = this.keys, has = (...c: string[]) => c.some((x) => k.has(x));
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const f = +has('KeyW', 'ArrowUp') - +has('KeyS', 'ArrowDown'), r = +has('KeyD', 'ArrowRight') - +has('KeyA', 'ArrowLeft');
    const u = +has('Space') - +has('ControlLeft', 'ControlRight', 'KeyC');
    const dir = [-cp * sy * f + cy * r, -sp * f + u, -cp * cy * f - sy * r], n = Math.hypot(dir[0], dir[1], dir[2]);
    const g = this.ground(e[0], e[2]), agl = Math.max(e[1] - g, 0);
    const speed = Math.min(agl * 0.9 + 12, 2500) * (has('ShiftLeft', 'ShiftRight') ? 4 : 1), a = 1 - Math.exp(-dt / 0.12);
    for (let i = 0; i < 3; i++) this.vel[i] += ((n ? (dir[i] / n) * speed : 0) - this.vel[i]) * a;
    const moving = Math.hypot(this.vel[0], this.vel[1], this.vel[2]) > 0.05;
    if (moving) {
      e[0] = Math.min(Math.max(e[0] + this.vel[0] * dt, -0.25 * MAP_M), 1.25 * MAP_M);
      e[2] = Math.min(Math.max(e[2] + this.vel[2] * dt, -0.25 * MAP_M), 1.25 * MAP_M);
      e[1] = Math.min(Math.max(e[1] + this.vel[1] * dt, this.ground(e[0], e[2]) + 1.5), g + MAP_M * 1.5);
    } else this.vel = [0, 0, 0];
    const out = moving || this.looked;
    this.looked = false;
    return out;
  }
}
