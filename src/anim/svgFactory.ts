import { BakedPath } from './physics';

export interface BuiltSvg {
  dataUri: string;
  width: number;
  height: number;
  offsetX: number;   // css left offset of the svg box relative to the anchor cell's top-left
  offsetY: number;   // css top offset, same
  durationMs: number;
}

export interface CharSprite { char: string; x: number; y: number; path: BakedPath }

export interface SvgStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  color: string;
  fontScale: number;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>'"]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === "'" ? '&apos;' : '&quot;');
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function wrap(inner: string, w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${round2(w)}" height="${round2(h)}" viewBox="0 0 ${round2(w)} ${round2(h)}">${inner}</svg>`;
}

function toDataUri(svg: string): string {
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
}

function textEl(cls: string, x: number, y: number, style: SvgStyle, char: string): string {
  return `<text class="${cls}" x="${round2(x)}" y="${round2(y)}" text-anchor="middle" dominant-baseline="central" ` +
    `font-family="${escapeXml(style.fontFamily)}" font-size="${style.fontSize}" fill="${escapeXml(style.color)}" ` +
    `style="transform-box: fill-box; transform-origin: center">${escapeXml(char)}</text>`;
}

// One SVG per delete burst: each sprite gets its own @keyframes from its baked path.
export function buildBurstSvg(sprites: CharSprite[], style: SvgStyle): BuiltSvg {
  const pad = 2 * style.fontSize;
  let minX = 0, minY = 0, maxX = 0, maxY = style.lineHeight;
  let durationSec = 0;
  for (const s of sprites) {
    durationSec = Math.max(durationSec, s.path.durationSec);
    for (const w of s.path.waypoints) {
      minX = Math.min(minX, s.x + w.x);
      minY = Math.min(minY, s.y + w.y);
      maxX = Math.max(maxX, s.x + w.x + style.fontSize * 0.6);
      maxY = Math.max(maxY, s.y + w.y + style.lineHeight);
    }
  }
  const width = maxX - minX + 2 * pad;
  const height = maxY - minY + 2 * pad;
  const originX = -minX + pad;   // svg-space x of anchor cell left
  const originY = -minY + pad;

  let css = '';
  let texts = '';
  sprites.forEach((s, i) => {
    const frames = s.path.waypoints.map((w) => {
      const pct = round2((w.t / durationSec) * 100);
      return `${pct}%{transform:translate(${round2(w.x)}px,${round2(w.y)}px) rotate(${round2(w.rotation)}rad);opacity:${round2(w.alpha)}}`;
    });
    const lastPct = round2((s.path.durationSec / durationSec) * 100);
    if (lastPct < 100) frames.push(`${round2(lastPct + 0.01)}%{opacity:0}`, `100%{opacity:0}`);
    css += `@keyframes k${i}{${frames.join('')}}\n.c${i}{animation:k${i} ${round2(durationSec)}s linear forwards}\n`;
    // char center inside its cell
    texts += textEl(`c${i}`, originX + s.x + style.fontSize * 0.3, originY + s.y + style.lineHeight / 2, style, s.char);
  });

  const svg = wrap(`<style>${css}</style>${texts}`, width, height);
  return {
    dataUri: toDataUri(svg),
    width, height,
    offsetX: minX - pad,
    offsetY: minY - pad,
    durationMs: Math.round(durationSec * 1000),
  };
}

// Ported key_drop.tscn "default" animation (values at 14px, scaled by fontScale).
export function buildStandardDropSvg(text: string, style: SvgStyle): BuiltSvg {
  const s = style.fontScale;
  const pad = 2 * style.fontSize;
  const travel = { x0: -8 * s, y0: -11.5 * s, x1: 13.7 * s, y1: 9 * s };
  const width = Math.abs(travel.x1 - travel.x0) + text.length * style.fontSize * 0.6 + 2 * pad;
  const height = Math.abs(travel.y1 - travel.y0) + style.lineHeight + 2 * pad;
  const originX = pad + Math.max(0, -travel.x0);
  const originY = pad + Math.max(0, -travel.y0);
  const css =
    `@keyframes drop{0%{transform:translate(${round2(travel.x0)}px,${round2(travel.y0)}px);opacity:0.588}` +
    `100%{transform:translate(${round2(travel.x1)}px,${round2(travel.y1)}px);opacity:0}}` +
    `.d{animation:drop 0.5s cubic-bezier(0.2,0.6,0.4,1) forwards}`;
  const el =
    `<text class="d" x="${round2(originX)}" y="${round2(originY + style.lineHeight / 2)}" ` +
    `dominant-baseline="central" font-family="${escapeXml(style.fontFamily)}" font-size="${style.fontSize}" ` +
    `fill="${escapeXml(style.color)}" style="transform-box: fill-box; transform-origin: center">${escapeXml(text)}</text>`;
  return {
    dataUri: toDataUri(wrap(`<style>${css}</style>${el}`, width, height)),
    width, height,
    offsetX: -originX,
    offsetY: -originY,
    durationMs: 500,
  };
}

// Ported key_balloon.gd phases.
export function buildBalloonSvg(char: string, style: SvgStyle, phase: 'float' | 'drop'): BuiltSvg {
  const s = style.fontScale;
  const pad = 2 * style.fontSize;
  const rise = 25 * s, fall = 10 * s, bobAmp = 3 * s;
  const width = style.fontSize + 2 * pad;
  const height = rise + fall + style.lineHeight + 2 * pad;
  const originX = width / 2;
  const originY = pad + rise + style.lineHeight / 2;

  let css: string;
  let durationMs: number;
  if (phase === 'float') {
    css =
      `@keyframes rise{0%{transform:translateY(0);opacity:0}25%{opacity:0}100%{transform:translateY(${round2(-rise)}px);opacity:1}}` +
      `@keyframes bob{0%{transform:translateY(0) scale(0.8,0.8)}25%{transform:translateY(${round2(-bobAmp)}px) scale(0.6,1)}` +
      `50%{transform:translateY(0) scale(1.2,0.9)}75%{transform:translateY(${round2(bobAmp)}px) scale(0.8,0.8)}100%{transform:translateY(0) scale(0.8,0.8)}}` +
      `.rise{animation:rise 0.4s cubic-bezier(0.65,0,0.35,1) forwards}` +
      `.bob{animation:bob 1.6s ease-in-out 0.4s infinite}`;
    durationMs = 0; // caller keeps it alive until word-complete
  } else {
    css =
      `@keyframes fall{0%{transform:translateY(${round2(-rise)}px)}100%{transform:translateY(${round2(fall)}px)}}` +
      `@keyframes squish{0%{transform:scale(1,1);opacity:1}45%{transform:scale(1.3,0.5);opacity:1}100%{transform:scale(0.1,2);opacity:0}}` +
      `.fall{animation:fall 0.4s cubic-bezier(0.65,0,0.35,1) forwards}` +
      `.squish{animation:squish 0.45s cubic-bezier(0.65,0,0.35,1) forwards}`;
    durationMs = 450;
  }
  const outerCls = phase === 'float' ? 'rise' : 'fall';
  const innerCls = phase === 'float' ? 'bob' : 'squish';
  const inner =
    `<style>${css}</style>` +
    `<g class="${outerCls}" style="transform-box: fill-box; transform-origin: center">` +
    textEl(innerCls, originX, originY, style, char) +
    `</g>`;
  return {
    dataUri: toDataUri(wrap(inner, width, height)),
    width, height,
    offsetX: -originX + style.fontSize * 0.3,
    offsetY: -(pad + rise) - style.lineHeight / 2,
    durationMs,
  };
}
