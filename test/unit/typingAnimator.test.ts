import * as assert from 'assert';
import { TypingAnimator, MAX_BALLOONS } from '../../src/anim/typingAnimator';
import { readSettingsFrom, FancySettings } from '../../src/settings';
import { EditorMetrics } from '../../src/anim/metrics';
import { DecorationHandle } from '../../src/anim/decorationRenderer';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'C', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };
const settings = (over: Record<string, unknown> = {}): FancySettings =>
  readSettingsFrom(<T,>(k: string, d: T): T =>
    (Object.prototype.hasOwnProperty.call(over, k) ? (over[k] as T) : d));

function makeAnimator(over: Record<string, unknown> = {}) {
  const shown: Array<{ phase: string; char: string; anchor: { line: number; character: number }; swaps: string[]; disposed: boolean }> = [];
  const timers: Array<{ cb: () => void; ms: number }> = [];
  const cleared: unknown[] = [];
  const a = new TypingAnimator({
    showPersistent: (_e, anchor, phase, char) => {
      const rec = { phase, char, anchor, swaps: [] as string[], disposed: false };
      shown.push(rec);
      const h: DecorationHandle = {
        get disposed() { return rec.disposed; },
        swap: () => rec.swaps.push('drop'),
        dispose: () => { rec.disposed = true; },
      };
      return h;
    },
    setTimeoutFn: (cb, ms) => { timers.push({ cb, ms }); return timers.length - 1; },
    clearTimeoutFn: (h) => { cleared.push(h); },
  });
  a.updateSettings(settings(over));
  return { a, shown, timers, cleared };
}

describe('TypingAnimator', () => {
  it('spawns a float balloon for visible chars at the typed cell', () => {
    const { a, shown } = makeAnimator();
    a.onTyped('e1', 'x', 3, 7, metrics, '#fff');
    assert.strictEqual(shown.length, 1);
    assert.strictEqual(shown[0].phase, 'float');
    assert.deepStrictEqual(shown[0].anchor, { line: 3, character: 7 });
    assert.strictEqual(a.liveCount, 1);
  });
  it('ignores whitespace and disabled settings', () => {
    const { a, shown } = makeAnimator();
    for (const c of [' ', '\t', '\n', '\r']) a.onTyped('e1', c, 0, 0, metrics, '#fff');
    assert.strictEqual(shown.length, 0);
    const off = makeAnimator({ 'animation.typingBalloon': false });
    off.a.onTyped('e1', 'x', 0, 0, metrics, '#fff');
    assert.strictEqual(off.shown.length, 0);
  });
  it('completeWord replaces floats with drop-phase balloons and disposes at 650ms', () => {
    const { a, shown, timers } = makeAnimator();
    a.onTyped('e1', 'a', 0, 0, metrics, '#fff');
    a.onTyped('e1', 'b', 0, 1, metrics, '#fff');
    a.completeWord();
    assert.strictEqual(shown.length, 4);
    assert.deepStrictEqual(shown.map((s) => s.phase), ['float', 'float', 'drop', 'drop']);
    assert.ok(shown[0].disposed && shown[1].disposed, 'float handles disposed at drop start');
    assert.deepStrictEqual(timers.map((t) => t.ms), [650, 650]);
    assert.strictEqual(a.liveCount, 0);
    timers.forEach((t) => t.cb());
    assert.ok(shown[2].disposed && shown[3].disposed);
  });
  it('completeWord with no balloons is a no-op; balloons spawned after complete are fresh', () => {
    const { a, shown } = makeAnimator();
    a.completeWord();
    a.onTyped('e1', 'z', 0, 0, metrics, '#fff');
    assert.strictEqual(shown[0].phase, 'float');
  });
  it('evicts oldest above MAX_BALLOONS', () => {
    const { a, shown } = makeAnimator();
    for (let i = 0; i < MAX_BALLOONS + 3; i++) a.onTyped('e1', 'x', 0, i, metrics, '#fff');
    assert.strictEqual(a.liveCount, MAX_BALLOONS);
    assert.strictEqual(shown.filter((s) => s.disposed).length, 3);
    assert.deepStrictEqual(shown.filter((s) => s.disposed).map((s) => s.anchor.character), [0, 1, 2]);
  });
  it('dispose clears everything', () => {
    const { a, shown } = makeAnimator();
    a.onTyped('e1', 'x', 0, 0, metrics, '#fff');
    a.dispose();
    assert.strictEqual(a.liveCount, 0);
    assert.ok(shown[0].disposed);
  });
  it('dispose cancels in-flight drop timers and disposes drop handles', () => {
    const { a, shown, cleared } = makeAnimator();
    a.onTyped('e1', 'x', 0, 0, metrics, '#fff');
    a.completeWord();
    a.dispose();
    assert.strictEqual(cleared.length, 1);
    assert.ok(shown[1].disposed);
  });
});
