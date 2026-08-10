import * as assert from 'assert';
import { AudioEngine } from '../../src/audio/audioEngine';
import { HostToWebviewMessage } from '../../src/audio/messages';
import { readSettingsFrom } from '../../src/settings';
import { dbToLinear, multiplierDb, interfaceAdjustmentDb, baseVolumeDb } from '../../src/volume';

function makeEngine(rngValues: number[] = [0]) {
  let i = 0;
  const engine = new AudioEngine(() => rngValues[i++ % rngValues.length]);
  const posted: HostToWebviewMessage[] = [];
  engine.setSink({ post: (m) => posted.push(m) });
  engine.markReady();
  engine.updateSettings(readSettingsFrom(<T,>(_k: string, d: T) => d));
  engine.setMapping({ typing: ['d:typing#0', 'd:typing#1', 'd:typing#2', 'd:typing#3'], paste: ['d:paste#0'], uiTabSwitch: ['d:uiTabSwitch#0'], selecting: ['d:selecting#0'] });
  posted.length = 0; // drop messages emitted during setup
  return { engine, posted };
}

describe('AudioEngine', () => {
  it('play posts a play message with ported gain and given playbackRate', () => {
    const { engine, posted } = makeEngine();
    engine.play('paste', { playbackRate: 1.5 });
    assert.strictEqual(posted.length, 1);
    const m = posted[0] as Extract<HostToWebviewMessage, { type: 'play' }>;
    assert.strictEqual(m.type, 'play');
    assert.strictEqual(m.id, 'd:paste#0');
    assert.strictEqual((m as { group?: string }).group, 'paste');
    assert.strictEqual(m.playbackRate, 1.5);
    assert.ok(Math.abs(m.gain - dbToLinear(multiplierDb(0.2))) < 1e-9); // paste mult 0.2
    assert.strictEqual(m.retrigger, true);
  });
  it('raw playback uses an asset-specific voice group', () => {
    const { engine, posted } = makeEngine();
    engine.playRaw('p:preview', 0.4, 0.8);
    const message = posted[0] as Extract<HostToWebviewMessage, { type: 'play' }>;
    assert.strictEqual((message as { group?: string }).group, 'raw:p:preview');
  });
  it('interface actions add the interface dB adjustment', () => {
    const { engine, posted } = makeEngine();
    engine.updateSettings(readSettingsFrom(<T,>(k: string, d: T): T =>
      (k === 'interface.volume' ? (200 as unknown as T) : d)));
    posted.length = 0;
    engine.play('uiTabSwitch');
    const m = posted[0] as Extract<HostToWebviewMessage, { type: 'play' }>;
    const expected = dbToLinear(multiplierDb(0.3) + interfaceAdjustmentDb(200));
    assert.ok(Math.abs(m.gain - expected) < 1e-9);
  });
  it('typing picks a random file via rng', () => {
    const { engine, posted } = makeEngine([0.99]);
    engine.play('typing');
    assert.strictEqual((posted[0] as { id: string }).id, 'd:typing#3');
  });
  it('no-retrigger actions (selecting) are sent with retrigger:false', () => {
    const { engine, posted } = makeEngine();
    engine.play('selecting');
    assert.strictEqual((posted[0] as { retrigger: boolean }).retrigger, false);
  });
  it('disabled action / master off / no sink / not ready => no post', () => {
    const { engine, posted } = makeEngine();
    engine.updateSettings(readSettingsFrom(<T,>(k: string, d: T): T =>
      (k === 'codeEditor.sounds.paste' ? (false as unknown as T) : d)));
    posted.length = 0;
    engine.play('paste');
    assert.strictEqual(posted.length, 0);
    engine.setSink(undefined);
    engine.play('typing');
    assert.strictEqual(posted.length, 0);
  });
  it('updateSettings pushes setMasterGain from master volume and setMuted from enabled', () => {
    const { engine, posted } = makeEngine();
    engine.updateSettings(readSettingsFrom(<T,>(k: string, d: T): T =>
      (k === 'volume' ? (25 as unknown as T) : k === 'enabled' ? (false as unknown as T) : d)));
    const gains = posted.filter((m) => m.type === 'setMasterGain');
    const mutes = posted.filter((m) => m.type === 'setMuted');
    assert.strictEqual((gains[0] as { gain: number }).gain, dbToLinear(baseVolumeDb(25)));
    assert.strictEqual((mutes[0] as { muted: boolean }).muted, true);
  });
  it('ready flips on markReady and notifies onStatusChange; setSink(undefined) unreadies', () => {
    const engine = new AudioEngine(() => 0);
    const states: boolean[] = [];
    engine.onStatusChange((r) => states.push(r));
    assert.strictEqual(engine.ready, false);
    engine.setSink({ post: () => {} });
    engine.markReady();
    assert.strictEqual(engine.ready, true);
    engine.setSink(undefined);
    assert.strictEqual(engine.ready, false);
    assert.deepStrictEqual(states, [true, false]);
  });
});
