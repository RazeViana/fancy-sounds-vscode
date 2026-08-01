export interface Waypoint { t: number; x: number; y: number; rotation: number; alpha: number }
export interface BakedPath { waypoints: Waypoint[]; durationSec: number; arrivalTimeSec?: number }
export interface ZapParams { startingVelocity: number; steeringForce: number }
export interface GravityParams {
  gravity: number; startForceMultiplier: number;
  startForceXMin: number; startForceXMax: number;
  startForceYMin: number; startForceYMax: number;
}

const DT = 1 / 60;
const MAX_T = 3.0;
const MAX_SPEED = 2000;
const ARRIVAL_RADIUS = 200;
const LERP_SPEED = 30;
const TICK_DIST = 25;   // arrival_radius / 8
const DONE_DIST = 10;

const rand = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

function limitLen(x: number, y: number, max: number): [number, number] {
  const len = Math.hypot(x, y);
  if (len <= max || len === 0) return [x, y];
  return [(x / len) * max, (y / len) * max];
}

// Ported from key_zap.gd move_towards_cursor(); target replaces the mouse.
// Spawn is the origin (0,0); waypoints are relative to it.
export function simulateZap(targetX: number, targetY: number, p: ZapParams, rng: () => number): BakedPath {
  let px = 0, py = 0;
  const d0 = Math.hypot(targetX, targetY);
  const sign = d0 < 1e-3 ? 1 : (targetY - 0 >= 0 ? 1 : -1);
  let vx = 100 * rand(rng, -1, 1);
  let vy = -p.startingVelocity * rand(rng, 0.7, 1.0) * sign;

  const waypoints: Waypoint[] = [];
  let arrivalTimeSec: number | undefined;
  let t = 0;
  let frame = 0;

  const record = (alpha: number) => waypoints.push({ t, x: px, y: py, rotation: 0, alpha });

  record(1);
  while (t < MAX_T) {
    t += DT;
    frame++;
    const dx = targetX - px, dy = targetY - py;
    const d = Math.hypot(dx, dy);
    const desired: [number, number] = d > 0 ? [(dx / d) * MAX_SPEED, (dy / d) * MAX_SPEED] : [0, 0];
    const [sx, sy] = limitLen(desired[0] - vx, desired[1] - vy, p.steeringForce * DT);
    if (d < ARRIVAL_RADIUS) {
      const [lvx, lvy] = limitLen(vx + sx, vy + sy, MAX_SPEED);
      if (d > 0) {
        const scale = d / ARRIVAL_RADIUS;
        vx = lvx * scale; vy = lvy * scale;
      } else {
        // Spawn equals target: ported scale = d/ARRIVAL_RADIUS would freeze velocity
        // at d=0. Hold steered velocity for one frame so launch arc is preserved.
        vx = lvx; vy = lvy;
      }
      const l = LERP_SPEED * DT * 0.5;
      px += (targetX - px) * l; py += (targetY - py) * l;
      px += vx * DT; py += vy * DT;
    } else {
      [vx, vy] = limitLen(vx + sx, vy + sy, MAX_SPEED);
      px += vx * DT; py += vy * DT;
    }
    const dNow = Math.hypot(targetX - px, targetY - py);
    const alpha = dNow <= ARRIVAL_RADIUS ? dNow / ARRIVAL_RADIUS : 1;
    if (dNow <= TICK_DIST && arrivalTimeSec === undefined) arrivalTimeSec = t;
    if (frame % 2 === 0) record(alpha);
    if (dNow <= DONE_DIST) { record(0); break; }
  }
  const last = waypoints[waypoints.length - 1];
  if (last.t < t) record(last.alpha);
  return { waypoints, durationSec: t, arrivalTimeSec };
}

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
