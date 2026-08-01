export type ActionId =
  | 'typing' | 'deleting' | 'selecting' | 'selectingWord' | 'selectingAll'
  | 'deselecting' | 'caretMoving' | 'undo' | 'redo' | 'copy' | 'paste' | 'save'
  | 'zapReached'
  | 'uiTabSwitch' | 'uiToggleOn' | 'uiToggleOff' | 'uiBreakpointOn' | 'uiBreakpointOff' | 'uiDebugStart' | 'uiDebugStop'
  | 'uiTaskSuccess' | 'uiTaskFail' | 'uiScrollTick';

export interface SoundDef {
  files: string[];               // file names inside media/sounds/
  volumeMultiplier: number;      // ported per-player multiplier
  category: 'codeEditor' | 'interface';
  toggleKey: string;             // settings key under codeEditor.sounds.* / interface.sounds.*
}

// Volumes/files ported 1:1 from plugin.gd initialize(); ui* rows are the
// adapted interface mapping from the spec (§3/§5).
export const SOUND_TABLE: Record<ActionId, SoundDef> = {
  typing:        { files: ['key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3', 'key-press-4.mp3'], volumeMultiplier: 0.7, category: 'codeEditor', toggleKey: 'typing' },
  deleting:      { files: ['key-delete.mp3'], volumeMultiplier: 0.85, category: 'codeEditor', toggleKey: 'deleting' },
  selecting:     { files: ['select-char.wav'], volumeMultiplier: 0.6, category: 'codeEditor', toggleKey: 'selecting' },
  selectingWord: { files: ['select-all.wav'], volumeMultiplier: 0.5, category: 'codeEditor', toggleKey: 'selectingWord' },
  selectingAll:  { files: ['select-word.wav'], volumeMultiplier: 1.0, category: 'codeEditor', toggleKey: 'selectingAll' },
  deselecting:   { files: ['deselect.wav'], volumeMultiplier: 0.5, category: 'codeEditor', toggleKey: 'deselecting' },
  caretMoving:   { files: ['key-movement.mp3'], volumeMultiplier: 0.2, category: 'codeEditor', toggleKey: 'caretMoving' },
  undo:          { files: ['key-invalid.wav'], volumeMultiplier: 1.0, category: 'codeEditor', toggleKey: 'undo' },
  redo:          { files: ['key-invalid.wav'], volumeMultiplier: 1.0, category: 'codeEditor', toggleKey: 'redo' },
  copy:          { files: ['check-on.wav'], volumeMultiplier: 0.4, category: 'codeEditor', toggleKey: 'copy' },
  paste:         { files: ['badge-dink-max.wav'], volumeMultiplier: 0.2, category: 'codeEditor', toggleKey: 'paste' },
  save:          { files: ['date-impact.wav'], volumeMultiplier: 0.18, category: 'codeEditor', toggleKey: 'save' },
  zapReached:    { files: ['select-char.wav'], volumeMultiplier: 0.3, category: 'codeEditor', toggleKey: 'zapReached' },
  uiTabSwitch:       { files: ['notch-tick.wav'], volumeMultiplier: 0.3, category: 'interface', toggleKey: 'tabSwitch' },
  uiToggleOn:        { files: ['check-on.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'terminalToggle' },
  uiToggleOff:       { files: ['check-off.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'terminalToggle' },
  uiBreakpointOn:    { files: ['check-on.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'breakpointToggle' },
  uiBreakpointOff:   { files: ['check-off.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'breakpointToggle' },
  uiDebugStart:      { files: ['osd-on.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'debugSession' },
  uiDebugStop:       { files: ['osd-off.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'debugSession' },
  uiTaskSuccess:     { files: ['submit-select.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'taskResult' },
  uiTaskFail:        { files: ['key-invalid.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'taskResult' },
  uiScrollTick:      { files: ['notch-tick-very-short.wav'], volumeMultiplier: 0.2, category: 'interface', toggleKey: 'scrollTick' },
};

export const ALL_ACTIONS = Object.keys(SOUND_TABLE) as ActionId[];

// Ported "should_overwrite_playing = false" behaviors.
export const NO_RETRIGGER: Set<ActionId> = new Set(['selecting', 'zapReached', 'uiScrollTick']);

export const BUILTIN_SOUND_FILES: string[] = [
  'badge-dink-max.wav', 'button-hover.wav', 'button-sidebar-hover-megashort.wav',
  'button-sidebar-hover.wav', 'button-sidebar-select.wav', 'check-off.wav', 'check-on.wav',
  'date-impact.wav', 'default-hover.wav', 'deselect.wav', 'key-confirm.mp3', 'key-delete.mp3',
  'key-invalid.wav', 'key-movement.mp3', 'key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3',
  'key-press-4.mp3', 'notch-tick-deeper.wav', 'notch-tick-short.wav', 'notch-tick-very-short.wav',
  'notch-tick.wav', 'osd-change.wav', 'osd-off.wav', 'osd-on.wav', 'select-all.wav',
  'select-char.wav', 'select-difficulty.wav', 'select-word.wav', 'submit-select.wav',
];
