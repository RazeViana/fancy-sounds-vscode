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
  const a = new DeleteAnimator({
    renderer: { showBurst: (editorId, anchor) => bursts.push({ editorId, anchor }) },
    rng: () => 0.5,
  });
  a.updateSettings(settings(over));
  return { a, bursts };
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
  it('flying delete only (standard off) spawns one burst at deletion start', () => {
    const { a, bursts } = makeAnimator({ 'animation.standardDelete': false });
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
  it('both standard + flying on spawn two bursts (default settings)', () => {
    const { a, bursts } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'x', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 2);
  });
  it('animation.enabled=false suppresses everything', () => {
    const { a, bursts } = makeAnimator({ 'animation.enabled': false });
    a.onDeletion('e1', [{ removedText: 'x', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 0);
  });
  it('flyingDelete=false with standard off produces no bursts', () => {
    const { a, bursts } = makeAnimator({ 'animation.flyingDelete': false, 'animation.standardDelete': false });
    a.onDeletion('e1', [{ removedText: 'abc', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 0);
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
});
