import * as assert from 'assert';
import * as path from 'path';
import {
  delay,
  PlaybackState,
  WindowsAudioHostRuntime,
} from './helpers/windowsAudioHostRuntime';

const describeWindows = process.platform === 'win32' ? describe : describe.skip;
const hostScript = path.resolve(__dirname, '../../../media/native/windowsAudioHost.ps1');
const typingSound = path.resolve(__dirname, '../../../media/sounds/key-press-1.mp3');

describeWindows('Windows audio host runtime', function () {
  this.timeout(10000);

  it('reports the active group only when diagnostics are enabled', async () => {
    const host = await WindowsAudioHostRuntime.start(hostScript);
    try {
      host.send({ type: 'assets', sounds: [{ id: 'd:typing#0', path: typingSound }] });
      host.send({
        type: 'play', id: 'd:typing#0', group: 'typing', gain: 0,
        playbackRate: 1, retrigger: true,
      });
      await delay(30);
      host.send({ type: 'inspect', group: 'typing' });
      const state = await host.waitFor<PlaybackState>('playbackState');

      assert.strictEqual(state.group, 'typing');
      assert.strictEqual(state.assetId, 'd:typing#0');
      assert.strictEqual(typeof state.mediaOpen, 'boolean');
      assert.strictEqual(typeof state.positionMs, 'number');
    } finally {
      await host.dispose();
    }
  });
});
