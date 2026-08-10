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

  it('advances held typing and held deletion from pre-opened media', async () => {
    const host = await WindowsAudioHostRuntime.start(hostScript);
    const typingSounds = [1, 2, 3, 4].map((number, index) => ({
      id: `d:typing#${index}`,
      path: path.resolve(__dirname, `../../../media/sounds/key-press-${number}.mp3`),
    }));
    const deleteSound = {
      id: 'd:deleting#0',
      path: path.resolve(__dirname, '../../../media/sounds/key-delete.mp3'),
    };
    try {
      host.send({ type: 'assets', sounds: [...typingSounds, deleteSound] });
      host.send({
        type: 'play', id: typingSounds[0].id, group: 'typing', gain: 0,
        playbackRate: 1, retrigger: true,
      });
      await delay(500);

      const inspectRepeats = async (group: string, ids: string[]): Promise<PlaybackState[]> => {
        const states: PlaybackState[] = [];
        for (let index = 0; index < 12; index += 1) {
          host.send({
            type: 'play', id: ids[index % ids.length], group, gain: 0,
            playbackRate: 1, retrigger: true,
          });
          await delay(30);
          host.send({ type: 'inspect', group });
          states.push(await host.waitFor<PlaybackState>('playbackState'));
        }
        return states;
      };

      const typingStates = await inspectRepeats('typing', typingSounds.map(({ id }) => id));
      host.send({
        type: 'play', id: deleteSound.id, group: 'deleting', gain: 0,
        playbackRate: 1, retrigger: true,
      });
      await delay(500);
      const deletingStates = await inspectRepeats('deleting', [deleteSound.id]);
      for (const states of [typingStates, deletingStates]) {
        assert.strictEqual(states.length, 12);
        assert.ok(states.every((state) => state.mediaOpen), JSON.stringify(states));
        assert.ok(states.every((state) => state.positionMs > 0), JSON.stringify(states));
      }
    } finally {
      await host.dispose();
    }
  });
});
