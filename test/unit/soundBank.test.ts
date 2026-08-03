import * as assert from 'assert';
import * as path from 'path';
import * as fs from 'fs';
import { SoundBank } from '../../src/audio/soundBank';
import { readSettingsFrom } from '../../src/settings';
import { nullLogger } from '../../src/log';

const root = path.join(__dirname, '..', '..', '..');
const soundsDir = path.join(root, 'media', 'sounds');
const fixture = path.join(root, 'test', 'fixtures', 'tiny.wav');

function makeBank(warnSink: string[] = []) {
  return new SoundBank({
    soundsDir,
    readFile: async (p) => new Uint8Array(fs.readFileSync(p)),
    warn: (m) => warnSink.push(m),
    log: nullLogger,
  });
}
const settingsWith = (customSounds: Record<string, string | string[]>) =>
  readSettingsFrom(<T,>(k: string, d: T): T => (k === 'customSounds' ? (customSounds as unknown as T) : d));

describe('SoundBank', () => {
  it('builds default assets: typing has 4 ids, dedupe shares repeated files', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({}));
    assert.deepStrictEqual(r.mapping.typing, ['d:typing#0', 'd:typing#1', 'd:typing#2', 'd:typing#3']);
    assert.deepStrictEqual(r.mapping.paste, ['d:paste#0']);
    // undo and redo share key-invalid.wav but have distinct ids
    assert.deepStrictEqual(r.mapping.undo, ['d:undo#0']);
    const ids = r.assets.map((a) => a.id);
    assert.ok(ids.includes('d:undo#0') && ids.includes('d:redo#0'));
    for (const a of r.assets) assert.ok(a.base64.length > 0);
    assert.strictEqual(
      r.assets.find((a) => a.id === 'd:typing#0')?.path,
      path.join(soundsDir, 'key-press-1.mp3'));
  });
  it('custom absolute path override produces c: ids', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({ deleting: fixture }));
    assert.deepStrictEqual(r.mapping.deleting, ['c:deleting#0']);
    assert.strictEqual(r.assets.find((a) => a.id === 'c:deleting#0')?.path, fixture);
  });
  it('builtin: override resolves into media/sounds', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({ paste: 'builtin:notch-tick.wav' }));
    assert.deepStrictEqual(r.mapping.paste, ['c:paste#0']);
  });
  it('typing accepts an array override', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({ typing: [fixture, 'builtin:check-on.wav'] }));
    assert.deepStrictEqual(r.mapping.typing, ['c:typing#0', 'c:typing#1']);
  });
  it('missing custom file warns once and falls back to default', async () => {
    const warns: string[] = [];
    const bank = makeBank(warns);
    const bad = path.join(root, 'nope', 'missing.wav');
    let r = await bank.buildAssets(settingsWith({ deleting: bad }));
    assert.deepStrictEqual(r.mapping.deleting, ['d:deleting#0']);
    r = await bank.buildAssets(settingsWith({ deleting: bad }));
    assert.strictEqual(warns.length, 1);
    assert.ok(warns[0].includes('missing.wav'));
  });
  it('loadPreviewAsset returns p:<basename> for builtin names and absolute paths', async () => {
    const bank = makeBank();
    const a = await bank.loadPreviewAsset('notch-tick.wav');
    assert.strictEqual(a?.id, 'p:notch-tick.wav');
    assert.strictEqual(a?.path, path.join(soundsDir, 'notch-tick.wav'));
    const b = await bank.loadPreviewAsset(fixture);
    assert.strictEqual(b?.id, 'p:tiny.wav');
    assert.strictEqual(b?.path, fixture);
  });
  it('custom file over 5 MB warns and falls back to default', async () => {
    const warns: string[] = [];
    const bank = new SoundBank({
      soundsDir,
      readFile: async (p: string) => p.endsWith('big.wav')
        ? new Uint8Array(5 * 1024 * 1024 + 1)
        : new Uint8Array(fs.readFileSync(p)),
      warn: (m: string) => warns.push(m),
      log: nullLogger,
    });
    const r = await bank.buildAssets(settingsWith({ deleting: 'C:\\snd\\big.wav' }));
    assert.deepStrictEqual(r.mapping.deleting, ['d:deleting#0']);
    assert.strictEqual(warns.length, 1);
    assert.ok(warns[0].includes('big.wav'));
  });
  it('array override keeps successes when one entry fails', async () => {
    const warns: string[] = [];
    const bank = makeBank(warns);
    const bad = path.join(root, 'nope', 'gone.wav');
    const r = await bank.buildAssets(settingsWith({ typing: [fixture, bad, 'builtin:check-on.wav'] }));
    assert.deepStrictEqual(r.mapping.typing, ['c:typing#0', 'c:typing#1']);
    assert.strictEqual(warns.length, 1);
  });
  it('buildDefaultAssetsFor returns the default ids and assets for an action', async () => {
    const bank = makeBank();
    const r = await bank.buildDefaultAssetsFor('typing');
    assert.deepStrictEqual(r.ids, ['d:typing#0', 'd:typing#1', 'd:typing#2', 'd:typing#3']);
    assert.strictEqual(r.assets.length, 4);
  });
});
