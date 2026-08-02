import { DeletionInfo } from '../events/docClassifier';
import { FancySettings } from '../settings';
import { EditorMetrics } from './metrics';
import { simulateGravity } from './physics';
import { buildBurstSvg, buildStandardDropSvg, CharSprite, SvgStyle } from './svgFactory';
import { AnchorPos } from './decorationRenderer';

export interface DeleteAnimatorDeps {
  renderer: { showBurst(editorId: string, anchor: AnchorPos, svg: ReturnType<typeof buildBurstSvg>, metrics: EditorMetrics): void };
  rng?: () => number;
}

export class DeleteAnimator {
  private settings: FancySettings | undefined;
  private rng: () => number;

  constructor(private deps: DeleteAnimatorDeps) {
    this.rng = deps.rng ?? Math.random;
  }

  updateSettings(s: FancySettings): void { this.settings = s; }

  dispose(): void { /* no timers held: flying deletes are gravity-only, self-expiring */ }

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
    const sprites: CharSprite[] = grid.map((g) => ({
      char: g.char, x: g.x, y: g.y, path: simulateGravity(s.animation.gravity, this.rng),
    }));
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
