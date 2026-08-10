# Cross-Platform Miniaudio Audio Host Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Fancy Editor Sounds play immediately after VS Code starts on Windows and macOS while preserving the overlapping rapid-repeat sound behavior from commit `bb00eb25bb013749f04ffb29d8880897926d8dca`.

**Architecture:** The extension host starts one packaged native child process and sends it newline-delimited JSON. A single portable C implementation uses miniaudio's WASAPI/Core Audio backends, predecoded asset prototypes, and a bounded pool of independent voices; the existing webview remains the Linux and emergency fallback player.

**Tech Stack:** TypeScript/Node.js 18, C11, miniaudio v0.11.25, cJSON v1.7.19, MSVC, Apple Clang, VS Code VSIX platform targets, GitHub Actions.

## Global Constraints

- Version every manifest and lockfile as `0.1.6` before packaging.
- Pin miniaudio exactly to `v0.11.25`; vendor it and its MIT No Attribution license in the repository.
- Pin cJSON exactly to `v1.7.19`; vendor it and its MIT license so JSON parsing is Unicode- and escape-safe without a runtime dependency.
- Do not download an executable or library at extension activation time. Every runtime file must be inside the VSIX.
- Build exactly `win32-x64`, `win32-arm64`, `darwin-x64`, and `darwin-arm64` native packages.
- `retrigger: true` always allocates an independent voice and never stops an earlier voice in the same group.
- `retrigger: false` suppresses a play only while that group has an active voice.
- Cap live native voices at 64 and recycle only the oldest voice when the cap is full.
- Do not use Chromium/Electron autoplay flags, PowerShell/WPF, or `/usr/bin/afplay`.
- Keep Linux and permanent native-host failure on the existing Web Audio fallback.
- Per the user's direction, add no automated tests and run no unit, integration, lifecycle, or audio-timing test suites. Build, type-check production code, package, and inspect artifacts only.
- Leave the untracked `.claude/` directory untouched and unstaged.

---

## File Structure

### Native source and vendored dependencies

- `native/vendor/miniaudio/miniaudio.h` — pinned upstream single-header audio engine.
- `native/vendor/miniaudio/LICENSE` — miniaudio MIT No Attribution license.
- `native/vendor/cjson/cJSON.c` — pinned JSON parser implementation.
- `native/vendor/cjson/cJSON.h` — pinned JSON parser API.
- `native/vendor/cjson/LICENSE` — cJSON MIT license.
- `native/audio-host/protocol.h` — parsed command types and response writer declarations.
- `native/audio-host/protocol.c` — strict JSON-line parsing, validation, escaping, and protocol responses.
- `native/audio-host/player.h` — opaque player API used by the command loop.
- `native/audio-host/player.c` — miniaudio device, asset generations, atomic asset swaps, and 64-voice playback pool.
- `native/audio-host/main.c` — stdin command loop and coordination between protocol and player.

### Build and release

- `scripts/build-native.mjs` — validates a VS Code target, discovers MSVC/Apple Clang, and builds one helper into `media/native/<target>/`.
- `scripts/package-target.mjs` — builds one target, creates its platform VSIX, and rejects packages with a missing or mismatched helper.
- `.github/workflows/package-native.yml` — four-target build/package matrix.
- `.gitignore` — ignores generated native binaries and `artifacts/`.
- `.vscodeignore` — excludes native source, build scripts, workflows, and non-runtime development files from VSIX packages.
- `package.json` / `package-lock.json` — version `0.1.6` and target-aware build/package commands.
- `THIRD-PARTY-NOTICES.md` — miniaudio and cJSON attribution/version records.

### Extension runtime

- `src/audio/nativeProtocol.ts` — TypeScript command/response types and runtime response guards.
- `src/audio/nativeAudioHost.ts` — shared native-host interface, asset result types, and packaged-binary path selection.
- `src/audio/miniaudioHost.ts` — child lifecycle, readiness, generations, settings replay, one restart, and permanent failure callback.
- `src/extension.ts` — eager sound-bank loading, transactional native readiness, native decode fallback, and webview fallback wiring.
- `src/audio/audioBackend.ts` — continues to prefer a ready native sink and switch permanently to the webview after terminal failure.
- `media/webview/audioHost.js` — restore the `bb00eb2` independent-source Web Audio semantics for Linux/fallback.

### Removed legacy implementation

- `src/audio/windowsAudioHost.ts`
- `src/audio/macAudioHost.ts`
- `media/native/windowsAudioHost.ps1`
- `test/unit/windowsAudioHost.test.ts`
- `test/unit/windowsAudioHostRuntime.test.ts`
- `test/unit/helpers/windowsAudioHostRuntime.ts`
- `test/unit/macAudioHost.test.ts`

The four obsolete platform-host tests are deleted with the implementations they import. `test/unit/audioHostRuntime.test.ts` is restored to its `bb00eb2` contents so it no longer asserts the rejected stop-and-replace behavior, but no tests are executed.

---

### Task 1: Vendor Dependencies and Create the Target-Aware Native Build

**Files:**

- Create: `native/vendor/miniaudio/miniaudio.h`
- Create: `native/vendor/miniaudio/LICENSE`
- Create: `native/vendor/cjson/cJSON.c`
- Create: `native/vendor/cjson/cJSON.h`
- Create: `native/vendor/cjson/LICENSE`
- Create: `native/audio-host/main.c`
- Create: `scripts/build-native.mjs`
- Modify: `.gitignore`
- Modify: `package.json`
- Modify: `THIRD-PARTY-NOTICES.md`

**Interfaces:**

- Consumes: the target string passed after `npm run build:native -- --target <target>`.
- Produces: `media/native/<target>/fancy-audio-host.exe` on Windows or `media/native/<target>/fancy-audio-host` on macOS.

- [ ] **Step 1: Vendor immutable upstream files**

Download raw files from the exact `v0.11.25` miniaudio tag and `v1.7.19` cJSON tag. Keep their upstream license text unmodified. Record the tag and source URL in `THIRD-PARTY-NOTICES.md`:

```markdown
## miniaudio v0.11.25

`native/vendor/miniaudio/miniaudio.h` comes from
https://github.com/mackron/miniaudio/tree/v0.11.25 and is used under the
MIT No Attribution option reproduced in `native/vendor/miniaudio/LICENSE`.

## cJSON v1.7.19

`native/vendor/cjson/` comes from
https://github.com/DaveGamble/cJSON/tree/v1.7.19 and is used under the MIT
license reproduced in `native/vendor/cjson/LICENSE`.
```

- [ ] **Step 2: Add a minimal portable helper entry point**

Create `native/audio-host/main.c` with miniaudio implementation in exactly one translation unit. The first buildable form initializes the playback engine, writes protocol version 1 readiness, accepts `stop`, and cleanly uninitializes:

```c
#define MINIAUDIO_IMPLEMENTATION
#include "../vendor/miniaudio/miniaudio.h"
#include "../vendor/cjson/cJSON.h"

#include <stdio.h>
#include <string.h>

int main(void) {
    ma_engine engine;
    if (ma_engine_init(NULL, &engine) != MA_SUCCESS) {
        fputs("{\"type\":\"error\",\"fatal\":true,\"message\":\"audio device initialization failed\"}\n", stdout);
        fflush(stdout);
        return 1;
    }
    fputs("{\"type\":\"ready\",\"protocol\":1}\n", stdout);
    fflush(stdout);

    char line[1024];
    while (fgets(line, sizeof(line), stdin) != NULL) {
        cJSON *root = cJSON_Parse(line);
        const cJSON *type = root == NULL ? NULL : cJSON_GetObjectItemCaseSensitive(root, "type");
        const int stopping = cJSON_IsString(type) && strcmp(type->valuestring, "stop") == 0;
        cJSON_Delete(root);
        if (stopping) break;
    }

    ma_engine_uninit(&engine);
    return 0;
}
```

- [ ] **Step 3: Implement `scripts/build-native.mjs`**

Accept only the four target names and map them to these build settings:

```js
const targets = {
  'win32-x64':  { platform: 'win32', vcvars: 'x64',       exe: 'fancy-audio-host.exe' },
  'win32-arm64': { platform: 'win32', vcvars: 'x64_arm64', exe: 'fancy-audio-host.exe' },
  'darwin-x64':  { platform: 'darwin', arch: 'x86_64', exe: 'fancy-audio-host' },
  'darwin-arm64': { platform: 'darwin', arch: 'arm64',  exe: 'fancy-audio-host' },
};
```

On Windows, locate `vswhere.exe`, resolve the latest installation containing `Microsoft.VisualStudio.Component.VC.Tools.x86.x64`, call `VC/Auxiliary/Build/vcvarsall.bat`, and compile with:

```text
cl /nologo /std:c11 /O2 /W4 /WX /D_CRT_SECURE_NO_WARNINGS
   native\audio-host\main.c native\vendor\cjson\cJSON.c
   /Fe:media\native\<target>\fancy-audio-host.exe
```

On macOS, invoke Apple Clang with:

```text
cc -std=c11 -O2 -Wall -Wextra -Werror -Wno-deprecated-declarations -arch <x86_64|arm64>
   native/audio-host/main.c native/vendor/cjson/cJSON.c
   -framework CoreAudio -framework AudioToolbox -framework CoreFoundation
   -lpthread -lm -ldl -o media/native/<target>/fancy-audio-host
```

Use `spawnSync` with argument arrays except for the required Windows developer-environment batch invocation. Delete only the four known generated helper paths before compiling and set mode `0755` on the macOS result.
Ad-hoc sign the macOS result with `codesign --force --sign -` so Apple Silicon
can launch the packaged child without requiring a developer certificate.

- [ ] **Step 4: Add build entry points and generated-file ignores**

Add:

```json
"build:native": "node scripts/build-native.mjs"
```

Append these exact ignore rules:

```gitignore
artifacts/
media/native/win32-*/fancy-audio-host.exe
media/native/darwin-*/fancy-audio-host
```

- [ ] **Step 5: Build the Windows x64 helper**

Run:

```powershell
npm run build:native -- --target win32-x64
```

Expected: MSVC exits 0 and creates `media/native/win32-x64/fancy-audio-host.exe`. Do not execute the helper or run a test suite.

- [ ] **Step 6: Commit the build foundation**

```powershell
git add .gitignore package.json THIRD-PARTY-NOTICES.md native scripts/build-native.mjs
git commit -m "build: add bundled miniaudio helper toolchain"
```

---

### Task 2: Implement the Native Protocol, Asset Store, and Overlapping Voice Pool

**Files:**

- Create: `native/audio-host/protocol.h`
- Create: `native/audio-host/protocol.c`
- Create: `native/audio-host/player.h`
- Create: `native/audio-host/player.c`
- Modify: `native/audio-host/main.c`
- Modify: `scripts/build-native.mjs`

**Interfaces:**

- Consumes: protocol v1 `loadAssets`, `upsertAssets`, `setMasterGain`, `setMuted`, `play`, and `stop` JSON lines.
- Produces: `ready`, `assetsReady`, and structured `error` JSON lines.
- Produces: `audio_player_create`, `audio_player_replace_assets`, `audio_player_upsert_assets`, `audio_player_set_master_gain`, `audio_player_set_muted`, `audio_player_play`, and `audio_player_destroy`.

- [ ] **Step 1: Define parsed protocol types**

Create `protocol.h` with owned strings so paths, ids, and groups remain valid after cJSON is released:

```c
typedef struct {
    char *id;
    char *path;
} audio_asset_input;

typedef struct {
    unsigned long long generation;
    audio_asset_input *sounds;
    size_t sound_count;
} audio_asset_batch;

typedef struct {
    char *id;
    char *group;
    float gain;
    float playback_rate;
    int retrigger;
} audio_play_request;

typedef enum {
    AUDIO_COMMAND_LOAD_ASSETS,
    AUDIO_COMMAND_UPSERT_ASSETS,
    AUDIO_COMMAND_SET_MASTER_GAIN,
    AUDIO_COMMAND_SET_MUTED,
    AUDIO_COMMAND_PLAY,
    AUDIO_COMMAND_STOP
} audio_command_kind;

typedef struct {
    audio_command_kind kind;
    union {
        audio_asset_batch assets;
        audio_play_request play;
        float master_gain;
        int muted;
    } value;
} audio_command;

int protocol_parse_command(const char *line, audio_command *out, char *error, size_t error_size);
void protocol_free_command(audio_command *command);
void protocol_write_ready(void);
void protocol_write_assets_ready(unsigned long long generation,
    const char *const *loaded, size_t loaded_count,
    const char *const *failed_ids, const char *const *failed_messages, size_t failed_count);
void protocol_write_error(int fatal, const char *message);
```

- [ ] **Step 2: Parse and validate every command in `protocol.c`**

Use cJSON and reject invalid types, empty `id`/`group`/`path`, non-finite numbers, a generation below 1, and more than 256 sounds in one batch. Clamp play gain to `[0, 4]`, playback rate to `[0.25, 4]`, and master gain to `[0, 1]`. Unknown command types and malformed JSON call:

```c
protocol_write_error(0, "invalid protocol command");
```

Build response objects with cJSON and print them using `cJSON_PrintUnformatted`; never interpolate ids, paths, or decoder messages into raw JSON source.

- [ ] **Step 3: Define the opaque player API**

Create `player.h`:

```c
#define AUDIO_MAX_VOICES 64

typedef struct audio_player audio_player;
typedef void (*audio_asset_result_fn)(void *user_data, const char *id, int loaded, const char *message);

audio_player *audio_player_create(char *error, size_t error_size);
void audio_player_replace_assets(audio_player *player, const audio_asset_batch *batch,
    audio_asset_result_fn result, void *user_data);
void audio_player_upsert_assets(audio_player *player, const audio_asset_batch *batch,
    audio_asset_result_fn result, void *user_data);
void audio_player_set_master_gain(audio_player *player, float gain);
void audio_player_set_muted(audio_player *player, int muted);
void audio_player_play(audio_player *player, const audio_play_request *request);
void audio_player_destroy(audio_player *player);
```

- [ ] **Step 4: Implement decoded prototypes and retirement in `player.c`**

Use these ownership records:

```c
typedef struct audio_asset {
    char *id;
    ma_sound prototype;
    unsigned int voice_refs;
    int retired;
    struct audio_asset *next;
} audio_asset;

typedef struct {
    ma_sound sound;
    audio_asset *asset;
    char *group;
    unsigned long long serial;
    int active;
} audio_voice;

struct audio_player {
    ma_engine engine;
    audio_asset *assets;
    audio_asset *retired_assets;
    audio_voice voices[AUDIO_MAX_VOICES];
    unsigned long long next_serial;
    float master_gain;
    int muted;
};
```

Load prototypes synchronously with:

```c
ma_sound_init_from_file(
    &player->engine,
    path,
    MA_SOUND_FLAG_DECODE | MA_SOUND_FLAG_NO_SPATIALIZATION,
    NULL,
    NULL,
    &asset->prototype);
```

For a full replacement, decode the complete candidate mapping first. Swap in
all successfully decoded candidates together, retain the prior same-id mapping
for any candidate that failed to decode, and retire only replaced assets or ids
absent from the requested batch. Then emit `assetsReady`. For an upsert, decode
each candidate before replacing only that id. Keep a retired prototype allocated
while `voice_refs > 0`; release it immediately after the last copied voice is
reclaimed.

- [ ] **Step 5: Implement exact `bb00eb2` voice behavior**

Before each play, reclaim voices for which `ma_sound_at_end()` is true. For `retrigger: false`, scan active voices for an equal group and return if one exists. Otherwise use a free slot or the active slot with the smallest serial, uninitializing only that one oldest voice.

Initialize each new voice independently:

```c
ma_sound_init_copy(&player->engine, &asset->prototype, 0, NULL, &voice->sound);
ma_sound_set_volume(&voice->sound, request->gain);
ma_sound_set_pitch(&voice->sound, request->playback_rate);
voice->asset = asset;
voice->group = duplicate_string(request->group);
voice->serial = player->next_serial++;
voice->active = 1;
asset->voice_refs++;
ma_sound_start(&voice->sound);
```

Never scan for and stop same-group voices when `retrigger` is true. Apply global settings without rebuilding voices:

```c
ma_engine_set_volume(&player->engine, player->muted ? 0.0f : player->master_gain);
```

- [ ] **Step 6: Replace the minimal loop with the complete command loop**

Have `main.c` call `protocol_parse_command`, dispatch every command to `audio_player`, gather per-asset results for `protocol_write_assets_ready`, and break only on `stop` or EOF. Device initialization failure emits a fatal error and exits nonzero; individual decode/play failures emit nonfatal errors and continue.

Use a dynamically growing input buffer capped at 8 MiB per line so valid Unicode custom paths are not truncated and unbounded input cannot exhaust memory.

- [ ] **Step 7: Compile the complete Windows x64 helper**

Update the native compiler inputs to include `main.c`, `protocol.c`, `player.c`, and `cJSON.c`, then run:

```powershell
npm run build:native -- --target win32-x64
```

Expected: warning-as-error compilation succeeds and replaces the helper artifact. Do not execute it.

- [ ] **Step 8: Commit the native player**

```powershell
git add native/audio-host scripts/build-native.mjs
git commit -m "feat: add overlapping miniaudio voice host"
```

---

### Task 3: Add the TypeScript Protocol and Recovering Child-Process Host

**Files:**

- Create: `src/audio/nativeProtocol.ts`
- Create: `src/audio/miniaudioHost.ts`
- Modify: `src/audio/nativeAudioHost.ts`

**Interfaces:**

- Consumes: `LoadedSoundAsset[]`, `HostToWebviewMessage`, helper stdout/stderr, `Logger`, and a permanent-failure callback.
- Produces: `MiniaudioHost.start(): Promise<void>`, `setAssets(): Promise<NativeAssetResult>`, `upsertAssets(): Promise<NativeAssetResult>`, `post()`, and `dispose()`.
- Produces: `resolveNativeAudioHostPath(extensionPath, platform, arch): string | undefined`.

- [ ] **Step 1: Define protocol types and response guards**

Create `nativeProtocol.ts` with these public shapes:

```ts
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

export function parseNativeResponse(value: unknown): NativeResponse | undefined;
```

The guard must validate all nested arrays and fields and reject non-safe generations, nonfinite numbers, unknown types, or `ready.protocol !== 1`.

- [ ] **Step 2: Expand the host contract and resolve the packaged helper**

Change `NativeAudioHost` to:

```ts
export interface NativeAudioHost extends AudioSink {
  start(): Promise<void>;
  setAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult>;
  upsertAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult>;
  dispose(): void;
}
```

Map supported platform/architecture pairs to:

```ts
const relativeHelpers = {
  'win32-x64': ['media', 'native', 'win32-x64', 'fancy-audio-host.exe'],
  'win32-arm64': ['media', 'native', 'win32-arm64', 'fancy-audio-host.exe'],
  'darwin-x64': ['media', 'native', 'darwin-x64', 'fancy-audio-host'],
  'darwin-arm64': ['media', 'native', 'darwin-arm64', 'fancy-audio-host'],
} as const;
```

Return `undefined` for Linux, ia32, and unknown architectures instead of trying to spawn an incompatible artifact.

- [ ] **Step 3: Implement the child state machine in `miniaudioHost.ts`**

Use these states and constructor surface:

```ts
type HostState = 'idle' | 'starting' | 'loading' | 'ready' | 'recovering' | 'failed' | 'disposed';

export interface MiniaudioHostOptions {
  executablePath: string;
  log: Logger;
  onPermanentFailure(error: Error): void;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

export class MiniaudioHost implements NativeAudioHost {
  constructor(options: MiniaudioHostOptions);
  start(): Promise<void>;
  setAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult>;
  upsertAssets(assets: LoadedSoundAsset[]): Promise<NativeAssetResult>;
  post(message: HostToWebviewMessage): void;
  dispose(): void;
}
```

Spawn with `{ shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }`. Resolve `start()` only after a valid `ready` response. Buffer stdout until newline, pass parsed lines through `parseNativeResponse`, and route stderr to the log without treating diagnostics as protocol.

- [ ] **Step 4: Make asset generations transactional**

Store a map of the latest full asset snapshot, increment `generation` for every set/upsert call, and return a promise settled only by the matching `assetsReady`. If a newer request supersedes an older pending generation, reject the older promise with `Native asset generation superseded` so no promise hangs.

`setAssets` sends `loadAssets`; `upsertAssets` first merges the paths into the snapshot and sends `upsertAssets`. Do not expose the host as ready to callers until the initial full-load promise resolves.

- [ ] **Step 5: Replay state during one automatic recovery**

Always cache the latest `setMasterGain` and `setMuted` values. On the first unexpected error/exit after a successful start:

1. move to `recovering` and discard play commands;
2. spawn one replacement child;
3. wait for `ready`;
4. send the latest full asset snapshot as a new `loadAssets` generation;
5. wait for its `assetsReady`;
6. resend gain and mute;
7. return to `ready`.

On another child failure, move to `failed`, reject all pending operations, and call `onPermanentFailure` exactly once. Never queue or replay `play` commands received while the state is not `ready`.

- [ ] **Step 6: Implement clean shutdown**

On `dispose`, write `stop` when possible, end stdin, and schedule a kill after 500 ms. Clear the timer on exit. Mark the state `disposed` before closing pipes so the expected exit cannot trigger recovery.

- [ ] **Step 7: Type-check production runtime without running tests**

Run:

```powershell
npx tsc --noEmit --strict --target ES2022 --module commonjs --esModuleInterop --skipLibCheck src/audio/nativeProtocol.ts src/audio/nativeAudioHost.ts src/audio/miniaudioHost.ts
```

Expected: exit 0. Do not invoke Mocha or the VS Code integration runner.

- [ ] **Step 8: Commit the TypeScript host**

```powershell
git add src/audio/nativeProtocol.ts src/audio/nativeAudioHost.ts src/audio/miniaudioHost.ts
git commit -m "feat: manage the bundled native audio host"
```

---

### Task 4: Wire Transactional Startup and Restore Independent Web Audio Voices

**Files:**

- Modify: `src/extension.ts`
- Modify: `src/audio/audioBackend.ts`
- Modify: `media/webview/audioHost.js`
- Modify: `test/unit/audioHostRuntime.test.ts`
- Delete: `src/audio/windowsAudioHost.ts`
- Delete: `src/audio/macAudioHost.ts`
- Delete: `media/native/windowsAudioHost.ps1`
- Delete: `test/unit/windowsAudioHost.test.ts`
- Delete: `test/unit/windowsAudioHostRuntime.test.ts`
- Delete: `test/unit/helpers/windowsAudioHostRuntime.ts`
- Delete: `test/unit/macAudioHost.test.ts`

**Interfaces:**

- Consumes: `resolveNativeAudioHostPath`, `MiniaudioHost`, `SoundBank`, `AudioBackendCoordinator`, and webview readiness messages.
- Produces: a native backend activated only after device readiness and default asset acknowledgement; cached webview assets for Linux/permanent fallback.

- [ ] **Step 1: Load the sound bank independently of the Explorer view**

Refactor the audio section of `activate()` around one cached bank state:

```ts
let currentAssets: LoadedSoundAsset[] = [];
let currentMapping: Partial<Record<ActionId, string[]>> = {};

async function rebuildSoundBank(): Promise<LoadedSoundAsset[]> {
  const { assets, mapping } = await bank.buildAssets(settings);
  currentAssets = assets;
  currentMapping = mapping;
  engine.setMapping(mapping);
  postWebviewInit();
  return assets;
}

function postWebviewInit(): void {
  provider.post({
    type: 'init',
    sounds: currentAssets.map(({ id, base64 }) => ({ id, base64 })),
    masterGain: engine.masterGainLinear(),
    muted: !settings.enabled,
  });
}
```

Start it once during activation and retain the promise:

```ts
const initialAssetsPromise = rebuildSoundBank();
```

The provider's `ready` handler calls `backend.webviewReady(...)` and
`postWebviewInit()`; it must not rebuild the bank or delay native startup.

- [ ] **Step 2: Start and activate the packaged helper transactionally**

Resolve the helper path for `process.platform` and `process.arch`. When present:

```ts
const initialAssets = await initialAssetsPromise;
await host.start();
const result = await host.setAssets(initialAssets);
await applyNativeAssetFailures(result.failed);
backend.nativeReady(host);
log.info(`${process.platform}-${process.arch} native audio host ready`);
```

The permanent-failure callback logs/shows one warning and calls `backend.nativeFailed()`. Initial spawn/device/load failure does the same without retry loops outside `MiniaudioHost`. Unsupported platforms wait for the webview as before.

- [ ] **Step 3: Handle native custom-asset decode failures without disabling the host**

Share the existing custom-id parsing logic between native `assetsReady.failed` and webview `decodeResult`. For `c:<action>#<index>`, load that action's default assets, upsert them into both backends, and replace `currentMapping[action]` with the default ids. For `p:` preview ids, show the current preview warning. For a failed default id, log its message and retain other mappings.

Await native default upserts before marking initial native startup ready. A failed `.ogg` custom sound follows this path because stock miniaudio decodes WAV, MP3, and FLAC; the extension keeps its documented fallback-to-default behavior rather than failing activation.

- [ ] **Step 4: Keep settings and sound-bank replacement coherent**

Settings updates continue through `engine.updateSettings`. When custom sounds change, call `rebuildSoundBank()`, await `nativeHost.setAssets(currentAssets)`, process its failures, and update the webview from the same generation. Preview upserts use `void nativeHost.upsertAssets(assets).then(...)` with errors logged, never an unhandled rejection.

- [ ] **Step 5: Restore the known-good Web Audio implementation**

Restore `media/webview/audioHost.js` and `test/unit/audioHostRuntime.test.ts` from `bb00eb25bb013749f04ffb29d8880897926d8dca`. Confirm the runtime has `playingUntil`, creates a new `AudioBufferSourceNode` on each retriggering play, and contains no `activeByGroup`, `requestGenerationByGroup`, or `stopVoice` logic.

This is a source restoration only; do not execute its automated test.

- [ ] **Step 6: Remove superseded platform implementations and their direct tests**

Delete the WPF/PowerShell host, the `afplay` host, the PowerShell script, and their four import-dependent test/helper files listed above. Remove all `WindowsAudioHost`, `MacAudioHost`, `powershell.exe`, `PresentationCore`, and `afplay` imports/references from runtime source.

- [ ] **Step 7: Build the extension bundle**

Run:

```powershell
npm run build
```

Expected: esbuild exits 0 and creates `dist/extension.js`. Do not run `npm test`, `test:unit`, or `test:integration`.

- [ ] **Step 8: Commit the activation and playback restoration**

```powershell
git add src media/webview/audioHost.js test/unit/audioHostRuntime.test.ts test/unit
git commit -m "fix: start native audio before the explorer view"
```

---

### Task 5: Package Four Platform VSIX Artifacts and Bump Version

**Files:**

- Create: `scripts/package-target.mjs`
- Create: `.github/workflows/package-native.yml`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `.vscodeignore`
- Modify: `README.md`

**Interfaces:**

- Consumes: `npm run package:target -- --target <target>`.
- Produces: `artifacts/fancy-editor-sounds-0.1.6-<target>.vsix` containing only the matching native helper.

- [ ] **Step 1: Bump the extension version**

Set all three package version fields to `0.1.6`:

```json
// package.json
"version": "0.1.6"

// package-lock.json root and packages[""]
"version": "0.1.6"
```

Use `npm install --package-lock-only --ignore-scripts` if a mechanical lockfile refresh is needed; do not upgrade dependencies.

- [ ] **Step 2: Create the target packaging script**

`package-target.mjs` accepts the same four-target map as the native builder, runs `build-native.mjs`, runs the production esbuild, and invokes:

```text
npx vsce package --target <target> --out artifacts/fancy-editor-sounds-0.1.6-<target>.vsix
```

Before building, remove only the four exact generated helper files so a stale binary cannot enter the wrong VSIX. After packaging, list ZIP entries with `tar -tf` on Windows or `unzip -Z1` on macOS and assert:

```js
const expected = `extension/media/native/${target}/${windows ? 'fancy-audio-host.exe' : 'fancy-audio-host'}`;
if (!entries.includes(expected)) throw new Error(`VSIX is missing ${expected}`);
const helpers = entries.filter((entry) => /extension\/media\/native\/.+\/fancy-audio-host(?:\.exe)?$/.test(entry));
if (helpers.length !== 1 || helpers[0] !== expected) throw new Error('VSIX contains a mismatched native helper');
```

- [ ] **Step 3: Add package scripts and runtime exclusions**

Use:

```json
"package": "node scripts/package-target.mjs",
"package:target": "node scripts/package-target.mjs"
```

Append to `.vscodeignore`:

```text
native/**
scripts/**
.github/**
artifacts/**
media/native/windowsAudioHost.ps1
```

Do not ignore `media/native/<target>/fancy-audio-host[.exe]`.

- [ ] **Step 4: Add the four-target GitHub Actions build matrix**

Create a manually runnable and tag-triggered workflow with these current hosted-runner labels:

```yaml
strategy:
  fail-fast: false
  matrix:
    include:
      - runner: windows-2025-vs2026
        target: win32-x64
      - runner: windows-2025-vs2026
        target: win32-arm64
      - runner: macos-26-intel
        target: darwin-x64
      - runner: macos-26
        target: darwin-arm64
```

Each job checks out the repository, sets up Node 22, runs `npm ci`, runs `npm run package:target -- --target ${{ matrix.target }}`, and uploads the single matching file from `artifacts/`.

- [ ] **Step 5: Document the packaged-helper behavior**

Update the README audio notes to state that Windows/macOS packages contain a native helper launched and owned by the extension, Linux uses Web Audio, no separate install is required, and custom OGG files that the native decoder rejects fall back to the mapped default sound with a warning.

- [ ] **Step 6: Build and inspect the local Windows x64 VSIX**

Run:

```powershell
npm run package:target -- --target win32-x64
```

Expected: the command exits 0 and creates `artifacts/fancy-editor-sounds-0.1.6-win32-x64.vsix`; its built-in inspection reports exactly one helper at `extension/media/native/win32-x64/fancy-audio-host.exe`.

- [ ] **Step 7: Inspect the production bundle for removed runtimes**

Run:

```powershell
rg -n "PresentationCore|powershell\.exe|/usr/bin/afplay|WindowsAudioHost|MacAudioHost" dist media/native src
```

Expected: no matches. This is static artifact inspection, not an audio or lifecycle test.

- [ ] **Step 8: Commit release packaging**

```powershell
git add package.json package-lock.json .vscodeignore README.md .github/workflows/package-native.yml scripts/package-target.mjs
git commit -m "chore: package native audio hosts for 0.1.6"
```

---

### Task 6: Final Build-Only Verification and Mainline Integration

**Files:**

- Inspect: `dist/extension.js`
- Inspect: `media/native/win32-x64/fancy-audio-host.exe`
- Inspect: `artifacts/fancy-editor-sounds-0.1.6-win32-x64.vsix`
- Inspect: the full Git diff from `main`.

**Interfaces:**

- Consumes: the completed commits from Tasks 1–5.
- Produces: a buildable Windows x64 VSIX for user testing and a branch ready to merge to `main`.

- [ ] **Step 1: Rebuild from current sources**

Run only:

```powershell
npm run build
npm run build:native -- --target win32-x64
npm run package:target -- --target win32-x64
```

Expected: all three commands exit 0. Do not run any test command and do not launch VS Code automatically.

- [ ] **Step 2: Verify release metadata and file scope**

Run:

```powershell
rg -n '"version": "0\.1\.6"' package.json package-lock.json
rg -n "MINIAUDIO_IMPLEMENTATION|AUDIO_MAX_VOICES 64|ma_sound_init_copy" native/audio-host
git diff --check main...HEAD
git status --short
```

Expected: three `0.1.6` version matches, the native semantics markers are present, the diff check is clean, and only generated ignored artifacts plus the existing untracked `.claude/` may remain outside commits.

- [ ] **Step 3: Review the auditable restoration diff**

Run:

```powershell
git diff --stat main...HEAD
git log --oneline main..HEAD
git diff bb00eb25bb013749f04ffb29d8880897926d8dca -- media/webview/audioHost.js
```

Expected: the webview diff is empty, legacy WPF/`afplay` files are deleted, native source/build/release files are added, and the design/plan plus implementation commits are listed.

- [ ] **Step 4: Integrate after build success**

Use the `superpowers:finishing-a-development-branch` skill. Following the user's standing instruction for this project, fast-forward or merge `codex/cross-platform-miniaudio` into `main`, push `main`, and remove the now-merged feature branch locally and remotely if it exists remotely. Do not delete `.claude/` or rewrite `main` history.

- [ ] **Step 5: Hand off the Windows artifact for manual testing**

Report the absolute path to `artifacts/fancy-editor-sounds-0.1.6-win32-x64.vsix`, the final commit hash, and that no automated or lifecycle tests were run. Ask the user to validate a fresh VS Code start, held typing, and held Backspace/Delete on Windows; the macOS VSIX artifacts will be produced by the pushed workflow for the user's macOS check.
