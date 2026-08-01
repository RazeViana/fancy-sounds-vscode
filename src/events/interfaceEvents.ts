import { ActionId } from '../actions';
import { Logger } from '../log';

type Handler<T> = (e: T) => void;

export interface InterfaceEventSources {
  onDidChangeActiveTextEditor(h: Handler<{ id: string } | undefined>): void;
  onDidOpenTerminal(h: Handler<void>): void;
  onDidCloseTerminal(h: Handler<void>): void;
  onDidStartDebugSession(h: Handler<void>): void;
  onDidTerminateDebugSession(h: Handler<void>): void;
  onDidEndTaskProcess(h: Handler<{ exitCode: number | undefined }>): void;
  onDidChangeBreakpoints(h: Handler<{ addedCount: number; removedCount: number }>): void;
  onDidChangeVisibleRanges(h: Handler<{ editorId: string; topLine: number }>): void;
}

export interface InterfacePlayer {
  play(action: ActionId, opts?: { playbackRate?: number }): void;
}

export const SCROLL_THROTTLE_MS = 60;

export class InterfaceEventListener {
  private lastActiveEditorId: string | undefined;
  private sawFirstActiveEditor = false;
  private scrollTops = new Map<string, number>();
  private lastScrollTickMs = 0;
  private now: () => number;
  private rng: () => number;

  constructor(
    sources: InterfaceEventSources,
    private player: InterfacePlayer,
    private log: Logger,
    nowMs?: () => number,
    rng?: () => number,
  ) {
    this.now = nowMs ?? (() => Date.now());
    this.rng = rng ?? Math.random;
    const safe = <T>(fn: (e: T) => void): Handler<T> => (e) => {
      try { fn(e); } catch (err) { this.log.error(`interface event: ${String(err)}`); }
    };

    sources.onDidChangeActiveTextEditor(safe((e) => {
      if (!this.sawFirstActiveEditor) {
        this.sawFirstActiveEditor = true;
        this.lastActiveEditorId = e?.id;
        return;
      }
      if (e === undefined || e.id === this.lastActiveEditorId) { this.lastActiveEditorId = e?.id; return; }
      this.lastActiveEditorId = e.id;
      this.player.play('uiTabSwitch', { playbackRate: this.rand(1.0, 1.1) });
    }));
    sources.onDidOpenTerminal(safe(() => this.player.play('uiToggleOn')));
    sources.onDidCloseTerminal(safe(() => this.player.play('uiToggleOff')));
    sources.onDidStartDebugSession(safe(() => this.player.play('uiDebugStart')));
    sources.onDidTerminateDebugSession(safe(() => this.player.play('uiDebugStop')));
    sources.onDidEndTaskProcess(safe((e) =>
      this.player.play(e.exitCode === 0 ? 'uiTaskSuccess' : 'uiTaskFail')));
    sources.onDidChangeBreakpoints(safe((e) => {
      if (e.addedCount > 0) this.player.play('uiBreakpointOn');
      else if (e.removedCount > 0) this.player.play('uiBreakpointOff');
    }));
    sources.onDidChangeVisibleRanges(safe((e) => this.onScroll(e.editorId, e.topLine)));
  }

  private rand(a: number, b: number): number { return a + (b - a) * this.rng(); }

  private onScroll(editorId: string, topLine: number): void {
    const prev = this.scrollTops.get(editorId);
    this.scrollTops.set(editorId, topLine);
    if (prev === undefined || prev === topLine) return;
    const now = this.now();
    if (now - this.lastScrollTickMs < SCROLL_THROTTLE_MS) return;
    this.lastScrollTickMs = now;
    const up = topLine < prev;
    this.player.play('uiScrollTick', { playbackRate: up ? this.rand(1.0, 1.1) : this.rand(0.8, 0.9) });
  }
}
