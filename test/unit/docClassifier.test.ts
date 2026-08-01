import * as assert from 'assert';
import { classifyDocumentChange, getLine, SimpleChange } from '../../src/events/docClassifier';

const ch = (o: Partial<SimpleChange>): SimpleChange =>
  ({ rangeOffset: 0, rangeLength: 0, text: '', startLine: 0, startCharacter: 0, ...o });

describe('classifyDocumentChange (spec §4.2)', () => {
  it('undo/redo by reason, regardless of changes', () => {
    assert.strictEqual(classifyDocumentChange({ reason: 1, changes: [ch({ text: 'xyz' })] }, '', 4).kind, 'undo');
    assert.strictEqual(classifyDocumentChange({ reason: 2, changes: [ch({})] }, '', 4).kind, 'redo');
  });
  it('single visible char => typing with typedChar', () => {
    const c = classifyDocumentChange({ changes: [ch({ text: 'a', startCharacter: 3 })] }, 'abc', 4);
    assert.deepStrictEqual(c, { kind: 'typing', typedChar: 'a', changes: [ch({ text: 'a', startCharacter: 3 })] });
  });
  it('auto-closing pair "()" counts as typing of "("', () => {
    const c = classifyDocumentChange({ changes: [ch({ text: '()', startCharacter: 1 })] }, 'x', 4);
    assert.strictEqual(c.kind, 'typing');
    assert.strictEqual((c as { typedChar: string }).typedChar, '(');
  });
  it('Enter with auto-indent counts as typing of newline', () => {
    const c = classifyDocumentChange({ changes: [ch({ text: '\n    ' })] }, 'if x:', 4);
    assert.strictEqual(c.kind, 'typing');
    assert.strictEqual((c as { typedChar: string }).typedChar, '\n');
    const crlf = classifyDocumentChange({ changes: [ch({ text: '\r\n\t' })] }, 'if x:', 4);
    assert.strictEqual(crlf.kind, 'typing');
  });
  it('multi-char insert => paste', () => {
    assert.strictEqual(classifyDocumentChange({ changes: [ch({ text: 'hello' })] }, '', 4).kind, 'paste');
  });
  it('completion-accept (replace prefix with longer word) => paste', () => {
    const c = classifyDocumentChange({ changes: [ch({ rangeLength: 3, text: 'console' })] }, 'con', 4);
    assert.strictEqual(c.kind, 'paste');
  });
  it('deletion extracts removedText from prevText', () => {
    const prev = 'hello world';
    const c = classifyDocumentChange({ changes: [ch({ rangeOffset: 5, rangeLength: 6 })] }, prev, 4);
    assert.strictEqual(c.kind, 'deleting');
    assert.deepStrictEqual((c as { deletions: { removedText: string }[] }).deletions[0].removedText, ' world');
  });
  it('typing one char over a 3-char selection => deleting (net -2, Godot parity)', () => {
    const c = classifyDocumentChange({ changes: [ch({ rangeOffset: 0, rangeLength: 3, text: 'x' })] }, 'abc', 4);
    assert.strictEqual(c.kind, 'deleting');
    assert.strictEqual((c as { deletions: { removedText: string; insertedText: string }[] }).deletions[0].insertedText, 'x');
  });
  it('multi-cursor identical typing classifies as typing; mixed changes are silence', () => {
    const same = classifyDocumentChange(
      { changes: [ch({ text: 'a', rangeOffset: 0 }), ch({ text: 'a', rangeOffset: 10, startLine: 1 })] }, 'x\ny', 4);
    assert.strictEqual(same.kind, 'typing');
    assert.strictEqual((same as { changes: SimpleChange[] }).changes.length, 2);
    const mixed = classifyDocumentChange(
      { changes: [ch({ text: 'a' }), ch({ text: 'bb', rangeOffset: 5 })] }, 'xxxxxxx', 4);
    assert.strictEqual(mixed.kind, 'silence');
  });
  it('multi-cursor identical backspace => deleting with one DeletionInfo per change', () => {
    const c = classifyDocumentChange(
      { changes: [ch({ rangeOffset: 1, rangeLength: 1 }), ch({ rangeOffset: 4, rangeLength: 1, startLine: 1 })] },
      'ab\ncd', 4);
    assert.strictEqual(c.kind, 'deleting');
    assert.strictEqual((c as { deletions: unknown[] }).deletions.length, 2);
  });
  it('indent: tab inserts at column 0 across lines => indent with prev line texts', () => {
    const prev = 'one\ntwo\nthree';
    const c = classifyDocumentChange({ changes: [
      ch({ text: '\t', startLine: 1, startCharacter: 0, rangeOffset: 4 }),
      ch({ text: '\t', startLine: 2, startCharacter: 0, rangeOffset: 8 }),
    ] }, prev, 4);
    assert.deepStrictEqual(c, { kind: 'indent', lines: ['two', 'three'], anchorLine: 1 });
  });
  it('space-indent uses tabSize spaces; single space at col0 is typing not indent', () => {
    const spaces = classifyDocumentChange({ changes: [ch({ text: '    ', startCharacter: 0 })] }, 'one', 4);
    assert.strictEqual(spaces.kind, 'indent');
    const single = classifyDocumentChange({ changes: [ch({ text: ' ', startCharacter: 0 })] }, 'one', 4);
    assert.strictEqual(single.kind, 'typing');
  });
  it('equal-length replace and empty change list => silence', () => {
    assert.strictEqual(classifyDocumentChange({ changes: [ch({ rangeLength: 1, text: 'x' })] }, 'a', 4).kind, 'silence');
    assert.strictEqual(classifyDocumentChange({ changes: [] }, '', 4).kind, 'silence');
  });
  it('getLine helper', () => {
    assert.strictEqual(getLine('a\nbb\nccc', 1), 'bb');
    assert.strictEqual(getLine('a\r\nbb', 1), 'bb');
  });
});
