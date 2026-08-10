import * as assert from 'assert';
import { constants as fsConstants } from 'fs';
import { EventEmitter } from 'events';
import { nullLogger, Logger } from '../../src/log';
import { MacAudioChild, MacAudioHost } from '../../src/audio/macAudioHost';

class FakeChild extends EventEmitter implements MacAudioChild {
  killCount = 0;

  kill(): boolean {
    this.killCount += 1;
    return true;
  }
}

interface SpawnCall {
  command: string;
  args: string[];
}

function createHost(options: {
  access?: (path: string, mode: number) => Promise<void>;
  spawn?: (command: string, args: string[]) => MacAudioChild;
  log?: Logger;
} = {}): MacAudioHost {
  return new MacAudioHost(options.log ?? nullLogger, {
    access: options.access,
    spawn: options.spawn,
  });
}

describe('MacAudioHost', () => {
  it('checks that afplay is executable when starting', async () => {
    const accesses: Array<[string, number]> = [];
    const host = createHost({
      access: async (path, mode) => { accesses.push([path, mode]); },
    });

    await host.start();

    assert.deepStrictEqual(accesses, [['/usr/bin/afplay', fsConstants.X_OK]]);
  });

  it('rejects start when afplay cannot be executed', async () => {
    const host = createHost({
      access: async () => { throw new Error('afplay missing'); },
    });

    await assert.rejects(host.start(), /afplay missing/);
  });

  it('resolves asset ids and passes clamped gain and rate as direct afplay arguments', () => {
    const calls: SpawnCall[] = [];
    const child = new FakeChild();
    const host = createHost({
      spawn: (command, args) => {
        calls.push({ command, args });
        return child;
      },
    });
    host.setAssets([{ id: 'key', base64: 'ignored', path: '/sounds/key press.wav' }]);
    host.post({ type: 'setMasterGain', gain: 0.5 });
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 0.8, playbackRate: 1.25, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'clamped', gain: 3, playbackRate: 3, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'minimum', gain: -1, playbackRate: 0.1, retrigger: true });

    assert.deepStrictEqual(calls, [
      { command: '/usr/bin/afplay', args: ['-v', '0.4', '-r', '1.25', '/sounds/key press.wav'] },
      { command: '/usr/bin/afplay', args: ['-v', '1', '-r', '2', '/sounds/key press.wav'] },
      { command: '/usr/bin/afplay', args: ['-v', '0', '-r', '0.5', '/sounds/key press.wav'] },
    ]);
  });

  it('does not spawn when muted, disposed, missing an asset, or missing a group', () => {
    const calls: SpawnCall[] = [];
    const host = createHost({ spawn: (command, args) => {
      calls.push({ command, args });
      return new FakeChild();
    } });
    host.setAssets([{ id: 'key', base64: 'ignored', path: '/sounds/key.wav' }]);
    host.post({ type: 'setMuted', muted: true });
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'setMuted', muted: false });
    host.post({ type: 'play', id: 'missing', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: ' ', gain: 1, playbackRate: 1, retrigger: true });
    host.dispose();
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });

    assert.deepStrictEqual(calls, []);
  });

  it('replaces a same-group child only when retriggering', () => {
    const first = new FakeChild();
    const replacement = new FakeChild();
    const spawned = [first, replacement];
    const host = createHost({ spawn: () => {
      const child = spawned.shift();
      if (!child) throw new Error('unexpected spawn');
      return child;
    } });
    host.setAssets([{ id: 'key', base64: 'ignored', path: '/sounds/key.wav' }]);
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: false });
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });

    assert.strictEqual(first.killCount, 1);
    assert.strictEqual(replacement.killCount, 0);
    assert.strictEqual(spawned.length, 0);
  });

  it('keeps different groups alive and ignores a replaced child late exit', () => {
    const typing = new FakeChild();
    const interfaceSound = new FakeChild();
    const replacement = new FakeChild();
    const spawned = [typing, interfaceSound, replacement];
    const host = createHost({ spawn: () => {
      const child = spawned.shift();
      if (!child) throw new Error('unexpected spawn');
      return child;
    } });
    host.setAssets([{ id: 'key', base64: 'ignored', path: '/sounds/key.wav' }]);
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'interface', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    typing.emit('exit', 0, null);
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: false });

    assert.strictEqual(typing.killCount, 1);
    assert.strictEqual(interfaceSound.killCount, 0);
    assert.strictEqual(replacement.killCount, 0);
    assert.strictEqual(spawned.length, 0);
  });

  it('logs spawn errors without clearing children in other groups', () => {
    const otherGroup = new FakeChild();
    const warnings: string[] = [];
    let calls = 0;
    const host = createHost({
      log: { info() {}, warn: (message) => warnings.push(message), error() {} },
      spawn: () => {
        calls += 1;
        if (calls === 1) return otherGroup;
        throw new Error('spawn failed');
      },
    });
    host.setAssets([{ id: 'key', base64: 'ignored', path: '/sounds/key.wav' }]);
    host.post({ type: 'play', id: 'key', group: 'interface', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'interface', gain: 1, playbackRate: 1, retrigger: false });

    assert.deepStrictEqual(warnings, ['[mac audio] spawn failed']);
    assert.strictEqual(otherGroup.killCount, 0);
    assert.strictEqual(calls, 2);
  });

  it('kills every current child exactly once when disposed', () => {
    const first = new FakeChild();
    const second = new FakeChild();
    const spawned = [first, second];
    const host = createHost({ spawn: () => {
      const child = spawned.shift();
      if (!child) throw new Error('unexpected spawn');
      return child;
    } });
    host.setAssets([{ id: 'key', base64: 'ignored', path: '/sounds/key.wav' }]);
    host.post({ type: 'play', id: 'key', group: 'typing', gain: 1, playbackRate: 1, retrigger: true });
    host.post({ type: 'play', id: 'key', group: 'interface', gain: 1, playbackRate: 1, retrigger: true });
    host.dispose();
    host.dispose();

    assert.strictEqual(first.killCount, 1);
    assert.strictEqual(second.killCount, 1);
  });
});
