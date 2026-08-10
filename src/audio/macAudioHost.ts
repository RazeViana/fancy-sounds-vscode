import { spawn as spawnProcess } from 'child_process';
import { constants as fsConstants, promises as fsPromises } from 'fs';
import { Logger } from '../log';
import { HostToWebviewMessage } from './messages';
import { NativeAudioHost } from './nativeAudioHost';
import { LoadedSoundAsset } from './soundBank';

export interface MacAudioChild {
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(): boolean;
}

interface MacAudioHostDeps {
  access?: (path: string, mode: number) => Promise<void>;
  spawn?: (command: string, args: string[]) => MacAudioChild;
}

export class MacAudioHost implements NativeAudioHost {
  private readonly assets = new Map<string, string>();
  private readonly activeByGroup = new Map<string, MacAudioChild>();
  private masterGain = 1;
  private muted = false;
  private disposed = false;

  constructor(
    private readonly log: Logger,
    private readonly deps: MacAudioHostDeps = {},
    private readonly executablePath = '/usr/bin/afplay',
  ) {}

  async start(): Promise<void> {
    const access = this.deps.access ?? fsPromises.access;
    await access(this.executablePath, fsConstants.X_OK);
  }

  setAssets(assets: LoadedSoundAsset[]): void {
    this.assets.clear();
    this.upsertAssets(assets);
  }

  upsertAssets(assets: LoadedSoundAsset[]): void {
    for (const asset of assets) this.assets.set(asset.id, asset.path);
  }

  post(message: HostToWebviewMessage): void {
    switch (message.type) {
      case 'setMasterGain':
        this.masterGain = message.gain;
        return;
      case 'setMuted':
        this.muted = message.muted;
        return;
      case 'play':
        this.play(message);
        return;
      default:
        return;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const child of this.activeByGroup.values()) {
      try { child.kill(); } catch { /* already exited */ }
    }
    this.activeByGroup.clear();
  }

  private play(message: Extract<HostToWebviewMessage, { type: 'play' }>): void {
    const path = this.assets.get(message.id);
    if (this.disposed || this.muted || !path || !message.group.trim()) return;

    const current = this.activeByGroup.get(message.group);
    if (current) {
      if (!message.retrigger) return;
      this.activeByGroup.delete(message.group);
      try { current.kill(); } catch { /* already exited */ }
    }

    const gain = clamp(this.masterGain * message.gain, 0, 1);
    const rate = clamp(message.playbackRate, 0.5, 2);
    try {
      const spawn = this.deps.spawn ?? ((command: string, args: string[]) =>
        spawnProcess(command, args, { stdio: 'ignore' }) as unknown as MacAudioChild);
      const child = spawn(this.executablePath, ['-v', String(gain), '-r', String(rate), path]);
      this.activeByGroup.set(message.group, child);
      child.on('error', (error) => {
        this.log.warn(`[mac audio] ${error.message}`);
        this.removeChild(message.group, child);
      });
      child.on('exit', () => this.removeChild(message.group, child));
    } catch (error) {
      this.log.warn(`[mac audio] ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private removeChild(group: string, child: MacAudioChild): void {
    if (this.activeByGroup.get(group) === child) this.activeByGroup.delete(group);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
