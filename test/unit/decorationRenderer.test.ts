import * as assert from 'assert';
import { DecorationRenderer, MAX_CONCURRENT_BURSTS } from '../../src/anim/decorationRenderer';
import { BuiltSvg } from '../../src/anim/svgFactory';
import { EditorMetrics } from '../../src/anim/metrics';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'x', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };
const svg: BuiltSvg = { dataUri: 'data:image/svg+xml;base64,AA==', width: 100, height: 50, offsetX: -10, offsetY: -20, durationMs: 500 };

function makeRenderer() {
  const created: string[] = [];
  const disposedIdx: number[] = [];
  const applied: Array<{ key: unknown; editorId: string }> = [];
  const timers: Array<{ cb: () => void; ms: number }> = [];
  const r = new DecorationRenderer({
    createDecoration: (css) => {
      const idx = created.push(css) - 1;
      return { key: idx, dispose: () => disposedIdx.push(idx) };
    },
    applyDecoration: (key, editorId) => applied.push({ key, editorId }),
    setTimeoutFn: (cb, ms) => timers.push({ cb, ms }),
    clearTimeoutFn: () => {},
  });
  return { r, created, disposedIdx, applied, timers };
}

describe('DecorationRenderer', () => {
  it('buildCss injects position/size/background at the anchored column', () => {
    const { r } = makeRenderer();
    const css = r.buildCss({ line: 3, character: 10 }, svg, metrics);
    assert.ok(css.startsWith('none; position: absolute;'));
    assert.ok(css.includes('top: -20px'));
    assert.ok(css.includes(`left: ${10 * 8.4 + -10}px`));
    assert.ok(css.includes('width: 100px'));
    assert.ok(css.includes("url('data:image/svg+xml;base64,AA==')"));
  });
  it('showBurst creates+applies and schedules disposal at durationMs+200', () => {
    const { r, created, applied, timers } = makeRenderer();
    r.showBurst('e1', { line: 0, character: 0 }, svg, metrics);
    assert.strictEqual(created.length, 1);
    assert.strictEqual(applied.length, 1);
    assert.strictEqual(timers[0].ms, 700);
    assert.strictEqual(r.liveCount, 1);
    timers[0].cb();
    assert.strictEqual(r.liveCount, 0);
  });
  it('evicts oldest when exceeding MAX_CONCURRENT_BURSTS', () => {
    const { r, disposedIdx } = makeRenderer();
    for (let i = 0; i < MAX_CONCURRENT_BURSTS + 2; i++) {
      r.showBurst('e1', { line: 0, character: 0 }, svg, metrics);
    }
    assert.strictEqual(r.liveCount, MAX_CONCURRENT_BURSTS);
    assert.deepStrictEqual(disposedIdx, [0, 1]);
  });
  it('persistent handles swap and dispose', () => {
    const { r, created, disposedIdx } = makeRenderer();
    const h = r.showPersistent('e1', { line: 1, character: 2 }, { ...svg, durationMs: 0 }, metrics);
    assert.strictEqual(created.length, 1);
    h.swap({ ...svg, durationMs: 450 });
    assert.strictEqual(created.length, 2);
    assert.deepStrictEqual(disposedIdx, [0]);
    h.dispose();
    assert.deepStrictEqual(disposedIdx, [0, 1]);
    assert.ok(h.disposed);
  });
  it('disposeAll clears everything', () => {
    const { r, disposedIdx } = makeRenderer();
    r.showBurst('e1', { line: 0, character: 0 }, svg, metrics);
    r.showPersistent('e1', { line: 0, character: 0 }, { ...svg, durationMs: 0 }, metrics);
    r.disposeAll();
    assert.strictEqual(r.liveCount, 0);
    assert.strictEqual(disposedIdx.length, 2);
  });
});
