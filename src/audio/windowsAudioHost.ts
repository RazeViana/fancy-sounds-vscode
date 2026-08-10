import { spawn as spawnProcess } from 'child_process';
import { HostToWebviewMessage } from './messages';
import { LoadedSoundAsset } from './soundBank';
import { Logger } from '../log';
import { NativeAudioHost } from './nativeAudioHost';

interface AudioHostStdin {
  write(value: string): boolean;
  end(): void;
}

interface AudioHostReadable {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
}

export interface AudioHostChild {
  stdin: AudioHostStdin;
  stdout: AudioHostReadable;
  stderr: AudioHostReadable;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(): boolean;
}

interface WindowsAudioHostDeps {
  spawn?: (command: string, args: string[]) => AudioHostChild;
  startupTimeoutMs?: number;
}

type NativeCommand =
  | { type: 'assets'; sounds: Array<{ id: string; path: string }> }
  | { type: 'upsertAssets'; sounds: Array<{ id: string; path: string }> }
  | Extract<HostToWebviewMessage, { type: 'play' | 'setMasterGain' | 'setMuted' }>
  | { type: 'stop' };

export class WindowsAudioHost implements NativeAudioHost {
  private child: AudioHostChild | undefined;
  private ready = false;
  private disposed = false;
  private failureReported = false;
  private outputBuffer = '';
  private startPromise: Promise<void> | undefined;
  private resolveStart: (() => void) | undefined;
  private rejectStart: ((error: Error) => void) | undefined;
  private startupTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly scriptPath: string,
    private readonly log: Logger,
    private readonly onFatal: (error: Error) => void,
    private readonly deps: WindowsAudioHostDeps = {},
  ) {}

  start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise<void>((resolve, reject) => {
      this.resolveStart = resolve;
      this.rejectStart = reject;
      try {
        const spawn = this.deps.spawn ?? ((command: string, args: string[]) =>
          spawnProcess(command, args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
          }) as AudioHostChild);
        this.child = spawn('powershell.exe', [
          '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
          '-STA', '-File', this.scriptPath,
        ]);
        this.child.stdout.on('data', (chunk) => this.handleStdout(chunk.toString()));
        this.child.stderr.on('data', (chunk) => {
          const message = chunk.toString().trim();
          if (message) this.log.warn(`[windows audio] ${message}`);
        });
        this.child.on('error', (error) => this.handleFailure(error));
        this.child.on('exit', (code) => {
          if (!this.disposed) {
            this.handleFailure(new Error(`Windows audio host exited with code ${code ?? 'unknown'}`));
          }
        });
        this.startupTimer = setTimeout(() => {
          this.handleFailure(new Error('Windows audio host timed out during startup'));
        }, this.deps.startupTimeoutMs ?? 5000);
      } catch (error) {
        this.handleFailure(error instanceof Error ? error : new Error(String(error)));
      }
    });
    return this.startPromise;
  }

  setAssets(assets: LoadedSoundAsset[]): void {
    this.sendAssets('assets', assets);
  }

  upsertAssets(assets: LoadedSoundAsset[]): void {
    this.sendAssets('upsertAssets', assets);
  }

  post(message: HostToWebviewMessage): void {
    if (message.type === 'play' || message.type === 'setMasterGain' || message.type === 'setMuted') {
      this.send(message);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    if (this.ready) this.send({ type: 'stop' });
    this.disposed = true;
    this.clearStartupTimer();
    try { this.child?.stdin.end(); } catch { /* already closed */ }
    try { this.child?.kill(); } catch { /* already exited */ }
  }

  private send(command: NativeCommand): void {
    if (!this.ready || this.disposed || !this.child) return;
    try {
      this.child.stdin.write(`${JSON.stringify(command)}\n`);
    } catch (error) {
      this.handleFailure(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private sendAssets(type: 'assets' | 'upsertAssets', assets: LoadedSoundAsset[]): void {
    this.send({
      type,
      sounds: assets.map((asset) => ({ id: asset.id, path: asset.path })),
    });
  }

  private handleStdout(chunk: string): void {
    this.outputBuffer += chunk;
    for (;;) {
      const newline = this.outputBuffer.indexOf('\n');
      if (newline < 0) return;
      const line = this.outputBuffer.slice(0, newline).trim();
      this.outputBuffer = this.outputBuffer.slice(newline + 1);
      if (!line) continue;
      try {
        const message = JSON.parse(line) as { type?: string; message?: string };
        if (message.type === 'ready' && !this.ready) {
          this.ready = true;
          this.clearStartupTimer();
          this.resolveStart?.();
          this.resolveStart = undefined;
          this.rejectStart = undefined;
        } else if (message.type === 'error') {
          this.log.warn(`[windows audio] ${message.message ?? 'unknown player error'}`);
        }
      } catch (error) {
        this.log.warn(`[windows audio] invalid host response: ${line} (${String(error)})`);
      }
    }
  }

  private handleFailure(error: Error): void {
    if (this.disposed || this.failureReported) return;
    this.failureReported = true;
    this.clearStartupTimer();
    if (!this.ready) {
      this.rejectStart?.(error);
      this.resolveStart = undefined;
      this.rejectStart = undefined;
    } else {
      this.onFatal(error);
    }
  }

  private clearStartupTimer(): void {
    if (!this.startupTimer) return;
    clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
  }
}
