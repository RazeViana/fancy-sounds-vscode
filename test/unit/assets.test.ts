import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const EXPECTED = [
  'badge-dink-max.wav', 'button-hover.wav', 'button-sidebar-hover-megashort.wav',
  'button-sidebar-hover.wav', 'button-sidebar-select.wav', 'check-off.wav', 'check-on.wav',
  'date-impact.wav', 'default-hover.wav', 'deselect.wav', 'key-confirm.mp3', 'key-delete.mp3',
  'key-invalid.wav', 'key-movement.mp3', 'key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3',
  'key-press-4.mp3', 'notch-tick-deeper.wav', 'notch-tick-short.wav', 'notch-tick-very-short.wav',
  'notch-tick.wav', 'osd-change.wav', 'osd-off.wav', 'osd-on.wav', 'select-all.wav',
  'select-char.wav', 'select-difficulty.wav', 'select-word.wav', 'submit-select.wav',
];

describe('bundled sound assets', () => {
  const dir = path.join(__dirname, '..', '..', '..', 'media', 'sounds');

  it('contains exactly the 30 expected files, none empty', () => {
    const actual = fs.readdirSync(dir).sort();
    assert.deepStrictEqual(actual, [...EXPECTED].sort());
    for (const f of EXPECTED) {
      assert.ok(fs.statSync(path.join(dir, f)).size > 1000, `${f} suspiciously small`);
    }
  });
});
