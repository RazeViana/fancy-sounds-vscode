import * as assert from 'assert';
import { buildBurstSvg, buildStandardDropSvg, buildBalloonSvg, escapeXml } from '../../src/anim/svgFactory';
import { BakedPath } from '../../src/anim/physics';

const style = { fontFamily: 'Consolas', fontSize: 14, lineHeight: 21, color: '#d4d4d4', fontScale: 1 };
const path = (pts: Array<[number, number, number]>): BakedPath => ({
  waypoints: pts.map(([t, x, y]) => ({ t, x, y, rotation: 0, alpha: 1 })),
  durationSec: pts[pts.length - 1][0],
});

function decode(uri: string): string {
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'));
  return Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
}

describe('svgFactory', () => {
  it('escapeXml escapes &<>\'"', () => {
    assert.strictEqual(escapeXml(`<&>'"`), '&lt;&amp;&gt;&apos;&quot;');
  });
  it('burst svg contains one text element and keyframes per sprite; duration is max', () => {
    const svg = buildBurstSvg([
      { char: 'a', x: 0, y: 0, path: path([[0, 0, 0], [1, 50, -30]]) },
      { char: '<', x: 8.4, y: 0, path: path([[0, 0, 0], [2, 100, 40]]) },
    ], style);
    const xml = decode(svg.dataUri);
    assert.ok(xml.includes('@keyframes k0'));
    assert.ok(xml.includes('@keyframes k1'));
    assert.ok(xml.includes('&lt;'));
    assert.strictEqual(svg.durationMs, 2000);
    assert.ok((xml.match(/<text/g) ?? []).length === 2);
  });
  it('burst svg bounds cover waypoint extremes plus padding, offsets relative to anchor', () => {
    const svg = buildBurstSvg([{ char: 'x', x: 0, y: 0, path: path([[0, 0, 0], [1, 200, -100]]) }], style);
    // padding = 2*fontSize = 28
    assert.ok(svg.offsetX <= -28 + 1e-9);
    assert.ok(svg.offsetY <= -100 - 28 + 1e-9);
    assert.ok(svg.width >= 200 + 2 * 28);
    assert.ok(svg.height >= 100 + 21 + 2 * 28 - 1); // travel + one line height + padding
  });
  it('standard drop svg has 500ms duration and fading keyframes', () => {
    const svg = buildStandardDropSvg('abc', style);
    const xml = decode(svg.dataUri);
    assert.strictEqual(svg.durationMs, 500);
    assert.ok(xml.includes('0.588'));
    assert.ok(xml.includes('abc'));
  });
  it('balloon float loops (infinite) while drop ends fixed at 450ms', () => {
    const float = buildBalloonSvg('q', style, 'float');
    assert.ok(decode(float.dataUri).includes('infinite'));
    const drop = buildBalloonSvg('q', style, 'drop');
    assert.strictEqual(drop.durationMs, 450);
    assert.ok(decode(drop.dataUri).includes('scale(1.3'));
  });
  it('fontScale scales geometry', () => {
    const big = buildStandardDropSvg('a', { ...style, fontSize: 28, fontScale: 2 });
    const xml = decode(big.dataUri);
    assert.ok(xml.includes('translate(-16px'));  // -8 * 2
  });
  it('all builders center text (text-anchor middle)', () => {
    const burst = decode(buildBurstSvg([{ char: 'a', x: 0, y: 0, path: path([[0, 0, 0], [1, 10, 10]]) }], style).dataUri);
    const drop = decode(buildStandardDropSvg('abc', style).dataUri);
    const balloon = decode(buildBalloonSvg('q', style, 'drop').dataUri);
    for (const xml of [burst, drop, balloon]) assert.ok(xml.includes('text-anchor="middle"'), xml.slice(0, 200));
  });
});
