import * as assert from 'assert';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { nullLogger } from '../../src/log';
import {
  AudioHostChild,
  WindowsAudioHost,
} from '../../src/audio/windowsAudioHost';

class RecordingStdin extends EventEmitter {
  readonly writes: string[] = [];
  ended = false;

  write(value: string): boolean { this.writes.push(value); return true; }
  end(): void { this.ended = true; }
}

class FakeChild extends EventEmitter implements AudioHostChild {
  readonly stdin = new RecordingStdin();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;

  kill(): boolean { this.killed = true; return true; }
}

describe('WindowsAudioHost', () => {
  it('waits for ready and serializes assets, settings, and playback as JSON lines', async () => {
    const child = new FakeChild();
    let spawnArgs: string[] = [];
    const host = new WindowsAudioHost('C:\\extension\\windowsAudioHost.ps1', nullLogger, () => {}, {
      spawn: (_command, args) => { spawnArgs = args; return child; },
      startupTimeoutMs: 1000,
    });

    const started = host.start();
    let resolved = false;
    void started.then(() => { resolved = true; });
    await Promise.resolve();
    assert.strictEqual(resolved, false);
    child.stdout.write('{"type":"ready"}\n');
    await started;

    host.setAssets([{ id: 'd:typing#0', base64: 'ignored', path: 'C:\\sounds\\key.mp3' }]);
    host.upsertAssets([{ id: 'p:preview', base64: 'ignored', path: 'C:\\sounds\\preview.wav' }]);
    host.post({ type: 'setMasterGain', gain: 0.5 });
    host.post({ type: 'setMuted', muted: false });
    host.post({ type: 'play', id: 'd:typing#0', group: 'typing', gain: 0.7, playbackRate: 1.1, retrigger: true });

    assert.deepStrictEqual(child.stdin.writes.map((line) => JSON.parse(line)), [
      { type: 'assets', sounds: [{ id: 'd:typing#0', path: 'C:\\sounds\\key.mp3' }] },
      { type: 'upsertAssets', sounds: [{ id: 'p:preview', path: 'C:\\sounds\\preview.wav' }] },
      { type: 'setMasterGain', gain: 0.5 },
      { type: 'setMuted', muted: false },
      { type: 'play', id: 'd:typing#0', group: 'typing', gain: 0.7, playbackRate: 1.1, retrigger: true },
    ]);
    assert.strictEqual(spawnArgs.includes('-Diagnostics'), false);
  });

  it('rejects startup errors and reports a post-ready exit once', async () => {
    const startupChild = new FakeChild();
    const startupHost = new WindowsAudioHost('host.ps1', nullLogger, () => {}, {
      spawn: () => startupChild,
      startupTimeoutMs: 1000,
    });
    const starting = startupHost.start();
    startupChild.emit('error', new Error('spawn failed'));
    await assert.rejects(starting, /spawn failed/);

    const runningChild = new FakeChild();
    const fatals: string[] = [];
    const runningHost = new WindowsAudioHost('host.ps1', nullLogger, (error) => fatals.push(error.message), {
      spawn: () => runningChild,
      startupTimeoutMs: 1000,
    });
    const ready = runningHost.start();
    runningChild.stdout.write('{"type":"ready"}\n');
    await ready;
    runningChild.emit('exit', 1, null);
    runningChild.emit('error', new Error('duplicate failure'));
    assert.deepStrictEqual(fatals, ['Windows audio host exited with code 1']);
  });

  it('stops and releases the child idempotently', async () => {
    const child = new FakeChild();
    const host = new WindowsAudioHost('host.ps1', nullLogger, () => {}, {
      spawn: () => child,
      startupTimeoutMs: 1000,
    });
    const ready = host.start();
    child.stdout.write('{"type":"ready"}\n');
    await ready;

    host.dispose();
    host.dispose();

    assert.deepStrictEqual(child.stdin.writes.map((line) => JSON.parse(line)), [{ type: 'stop' }]);
    assert.strictEqual(child.stdin.ended, true);
    assert.strictEqual(child.killed, true);
  });
});
