import * as assert from 'assert';
import { InterfaceEventListener, InterfaceEventSources, SCROLL_THROTTLE_MS } from '../../src/events/interfaceEvents';
import { ActionId } from '../../src/actions';
import { nullLogger } from '../../src/log';

type H<T> = (e: T) => void;

function makeSources() {
  const handlers: Record<string, unknown> = {};
  const sources: InterfaceEventSources = {
    onDidChangeActiveTextEditor: (h) => { handlers.tab = h; },
    onDidOpenTerminal: (h) => { handlers.termOpen = h; },
    onDidCloseTerminal: (h) => { handlers.termClose = h; },
    onDidStartDebugSession: (h) => { handlers.dbgStart = h; },
    onDidTerminateDebugSession: (h) => { handlers.dbgStop = h; },
    onDidEndTaskProcess: (h) => { handlers.task = h; },
    onDidChangeBreakpoints: (h) => { handlers.bp = h; },
    onDidChangeVisibleRanges: (h) => { handlers.scroll = h; },
  };
  return { handlers, sources };
}

function setup() {
  const { handlers, sources } = makeSources();
  const played: Array<{ action: ActionId; rate?: number }> = [];
  let now = 10_000;
  const listener = new InterfaceEventListener(
    sources,
    { play: (action, opts) => played.push({ action, rate: opts?.playbackRate }) },
    nullLogger,
    () => now,
    () => 0.5,
  );
  return { handlers, played, advance: (ms: number) => { now += ms; }, listener };
}

describe('InterfaceEventListener', () => {
  it('tab switch plays uiTabSwitch with pitch in [1.0,1.1], skipping first/undefined', () => {
    const { handlers, played } = setup();
    (handlers.tab as H<{ id: string } | undefined>)({ id: 'a' });   // first: silent baseline
    (handlers.tab as H<{ id: string } | undefined>)(undefined);      // silent
    (handlers.tab as H<{ id: string } | undefined>)({ id: 'b' });
    assert.deepStrictEqual(played.map((p) => p.action), ['uiTabSwitch']);
    assert.ok(Math.abs((played[0].rate ?? 0) - 1.05) < 1e-9); // rng 0.5
  });
  it('terminal, debug, task, breakpoint mappings', () => {
    const { handlers, played } = setup();
    (handlers.termOpen as H<void>)(undefined as void);
    (handlers.termClose as H<void>)(undefined as void);
    (handlers.dbgStart as H<void>)(undefined as void);
    (handlers.dbgStop as H<void>)(undefined as void);
    (handlers.task as H<{ exitCode: number | undefined }>)({ exitCode: 0 });
    (handlers.task as H<{ exitCode: number | undefined }>)({ exitCode: 1 });
    (handlers.task as H<{ exitCode: number | undefined }>)({ exitCode: undefined });
    (handlers.bp as H<{ addedCount: number; removedCount: number }>)({ addedCount: 1, removedCount: 0 });
    (handlers.bp as H<{ addedCount: number; removedCount: number }>)({ addedCount: 0, removedCount: 2 });
    assert.deepStrictEqual(played.map((p) => p.action), [
      'uiToggleOn', 'uiToggleOff', 'uiDebugStart', 'uiDebugStop',
      'uiTaskSuccess', 'uiTaskFail', 'uiTaskFail', 'uiBreakpointOn', 'uiBreakpointOff',
    ]);
  });
  it('scroll ticks respect direction pitch and 60ms throttle per listener', () => {
    const { handlers, played, advance } = setup();
    const scroll = handlers.scroll as H<{ editorId: string; topLine: number }>;
    scroll({ editorId: 'e', topLine: 10 });        // baseline, no sound
    advance(100);
    scroll({ editorId: 'e', topLine: 12 });        // down
    assert.deepStrictEqual(played.map((p) => p.action), ['uiScrollTick']);
    assert.ok(Math.abs((played[0].rate ?? 0) - 0.85) < 1e-9);  // down: rand(0.8,0.9) rng .5
    scroll({ editorId: 'e', topLine: 14 });        // throttled (0ms later)
    assert.strictEqual(played.length, 1);
    advance(SCROLL_THROTTLE_MS);
    scroll({ editorId: 'e', topLine: 9 });         // up after throttle
    assert.strictEqual(played.length, 2);
    assert.ok(Math.abs((played[1].rate ?? 0) - 1.05) < 1e-9);  // up: rand(1.0,1.1)
    advance(100);
    scroll({ editorId: 'e', topLine: 9 });         // no movement => silent
    assert.strictEqual(played.length, 2);
  });
});
