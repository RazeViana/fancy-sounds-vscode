export interface SoundAsset { id: string; base64: string }

export type HostToWebviewMessage =
  | { type: 'init'; sounds: SoundAsset[]; masterGain: number; muted: boolean; volumePercent: number }
  | { type: 'upsertSounds'; sounds: SoundAsset[] }
  | { type: 'play'; id: string; gain: number; playbackRate: number; retrigger: boolean }
  | { type: 'setMasterGain'; gain: number; volumePercent: number }
  | { type: 'setMuted'; muted: boolean };

export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'decodeResult'; id: string; ok: boolean; error?: string }
  | { type: 'setVolumeRequest'; percent: number }
  | { type: 'toggleMuteRequest' }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };
