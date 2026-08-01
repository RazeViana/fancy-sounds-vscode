import * as assert from 'assert';
import { DeleteAnimator } from '../../src/anim/deleteAnimator';
import { readSettingsFrom, FancySettings } from '../../src/settings';
import { EditorMetrics } from '../../src/anim/metrics';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'C', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };
const settings = (over: Record<string, unknown> = {}): FancySettings =>
  readSettingsFrom(<T,>(k: string, d: T): T =>
    (Object.prototype.hasOwnProperty.call(over, k) ? (over[k] as T) : d));

function makeAnimator(over: Record<string, unknown> = {}) {
  const bursts: Array<{ editorId: string; anchor: { line: number; character: number } }> = [];
  const zaps: number[] = [];
  const timers: Array<{ cb: () => void; ms: number }> = [];
  const a = new DeleteAnimator({
    renderer: { showBurst: (editorId, anchor) => bursts.push({ editorId, anchor }) },
    playZapReached: (rate) => zaps.push(rate),
    rng: () => 0.5,
    setTimeoutFn: (cb, ms) => { timers.push({ cb, ms }); return timers.length - 1; },
    clearTimeoutFn: () => {},
  });
  a.updateSettings(settings(over));
  return { a, bursts, zaps, timers };
}

describe('DeleteAnimator.buildSprites (ported calculate_char_positions)', () => {
  const { a } = makeAnimator();
  it('lays out visible chars, skips whitespace but advances x', () => {
    const s = a.buildSprites('a b', 5, metrics, 25);
    assert.deepStrictEqual(s.map((x) => x.char), ['a', 'b']);
    assert.strictEqual(s[0].x, 0);
    assert.ok(Math.abs(s[1].x - 2 * 8.4) < 1e-9);
  });
  it('tabs advance by tabSize * charWidth', () => {
    const s = a.buildSprites('\tz', 0, metrics, 25);
    assert.ok(Math.abs(s[0].x - 4 * 8.4) < 1e-9);
  });
  it('multi-line: later lines restart at column 0 (x = -anchorChar*charWidth) and step lineHeight down', () => {
    const s = a.buildSprites('ab\ncd', 3, metrics, 25);
    const c = s.find((x) => x.char === 'c')!;
    assert.ok(Math.abs(c.x - -3 * 8.4) < 1e-9);
    assert.strictEqual(c.y, 21);
  });
  it('caps at max with reservoir replacement (deterministic rng 0.5)', () => {
    const s = a.buildSprites('abcdefghij', 0, metrics, 5);
    assert.strictEqual(s.length, 5);
  });
  it('max 0 disables sprites entirely', () => {
    assert.deepStrictEqual(a.buildSprites('abc', 0, metrics, 0), []);
  });
});

describe('DeleteAnimator bursts', () => {
  it('flying delete (default settings) spawns one burst at deletion start', () => {
    const { a, bursts } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'abc', startLine: 2, startCharacter: 4, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 1);
    assert.deepStrictEqual(bursts[0].anchor, { line: 2, character: 4 });
  });
  it('standard-only settings spawn standard for same-line, nothing for multi-line', () => {
    const { a, bursts } = makeAnimator({ 'animation.standardDelete': true, 'animation.flyingDelete': false });
    a.onDeletion('e1', [{ removedText: 'ab', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 1);
    a.onDeletion('e1', [{ removedText: 'a\nb', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 1); // unchanged
  });
  it('both styles on spawn two bursts (Godot parity)', () => {
    const { a, bursts } = makeAnimator({ 'animation.standardDelete': true });
    a.onDeletion('e1', [{ removedText: 'x', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 2);
  });
  it('animation.enabled=false suppresses everything', () => {
    const { a, bursts } = makeAnimator({ 'animation.enabled': false });
    a.onDeletion('e1', [{ removedText: 'x', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 0);
  });
  it('zap schedules arrival sounds with rising accumulator pitch; noteAction resets', () => {
    const { a, zaps, timers } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'ab', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.ok(timers.length >= 2, `expected arrival timers, got ${timers.length}`);
    timers.forEach((t) => t.cb());
    assert.strictEqual(zaps.length, 2);
    // rng 0.5 -> base 0.875+0.15*0.5 = 0.95; n=0 then n=1
    assert.ok(Math.abs(zaps[0] - 0.95 * Math.min(2, 1 + 0 / 200)) < 1e-9);
    assert.ok(Math.abs(zaps[1] - 0.95 * Math.min(2, 1 + 1 / 200)) < 1e-9);
    a.noteAction('typing');           // resets accumulator
    a.onDeletion('e1', [{ removedText: 'c', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    timers.slice(2).forEach((t) => t.cb());
    assert.ok(Math.abs(zaps[2] - 0.95 * (1 + 0 / 200)) < 1e-9);
  });
  it('noteAction keeps accumulator for selecting/deselecting/deleting/none', () => {
    const { a, zaps, timers } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'a', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    a.noteAction('deleting'); a.noteAction('selecting'); a.noteAction('none');
    a.onDeletion('e1', [{ removedText: 'b', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    timers.forEach((t) => t.cb());
    assert.ok(zaps[1] > zaps[0]); // accumulator kept growing
  });
  it('onIndent spawns flying burst of line texts at column 0; disabled by showDeletedOnTabbing=false', () => {
    const { a, bursts } = makeAnimator();
    a.onIndent('e1', ['line one', 'line two'], 3, metrics, '#fff');
    assert.strictEqual(bursts.length, 1);
    assert.deepStrictEqual(bursts[0].anchor, { line: 3, character: 0 });
    const off = makeAnimator({ 'animation.showDeletedOnTabbing': false });
    off.a.onIndent('e1', ['x'], 0, metrics, '#fff');
    assert.strictEqual(off.bursts.length, 0);
  });
  it('gravity style suppresses arrival sounds', () => {
    const { a, timers } = makeAnimator({ 'animation.flyingStyle': 'gravity' });
    a.onDeletion('e1', [{ removedText: 'ab', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(timers.length, 0);
  });
});
