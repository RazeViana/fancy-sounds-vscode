import * as assert from 'assert';
import { computeMetrics } from '../../src/anim/metrics';

describe('computeMetrics', () => {
  const get = (overrides: Record<string, unknown>) =>
    (<T,>(_section: string, key: string, def: T): T =>
      (Object.prototype.hasOwnProperty.call(overrides, key) ? (overrides[key] as T) : def));

  it('defaults: fontSize 14, lineHeight 21, charWidth 8.4, fontScale 1', () => {
    const m = computeMetrics(get({}), 4);
    assert.strictEqual(m.fontSize, 14);
    assert.strictEqual(m.lineHeight, 21);
    assert.ok(Math.abs(m.charWidth - 8.4) < 1e-9);
    assert.strictEqual(m.fontScale, 1);
    assert.strictEqual(m.tabSize, 4);
  });
  it('lineHeight 0 => 1.5x; small values are multipliers; big values are px', () => {
    assert.strictEqual(computeMetrics(get({ fontSize: 20, lineHeight: 0 }), 4).lineHeight, 30);
    assert.strictEqual(computeMetrics(get({ fontSize: 20, lineHeight: 2 }), 4).lineHeight, 40);
    assert.strictEqual(computeMetrics(get({ fontSize: 20, lineHeight: 25 }), 4).lineHeight, 25);
  });
});
