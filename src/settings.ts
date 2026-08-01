import { ActionId, SOUND_TABLE } from './actions';

export type ConfigGetter = <T>(key: string, defaultValue: T) => T;

export interface FancySettings {
  enabled: boolean;
  volume: number;
  codeEditorEnabled: boolean;
  interceptCopy: boolean;
  codeEditorSounds: Record<string, boolean>;
  interfaceEnabled: boolean;
  interfaceVolume: number;
  interfaceSounds: Record<string, boolean>;
  animation: {
    enabled: boolean;
    standardDelete: boolean;
    flyingDelete: boolean;
    flyingStyle: 'zapToCaret' | 'gravity';
    typingBalloon: boolean;
    showDeletedOnTabbing: boolean;
    maxDeletedCharacters: number;
    characterColor: string;
    zap: { startingVelocity: number; steeringForce: number };
    gravity: {
      gravity: number; startForceMultiplier: number;
      startForceXMin: number; startForceXMax: number;
      startForceYMin: number; startForceYMax: number;
    };
  };
  customSounds: Record<string, string | string[]>;
  audioHostAutoReveal: boolean;
}

const CODE_TOGGLES = ['typing', 'deleting', 'selecting', 'selectingWord', 'selectingAll',
  'deselecting', 'caretMoving', 'undo', 'redo', 'copy', 'paste', 'save', 'zapReached'];
const UI_TOGGLES = ['tabSwitch', 'terminalToggle', 'debugSession', 'taskResult',
  'breakpointToggle', 'scrollTick'];

export function readSettingsFrom(get: ConfigGetter): FancySettings {
  const codeEditorSounds: Record<string, boolean> = {};
  for (const k of CODE_TOGGLES) codeEditorSounds[k] = get(`codeEditor.sounds.${k}`, true);
  const interfaceSounds: Record<string, boolean> = {};
  for (const k of UI_TOGGLES) interfaceSounds[k] = get(`interface.sounds.${k}`, true);

  return {
    enabled: get('enabled', true),
    volume: get('volume', 50),
    codeEditorEnabled: get('codeEditor.enabled', true),
    interceptCopy: get('codeEditor.interceptCopyKeybinding', true),
    codeEditorSounds,
    interfaceEnabled: get('interface.enabled', true),
    interfaceVolume: get('interface.volume', 100),
    interfaceSounds,
    animation: {
      enabled: get('animation.enabled', true),
      standardDelete: get('animation.standardDelete', false),
      flyingDelete: get('animation.flyingDelete', true),
      flyingStyle: get<'zapToCaret' | 'gravity'>('animation.flyingStyle', 'zapToCaret'),
      typingBalloon: get('animation.typingBalloon', true),
      showDeletedOnTabbing: get('animation.showDeletedOnTabbing', true),
      maxDeletedCharacters: Math.max(0, Math.min(200, get('animation.maxDeletedCharacters', 25))),
      characterColor: get('animation.characterColor', ''),
      zap: {
        startingVelocity: get('animation.zap.startingVelocity', 1000),
        steeringForce: get('animation.zap.steeringForce', 5000),
      },
      gravity: {
        gravity: get('animation.gravity.gravity', 10),
        startForceMultiplier: get('animation.gravity.startForceMultiplier', 1),
        startForceXMin: get('animation.gravity.startForceXMin', -600),
        startForceXMax: get('animation.gravity.startForceXMax', 100),
        startForceYMin: get('animation.gravity.startForceYMin', -500),
        startForceYMax: get('animation.gravity.startForceYMax', -200),
      },
    },
    customSounds: get<Record<string, string | string[]>>('customSounds', {}),
    audioHostAutoReveal: get('audioHost.autoReveal', true),
  };
}

export function isActionEnabled(s: FancySettings, action: ActionId): boolean {
  if (!s.enabled) return false;
  const def = SOUND_TABLE[action];
  if (def.category === 'codeEditor') {
    return s.codeEditorEnabled && s.codeEditorSounds[def.toggleKey] !== false;
  }
  return s.interfaceEnabled && s.interfaceSounds[def.toggleKey] !== false;
}
