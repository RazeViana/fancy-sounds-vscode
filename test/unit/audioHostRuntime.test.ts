import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

type MessageHandler = (event: { data: unknown }) => void;

class FakeBufferSource {
  buffer: unknown;
  readonly playbackRate = { value: 1 };
  onended: (() => void) | null = null;
  startCalls = 0;
  stopCalls = 0;

  connect(): void {}
  disconnect(): void {}
  start(): void { this.startCalls++; }
  stop(): void { this.stopCalls++; }
}

function setupRuntime(options: {
  decodeAudioData?: (data: ArrayBuffer) => Promise<unknown>;
} = {}) {
  const messageHandlers: MessageHandler[] = [];
  const domHandlers: Array<() => void> = [];
  const sources: FakeBufferSource[] = [];
  const elements = new Map([
    ['status', { textContent: '', addEventListener: () => {} }],
    ['mute', { textContent: '', addEventListener: () => {} }],
  ]);
  const context = {
    state: 'running',
    destination: {},
    createBufferSource: () => {
      const source = new FakeBufferSource();
      sources.push(source);
      return source;
    },
    createGain: () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} }),
    decodeAudioData: options.decodeAudioData ?? (async (_data: ArrayBuffer) => ({ duration: 1 })),
    resume: async () => {},
  };
  const window = {
    AudioContext: class { constructor() { return context; } },
    addEventListener(type: string, handler: MessageHandler | (() => void)) {
      if (type === 'message') messageHandlers.push(handler as MessageHandler);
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

  const dispatch = (data: unknown) => messageHandlers.forEach((handler) => handler({ data }));
  return {
    sources,
    init(ids: string[]) {
      dispatch({
        type: 'init',
        sounds: ids.map((id) => ({ id, base64: Buffer.from('audio').toString('base64') })),
        masterGain: 0.5,
        muted: false,
      });
    },
    play(message: { id: string; group: string; retrigger: boolean }) {
      dispatch({ type: 'play', gain: 1, playbackRate: 1, ...message });
    },
    async flush() {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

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

  it('stops and replaces a retriggering voice in the same group', async () => {
    const runtime = setupRuntime();
    runtime.init(['key-a', 'key-b']);
    runtime.play({ id: 'key-a', group: 'typing', retrigger: true });
    await runtime.flush();
    runtime.play({ id: 'key-b', group: 'typing', retrigger: true });
    await runtime.flush();
    assert.strictEqual(runtime.sources.length, 2);
    assert.strictEqual(runtime.sources[0].stopCalls, 1);
    assert.strictEqual(runtime.sources[1].startCalls, 1);
  });

  it('allows different groups to overlap', async () => {
    const runtime = setupRuntime();
    runtime.init(['key', 'delete']);
    runtime.play({ id: 'key', group: 'typing', retrigger: true });
    await runtime.flush();
    runtime.play({ id: 'delete', group: 'deleting', retrigger: true });
    await runtime.flush();
    assert.strictEqual(runtime.sources.length, 2);
    assert.strictEqual(runtime.sources[0].stopCalls, 0);
  });

  it('suppresses a non-retriggering voice while its group is active', async () => {
    const runtime = setupRuntime();
    runtime.init(['select-a', 'select-b']);
    runtime.play({ id: 'select-a', group: 'selecting', retrigger: false });
    await runtime.flush();
    runtime.play({ id: 'select-b', group: 'selecting', retrigger: false });
    await runtime.flush();
    assert.strictEqual(runtime.sources.length, 1);
    assert.strictEqual(runtime.sources[0].startCalls, 1);
  });

  it('keeps the latest same-group retrigger when decoding completes out of order', async () => {
    const decodeRequests: Array<{ resolve: (buffer: unknown) => void }> = [];
    const runtime = setupRuntime({
      decodeAudioData: () => new Promise((resolve) => decodeRequests.push({ resolve })),
    });
    runtime.init(['key-a', 'key-b']);
    runtime.play({ id: 'key-a', group: 'typing', retrigger: true });
    await runtime.flush();
    runtime.play({ id: 'key-b', group: 'typing', retrigger: true });
    await runtime.flush();
    assert.strictEqual(decodeRequests.length, 2);

    decodeRequests[1].resolve({ duration: 1 });
    await runtime.flush();
    decodeRequests[0].resolve({ duration: 1 });
    await runtime.flush();

    assert.strictEqual(runtime.sources.length, 1);
    assert.strictEqual(runtime.sources[0].stopCalls, 0);
  });

  it('keeps a replacement active when a stopped source ends later', async () => {
    const runtime = setupRuntime();
    runtime.init(['key-a', 'key-b', 'key-c']);
    runtime.play({ id: 'key-a', group: 'typing', retrigger: true });
    await runtime.flush();
    runtime.play({ id: 'key-b', group: 'typing', retrigger: true });
    await runtime.flush();
    runtime.sources[0].onended?.();
    runtime.play({ id: 'key-c', group: 'typing', retrigger: true });
    await runtime.flush();

    assert.strictEqual(runtime.sources.length, 3);
    assert.strictEqual(runtime.sources[1].stopCalls, 1);
  });

  it('stops active voices when init resets the runtime', async () => {
    const runtime = setupRuntime();
    runtime.init(['key']);
    runtime.play({ id: 'key', group: 'typing', retrigger: true });
    await runtime.flush();
    runtime.init(['key']);

    assert.strictEqual(runtime.sources[0].stopCalls, 1);
  });
});
