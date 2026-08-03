import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

describe('audio host runtime', () => {
  it('does not create an AudioContext while startup assets are initialized', async () => {
    let audioContextsCreated = 0;
    const messageHandlers: Array<(event: { data: unknown }) => void> = [];
    const domHandlers: Array<() => void> = [];
    const elements = new Map([
      ['status', { textContent: '', addEventListener: () => {} }],
      ['mute', { textContent: '', addEventListener: () => {} }],
    ]);
    const window = {
      AudioContext: class { constructor() { audioContextsCreated++; } },
      addEventListener(type: string, handler: ((event: { data: unknown }) => void) | (() => void)) {
        if (type === 'message') messageHandlers.push(handler as (event: { data: unknown }) => void);
        if (type === 'DOMContentLoaded') domHandlers.push(handler as () => void);
      },
    };
    const source = fs.readFileSync(
      path.join(__dirname, '..', '..', '..', 'media', 'webview', 'audioHost.js'), 'utf8');

    vm.runInNewContext(source, {
      window,
      document: { getElementById: (id: string) => elements.get(id) },
      acquireVsCodeApi: () => ({ postMessage: () => {} }),
      Uint8Array,
      Map,
      performance: { now: () => 0 },
      atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
      setInterval: () => 0,
      clearInterval: () => {},
      navigator: {},
    });
    domHandlers.forEach((handler) => handler());
    messageHandlers.forEach((handler) => handler({
      data: {
        type: 'init',
        sounds: [{ id: 'typing', base64: Buffer.from('audio').toString('base64') }],
        masterGain: 0.5,
        muted: false,
      },
    }));
    await Promise.resolve();

    assert.strictEqual(audioContextsCreated, 0,
      'startup initialization must not create an autoplay-blocked AudioContext');
  });
});
