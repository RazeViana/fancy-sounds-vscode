import { AudioSink } from './audioEngine';
import { LoadedSoundAsset } from './soundBank';

export interface NativeAudioHost extends AudioSink {
  start(): Promise<void>;
  setAssets(assets: LoadedSoundAsset[]): void;
  upsertAssets(assets: LoadedSoundAsset[]): void;
  dispose(): void;
}

export function supportsNativeAudio(platform: NodeJS.Platform): boolean {
  return platform === 'win32' || platform === 'darwin';
}
