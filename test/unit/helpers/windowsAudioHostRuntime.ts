import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { once } from 'events';
import * as readline from 'readline';

export interface PlaybackState {
  type: 'playbackState';
  group: string;
  assetId: string | null;
  mediaOpen: boolean;
  positionMs: number;
}

type ProtocolMessage = { type?: string; message?: string } & Record<string, unknown>;

export const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class WindowsAudioHostRuntime {
  private readonly queued: ProtocolMessage[] = [];
  private readonly waiters = new Map<string, Array<(message: ProtocolMessage) => void>>();
  private readonly stderr: string[] = [];

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as ProtocolMessage;
      const waiter = message.type ? this.waiters.get(message.type)?.shift() : undefined;
      if (waiter) waiter(message); else this.queued.push(message);
    });
    child.stderr.on('data', (chunk) => this.stderr.push(chunk.toString()));
  }

  static async start(scriptPath: string): Promise<WindowsAudioHostRuntime> {
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-STA', '-File', scriptPath, '-Diagnostics',
    ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const host = new WindowsAudioHostRuntime(child);
    await host.waitFor('ready');
    return host;
  }

  send(command: object): void {
    this.child.stdin.write(`${JSON.stringify(command)}\n`);
  }

  waitFor<T>(type: string, timeoutMs = 2000): Promise<T> {
    const queuedIndex = this.queued.findIndex((message) => message.type === type);
    if (queuedIndex >= 0) return Promise.resolve(this.queued.splice(queuedIndex, 1)[0] as T);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for ${type}; stderr=${this.stderr.join('').trim()}`));
      }, timeoutMs);
      const resolveTyped = (message: ProtocolMessage): void => {
        clearTimeout(timer);
        resolve(message as T);
      };
      const waiters = this.waiters.get(type) ?? [];
      waiters.push(resolveTyped);
      this.waiters.set(type, waiters);
    });
  }

  async dispose(): Promise<void> {
    if (this.child.exitCode !== null) return;
    this.send({ type: 'stop' });
    this.child.stdin.end();
    await Promise.race([once(this.child, 'exit'), delay(2000)]);
    if (this.child.exitCode === null) this.child.kill();
  }
}
