import { AudioEngine, AudioSink } from './audioEngine';
import { supportsNativeAudio } from './nativeAudioHost';

type ActiveBackend = 'native' | 'webview' | undefined;

export class AudioBackendCoordinator {
  private nativeSink: AudioSink | undefined;
  private webviewSink: AudioSink | undefined;
  private active: ActiveBackend;

  constructor(
    private readonly engine: AudioEngine,
    private readonly platform: NodeJS.Platform,
  ) {}

  get nativeActive(): boolean { return this.active === 'native'; }

  nativeReady(sink: AudioSink): void {
    if (!supportsNativeAudio(this.platform)) return;
    this.nativeSink = sink;
    this.activate('native', sink);
  }

  nativeFailed(): void {
    this.nativeSink = undefined;
    if (this.active !== 'native') return;
    if (this.webviewSink) this.activate('webview', this.webviewSink);
    else this.clear();
  }

  webviewReady(sink: AudioSink): void {
    this.webviewSink = sink;
    if (this.active !== 'native') this.activate('webview', sink);
  }

  webviewDisposed(): void {
    this.webviewSink = undefined;
    if (this.active !== 'webview') return;
    if (this.nativeSink) this.activate('native', this.nativeSink);
    else this.clear();
  }

  private activate(kind: Exclude<ActiveBackend, undefined>, sink: AudioSink): void {
    this.active = kind;
    this.engine.setSink(sink);
    this.engine.markReady();
  }

  private clear(): void {
    this.active = undefined;
    this.engine.setSink(undefined);
  }
}
