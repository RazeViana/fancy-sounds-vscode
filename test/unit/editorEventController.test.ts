import * as assert from 'assert';
import { EditorEventController, ControllerSources } from '../../src/events/editorEventController';
import { DocChangeEvent } from '../../src/events/docClassifier';
import { ActionId } from '../../src/actions';
import { EditorMetrics } from '../../src/anim/metrics';
import { nullLogger } from '../../src/log';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'C', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };

function setup() {
  const handlers: Record<string, Function> = {};
  const sources: ControllerSources = {
    onDocChange: (h) => { handlers.doc = h; },
    onSelectionChange: (h) => { handlers.sel = h; },
    onWillSave: (h) => { handlers.save = h; },
    onDocClosed: (h) => { handlers.closed = h; },
  };
  const played: Array<{ action: ActionId; rate?: number }> = [];
  const deletions: string[] = [];
  const indents: string[][] = [];
  const noted: string[] = [];
  const typed: Array<{ char: string; line: number; character: number }> = [];
  let completions = 0;
  let now = 100_000;
  const controller = new EditorEventController(sources, {
    player: { play: (a, o) => played.push({ action: a, rate: o?.playbackRate }) },
    deleteAnimator: {
      onDeletion: (_e, ds) => deletions.push(ds.map((d) => d.removedText).join('|')),
      onIndent: (_e, lines) => indents.push(lines),
      noteAction: (a) => noted.push(a),
    },
    typingAnimator: {
      onTyped: (_e, char, line, character) => typed.push({ char, line, character }),
      completeWord: () => completions++,
    },
    getMetrics: () => metrics,
    getCharColor: () => '#fff',
    log: nullLogger,
    nowMs: () => now,
    rng: () => 0.5,
  });
  const doc = (event: DocChangeEvent, prevText: string, over: Record<string, unknown> = {}) =>
    (handlers.doc as Function)({
      uri: 'file:///a.ts', event, prevTextProvider: () => prevText,
      isActiveEditor: true, editorId: 'e1', tabSize: 4, ...over,
    });
  const sel = (over: Record<string, unknown>) =>
    (handlers.sel as Function)({
      uri: 'file:///a.ts', kind: 1, length: 0, isEmpty: true, activeLine: 0,
      activeCharacter: 0, text: '', docLength: 100, editorId: 'e1', ...over,
    });
  return { handlers, played, deletions, indents, noted, typed, completions: () => completions, controller, doc, sel, advance: (ms: number) => { now += ms; } };
}

const ch = (o: Partial<{ rangeOffset: number; rangeLength: number; text: string; startLine: number; startCharacter: number }>) =>
  ({ rangeOffset: 0, rangeLength: 0, text: '', startLine: 0, startCharacter: 0, ...o });

describe('EditorEventController', () => {
  it('typing plays typing sound and spawns balloon at the change position', () => {
    const { doc, played, typed } = setup();
    doc({ changes: [ch({ text: 'a', startLine: 2, startCharacter: 5 })] }, 'prev');
    assert.deepStrictEqual(played.map((p) => p.action), ['typing']);
    assert.deepStrictEqual(typed, [{ char: 'a', line: 2, character: 5 }]);
  });
  it('whitespace typing completes the word instead of ballooning', () => {
    const { doc, completions, typed } = setup();
    doc({ changes: [ch({ text: ' ' })] }, 'prev');
    assert.strictEqual(completions(), 1);
    assert.strictEqual(typed.length, 0);
  });
  it('paste plays at rate 1.5 and completes word', () => {
    const { doc, played, completions } = setup();
    doc({ changes: [ch({ text: 'hello world' })] }, '');
    assert.deepStrictEqual(played, [{ action: 'paste', rate: 1.5 }]);
    assert.strictEqual(completions(), 1);
  });
  it('undo/redo play (redo at 1.1) and complete word', () => {
    const { doc, played, completions } = setup();
    doc({ reason: 1, changes: [ch({})] }, '');
    doc({ reason: 2, changes: [ch({})] }, '');
    assert.deepStrictEqual(played, [{ action: 'undo', rate: undefined }, { action: 'redo', rate: 1.1 }]);
    assert.strictEqual(completions(), 2);
  });
  it('deleting plays sound, animates removed text, completes word', () => {
    const { doc, played, deletions, completions } = setup();
    doc({ changes: [ch({ rangeOffset: 2, rangeLength: 3 })] }, 'abcdef');
    assert.deepStrictEqual(played.map((p) => p.action), ['deleting']);
    assert.deepStrictEqual(deletions, ['cde']);
    assert.strictEqual(completions(), 1);
  });
  it('indent animates lines and still ticks typing for the tab', () => {
    const { doc, played, indents } = setup();
    doc({ changes: [
      ch({ text: '\t', startLine: 0, startCharacter: 0 }),
      ch({ text: '\t', startLine: 1, startCharacter: 0, rangeOffset: 4 }),
    ] }, 'one\ntwo');
    assert.deepStrictEqual(indents, [['one', 'two']]);
    assert.deepStrictEqual(played.map((p) => p.action), ['typing']);
  });
  it('inactive editors are ignored', () => {
    const { doc, played } = setup();
    doc({ changes: [ch({ text: 'a' })] }, '', { isActiveEditor: false });
    assert.strictEqual(played.length, 0);
  });
  it('noteAction is called with the classified kind for accumulator reset', () => {
    const { doc, noted } = setup();
    doc({ changes: [ch({ text: 'a' })] }, '');
    doc({ changes: [ch({ rangeLength: 1 })] }, 'a');
    assert.deepStrictEqual(noted, ['typing', 'deleting']);
  });
  it('selection: kind undefined is skipped entirely', () => {
    const { sel, played } = setup();
    sel({ kind: undefined, activeLine: 5 });
    assert.strictEqual(played.length, 0);
  });
  it('caret move plays caretMoving and completes word; deselect likewise', () => {
    const { sel, played, completions } = setup();
    sel({ activeLine: 1 });                       // caret move
    sel({ length: 4, isEmpty: false, text: 'abcd' }); // grows selection (jump>1 kb => selectingAll)
    sel({ length: 0, isEmpty: true });            // deselect
    assert.deepStrictEqual(played.map((p) => p.action), ['caretMoving', 'selectingAll', 'deselecting']);
    assert.strictEqual(completions(), 2);         // caretMoving + deselecting
  });
  it('save plays only for manual reason on the active document', () => {
    const { handlers, played } = setup();
    (handlers.save as Function)({ reason: 2, isActiveDocument: true });
    (handlers.save as Function)({ reason: 1, isActiveDocument: false });
    (handlers.save as Function)({ reason: 1, isActiveDocument: true });
    assert.deepStrictEqual(played.map((p) => p.action), ['save']);
  });
  it('handleCopyCommand plays copy', () => {
    const { controller, played } = setup();
    controller.handleCopyCommand();
    assert.deepStrictEqual(played.map((p) => p.action), ['copy']);
  });
  it('selection state is kept per uri and cleared on close', () => {
    const { sel, handlers, played } = setup();
    sel({ length: 5, isEmpty: false, text: 'x'.repeat(5), uri: 'file:///b.ts' });
    (handlers.closed as Function)('file:///b.ts');
    sel({ length: 0, isEmpty: true, uri: 'file:///b.ts' });  // fresh state: no deselect (prev length 0)
    assert.deepStrictEqual(played.map((p) => p.action), ['selectingAll']); // 5-char jump from fresh state
  });
});
