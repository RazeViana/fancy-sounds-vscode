# macOS Native Audio and Key-Repeat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Fancy Sounds work immediately after a fresh VS Code launch on macOS and make held-key sounds repeat at the same cadence as editor key-repeat events on every backend.

**Architecture:** Add an explicit action-level voice group to every play command. Each backend will restart the current voice for a retriggering group, suppress an already-active non-retriggering group, and still allow different groups to overlap. macOS will use a dependency-free native host that launches `/usr/bin/afplay`, while Windows keeps its WPF host and Linux keeps the webview fallback.

**Tech Stack:** TypeScript 5.4, Node.js 18 child processes and filesystem APIs, VS Code extension API, PowerShell/WPF `MediaPlayer`, browser Web Audio API, Mocha, Node `assert`, `vm`, esbuild, and `@vscode/vsce`.

## Global Constraints

- Preserve the user's existing uncommitted `package.json` repository URL edit and the untracked `.claude/` directory. Do not stage either as part of implementation commits.
- Follow test-driven development: add or tighten a test, observe the intended failure, implement the smallest behavior, then rerun the focused test.
- Keep audio paths as direct child-process arguments. Never build shell command strings from paths.
- Keep gain clamped to `0..1` and playback rate clamped to `0.5..2` in native hosts.
- Do not replace the Linux webview backend or add a binary/npm audio dependency.
- Bump both manifest versions from `0.1.3` to `0.1.4` because this changes extension behavior.
- Before each commit, inspect `git diff --cached` so the pre-existing repository URL change is not accidentally committed.

## File and Responsibility Map

- Modify `src/audio/messages.ts`: add the required `group` field to play messages.
- Modify `src/audio/audioEngine.ts`: derive stable groups for action and raw playback.
- Add `src/audio/nativeAudioHost.ts`: define the shared native-host lifecycle and supported-platform predicate.
- Add `src/audio/macAudioHost.ts`: own `afplay` lifecycle, asset paths, settings, and active group processes.
- Modify `src/audio/windowsAudioHost.ts`: implement the shared native-host interface.
- Modify `src/audio/audioBackend.ts`: accept native readiness on Windows and macOS.
- Modify `src/extension.ts`: construct and initialize the correct native host for `win32` or `darwin`.
- Modify `media/native/windowsAudioHost.ps1`: restart/suppress WPF players by group.
- Modify `media/webview/audioHost.js`: restart/suppress Web Audio sources by group.
- Modify `test/unit/audioEngine.test.ts`: verify action and raw group assignment.
- Modify `test/unit/editorEventController.test.ts`: lock in one typing request per rapid editor event.
- Modify `test/unit/windowsAudioHost.test.ts`: verify the group crosses the JSON-lines protocol.
- Modify `test/unit/audioHostRuntime.test.ts`: exercise restart, suppression, and overlap in the webview runtime.
- Add `test/unit/macAudioHost.test.ts`: exercise `afplay` startup, arguments, group semantics, cleanup, and failure paths with fakes.
- Modify `test/unit/audioBackend.test.ts`: verify Darwin native selection and Linux fallback.
- Modify `package.json` and `package-lock.json`: release version `0.1.4` only.

---

## Task 1: Add the Shared Voice-Group Contract

**Files:**

- Modify: `src/audio/messages.ts`
- Modify: `src/audio/audioEngine.ts`
- Modify: `test/unit/audioEngine.test.ts`
- Modify: `test/unit/editorEventController.test.ts`
- Modify: `test/unit/windowsAudioHost.test.ts`

**Interfaces:**

```ts
type PlayMessage = {
  type: 'play';
  id: string;
  group: string;
  gain: number;
  playbackRate: number;
  retrigger: boolean;
};
```

`AudioEngine.play(action)` must emit `group: action`. `AudioEngine.playRaw(id, ...)` must emit a group in the form ``raw:${id}`` so repeated previews replace only the same preview.

- [ ] **Step 1: Add failing group assertions to the engine tests**

In `test/unit/audioEngine.test.ts`, extend the existing action test and add a raw-play test:

```ts
assert.strictEqual((m as { group?: string }).group, 'paste');

it('raw playback uses an asset-specific voice group', () => {
  const { engine, posted } = makeEngine();
  engine.playRaw('p:preview', 0.4, 0.8);
  const message = posted[0] as Extract<HostToWebviewMessage, { type: 'play' }>;
  assert.strictEqual((message as { group?: string }).group, 'raw:p:preview');
});
```

- [ ] **Step 2: Add the rapid-event characterization test**

In `test/unit/editorEventController.test.ts`, send 12 one-character document events and assert that all 12 reach the player in order:

```ts
it('emits one typing request for every rapid character event', () => {
  const { doc, played } = setup();
  for (let i = 0; i < 12; i++) {
    doc({ changes: [ch({ text: 'a', rangeOffset: i, startCharacter: i })] }, 'a'.repeat(i));
  }
  assert.deepStrictEqual(played.map((entry) => entry.action), Array(12).fill('typing'));
});
```

This test protects the already-correct event rate while the engine/backend contract changes.

- [ ] **Step 3: Run the focused tests and confirm the group assertions fail**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/audioEngine.test.js out/test/unit/editorEventController.test.js
```

Expected: the new engine assertions see `undefined` instead of `paste` and `raw:p:preview`; the controller characterization still passes.

- [ ] **Step 4: Add the required message field and populate it at both call sites**

Change the play member of `HostToWebviewMessage` to include `group: string`, then update `AudioEngine`:

```ts
this.sink.post({
  type: 'play',
  id,
  group: action,
  gain: dbToLinear(db),
  playbackRate: opts?.playbackRate ?? 1,
  retrigger: !NO_RETRIGGER.has(action),
});
```

```ts
this.sink.post({
  type: 'play',
  id,
  group: `raw:${id}`,
  gain: gainLinear,
  playbackRate,
  retrigger: true,
});
```

- [ ] **Step 5: Update typed play fixtures to include the group**

In `test/unit/windowsAudioHost.test.ts`, add `group: 'typing'` to both the posted play command and its expected JSON object. This is a compile-time contract update; the Windows behavior changes in Task 2.

- [ ] **Step 6: Run the focused tests and type-check**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/audioEngine.test.js out/test/unit/editorEventController.test.js out/test/unit/windowsAudioHost.test.js
```

Expected: all focused tests pass.

- [ ] **Step 7: Commit the shared contract**

```powershell
git add src/audio/messages.ts src/audio/audioEngine.ts test/unit/audioEngine.test.ts test/unit/editorEventController.test.ts test/unit/windowsAudioHost.test.ts
git diff --cached
git commit -m "fix: group rapid audio retriggers"
```

---

## Task 2: Enforce Group Semantics in Windows and the Webview

**Files:**

- Modify: `media/native/windowsAudioHost.ps1`
- Modify: `media/webview/audioHost.js`
- Modify: `test/unit/audioHostRuntime.test.ts`

**Interfaces:**

Both runtimes consume the Task 1 play shape. Their policy must be identical:

```text
retrigger=true  + active same group -> stop old voice, start new voice
retrigger=false + active same group -> keep old voice, skip new voice
different group                    -> allow overlap
```

- [ ] **Step 1: Build a reusable Web Audio fake in the runtime test**

Refactor `test/unit/audioHostRuntime.test.ts` to keep the current startup test and add a harness that records buffer sources. The fake source must expose `start`, `stop`, `connect`, `disconnect`, `onended`, and `playbackRate.value`; the fake context must expose `state = 'running'`, `destination`, `createBufferSource`, `createGain`, `decodeAudioData`, and `resume`.

The harness should dispatch an `init`, dispatch messages through the registered `message` listener, and flush async playback with several `await Promise.resolve()` calls.

- [ ] **Step 2: Add failing webview group-policy tests**

Add these cases:

```ts
it('stops and replaces a retriggering voice in the same group', async () => {
  const runtime = setupRuntime();
  runtime.init(['key-a', 'key-b']);
  runtime.play({ id: 'key-a', group: 'typing', retrigger: true });
  await runtime.flush();
  runtime.play({ id: 'key-b', group: 'typing', retrigger: true });
  await runtime.flush();
  assert.strictEqual(runtime.sources.length, 2);
  assert.strictEqual(runtime.sources[0].stopCalls, 1);
  assert.strictEqual(runtime.sources[1].startCalls, 1);
});

it('allows different groups to overlap', async () => {
  const runtime = setupRuntime();
  runtime.init(['key', 'delete']);
  runtime.play({ id: 'key', group: 'typing', retrigger: true });
  await runtime.flush();
  runtime.play({ id: 'delete', group: 'deleting', retrigger: true });
  await runtime.flush();
  assert.strictEqual(runtime.sources.length, 2);
  assert.strictEqual(runtime.sources[0].stopCalls, 0);
});

it('suppresses a non-retriggering voice while its group is active', async () => {
  const runtime = setupRuntime();
  runtime.init(['select-a', 'select-b']);
  runtime.play({ id: 'select-a', group: 'selecting', retrigger: false });
  await runtime.flush();
  runtime.play({ id: 'select-b', group: 'selecting', retrigger: false });
  await runtime.flush();
  assert.strictEqual(runtime.sources.length, 1);
  assert.strictEqual(runtime.sources[0].startCalls, 1);
});
```

`setupRuntime().play` supplies `gain: 1` and `playbackRate: 1` around the shown fields. Every play fixture must include its explicit `group`.

- [ ] **Step 3: Run the runtime test and confirm the restart assertions fail**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/audioHostRuntime.test.js
```

Expected: the current id/timestamp logic does not stop the first same-group source and does not suppress across different asset ids in the same group.

- [ ] **Step 4: Replace webview timestamps with active group records**

In `media/webview/audioHost.js`, replace `playingUntil` with:

```js
const activeByGroup = new Map(); // group -> { source, gain }
```

Add a safe stop/disconnect helper. Before creating a source:

```js
const current = activeByGroup.get(msg.group);
if (current && !msg.retrigger) return;
if (current) stopVoice(current);
```

Store the new source after wiring it. Its `onended` handler must delete the group only when `activeByGroup.get(msg.group)?.source === src`; this prevents a stopped old source from clearing its replacement. On `init`, stop every active source before clearing the map.

- [ ] **Step 5: Change the PowerShell player records from asset gating to group gating**

In `media/native/windowsAudioHost.ps1`:

- Read `$group = [string]$command.group` and skip blank groups.
- Add `Group = $group` to each player record.
- Clean stale records before applying group policy.
- For `retrigger:true`, walk backward through `$players`, close/remove every record with the same group, then create the new player.
- For `retrigger:false`, suppress when the same group is still recorded as active. Key the existing bounded non-retrigger window by group rather than asset id so alternate files for one action cannot overlap.
- Keep the global `$maxPlayers = 32` protection for different-group overlap.

The restart loop should use the existing `Close-PlayerRecord` so both `Stop()` and `Close()` run before the next attack starts.

- [ ] **Step 6: Verify both runtimes and the Windows protocol**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/audioHostRuntime.test.js out/test/unit/windowsAudioHost.test.js
node --check media/webview/audioHost.js
powershell.exe -NoLogo -NoProfile -NonInteractive -Command "[void][scriptblock]::Create((Get-Content -Raw 'media/native/windowsAudioHost.ps1')); 'PowerShell syntax OK'"
```

Expected: all tests pass and both runtime files parse.

- [ ] **Step 7: Commit backend restart behavior**

```powershell
git add media/native/windowsAudioHost.ps1 media/webview/audioHost.js test/unit/audioHostRuntime.test.ts
git diff --cached
git commit -m "fix: restart active audio groups on repeat"
```

---

## Task 3: Add the Native macOS `afplay` Host

**Files:**

- Add: `src/audio/nativeAudioHost.ts`
- Add: `src/audio/macAudioHost.ts`
- Add: `test/unit/macAudioHost.test.ts`
- Modify: `src/audio/windowsAudioHost.ts`

**Interfaces:**

Add a VS Code-independent lifecycle contract:

```ts
export interface NativeAudioHost extends AudioSink {
  start(): Promise<void>;
  setAssets(assets: LoadedSoundAsset[]): void;
  upsertAssets(assets: LoadedSoundAsset[]): void;
  dispose(): void;
}

export function supportsNativeAudio(platform: NodeJS.Platform): boolean {
  return platform === 'win32' || platform === 'darwin';
}
```

Define injectable macOS adapters so tests never launch a real process:

```ts
export interface MacAudioChild {
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(): boolean;
}

interface MacAudioHostDeps {
  access?: (path: string, mode: number) => Promise<void>;
  spawn?: (command: string, args: string[]) => MacAudioChild;
}
```

- [ ] **Step 1: Add failing lifecycle and argument tests**

Create `test/unit/macAudioHost.test.ts` with fake `access`, fake `spawn`, and `EventEmitter` children. Cover:

- `start()` checks `/usr/bin/afplay` with executable access.
- `setAssets` resolves play ids to absolute paths.
- effective gain is `masterGain * message.gain`, clamped to `0..1`.
- playback rate is clamped to `0.5..2`.
- spawn receives direct arguments in this order:

```ts
['-v', '0.4', '-r', '1.25', '/sounds/key press.wav']
```

- muted playback does not spawn.
- a same-group retrigger kills the first child and spawns a replacement.
- a same-group non-retrigger request does not spawn a replacement.
- different groups stay alive together.
- an old child's late exit does not delete the newer group child.
- spawn errors are logged and do not clear other groups.
- `dispose()` kills all current children exactly once.
- failed executable access rejects `start()`.

- [ ] **Step 2: Run the focused test and confirm the module is missing**

Run:

```powershell
npm run compile-tests
```

Expected: TypeScript cannot resolve `../../src/audio/macAudioHost` or `MacAudioHost` is not yet implemented.

- [ ] **Step 3: Add the shared native-host contract**

Create `src/audio/nativeAudioHost.ts` with the interface and `supportsNativeAudio`. Update `WindowsAudioHost` to `implements NativeAudioHost`; no Windows lifecycle behavior should change in this step.

- [ ] **Step 4: Implement `MacAudioHost` minimally**

The host owns:

```ts
private readonly assets = new Map<string, string>();
private readonly activeByGroup = new Map<string, MacAudioChild>();
private masterGain = 1;
private muted = false;
private disposed = false;
```

Implementation rules:

- Default executable: `/usr/bin/afplay`.
- `start()` calls `access(executablePath, fsConstants.X_OK)` and rejects if unavailable.
- `setAssets` replaces the asset map; `upsertAssets` merges it.
- `post` handles only `play`, `setMasterGain`, and `setMuted`.
- A play with no asset, a blank group, mute enabled, or a disposed host is a no-op.
- Apply same-group policy before spawning.
- Spawn with `stdio: 'ignore'` and no shell. The injected adapter may accept only command/args, while the default closure owns the Node spawn options.
- On `error` or `exit`, remove the child only if it is still the current child for that group.
- Catch synchronous spawn failures, log them, and leave other groups untouched.
- `dispose()` is idempotent, kills all current children, and clears the map.

- [ ] **Step 5: Run the macOS host tests and related Windows tests**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/macAudioHost.test.js out/test/unit/windowsAudioHost.test.js
```

Expected: all native-host unit tests pass without executing `afplay` or PowerShell.

- [ ] **Step 6: Commit the macOS host**

```powershell
git add src/audio/nativeAudioHost.ts src/audio/macAudioHost.ts src/audio/windowsAudioHost.ts test/unit/macAudioHost.test.ts
git diff --cached
git commit -m "feat: add native macOS audio host"
```

---

## Task 4: Activate Native Audio on macOS with Webview Fallback

**Files:**

- Modify: `src/audio/audioBackend.ts`
- Modify: `src/extension.ts`
- Modify: `test/unit/audioBackend.test.ts`

**Interfaces:**

`AudioBackendCoordinator.nativeReady` must accept only platforms for which `supportsNativeAudio(platform)` is true. `extension.ts` must hold `NativeAudioHost | undefined` and choose a concrete host once during activation.

- [ ] **Step 1: Add failing Darwin coordinator tests**

In `test/unit/audioBackend.test.ts`, add:

```ts
it('makes macOS native audio ready without a webview', () => {
  const engine = new AudioEngine();
  const backend = new AudioBackendCoordinator(engine, 'darwin');
  backend.nativeReady(sink());
  assert.strictEqual(engine.ready, true);
  assert.strictEqual(backend.nativeActive, true);
});
```

Also call `nativeReady` on Linux before `webviewReady` in the Linux test and assert that Linux ignores it. This prevents accidentally enabling an unsupported native path.

- [ ] **Step 2: Run the coordinator test and confirm Darwin is rejected**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/audioBackend.test.js
```

Expected: the Darwin native-ready test fails because the current coordinator accepts only `win32`.

- [ ] **Step 3: Use the shared platform predicate in the coordinator**

Replace the inline Windows-only guard with:

```ts
if (!supportsNativeAudio(this.platform)) return;
```

Keep native preference and `nativeFailed()` fallback behavior unchanged.

- [ ] **Step 4: Generalize extension activation to `NativeAudioHost`**

In `src/extension.ts`:

- Change `nativeHost` from `WindowsAudioHost | undefined` to `NativeAudioHost | undefined`.
- Construct `WindowsAudioHost` on `win32` exactly as today.
- Construct `MacAudioHost` on `darwin`, passing `/usr/bin/afplay` and the extension logger.
- Use one common registration/start block for either concrete host.
- After `start()` resolves: call `backend.nativeReady(host)`, log the platform-specific readiness message, and `await pushAllAssets()`.
- On startup rejection: log one warning, call `backend.nativeFailed()`, and allow the existing webview provider/auto-reveal path to take over.
- Keep `nativeHost?.setAssets` and `nativeHost?.upsertAssets` shared across Windows and macOS.
- Keep Linux on the webview-only path.

The common shape should be:

```ts
if (nativeHost) {
  const host = nativeHost;
  context.subscriptions.push({ dispose: () => host.dispose() });
  void host.start().then(async () => {
    backend.nativeReady(host);
    log.info(`${process.platform} native audio host ready`);
    await pushAllAssets();
  }).catch((error) => {
    log.warn(`Native audio unavailable; using webview fallback: ${String(error)}`);
    backend.nativeFailed();
  });
}
```

- [ ] **Step 5: Verify coordinator behavior, compilation, and production bundling**

Run:

```powershell
npm run compile-tests
npx mocha out/test/unit/audioBackend.test.js out/test/unit/macAudioHost.test.js
npm run build
```

Expected: Darwin selects native audio, Linux rejects native audio, and esbuild bundles the new host without a `vscode` runtime import in its unit-testable modules.

- [ ] **Step 6: Commit platform activation**

```powershell
git add src/audio/audioBackend.ts src/extension.ts test/unit/audioBackend.test.ts
git diff --cached
git commit -m "fix: start native audio on macOS"
```

---

## Task 5: Release Version, Full Verification, and Packaging

**Files:**

- Modify: `package.json` (`version` only; preserve the user's repository URL edit)
- Modify: `package-lock.json` (top-level and root package versions only)
- Generate: `fancy-editor-sounds-0.1.4.vsix`

- [ ] **Step 1: Bump the release version**

Change:

```json
"version": "0.1.3"
```

to:

```json
"version": "0.1.4"
```

in `package.json`, `package-lock.json` top level, and `package-lock.json`'s `packages[""]` entry. Do not run a broad formatter.

- [ ] **Step 2: Run the complete automated verification**

Run fresh commands, not cached results:

```powershell
npm run test:unit
node --check media/webview/audioHost.js
npm run build
npm run test:integration
git diff --check
```

Expected: unit and integration tests pass, JavaScript parses, the production extension bundles, and Git reports no whitespace errors.

- [ ] **Step 3: Scan for incomplete implementation markers**

Run:

```powershell
rg -n "TODO|FIXME|placeholder|not implemented" src media test docs/superpowers/plans/2026-08-10-macos-audio-repeat.md
```

Review every match. The plan's explanatory text is allowed; implementation code must contain no newly introduced placeholder behavior.

- [ ] **Step 4: Package and inspect the VSIX**

Run:

```powershell
npm run package
tar -tf fancy-editor-sounds-0.1.4.vsix | Select-String "extension/dist/extension.js|extension/media/native/windowsAudioHost.ps1|extension/media/webview/audioHost.js|extension/media/sounds/"
```

Expected: `fancy-editor-sounds-0.1.4.vsix` exists and contains the bundled extension, Windows native script, webview runtime, and sound assets. `MacAudioHost` is included through `dist/extension.js`.

- [ ] **Step 5: Review the final diff against the approved design**

Check:

```powershell
git status --short
git diff -- src media test package.json package-lock.json
git log --oneline -6
```

Confirm all of the following:

- macOS startup does not depend on resolving or clicking the Explorer webview;
- a missing `/usr/bin/afplay` falls back to the webview;
- repeated typing/deleting restarts only the same action group;
- different actions can overlap;
- non-retrigger actions do not stack;
- Linux behavior is unchanged;
- versions are exactly `0.1.4`;
- the user's repository URL and `.claude/` changes remain uncommitted.

- [ ] **Step 6: Stage only the release-owned version changes and commit**

Because `package.json` already has a user-owned repository edit, stage only its version-line patch. Stage the intended `package-lock.json` version changes normally, inspect the cached diff, and commit:

```powershell
git diff --cached
git commit -m "chore: release version 0.1.4"
```

Do not commit the generated VSIX unless this repository's existing policy explicitly tracks release artifacts.

- [ ] **Step 7: Push after the complete commit series is verified**

Run:

```powershell
git status --short
git push
```

Expected: the implementation and version commits reach the configured upstream; the pre-existing user changes remain local and unstaged.
