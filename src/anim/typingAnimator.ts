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
  handle: DecorationHandle;
}

interface DroppingBalloon {
  handle: DecorationHandle;
  timer: unknown;
}

export class TypingAnimator {
  private settings: FancySettings | undefined;
  private balloons: Balloon[] = [];
  private dropping = new Set<DroppingBalloon>();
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
    // Drop phase = fresh decoration with the drop-variant SVG; the float one is done.
    b.handle.dispose();
    const dropHandle = this.deps.showPersistent(b.editorId, b.anchor, 'drop', b.char, b.metrics, b.color);
    const entry: DroppingBalloon = { handle: dropHandle, timer: undefined };
    entry.timer = this.setT(() => { this.dropping.delete(entry); dropHandle.dispose(); }, DROP_LIFETIME_MS);
    this.dropping.add(entry);
  }

  dispose(): void {
    for (const b of this.balloons) b.handle.dispose();
    this.balloons = [];
    for (const d of this.dropping) { this.clearT(d.timer); d.handle.dispose(); }
    this.dropping.clear();
  }
}
