import * as assert from 'assert';
import { simulateZap, simulateGravity } from '../../src/anim/physics';

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('simulateZap (ported key_zap.gd)', () => {
  const params = { startingVelocity: 1000, steeringForce: 5000 };
  it('is deterministic for a given rng', () => {
    const a = simulateZap(300, 100, params, seeded(42));
    const b = simulateZap(300, 100, params, seeded(42));
    assert.deepStrictEqual(a, b);
  });
  it('reaches the target within 3s: has arrivalTime and final waypoint near target', () => {
    const p = simulateZap(300, 100, params, seeded(1));
    assert.ok(p.durationSec <= 3.0);
    assert.ok(p.arrivalTimeSec !== undefined && p.arrivalTimeSec! <= p.durationSec);
    const last = p.waypoints[p.waypoints.length - 1];
    const d = Math.hypot(last.x - 300, last.y - 100);
    assert.ok(d <= 15, `final distance ${d}`);
  });
  it('fades inside the 200px arrival radius', () => {
    const p = simulateZap(300, 0, params, seeded(2));
    const inside = p.waypoints.filter((w) => Math.hypot(w.x - 300, w.y - 0) < 190);
    assert.ok(inside.length > 0);
    for (const w of inside) assert.ok(w.alpha <= 1 && w.alpha >= 0);
    assert.ok(inside[inside.length - 1].alpha < 0.2);
  });
  it('launches vertically first (|vy| dominates) and upward when target is at spawn', () => {
    const p = simulateZap(0, 0, params, seeded(3));
    const first = p.waypoints[1] ?? p.waypoints[0];
    assert.ok(first.y < 0, 'should move up initially when spawn==target');
  });
});

describe('simulateGravity (ported apply_gravity)', () => {
  const params = { gravity: 10, startForceMultiplier: 1, startForceXMin: -600, startForceXMax: 100, startForceYMin: -500, startForceYMax: -200 };
  it('deterministic; lasts exactly 3s; fades after 1.5s', () => {
    const a = simulateGravity(params, seeded(7));
    const b = simulateGravity(params, seeded(7));
    assert.deepStrictEqual(a, b);
    assert.ok(Math.abs(a.durationSec - 3) < 1e-9);
    const early = a.waypoints.filter((w) => w.t < 1.4);
    for (const w of early) assert.ok(Math.abs(w.alpha - 1) < 1e-9);
    const last = a.waypoints[a.waypoints.length - 1];
    assert.ok(last.alpha < 0.05);
  });
  it('initial velocity is upward (negative y) with default params and eventually falls', () => {
    const p = simulateGravity(params, seeded(9));
    const early = p.waypoints[1] ?? p.waypoints[0];
    assert.ok(early.y < 0, 'launches upward');
    const last = p.waypoints[p.waypoints.length - 1];
    const peak = Math.min(...p.waypoints.map((w) => w.y));
    assert.ok(last.y > peak, 'falls after peak');
  });
  it('rotates with constant angular velocity', () => {
    const p = simulateGravity(params, seeded(11));
    const w1 = p.waypoints[10], w2 = p.waypoints[20];
    const dr1 = (w2.rotation - w1.rotation) / (w2.t - w1.t);
    const w3 = p.waypoints[40], w4 = p.waypoints[50];
    const dr2 = (w4.rotation - w3.rotation) / (w4.t - w3.t);
    assert.ok(Math.abs(dr1 - dr2) < 1e-6);
    assert.ok(Math.abs(dr1) <= 5.0);
  });
});
