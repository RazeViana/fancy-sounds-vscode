# Windows Native Audio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Fancy Sounds play immediately after every fresh Windows VS Code startup without requiring interaction with the Explorer webview.

**Architecture:** A persistent PowerShell process uses the built-in WPF `MediaPlayer` and receives newline-delimited JSON from a TypeScript `WindowsAudioHost`. `AudioEngine` keeps its existing sink contract; activation selects the native sink on Windows and retains the webview on other platforms or native-host failure.

**Tech Stack:** TypeScript, Node `child_process`, Windows PowerShell 5.1, WPF `PresentationCore`, Mocha/assert.

## Global Constraints

- Add no npm or downloaded binary dependencies.
- Use the native backend only on Windows; preserve the current webview backend elsewhere.
- Keep bundled WAV/MP3, custom sound, gain, playback-rate, overlap, mute, and non-retrigger behavior.
- Do not modify the user's uncommitted `package.json` repository URL or `.claude/` directory.

---

### Task 1: Preserve local paths in loaded sound assets

**Files:**
- Modify: `src/audio/soundBank.ts`
- Modify: `test/unit/soundBank.test.ts`

**Interfaces:**
- Produces: `LoadedSoundAsset { id: string; base64: string; path: string }`
- Produces: existing bank methods returning `LoadedSoundAsset` values without changing ids or fallback behavior.

- [ ] **Step 1: Write the failing tests**

Assert that a default asset path equals `path.join(soundsDir, 'key-press-1.mp3')`, a custom asset path equals the selected fixture, and a preview asset exposes its resolved path.

- [ ] **Step 2: Run the tests to verify RED**

Run: `npm.cmd run test:unit -- --grep "SoundBank"`
Expected: TypeScript errors because `path` is not part of `SoundAsset`.

- [ ] **Step 3: Add the loaded-asset type and populate paths**

Add:

```ts
export interface LoadedSoundAsset extends SoundAsset { path: string }
```

Every successful read must push `{ id, base64, path: absPath }`. Keep the existing base64 cache and fallback branches unchanged.

- [ ] **Step 4: Run the focused tests to verify GREEN**

Run: `npm.cmd run test:unit -- --grep "SoundBank"`
Expected: all SoundBank tests pass.

### Task 2: Implement the persistent native host protocol

**Files:**
- Create: `src/audio/windowsAudioHost.ts`
- Create: `media/native/windowsAudioHost.ps1`
- Create: `test/unit/windowsAudioHost.test.ts`

**Interfaces:**
- Consumes: `LoadedSoundAsset[]`, `HostToWebviewMessage`, `Logger`.
- Produces: `WindowsAudioHost.start(): Promise<void>`, `setAssets(assets: LoadedSoundAsset[]): void`, `post(message: HostToWebviewMessage): void`, and `dispose(): void`.
- Produces constructor dependencies for tests: injected `spawn` and `setTimeout` behavior.

- [ ] **Step 1: Write failing host tests**

Use an in-memory fake child with stdin/stdout/stderr/exit events. Verify:

```ts
await host.start(); // resolves only after stdout emits {"type":"ready"}
host.setAssets([{ id: 'd:typing#0', base64: 'ignored', path: 'C:\\sounds\\key.mp3' }]);
host.post({ type: 'play', id: 'd:typing#0', gain: 0.7, playbackRate: 1, retrigger: true });
```

The fake stdin must receive exact JSON lines for `assets` and `play`; `dispose()` must write `stop`, end stdin, and kill the process. A pre-ready error must reject `start()`, and a post-ready exit must call the fatal callback once.

- [ ] **Step 2: Run the tests to verify RED**

Run: `npm.cmd run test:unit -- --grep "WindowsAudioHost"`
Expected: compile failure because `windowsAudioHost.ts` does not exist.

- [ ] **Step 3: Implement the TypeScript process owner**

Spawn:

```ts
spawn('powershell.exe', [
  '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-STA', '-File', scriptPath,
], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
```

Parse newline-delimited stdout, resolve only on `{ type: 'ready' }`, log `{ type: 'error' }`, serialize commands with `JSON.stringify(command) + '\n'`, and make failure/disposal idempotent. Use a 5-second startup timeout.

- [ ] **Step 4: Implement the PowerShell player**

Load `PresentationCore`, emit `{"type":"ready"}`, then read commands with `[Console]::In.ReadLine()`. Maintain `id -> path`, master gain, mute, a maximum 32-player pool, and a one-second non-retrigger window. For play commands, create `System.Windows.Media.MediaPlayer`, call `Open([Uri]$path)`, clamp `Volume` to `0..1`, clamp `SpeedRatio` to `0.5..2`, then `Play()`. Close evicted players and all players on stop/EOF. Emit JSON errors without terminating the loop.

- [ ] **Step 5: Run focused tests and a protocol smoke test**

Run: `npm.cmd run test:unit -- --grep "WindowsAudioHost"`
Expected: all host tests pass.

Run the script with `{"type":"stop"}` piped to stdin.
Expected: first stdout line is `{"type":"ready"}`, exit code 0.

### Task 3: Select native playback during Windows activation

**Files:**
- Create: `src/audio/audioBackend.ts`
- Create: `test/unit/audioBackend.test.ts`
- Modify: `src/extension.ts`
- Modify: `src/commands/commands.ts` only if preview asset routing requires a callback signature adjustment.

**Interfaces:**
- Consumes: `AudioEngine`, `WindowsAudioHost`, webview sink, loaded assets, platform string.
- Produces: a small coordinator that tracks the active sink and prevents webview disposal from disconnecting an active native sink.

- [ ] **Step 1: Write failing coordinator tests**

Verify Windows native readiness makes `AudioEngine.ready` true without a webview; non-Windows uses the webview when it becomes ready; Windows startup failure uses an already-resolved webview; disposing the webview does not clear the native sink.

- [ ] **Step 2: Run the tests to verify RED**

Run: `npm.cmd run test:unit -- --grep "AudioBackend"`
Expected: compile failure because the coordinator does not exist.

- [ ] **Step 3: Implement the coordinator and activation wiring**

Call `engine.updateSettings(settings)` before starting either backend. On Windows, start `WindowsAudioHost`, set it as sink, mark ready, build assets, call `native.setAssets(assets)`, and set the mapping. Webview `ready` still receives base64 assets for UI/fallback but must not replace a working native sink. Native fatal failure switches to a resolved webview or marks the engine unready. Custom assets and previews must update both available backends. Skip audio-host auto-reveal when native audio is ready.

- [ ] **Step 4: Run focused and full unit tests**

Run: `npm.cmd run test:unit -- --grep "AudioBackend"`
Expected: focused tests pass.

Run: `npm.cmd run test:unit`
Expected: all tests pass.

### Task 4: Verify packaged behavior

**Files:**
- Modify only files needed to fix failures directly caused by Tasks 1-3.

- [ ] **Step 1: Verify syntax and compilation**

Run: `node --check media/webview/audioHost.js`
Run: `npm.cmd run compile-tests`
Expected: both exit 0.

- [ ] **Step 2: Verify production build and package contents**

Run: `npm.cmd run build`
Run: `npm.cmd run package`
Expected: both exit 0 and the VSIX contains `media/native/windowsAudioHost.ps1`.

- [ ] **Step 3: Install and test a fresh VS Code window**

Install the newly built VSIX with `code --install-extension <vsix> --force`, close all VS Code windows, open a fresh window, type in a text editor without clicking Fancy Sounds, and confirm typing audio plays. Check the Fancy Editor Sounds output log for `Windows native audio host ready` and no host errors.

- [ ] **Step 4: Commit implementation**

Stage only the native backend, its wiring, tests, and packaged script. Do not stage `package.json` or `.claude/`.

