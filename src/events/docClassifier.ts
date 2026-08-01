export interface SimpleChange {
  rangeOffset: number;
  rangeLength: number;
  text: string;
  startLine: number;
  startCharacter: number;
}

export interface DocChangeEvent { reason?: 1 | 2; changes: SimpleChange[] }

export interface DeletionInfo {
  removedText: string;
  startLine: number;
  startCharacter: number;
  insertedText: string;
}

export type DocClassification =
  | { kind: 'silence' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'typing'; typedChar: string; changes: SimpleChange[] }
  | { kind: 'paste' }
  | { kind: 'deleting'; deletions: DeletionInfo[] }
  | { kind: 'indent'; lines: string[]; anchorLine: number };

const CLOSING_PAIR = new Set([')', ']', '}', '"', "'", '`']);

export function getLine(text: string, line: number): string {
  return (text.split('\n')[line] ?? '').replace(/\r$/, '');
}

function isIndentUnit(text: string, tabSize: number): boolean {
  return text === '\t' || (tabSize > 1 && text === ' '.repeat(tabSize));
}

export function classifyDocumentChange(
  ev: DocChangeEvent, prevText: string, tabSize: number,
): DocClassification {
  if (ev.reason === 1) return { kind: 'undo' };
  if (ev.reason === 2) return { kind: 'redo' };
  const changes = ev.changes;
  if (changes.length === 0) return { kind: 'silence' };

  // Indent burst: every change inserts one indent unit at column 0 (spec §4.2 + §6.5).
  if (changes.every((c) => c.rangeLength === 0 && c.startCharacter === 0 && isIndentUnit(c.text, tabSize))) {
    const sorted = [...changes].sort((a, b) => a.startLine - b.startLine);
    return {
      kind: 'indent',
      lines: sorted.map((c) => getLine(prevText, c.startLine)),
      anchorLine: sorted[0].startLine,
    };
  }

  // Multi-change: multi-cursor edits have identical text; anything else is tooling noise.
  if (changes.length > 1 && !changes.every((c) => c.text === changes[0].text && c.rangeLength === changes[0].rangeLength)) {
    return { kind: 'silence' };
  }

  const c = changes[0];
  const net = c.text.length - c.rangeLength;

  if (net > 0) {
    if (c.text.length === 1) return { kind: 'typing', typedChar: c.text, changes };
    if (c.rangeLength === 0 && c.text.length === 2 && CLOSING_PAIR.has(c.text[1])) {
      return { kind: 'typing', typedChar: c.text[0], changes };
    }
    if (/^\r?\n[ \t]*$/.test(c.text)) return { kind: 'typing', typedChar: '\n', changes };
    return { kind: 'paste' };
  }
  if (net < 0) {
    return {
      kind: 'deleting',
      deletions: changes.map((d) => ({
        removedText: prevText.substr(d.rangeOffset, d.rangeLength),
        startLine: d.startLine,
        startCharacter: d.startCharacter,
        insertedText: d.text,
      })),
    };
  }
  return { kind: 'silence' };
}
