import * as assert from 'assert';
import { StatusController } from '../../src/statusBar';

describe('StatusController', () => {
  const item = { text: '', tooltip: '', command: '', shown: false, show() { this.shown = true; } };
  const c = new StatusController(item);
  it('on state', () => {
    c.update(true, true);
    assert.strictEqual(item.text, '$(unmute) Fancy');
    assert.strictEqual(item.command, 'fancyEditorSounds.toggleMute');
  });
  it('muted state', () => {
    c.update(false, true);
    assert.strictEqual(item.text, '$(mute) Fancy');
    assert.strictEqual(item.command, 'fancyEditorSounds.toggleMute');
  });
  it('warning state routes to showAudioHost', () => {
    c.update(true, false);
    assert.strictEqual(item.text, '$(warning) Fancy');
    assert.strictEqual(item.command, 'fancyEditorSounds.showAudioHost');
  });
});
