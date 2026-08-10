import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { Logger } from '../log';
import { AudioSink } from './audioEngine';
import { HostToWebviewMessage } from './messages';
import { NativeAudioHost } from './nativeAudioHost';
import {
  NativeAssetResult,
  NativeCommand,
  NativeResponse,
  NativeSoundPath,
  parseNativeResponse,
} from './nativeProtocol';
import { LoadedSoundAsset } from './soundBank';

type HostState = 'idle' | 'starting' | 'loading' | 'ready' | 'recovering' | 'failed' | 'disposed';

export interface MiniaudioHostOptions {
  executablePath: string;
  log: Logger;
  onPermanentFailure(error: Error): void;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

interface PendingAssetRequest {
  resolve(result: NativeAssetResult): void;
  reject(error: Error): void;
}

interface RecoveryWaiter extends PendingAssetRequest {}

export class MiniaudioHost implements NativeAudioHost, AudioSink {
  private state: HostState = 'idle';
  private child: ChildProcessWithoutNullStreams | undefined;
  private stdoutBuffer = '';
  private startPromise: Promise<void> | undefined;
  private readyResolve: (() => void) | undefined;
  private readyReject: ((error: Error) => void) | undefined;
  private startupTimer: NodeJS.Timeout | undefined;
  private shutdownTimer: NodeJS.Timeout | undefined;
  private generation = 0;
  private readonly assets = new Map<string, LoadedSoundAsset>();
  private readonly pendingAssets = new Map<number, PendingAssetRequest>();
  private readonly recoveryWaiters: RecoveryWaiter[] = [];
  private recoveryDirty = false;
  private everStarted = false;
  private restartAttempted = false;
  private permanentFailureReported = false;
  private masterGain = 1;
  private muted = false;

  constructor(private readonly options: MiniaudioHostOptions) {}

  start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    if (this.state !== 'idle') return Promise.reject(new Error(`Cannot start native audio from ${this.state}`));
    this.state = 'starting';
    this.startPromise = this.launchChild().then(() => {
      this.everStarted = true;
      this.state = 'loading';
    });
    return this.startPromise;
  }

  setAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult> {
    if (this.state === 'idle' || this.state === 'starting') {
      return this.start().then(() => this.setAssets(assets));
    }
    if (this.state === 'failed' || this.state === 'disposed') {
      return Promise.reject(new Error(`Native audio host is ${this.state}`));
    }
    this.assets.clear();
    for (const asset of assets) this.assets.set(asset.id, asset);
    return this.requestAssets('loadAssets', assets);
  }

  upsertAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult> {
    if (this.state === 'idle' || this.state === 'starting') {
      return this.start().then(() => this.upsertAssets(assets));
    }
    if (this.state === 'failed' || this.state === 'disposed') {
      return Promise.reject(new Error(`Native audio host is ${this.state}`));
    }
    for (const asset of assets) this.assets.set(asset.id, asset);
    return this.requestAssets('upsertAssets', assets);
  }

  post(message: HostToWebviewMessage): void {
    switch (message.type) {
      case 'setMasterGain':
        this.masterGain = message.gain;
        if (this.canWriteSettings()) this.send({ type: 'setMasterGain', gain: message.gain });
        return;
      case 'setMuted':
        this.muted = message.muted;
        if (this.canWriteSettings()) this.send({ type: 'setMuted', muted: message.muted });
        return;
      case 'play':
        if (this.state === 'ready') this.send(message);
        return;
      default:
        return;
    }
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.state = 'disposed';
    const error = new Error('Native audio host disposed');
    this.rejectReady(error);
    this.rejectPendingAssets(error);
    this.rejectRecoveryWaiters(error);
    this.clearStartupTimer();
    const child = this.child;
    this.child = undefined;
    if (!child) return;
    try { child.stdin.write(`${JSON.stringify({ type: 'stop' })}\n`); } catch { /* pipe already closed */ }
    try { child.stdin.end(); } catch { /* pipe already closed */ }
    this.shutdownTimer = setTimeout(() => {
      try { child.kill(); } catch { /* process already exited */ }
    }, this.options.shutdownTimeoutMs ?? 500);
  }

  private requestAssets(
    type: 'loadAssets' | 'upsertAssets',
    assets: LoadedSoundAsset[],
  ): Promise<NativeAssetResult> {
    if (this.state === 'recovering') {
      this.recoveryDirty = true;
      return new Promise<NativeAssetResult>((resolve, reject) => {
        this.recoveryWaiters.push({ resolve, reject });
      });
    }
    if (this.state !== 'loading' && this.state !== 'ready') {
      return Promise.reject(new Error(`Cannot load native assets while host is ${this.state}`));
    }
    return this.sendAssetBatch(type, assets).then((result) => {
      if (this.state === 'loading') this.state = 'ready';
      return result;
    });
  }

  private sendAssetBatch(
    type: 'loadAssets' | 'upsertAssets',
    assets: LoadedSoundAsset[],
  ): Promise<NativeAssetResult> {
    const generation = ++this.generation;
    this.rejectPendingAssets(new Error('Native asset generation superseded'));
    const sounds: NativeSoundPath[] = assets.map(({ id, path }) => ({ id, path }));
    const promise = new Promise<NativeAssetResult>((resolve, reject) => {
      this.pendingAssets.set(generation, { resolve, reject });
    });
    if (!this.send({ type, generation, sounds })) {
      const pending = this.pendingAssets.get(generation);
      this.pendingAssets.delete(generation);
      pending?.reject(new Error('Native audio command pipe is unavailable'));
    }
    return promise;
  }

  private launchChild(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(this.options.executablePath, [], {
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (error) {
        const failure = toError(error);
        this.failPermanently(failure);
        reject(failure);
        return;
      }
      this.child = child;
      this.stdoutBuffer = '';
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.startupTimer = setTimeout(() => {
        this.handleChildFailure(child, new Error('Native audio host timed out during startup'));
      }, this.options.startupTimeoutMs ?? 5000);

      child.stdout.on('data', (chunk: Buffer | string) => {
        if (this.child === child) this.handleStdout(chunk.toString());
      });
      child.stderr.on('data', (chunk: Buffer | string) => {
        const message = chunk.toString().trim();
        if (message) this.options.log.warn(`[native audio] ${message}`);
      });
      child.on('error', (error) => this.handleChildFailure(child, error));
      child.on('exit', (code, signal) => {
        if (this.shutdownTimer) {
          clearTimeout(this.shutdownTimer);
          this.shutdownTimer = undefined;
        }
        if (this.state !== 'disposed') {
          this.handleChildFailure(child, new Error(
            `Native audio host exited (${code ?? 'no code'}, ${signal ?? 'no signal'})`));
        }
      });
    });
  }

  private handleStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf('\n');
      if (newline < 0) return;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      let decoded: unknown;
      try {
        decoded = JSON.parse(line);
      } catch (error) {
        this.handleCurrentChildFailure(new Error(`Invalid native audio JSON: ${String(error)}`));
        return;
      }
      const response = parseNativeResponse(decoded);
      if (!response) {
        this.handleCurrentChildFailure(new Error(`Invalid native audio response: ${line}`));
        return;
      }
      this.handleResponse(response);
    }
  }

  private handleResponse(response: NativeResponse): void {
    switch (response.type) {
      case 'ready':
        this.clearStartupTimer();
        this.readyResolve?.();
        this.readyResolve = undefined;
        this.readyReject = undefined;
        return;
      case 'assetsReady': {
        const pending = this.pendingAssets.get(response.generation);
        if (!pending) return;
        this.pendingAssets.delete(response.generation);
        pending.resolve(response);
        return;
      }
      case 'error':
        if (response.fatal) this.handleCurrentChildFailure(new Error(response.message));
        else this.options.log.warn(`[native audio] ${response.message}`);
        return;
    }
  }

  private send(command: NativeCommand): boolean {
    if (!this.child || this.state === 'failed' || this.state === 'disposed') return false;
    try {
      this.child.stdin.write(`${JSON.stringify(command)}\n`);
      return true;
    } catch (error) {
      this.handleCurrentChildFailure(toError(error));
      return false;
    }
  }

  private canWriteSettings(): boolean {
    return this.state === 'loading' || this.state === 'ready';
  }

  private handleCurrentChildFailure(error: Error): void {
    if (this.child) this.handleChildFailure(this.child, error);
  }

  private handleChildFailure(child: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.child !== child || this.state === 'disposed' || this.state === 'failed') return;
    this.child = undefined;
    this.clearStartupTimer();
    this.readyReject?.(error);
    this.readyResolve = undefined;
    this.readyReject = undefined;
    try { child.kill(); } catch { /* process already exited */ }

    if (!this.everStarted) {
      this.failPermanently(error);
      return;
    }
    if (this.restartAttempted) {
      this.failPermanently(error);
      return;
    }

    this.restartAttempted = true;
    this.state = 'recovering';
    for (const pending of this.pendingAssets.values()) this.recoveryWaiters.push(pending);
    this.pendingAssets.clear();
    void this.recover().catch((recoveryError) => {
      if (this.state !== 'failed' && this.state !== 'disposed') {
        this.failPermanently(toError(recoveryError));
      }
    });
  }

  private async recover(): Promise<void> {
    this.options.log.warn('[native audio] host stopped; restarting once');
    await this.launchChild();
    let result: NativeAssetResult;
    do {
      this.recoveryDirty = false;
      result = await this.sendAssetBatch('loadAssets', [...this.assets.values()]);
    } while (this.recoveryDirty);
    this.send({ type: 'setMasterGain', gain: this.masterGain });
    this.send({ type: 'setMuted', muted: this.muted });
    this.state = 'ready';
    this.resolveRecoveryWaiters(result);
    this.options.log.info('[native audio] host recovered');
  }

  private rejectReady(error: Error): void {
    this.readyReject?.(error);
    this.readyResolve = undefined;
    this.readyReject = undefined;
  }

  private rejectPendingAssets(error: Error): void {
    for (const pending of this.pendingAssets.values()) pending.reject(error);
    this.pendingAssets.clear();
  }

  private resolveRecoveryWaiters(result: NativeAssetResult): void {
    for (const waiter of this.recoveryWaiters.splice(0)) waiter.resolve(result);
  }

  private rejectRecoveryWaiters(error: Error): void {
    for (const waiter of this.recoveryWaiters.splice(0)) waiter.reject(error);
  }

  private failPermanently(error: Error): void {
    if (this.state === 'failed' || this.state === 'disposed') return;
    this.state = 'failed';
    this.rejectReady(error);
    this.rejectPendingAssets(error);
    this.rejectRecoveryWaiters(error);
    if (!this.permanentFailureReported) {
      this.permanentFailureReported = true;
      this.options.onPermanentFailure(error);
    }
  }

  private clearStartupTimer(): void {
    if (!this.startupTimer) return;
    clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
  }
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
