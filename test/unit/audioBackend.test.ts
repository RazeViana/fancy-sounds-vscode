import * as assert from 'assert';
import { AudioBackendCoordinator } from '../../src/audio/audioBackend';
import { AudioEngine, AudioSink } from '../../src/audio/audioEngine';
import { HostToWebviewMessage } from '../../src/audio/messages';

function sink(messages: HostToWebviewMessage[] = []): AudioSink {
  return { post: (message) => messages.push(message) };
}

describe('AudioBackendCoordinator', () => {
  it('makes Windows native audio ready without a webview', () => {
    const engine = new AudioEngine();
    const backend = new AudioBackendCoordinator(engine, 'win32');

    backend.nativeReady(sink());

    assert.strictEqual(engine.ready, true);
    assert.strictEqual(backend.nativeActive, true);
  });

  it('makes macOS native audio ready without a webview', () => {
    const engine = new AudioEngine();
    const backend = new AudioBackendCoordinator(engine, 'darwin');
    backend.nativeReady(sink());
    assert.strictEqual(engine.ready, true);
    assert.strictEqual(backend.nativeActive, true);
  });

  it('uses the webview on non-Windows platforms', () => {
    const engine = new AudioEngine();
    const backend = new AudioBackendCoordinator(engine, 'linux');

    backend.nativeReady(sink());
    assert.strictEqual(engine.ready, false);
    assert.strictEqual(backend.nativeActive, false);

    backend.webviewReady(sink());

    assert.strictEqual(engine.ready, true);
    assert.strictEqual(backend.nativeActive, false);
  });

  it('falls back to a resolved webview after the native host fails', () => {
    const engine = new AudioEngine();
    const nativeMessages: HostToWebviewMessage[] = [];
    const webviewMessages: HostToWebviewMessage[] = [];
    const backend = new AudioBackendCoordinator(engine, 'win32');
    backend.webviewReady(sink(webviewMessages));
    backend.nativeReady(sink(nativeMessages));

    backend.nativeFailed();
    engine.playRaw('preview', 0.5, 1);

    assert.strictEqual(engine.ready, true);
    assert.strictEqual(backend.nativeActive, false);
    assert.strictEqual(nativeMessages.length, 0);
    assert.strictEqual(webviewMessages.at(-1)?.type, 'play');
  });

  it('does not disconnect native audio when the webview is disposed', () => {
    const engine = new AudioEngine();
    const nativeMessages: HostToWebviewMessage[] = [];
    const backend = new AudioBackendCoordinator(engine, 'win32');
    backend.webviewReady(sink());
    backend.nativeReady(sink(nativeMessages));

    backend.webviewDisposed();
    engine.playRaw('preview', 0.5, 1);

    assert.strictEqual(engine.ready, true);
    assert.strictEqual(backend.nativeActive, true);
    assert.strictEqual(nativeMessages.at(-1)?.type, 'play');
  });
});
