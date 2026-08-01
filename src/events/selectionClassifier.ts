export interface SelPrevState {
  length: number;
  lastSelectionTimeMs: number;
  activeLine: number;
  activeCharacter: number;
}

export interface SelectionSnapshot {
  length: number;
  isEmpty: boolean;
  activeLine: number;
  activeCharacter: number;
  text: string;
}

export interface SelectionResult {
  action: 'selecting' | 'selectingWord' | 'selectingAll' | 'deselecting' | 'caretMoving' | 'none';
  playbackRate?: number;
  next: SelPrevState;
}

export const INITIAL_SEL_STATE: SelPrevState =
  { length: 0, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };

const SELECTION_COOLDOWN_MS = 25;           // ported: 0.025s
const rand = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

export function classifySelectionChange(
  prev: SelPrevState,
  snap: SelectionSnapshot,
  kind: 1 | 2 | 3 | undefined,
  nowMs: number,
  docLength: number,
  rng: () => number,
): SelectionResult {
  const pos = { activeLine: snap.activeLine, activeCharacter: snap.activeCharacter };

  if (!snap.isEmpty && snap.length > 0) {
    if (docLength > 0 && snap.length === docLength) {
      return { action: 'selectingAll', next: { ...prev, ...pos, length: snap.length } };
    }
    if (prev.length === 0 && kind === 2 && snap.length >= 2 && /^\w+$/.test(snap.text)) {
      return { action: 'selectingWord', next: { ...prev, ...pos, length: snap.length } };
    }
    if (snap.length !== prev.length) {
      const delta = Math.abs(snap.length - prev.length);
      if (delta > 1 && kind !== 2) {
        return { action: 'selectingAll', next: { ...prev, ...pos, length: snap.length } };
      }
      // Ported play_selection_sound: velocity & cooldown share lastSelectionTime.
      const dtSec = Math.max(0.001, (nowMs - prev.lastSelectionTimeMs) / 1000);
      const velocity = delta / dtSec;
      const pitch =
        (0.8 + Math.min(snap.length / 500, 0.25) + Math.min(velocity / 500, 0.25)) *
        rand(rng, 0.975, 1.025);
      if (nowMs - prev.lastSelectionTimeMs >= SELECTION_COOLDOWN_MS) {
        return {
          action: 'selecting', playbackRate: pitch,
          next: { ...pos, length: snap.length, lastSelectionTimeMs: nowMs },
        };
      }
      return { action: 'none', next: { ...prev, ...pos, length: snap.length } };
    }
    return { action: 'none', next: { ...prev, ...pos, length: snap.length } };
  }

  if (snap.isEmpty && prev.length > 0) {
    return { action: 'deselecting', next: { ...pos, length: 0, lastSelectionTimeMs: prev.lastSelectionTimeMs } };
  }
  if (snap.isEmpty && (snap.activeLine !== prev.activeLine || snap.activeCharacter !== prev.activeCharacter)) {
    return {
      action: 'caretMoving', playbackRate: rand(rng, 0.9, 1.0),
      next: { ...prev, ...pos, length: 0 },
    };
  }
  return { action: 'none', next: { ...prev, ...pos } };
}
