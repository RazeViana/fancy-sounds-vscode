export interface EditorMetrics {
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  charWidth: number;
  tabSize: number;
  fontScale: number;
}

export function computeMetrics(
  get: <T>(section: string, key: string, def: T) => T,
  tabSize: number,
): EditorMetrics {
  const fontSize = get('editor', 'fontSize', 14);
  const fontFamily = get('editor', 'fontFamily', "Consolas, 'Courier New', monospace");
  const rawLineHeight = get('editor', 'lineHeight', 0);
  const lineHeight =
    rawLineHeight === 0 ? Math.round(1.5 * fontSize)
    : rawLineHeight <= 8 ? Math.round(rawLineHeight * fontSize)
    : Math.round(rawLineHeight);
  return {
    fontSize, fontFamily, lineHeight,
    charWidth: 0.6 * fontSize,       // same 0.6 approximation the Godot plugin uses
    tabSize,
    fontScale: fontSize / 14,
  };
}
