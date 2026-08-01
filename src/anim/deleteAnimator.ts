import { DeletionInfo } from '../events/docClassifier';
import { FancySettings } from '../settings';
import { EditorMetrics } from './metrics';
import { simulateZap, simulateGravity, BakedPath } from './physics';
import { buildBurstSvg, buildStandardDropSvg, CharSprite, SvgStyle } from './svgFactory';
import { AnchorPos } from './decorationRenderer';
import { ActionId } from '../actions';

export interface DeleteAnimatorDeps {
  renderer: { showBurst(editorId: string, anchor: AnchorPos, svg: ReturnType<typeof buildBurstSvg>, metrics: EditorMetrics): void };
  playZapReached(playbackRate: number): void;
  rng?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
}

const KEEP_ACCUMULATOR: Set<ActionId | 'none'> = new Set(['selecting', 'deselecting', 'deleting', 'none']);

export class DeleteAnimator {
  private settings: FancySettings | undefined;
  private zapAccumulator = 0;
  private timers = new Set<unknown>();
  private rng: () => number;
  private setT: (cb: () => void, ms: number) => unknown;
  private clearT: (h: unknown) => void;

  constructor(private deps: DeleteAnimatorDeps) {
    this.rng = deps.rng ?? Math.random;
    this.setT = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearT = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  }

  updateSettings(s: FancySettings): void { this.settings = s; }

  resetZapAccumulator(): void { this.zapAccumulator = 0; }

  noteAction(action: ActionId | 'none'): void {
    if (!KEEP_ACCUMULATOR.has(action)) this.zapAccumulator = 0;
  }

  dispose(): void {
    for (const t of this.timers) this.clearT(t);
    this.timers.clear();
  }

  // Ported calculate_char_positions: whitespace advances, visible chars spawn,
  // reservoir replacement beyond max. anchorCharacter shifts later lines to col 0.
  buildSprites(removedText: string, anchorCharacter: number, metrics: EditorMetrics, max: number):
    Array<{ char: string; x: number; y: number }> {
    if (max <= 0) return [];
    const out: Array<{ char: string; x: number; y: number }> = [];
    const lines = removedText.split('\n');
    let valid = 0;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li].replace(/\r$/, '');
      const y = li * metrics.lineHeight;
      let x = li === 0 ? 0 : -anchorCharacter * metrics.charWidth;
      for (const char of line) {
        if (char === '\t') { x += metrics.tabSize * metrics.charWidth; continue; }
        if (char === ' ') { x += metrics.charWidth; continue; }
        valid++;
        if (valid <= max) {
          out.push({ char, x, y });
        } else {
          const r = Math.floor(this.rng() * valid);
          if (r < max) out[r] = { char, x, y };
        }
        x += metrics.charWidth;
      }
    }
    return out;
  }

  private style(metrics: EditorMetrics, color: string): SvgStyle {
    return {
      fontFamily: metrics.fontFamily, fontSize: metrics.fontSize,
      lineHeight: metrics.lineHeight, color, fontScale: metrics.fontScale,
    };
  }

  private spawnFlying(editorId: string, removedText: string, anchor: AnchorPos, metrics: EditorMetrics, color: string): void {
    const s = this.settings!;
    const grid = this.buildSprites(removedText, anchor.character, metrics, s.animation.maxDeletedCharacters);
    if (grid.length === 0) return;
    const isZap = s.animation.flyingStyle === 'zapToCaret';
    const sprites: CharSprite[] = grid.map((g) => {
      let path: BakedPath;
      if (isZap) {
        // Target = caret cell center; caret sits at the anchor after the deletion.
        path = simulateZap(metrics.charWidth / 2 - g.x, metrics.lineHeight / 2 - g.y, s.animation.zap, this.rng);
      } else {
        path = simulateGravity(s.animation.gravity, this.rng);
      }
      return { char: g.char, x: g.x, y: g.y, path };
    });
    if (isZap) {
      for (const sp of sprites) {
        if (sp.path.arrivalTimeSec === undefined) continue;
        const n = this.zapAccumulator++;
        const rate = (0.875 + 0.15 * this.rng()) * Math.min(2, Math.max(1, 1 + n / 200));
        const timer = this.setT(() => {
          this.timers.delete(timer);
          this.deps.playZapReached(rate);
        }, Math.round(sp.path.arrivalTimeSec * 1000));
        this.timers.add(timer);
      }
    }
    this.deps.renderer.showBurst(editorId, anchor, buildBurstSvg(sprites, this.style(metrics, color)), metrics);
  }

  onDeletion(editorId: string, deletions: DeletionInfo[], metrics: EditorMetrics, color: string): void {
    const s = this.settings;
    if (!s || !s.enabled || !s.animation.enabled) return;
    for (const d of deletions) {
      if (d.removedText.length === 0) continue;
      const anchor: AnchorPos = { line: d.startLine, character: d.startCharacter };
      if (s.animation.standardDelete && !d.removedText.includes('\n')) {
        this.deps.renderer.showBurst(editorId, anchor,
          buildStandardDropSvg(d.removedText, this.style(metrics, color)), metrics);
      }
      if (s.animation.flyingDelete) {
        this.spawnFlying(editorId, d.removedText, anchor, metrics, color);
      }
    }
  }

  onIndent(editorId: string, lines: string[], anchorLine: number, metrics: EditorMetrics, color: string): void {
    const s = this.settings;
    if (!s || !s.enabled || !s.animation.enabled) return;
    if (!s.animation.flyingDelete || !s.animation.showDeletedOnTabbing) return;
    this.spawnFlying(editorId, lines.join('\n'), { line: anchorLine, character: 0 }, metrics, color);
  }
}
