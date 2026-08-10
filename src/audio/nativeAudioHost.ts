import * as path from 'path';
import { AudioSink } from './audioEngine';
import { NativeAssetResult } from './nativeProtocol';
import { LoadedSoundAsset } from './soundBank';

export interface NativeAudioHost extends AudioSink {
  start(): Promise<void>;
  setAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult>;
  upsertAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult>;
  dispose(): void;
}

const relativeHelpers: Readonly<Record<string, readonly string[]>> = {
  'win32-x64': ['media', 'native', 'win32-x64', 'fancy-audio-host.exe'],
  'win32-arm64': ['media', 'native', 'win32-arm64', 'fancy-audio-host.exe'],
  'darwin-x64': ['media', 'native', 'darwin-x64', 'fancy-audio-host'],
  'darwin-arm64': ['media', 'native', 'darwin-arm64', 'fancy-audio-host'],
};

export function resolveNativeAudioHostPath(
  extensionPath: string,
  platform: NodeJS.Platform,
  arch: string,
): string | undefined {
  const parts = relativeHelpers[`${platform}-${arch}`];
  return parts ? path.join(extensionPath, ...parts) : undefined;
}

export function supportsNativeAudio(
  platform: NodeJS.Platform,
  arch: string = process.arch,
): boolean {
  return relativeHelpers[`${platform}-${arch}`] !== undefined;
}
