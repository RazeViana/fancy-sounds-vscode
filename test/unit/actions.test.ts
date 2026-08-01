import * as assert from 'assert';
import { ALL_ACTIONS, SOUND_TABLE, BUILTIN_SOUND_FILES, NO_RETRIGGER } from '../../src/actions';

describe('SOUND_TABLE (ported defaults)', () => {
  it('has all 23 actions', () => {
    assert.strictEqual(ALL_ACTIONS.length, 23);
  });
  it('every action has files that exist in BUILTIN_SOUND_FILES', () => {
    for (const a of ALL_ACTIONS) {
      const def = SOUND_TABLE[a];
      assert.ok(def.files.length >= 1, a);
      for (const f of def.files) assert.ok(BUILTIN_SOUND_FILES.includes(f), `${a}: ${f}`);
    }
  });
  it('spot-checks ported values', () => {
    assert.deepStrictEqual(SOUND_TABLE.typing.files,
      ['key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3', 'key-press-4.mp3']);
    assert.strictEqual(SOUND_TABLE.typing.volumeMultiplier, 0.7);
    assert.strictEqual(SOUND_TABLE.save.volumeMultiplier, 0.18);
    assert.deepStrictEqual(SOUND_TABLE.save.files, ['date-impact.wav']);
    assert.strictEqual(SOUND_TABLE.selectingAll.files[0], 'select-word.wav');
    assert.strictEqual(SOUND_TABLE.selectingWord.files[0], 'select-all.wav');
    assert.strictEqual(SOUND_TABLE.zapReached.volumeMultiplier, 0.3);
    assert.strictEqual(SOUND_TABLE.uiScrollTick.category, 'interface');
    assert.strictEqual(SOUND_TABLE.uiScrollTick.toggleKey, 'scrollTick');
    assert.strictEqual(SOUND_TABLE.deleting.volumeMultiplier, 0.85);
    assert.strictEqual(SOUND_TABLE.uiBreakpointOn.toggleKey, 'breakpointToggle');
    assert.strictEqual(SOUND_TABLE.uiBreakpointOff.toggleKey, 'breakpointToggle');
    assert.strictEqual(BUILTIN_SOUND_FILES.length, 30);
  });
  it('no-retrigger set', () => {
    assert.deepStrictEqual([...NO_RETRIGGER].sort(), ['selecting', 'uiScrollTick', 'zapReached']);
  });
});
