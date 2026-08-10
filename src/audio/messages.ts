export interface SoundAsset { id: string; base64: string }

export type HostToWebviewMessage =
  | { type: 'init'; sounds: SoundAsset[]; masterGain: number; muted: boolean }
  | { type: 'upsertSounds'; sounds: SoundAsset[] }
  | { type: 'play'; id: string; group: string; gain: number; playbackRate: number; retrigger: boolean }
  | { type: 'setMasterGain'; gain: number }
  | { type: 'setMuted'; muted: boolean };

export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'decodeResult'; id: string; ok: boolean; error?: string }
  | { type: 'toggleMuteRequest' }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };
