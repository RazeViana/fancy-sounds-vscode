import * as assert from 'assert';
import { classifySelectionChange, INITIAL_SEL_STATE, SelPrevState } from '../../src/events/selectionClassifier';

const snap = (o: Partial<{ length: number; isEmpty: boolean; activeLine: number; activeCharacter: number; text: string }>) =>
  ({ length: 0, isEmpty: true, activeLine: 0, activeCharacter: 0, text: '', ...o });
const rng0 = () => 0;   // rand(a,b) -> a
const rng1 = () => 0.999999;

describe('classifySelectionChange (spec §4.2)', () => {
  it('full-document selection => selectingAll', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({ length: 50, isEmpty: false, text: 'x'.repeat(50) }), 3, 1000, 50, rng0);
    assert.strictEqual(r.action, 'selectingAll');
  });
  it('mouse empty->word => selectingWord', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({ length: 5, isEmpty: false, text: 'hello' }), 2, 1000, 100, rng0);
    assert.strictEqual(r.action, 'selectingWord');
  });
  it('mouse empty->non-word (drag over space) => selecting', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({ length: 3, isEmpty: false, text: 'a b' }), 2, 1000, 100, rng0);
    assert.strictEqual(r.action, 'selecting');
  });
  it('keyboard +1 char => selecting with ported pitch formula', () => {
    const prev: SelPrevState = { length: 100, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    // nowMs=1000 -> dt=1s, velocity=1 char/s; lengthFactor=min(101/500,.25)=0.202; velFactor=min(1/500,.25)=0.002
    const r = classifySelectionChange(prev, snap({ length: 101, isEmpty: false, text: 'x'.repeat(101) }), 1, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selecting');
    const expected = (0.8 + 101 / 500 + 1 / 500) * 0.975; // rng0 -> low end of rand(0.975,1.025)
    assert.ok(Math.abs((r.playbackRate ?? 0) - expected) < 1e-9, String(r.playbackRate));
    assert.strictEqual(r.next.lastSelectionTimeMs, 1000);
    assert.strictEqual(r.next.length, 101);
  });
  it('selecting respects the 25ms cooldown: updates state but returns none', () => {
    const prev: SelPrevState = { length: 10, lastSelectionTimeMs: 990, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 11, isEmpty: false, text: 'x'.repeat(11) }), 1, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'none');
    assert.strictEqual(r.next.length, 11);
    assert.strictEqual(r.next.lastSelectionTimeMs, 990); // unchanged: no sound played
  });
  it('keyboard jump >1 => selectingAll', () => {
    const prev: SelPrevState = { length: 5, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 25, isEmpty: false, text: 'x'.repeat(25) }), 1, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selectingAll');
  });
  it('mouse drag jump >1 => selecting (velocity-pitched), not selectingAll', () => {
    const prev: SelPrevState = { length: 5, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 25, isEmpty: false, text: 'x y '.repeat(7) }), 2, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selecting');
  });
  it('selection -> empty => deselecting, resets length', () => {
    const prev: SelPrevState = { length: 8, lastSelectionTimeMs: 777, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({}), 1, 1000, 100, rng0);
    assert.strictEqual(r.action, 'deselecting');
    assert.strictEqual(r.next.length, 0);
    assert.strictEqual(r.next.lastSelectionTimeMs, 777);
  });
  it('kind undefined is treated keyboard-like (jump >1 => selectingAll)', () => {
    const prev: SelPrevState = { length: 0, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 10, isEmpty: false, text: 'x'.repeat(10) }), undefined, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selectingAll');
  });
  it('bare caret move => caretMoving with pitch in [0.9, 1.0]', () => {
    const prev: SelPrevState = { length: 0, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const lo = classifySelectionChange(prev, snap({ activeLine: 1 }), 1, 1000, 100, rng0);
    assert.strictEqual(lo.action, 'caretMoving');
    assert.ok(Math.abs((lo.playbackRate ?? 0) - 0.9) < 1e-9);
    const hi = classifySelectionChange(prev, snap({ activeCharacter: 4 }), 1, 1000, 100, rng1);
    assert.ok((hi.playbackRate ?? 0) <= 1.0 && (hi.playbackRate ?? 0) > 0.99);
  });
  it('no movement, no selection => none', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({}), 1, 1000, 100, rng0);
    assert.strictEqual(r.action, 'none');
  });
});
