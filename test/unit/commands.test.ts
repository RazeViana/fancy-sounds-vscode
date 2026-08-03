import * as assert from 'assert';
import { registerCommandHandlers, QuickPickItemLite } from '../../src/commands/commands';
import { SoundAsset } from '../../src/audio/messages';

function setup(pickResults: Array<QuickPickItemLite | undefined>, browse?: string) {
  const played: string[] = [];
  const raw: string[] = [];
  const upserted: Array<{ id: string; path: string }> = [];
  let custom: Record<string, string | string[]> = {};
  let lastActiveCb: ((i: QuickPickItemLite) => void) | undefined;
  let pickIdx = 0;
  const h = registerCommandHandlers({
    engine: {
      play: (a) => played.push(a),
      playRaw: (id) => raw.push(id),
    },
    bank: { loadPreviewAsset: async (f) => ({
      id: `p:${f.split(/[\\/]/).pop()}`,
      base64: 'AA==',
      path: `C:\\sounds\\${f.split(/[\\/]/).pop()}`,
    } as SoundAsset & { path: string }) },
    upsertAssets: (assets) => upserted.push(...assets.map((a) => ({ id: a.id, path: a.path }))),
    showQuickPick: async (items, _ph, onActive) => { lastActiveCb = onActive; return pickResults[pickIdx++]; },
    showOpenDialog: async () => browse,
    getCustomSounds: () => custom,
    updateCustomSounds: async (v) => { custom = v; },
    showInfo: () => {},
  });
  return { h, played, raw, upserted, custom: () => custom, active: (i: QuickPickItemLite) => lastActiveCb?.(i) };
}

describe('commands', () => {
  it('changeSound writes builtin: value for the chosen action', async () => {
    const { h, custom } = setup([
      { label: 'deleting', value: 'deleting' },
      { label: 'x', value: 'builtin:notch-tick.wav' },
    ]);
    await h.changeSound();
    assert.deepStrictEqual(custom(), { deleting: 'builtin:notch-tick.wav' });
  });
  it('changeSound reset deletes the key', async () => {
    const { h, custom } = setup([
      { label: 'deleting', value: 'deleting' },
      { label: 'r', value: '!reset' },
    ]);
    await h.changeSound();
    assert.deepStrictEqual(custom(), {});
  });
  it('changeSound browse writes the picked path; cancel is a no-op', async () => {
    const withFile = setup([{ label: 'paste', value: 'paste' }, { label: 'b', value: '!browse' }], 'C:\\snd\\pop.mp3');
    await withFile.h.changeSound();
    assert.deepStrictEqual(withFile.custom(), { paste: 'C:\\snd\\pop.mp3' });
    const cancelled = setup([{ label: 'paste', value: 'paste' }, { label: 'b', value: '!browse' }], undefined);
    await cancelled.h.changeSound();
    assert.deepStrictEqual(cancelled.custom(), {});
  });
  it('highlighting a builtin entry previews it via upsert+playRaw', async () => {
    const { h, raw, upserted, active } = setup([
      { label: 'typing', value: 'typing' },
      undefined,
    ]);
    const p = h.changeSound();
    await Promise.resolve();
    active({ label: 'x', value: 'builtin:check-on.wav' });
    await p;
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(upserted, [{ id: 'p:check-on.wav', path: 'C:\\sounds\\check-on.wav' }]);
    assert.deepStrictEqual(raw, ['p:check-on.wav']);
  });
  it('testSound plays the picked action', async () => {
    const { h, played } = setup([{ label: 'undo', value: 'undo' }]);
    await h.testSound();
    assert.deepStrictEqual(played, ['undo']);
  });
});
