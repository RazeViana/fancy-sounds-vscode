import { ActionId, ALL_ACTIONS, SOUND_TABLE } from '../actions';
import { FancySettings } from '../settings';
import { SoundAsset } from './messages';
import { Logger } from '../log';

export interface LoadedSoundAsset extends SoundAsset { path: string }

export interface BankDeps {
  soundsDir: string;
  readFile(absPath: string): Promise<Uint8Array>;
  warn(message: string): void;
  log: Logger;
}

export interface BankResult { assets: LoadedSoundAsset[]; mapping: Partial<Record<ActionId, string[]>> }

const MAX_CUSTOM_BYTES = 5 * 1024 * 1024;

function joinPath(dir: string, file: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith(sep) ? dir + file : dir + sep + file;
}

function basename(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(i + 1) : p;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

export class SoundBank {
  private warnedPaths = new Set<string>();
  private byteCache = new Map<string, string>(); // abs path -> base64

  constructor(private deps: BankDeps) {}

  private resolvePath(spec: string): string {
    return spec.startsWith('builtin:')
      ? joinPath(this.deps.soundsDir, spec.slice('builtin:'.length))
      : spec;
  }

  private async readBase64(absPath: string, enforceLimit: boolean): Promise<string | undefined> {
    const cached = this.byteCache.get(absPath);
    if (cached !== undefined) return cached;
    try {
      const bytes = await this.deps.readFile(absPath);
      if (enforceLimit && bytes.byteLength > MAX_CUSTOM_BYTES) {
        throw new Error(`file exceeds 5 MB`);
      }
      const b64 = toBase64(bytes);
      this.byteCache.set(absPath, b64);
      return b64;
    } catch (e) {
      if (!this.warnedPaths.has(absPath)) {
        this.warnedPaths.add(absPath);
        this.deps.warn(`Fancy Editor Sounds: could not load "${basename(absPath)}" (${String(e)}). Using the default sound.`);
      }
      this.deps.log.warn(`sound load failed: ${absPath}: ${String(e)}`);
      return undefined;
    }
  }

  async buildAssets(s: FancySettings): Promise<BankResult> {
    const assets: LoadedSoundAsset[] = [];
    const mapping: Partial<Record<ActionId, string[]>> = {};

    for (const action of ALL_ACTIONS) {
      const override = s.customSounds[action];
      const specs: string[] | undefined =
        typeof override === 'string' ? [override] : Array.isArray(override) ? override : undefined;

      if (specs && specs.length > 0) {
        const ids: string[] = [];
        for (let i = 0; i < specs.length; i++) {
          const resolvedPath = this.resolvePath(specs[i]);
          const b64 = await this.readBase64(resolvedPath, true);
          if (b64 !== undefined) {
            const id = `c:${action}#${ids.length}`;
            assets.push({ id, base64: b64, path: resolvedPath });
            ids.push(id);
          }
        }
        if (ids.length > 0) {
          mapping[action] = ids;
          continue;
        }
        // every custom spec failed -> fall through to defaults
      }

      const ids: string[] = [];
      const files = SOUND_TABLE[action].files;
      for (let i = 0; i < files.length; i++) {
        const resolvedPath = joinPath(this.deps.soundsDir, files[i]);
        const b64 = await this.readBase64(resolvedPath, false);
        if (b64 !== undefined) {
          const id = `d:${action}#${i}`;
          assets.push({ id, base64: b64, path: resolvedPath });
          ids.push(id);
        }
      }
      mapping[action] = ids;
    }
    return { assets, mapping };
  }

  async buildDefaultAssetsFor(action: ActionId): Promise<{ assets: LoadedSoundAsset[]; ids: string[] }> {
    const assets: LoadedSoundAsset[] = [];
    const ids: string[] = [];
    const files = SOUND_TABLE[action].files;
    for (let i = 0; i < files.length; i++) {
      const resolvedPath = joinPath(this.deps.soundsDir, files[i]);
      const b64 = await this.readBase64(resolvedPath, false);
      if (b64 !== undefined) {
        const id = `d:${action}#${i}`;
        assets.push({ id, base64: b64, path: resolvedPath });
        ids.push(id);
      }
    }
    return { assets, ids };
  }

  async loadPreviewAsset(fileNameOrPath: string): Promise<LoadedSoundAsset | undefined> {
    const abs = /[\\/]/.test(fileNameOrPath)
      ? fileNameOrPath
      : joinPath(this.deps.soundsDir, fileNameOrPath);
    const b64 = await this.readBase64(abs, true);
    return b64 === undefined ? undefined : { id: `p:${basename(abs)}`, base64: b64, path: abs };
  }
}
