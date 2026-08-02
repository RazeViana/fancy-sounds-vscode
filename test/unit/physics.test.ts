import * as assert from 'assert';
import { simulateGravity } from '../../src/anim/physics';

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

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
