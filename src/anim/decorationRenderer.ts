import { BuiltSvg } from './svgFactory';
import { EditorMetrics } from './metrics';

export interface AnchorPos { line: number; character: number }

export interface DecorationHandle {
  swap(svg?: BuiltSvg): void;
  dispose(): void;
  readonly disposed: boolean;
}

export interface RendererDeps {
  createDecoration(css: string): { key: unknown; dispose(): void };
  applyDecoration(key: unknown, editorId: string, anchor: AnchorPos): void;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
}

export const MAX_CONCURRENT_BURSTS = 60;

interface Live { dispose(): void; timer?: unknown }

export class DecorationRenderer {
  private bursts: Live[] = [];
  private persistents = new Set<DecorationHandle>();
  private setT: (cb: () => void, ms: number) => unknown;
  private clearT: (h: unknown) => void;

  constructor(private deps: RendererDeps) {
    this.setT = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearT = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  }

  get liveCount(): number { return this.bursts.length + this.persistents.size; }

  buildCss(anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): string {
    const left = anchor.character * metrics.charWidth + svg.offsetX;
    return `none; position: absolute; z-index: 1000; pointer-events: none; ` +
      `top: ${svg.offsetY}px; left: ${left}px; width: ${svg.width}px; height: ${svg.height}px; ` +
      `background: url('${svg.dataUri}') no-repeat; background-size: ${svg.width}px ${svg.height}px;`;
  }

  private create(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics) {
    const dec = this.deps.createDecoration(this.buildCss(anchor, svg, metrics));
    this.deps.applyDecoration(dec.key, editorId, anchor);
    return dec;
  }

  showBurst(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): void {
    const dec = this.create(editorId, anchor, svg, metrics);
    const live: Live = {
      dispose: () => {
        dec.dispose();
        if (live.timer !== undefined) this.clearT(live.timer);
        const i = this.bursts.indexOf(live);
        if (i >= 0) this.bursts.splice(i, 1);
      },
    };
    live.timer = this.setT(() => live.dispose(), svg.durationMs + 200);
    this.bursts.push(live);
    while (this.bursts.length > MAX_CONCURRENT_BURSTS) this.bursts[0].dispose();
  }

  showPersistent(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): DecorationHandle {
    let dec = this.create(editorId, anchor, svg, metrics);
    let disposed = false;
    const self = this;
    const handle: DecorationHandle = {
      get disposed() { return disposed; },
      swap(next?: BuiltSvg) {
        if (disposed) return;
        dec.dispose();
        if (next) dec = self.create(editorId, anchor, next, metrics);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        dec.dispose();
        self.persistents.delete(handle);
      },
    };
    this.persistents.add(handle);
    return handle;
  }

  disposeAll(): void {
    while (this.bursts.length > 0) this.bursts[0].dispose();
    for (const h of [...this.persistents]) h.dispose();
  }
}
