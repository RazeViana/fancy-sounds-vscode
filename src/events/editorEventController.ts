import { classifyDocumentChange, DocChangeEvent, DeletionInfo } from './docClassifier';
import { classifySelectionChange, INITIAL_SEL_STATE, SelPrevState } from './selectionClassifier';
import { ActionId } from '../actions';
import { EditorMetrics } from '../anim/metrics';
import { Logger } from '../log';

export interface ControllerPlayer { play(action: ActionId, opts?: { playbackRate?: number }): void }

export interface ControllerSources {
  onDocChange(h: (e: {
    uri: string; event: DocChangeEvent; prevTextProvider: () => string;
    isActiveEditor: boolean; editorId: string; tabSize: number;
  }) => void): void;
  onSelectionChange(h: (e: {
    uri: string; kind: 1 | 2 | 3 | undefined; length: number; isEmpty: boolean;
    activeLine: number; activeCharacter: number; text: string; docLength: number; editorId: string;
  }) => void): void;
  onWillSave(h: (e: { reason: 1 | 2 | 3; isActiveDocument: boolean }) => void): void;
  onDocClosed(h: (uri: string) => void): void;
}

export interface ControllerDeps {
  player: ControllerPlayer;
  deleteAnimator: {
    onDeletion(editorId: string, deletions: DeletionInfo[], metrics: EditorMetrics, color: string): void;
    onIndent(editorId: string, lines: string[], anchorLine: number, metrics: EditorMetrics, color: string): void;
  };
  getMetrics(): EditorMetrics;
  getCharColor(): string;
  log: Logger;
  nowMs?: () => number;
  rng?: () => number;
}

export class EditorEventController {
  private selStates = new Map<string, SelPrevState>();
  private now: () => number;
  private rng: () => number;

  constructor(sources: ControllerSources, private deps: ControllerDeps) {
    this.now = deps.nowMs ?? (() => Date.now());
    this.rng = deps.rng ?? Math.random;
    const safe = <T>(fn: (e: T) => void) => (e: T) => {
      try { fn(e); } catch (err) { deps.log.error(`editor event: ${String(err)}`); }
    };
    sources.onDocChange(safe((e) => this.onDocChange(e)));
    sources.onSelectionChange(safe((e) => this.onSelectionChange(e)));
    sources.onWillSave(safe((e) => {
      if (e.reason === 1 && e.isActiveDocument) this.deps.player.play('save');
    }));
    sources.onDocClosed(safe((uri) => this.selStates.delete(uri)));
  }

  handleCopyCommand(): void {
    this.deps.player.play('copy');
  }

  private onDocChange(e: {
    uri: string; event: DocChangeEvent; prevTextProvider: () => string;
    isActiveEditor: boolean; editorId: string; tabSize: number;
  }): void {
    if (!e.isActiveEditor) return;
    const c = classifyDocumentChange(e.event, e.prevTextProvider(), e.tabSize);
    const metrics = this.deps.getMetrics();
    const color = this.deps.getCharColor();

    switch (c.kind) {
      case 'silence':
        return;
      case 'undo':
        this.deps.player.play('undo');
        break;
      case 'redo':
        this.deps.player.play('redo', { playbackRate: 1.1 });
        break;
      case 'paste':
        this.deps.player.play('paste', { playbackRate: 1.5 });
        break;
      case 'typing':
        this.deps.player.play('typing');
        break;
      case 'deleting':
        this.deps.player.play('deleting');
        this.deps.deleteAnimator.onDeletion(e.editorId, c.deletions, metrics, color);
        break;
      case 'indent':
        // The tab keystroke still ticks like typing (Godot parity), plus the burst.
        this.deps.player.play('typing');
        this.deps.deleteAnimator.onIndent(e.editorId, c.lines, c.anchorLine, metrics, color);
        break;
    }
  }

  private onSelectionChange(e: {
    uri: string; kind: 1 | 2 | 3 | undefined; length: number; isEmpty: boolean;
    activeLine: number; activeCharacter: number; text: string; docLength: number; editorId: string;
  }): void {
    if (e.kind === undefined) return;
    const prev = this.selStates.get(e.uri) ?? INITIAL_SEL_STATE;
    const r = classifySelectionChange(
      prev,
      { length: e.length, isEmpty: e.isEmpty, activeLine: e.activeLine, activeCharacter: e.activeCharacter, text: e.text },
      e.kind, this.now(), e.docLength, this.rng,
    );
    this.selStates.set(e.uri, r.next);
    if (r.action === 'none') return;
    this.deps.player.play(r.action, r.playbackRate !== undefined ? { playbackRate: r.playbackRate } : undefined);
  }
}
