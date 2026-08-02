export interface Waypoint { t: number; x: number; y: number; rotation: number; alpha: number }
export interface BakedPath { waypoints: Waypoint[]; durationSec: number }
export interface GravityParams {
  gravity: number; startForceMultiplier: number;
  startForceXMin: number; startForceXMax: number;
  startForceYMin: number; startForceYMax: number;
}

const DT = 1 / 60;
const MAX_T = 3.0;

const rand = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

// Ported from key_zap.gd apply_gravity(). dt*60 == 1 at 60Hz, so the
// per-frame forms are: vy += gravity; vx *= 0.98; vy *= 0.99.
export function simulateGravity(p: GravityParams, rng: () => number): BakedPath {
  let vx = rand(rng, p.startForceXMin, p.startForceXMax) * p.startForceMultiplier;
  let vy = rand(rng, p.startForceYMin, p.startForceYMax) * p.startForceMultiplier;
  const rotSpeed = rand(rng, -5, 5);
  let px = 0, py = 0, rot = 0, t = 0, frame = 0;
  const waypoints: Waypoint[] = [{ t: 0, x: 0, y: 0, rotation: 0, alpha: 1 }];

  while (t < MAX_T - 1e-9) {
    t += DT;
    frame++;
    vy += p.gravity;         // gravity * dt * 60
    vx *= 0.98;
    vy *= 0.99;
    rot += rotSpeed * DT;
    px += vx * DT; py += vy * DT;
    const alpha = t <= MAX_T * 0.5 ? 1 : Math.max(0, 1 - (t - MAX_T * 0.5) / (MAX_T * 0.5));
    if (frame % 2 === 0 || t >= MAX_T - 1e-9) {
      waypoints.push({ t, x: px, y: py, rotation: rot, alpha });
    }
  }
  return { waypoints, durationSec: MAX_T };
}
