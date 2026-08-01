import { FancySettings } from '../settings';
import { EditorMetrics } from './metrics';
import { DecorationHandle, AnchorPos } from './decorationRenderer';

export interface TypingAnimatorDeps {
  showPersistent(editorId: string, anchor: AnchorPos, phase: 'float' | 'drop', char: string,
    metrics: EditorMetrics, color: string): DecorationHandle;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
}

export const MAX_BALLOONS = 24;
const DROP_LIFETIME_MS = 450 + 200;
const WORD_BOUNDARY = new Set([' ', '\t', '\n', '\r']);

interface Balloon {
  editorId: string; anchor: AnchorPos; char: string;
  metrics: EditorMetrics; color: string;
  handle: DecorationHandle; timer?: unknown;
}

export class TypingAnimator {
  private settings: FancySettings | undefined;
  private balloons: Balloon[] = [];
  private setT: (cb: () => void, ms: number) => unknown;
  private clearT: (h: unknown) => void;

  constructor(private deps: TypingAnimatorDeps) {
    this.setT = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearT = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  }

  updateSettings(s: FancySettings): void { this.settings = s; }

  get liveCount(): number { return this.balloons.length; }

  onTyped(editorId: string, char: string, line: number, character: number,
    metrics: EditorMetrics, color: string): void {
    const s = this.settings;
    if (!s || !s.enabled || !s.animation.enabled || !s.animation.typingBalloon) return;
    if (char.length === 0 || WORD_BOUNDARY.has(char)) return;
    const anchor: AnchorPos = { line, character };
    const balloon: Balloon = {
      editorId, anchor, char, metrics, color,
      handle: this.deps.showPersistent(editorId, anchor, 'float', char, metrics, color),
    };
    this.balloons.push(balloon);
    while (this.balloons.length > MAX_BALLOONS) this.evict(this.balloons[0]);
  }

  private evict(b: Balloon): void {
    const i = this.balloons.indexOf(b);
    if (i >= 0) this.balloons.splice(i, 1);
    b.handle.dispose();
  }

  completeWord(): void {
    const toDrop = this.balloons;
    this.balloons = [];
    for (const b of toDrop) this.startDrop(b);
  }

  private startDrop(b: Balloon): void {
    // Swap the float decoration for the drop-phase one, then dispose after its run.
    b.handle.swap();
    b.timer = this.setT(() => b.handle.dispose(), DROP_LIFETIME_MS);
  }

  dispose(): void {
    for (const b of this.balloons) {
      b.handle.dispose();
      if (b.timer !== undefined) this.clearT(b.timer);
    }
    this.balloons = [];
  }
}
