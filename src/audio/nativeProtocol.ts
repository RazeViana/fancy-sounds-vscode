import { HostToWebviewMessage } from './messages';

export const NATIVE_AUDIO_PROTOCOL = 1;

export interface NativeSoundPath { id: string; path: string }
export interface NativeAssetFailure { id: string; message: string }
export interface NativeAssetResult {
  generation: number;
  loaded: string[];
  failed: NativeAssetFailure[];
}

export type NativeCommand =
  | { type: 'loadAssets'; generation: number; sounds: NativeSoundPath[] }
  | { type: 'upsertAssets'; generation: number; sounds: NativeSoundPath[] }
  | { type: 'setMasterGain'; gain: number }
  | { type: 'setMuted'; muted: boolean }
  | Extract<HostToWebviewMessage, { type: 'play' }>
  | { type: 'stop' };

export type NativeResponse =
  | { type: 'ready'; protocol: number }
  | ({ type: 'assetsReady' } & NativeAssetResult)
  | { type: 'error'; fatal: boolean; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonEmptyString);
}

function isFailureArray(value: unknown): value is NativeAssetFailure[] {
  return Array.isArray(value) && value.every((item) =>
    isRecord(item) && isNonEmptyString(item.id) && typeof item.message === 'string');
}

export function parseNativeResponse(value: unknown): NativeResponse | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined;
  switch (value.type) {
    case 'ready':
      return value.protocol === NATIVE_AUDIO_PROTOCOL
        ? { type: 'ready', protocol: NATIVE_AUDIO_PROTOCOL }
        : undefined;
    case 'assetsReady':
      if (!Number.isSafeInteger(value.generation) || Number(value.generation) < 1
          || !isStringArray(value.loaded) || !isFailureArray(value.failed)) {
        return undefined;
      }
      return {
        type: 'assetsReady',
        generation: Number(value.generation),
        loaded: value.loaded,
        failed: value.failed,
      };
    case 'error':
      return typeof value.fatal === 'boolean' && typeof value.message === 'string'
        ? { type: 'error', fatal: value.fatal, message: value.message }
        : undefined;
    default:
      return undefined;
  }
}
