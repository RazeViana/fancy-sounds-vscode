# Windows Preloaded Repeat Playback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make held typing and held deletion sounds restart at the editor's approximately 30 ms repeat cadence on Windows by reusing WPF media players that are opened before playback.

**Architecture:** The Windows PowerShell host will cache one `System.Windows.Media.MediaPlayer` per action-specific asset id during `assets` and `upsertAssets`. A retrigger stops the active player for the explicit group, resets the selected cached player to zero, reapplies gain/rate, and plays it; an opt-in diagnostics protocol lets a Windows-only runtime test observe open state and position without changing the extension's normal protocol.

**Tech Stack:** TypeScript 5.4, Mocha, Node.js child processes, PowerShell 5.1, WPF `PresentationCore` / `MediaPlayer`, VS Code extension packaging with `vsce`

## Global Constraints

- Release version must be exactly `0.1.5` in `package.json`, `package-lock.json` top-level `version`, and `package-lock.json` root-package `version`.
- The packaged artifact must be named `fancy-editor-sounds-0.1.5.vsix`.
- Do not add a Windows audio dependency or downloaded binary.
- Do not change macOS `afplay`, webview playback, editor event classification, or editor repeat cadence.
- Preserve the existing `retrigger: false` suppression/expiry behavior.
- Preserve gain clamping to `0..1` and playback-rate clamping to `0.5..2`.
- Keep diagnostics opt-in; `WindowsAudioHost` must not pass `-Diagnostics` during normal extension startup.
- Use bundled MP3s at zero volume in the real-host test and skip that suite outside Windows.
- Preserve the untracked `.claude/settings.local.json`; never stage or modify `.claude/`.
- Execute implementation in an isolated worktree created with `superpowers:using-git-worktrees`; after verification, merge to `main`, push `main`, remove the worktree, and delete `codex/windows-repeat-preload` locally and remotely if it exists remotely.

---

## File Map

- Create `test/unit/helpers/windowsAudioHostRuntime.ts`: Windows-only real PowerShell process harness with typed JSON-line messaging and bounded waits.
- Create `test/unit/windowsAudioHostRuntime.test.ts`: diagnostics and rapid-repeat regression tests against the actual WPF host and bundled MP3s.
- Modify `test/unit/windowsAudioHost.test.ts`: lock down that production startup does not enable diagnostics.
- Modify `media/native/windowsAudioHost.ps1`: add opt-in inspection, pre-opened asset records, active-group bookkeeping by asset id, replacement cleanup, and final cache disposal.
- Modify `package.json`: bump the extension version to `0.1.5`.
- Modify `package-lock.json`: bump both root version fields to `0.1.5`.

### Task 1: Opt-in Windows Host Diagnostics

**Files:**
- Create: `test/unit/helpers/windowsAudioHostRuntime.ts`
- Create: `test/unit/windowsAudioHostRuntime.test.ts`
- Modify: `test/unit/windowsAudioHost.test.ts`
- Modify: `media/native/windowsAudioHost.ps1`

**Interfaces:**
- Consumes: the existing stdin commands `{ type: 'assets'; sounds: Array<{ id: string; path: string }> }`, `{ type: 'play'; id: string; group: string; gain: number; playbackRate: number; retrigger: boolean }`, and `{ type: 'stop' }`, plus stdout messages `{ type: 'ready' }` and `{ type: 'error'; message: string }`.
- Produces: `WindowsAudioHostRuntime.start(scriptPath: string): Promise<WindowsAudioHostRuntime>`, `send(command: object): void`, `waitFor<T>(type: string, timeoutMs?: number): Promise<T>`, and `dispose(): Promise<void>` for runtime tests.
- Produces: test-only input `{ type: 'inspect', group: string }` when the script starts with `-Diagnostics`.
- Produces: test-only output `{ type: 'playbackState', group: string, assetId: string | null, mediaOpen: boolean, positionMs: number }`.

- [ ] **Step 1: Add the real-process test harness**

Create `test/unit/helpers/windowsAudioHostRuntime.ts` with a line-oriented process wrapper. The implementation must parse every stdout line as JSON, queue messages that arrive before a waiter, include stderr in timeout errors, and kill a host that does not exit within two seconds:

```ts
import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { once } from 'events';
import * as readline from 'readline';

export interface PlaybackState {
  type: 'playbackState';
  group: string;
  assetId: string | null;
  mediaOpen: boolean;
  positionMs: number;
}

type ProtocolMessage = { type?: string; message?: string } & Record<string, unknown>;

export const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class WindowsAudioHostRuntime {
  private readonly queued: ProtocolMessage[] = [];
  private readonly waiters = new Map<string, Array<(message: ProtocolMessage) => void>>();
  private readonly stderr: string[] = [];

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as ProtocolMessage;
      const waiter = message.type ? this.waiters.get(message.type)?.shift() : undefined;
      if (waiter) waiter(message); else this.queued.push(message);
    });
    child.stderr.on('data', (chunk) => this.stderr.push(chunk.toString()));
  }

  static async start(scriptPath: string): Promise<WindowsAudioHostRuntime> {
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-STA', '-File', scriptPath, '-Diagnostics',
    ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const host = new WindowsAudioHostRuntime(child);
    await host.waitFor('ready');
    return host;
  }

  send(command: object): void {
    this.child.stdin.write(`${JSON.stringify(command)}\n`);
  }

  waitFor<T>(type: string, timeoutMs = 2000): Promise<T> {
    const queuedIndex = this.queued.findIndex((message) => message.type === type);
    if (queuedIndex >= 0) return Promise.resolve(this.queued.splice(queuedIndex, 1)[0] as T);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for ${type}; stderr=${this.stderr.join('').trim()}`));
      }, timeoutMs);
      const resolveTyped = (message: ProtocolMessage): void => {
        clearTimeout(timer);
        resolve(message as T);
      };
      const waiters = this.waiters.get(type) ?? [];
      waiters.push(resolveTyped);
      this.waiters.set(type, waiters);
    });
  }

  async dispose(): Promise<void> {
    if (this.child.exitCode !== null) return;
    this.send({ type: 'stop' });
    this.child.stdin.end();
    await Promise.race([once(this.child, 'exit'), delay(2000)]);
    if (this.child.exitCode === null) this.child.kill();
  }
}
```

- [ ] **Step 2: Write the failing diagnostics tests**

Create `test/unit/windowsAudioHostRuntime.test.ts`. The first test checks only the inspection schema so it does not prematurely require preloading. Also modify the first fake-child test in `test/unit/windowsAudioHost.test.ts` to capture spawn arguments and assert `!spawnArgs.includes('-Diagnostics')`.

```ts
import * as assert from 'assert';
import * as path from 'path';
import {
  delay,
  PlaybackState,
  WindowsAudioHostRuntime,
} from './helpers/windowsAudioHostRuntime';

const describeWindows = process.platform === 'win32' ? describe : describe.skip;
const hostScript = path.resolve(__dirname, '../../../media/native/windowsAudioHost.ps1');
const typingSound = path.resolve(__dirname, '../../../media/sounds/key-press-1.mp3');

describeWindows('Windows audio host runtime', function () {
  this.timeout(10000);

  it('reports the active group only when diagnostics are enabled', async () => {
    const host = await WindowsAudioHostRuntime.start(hostScript);
    try {
      host.send({ type: 'assets', sounds: [{ id: 'd:typing#0', path: typingSound }] });
      host.send({
        type: 'play', id: 'd:typing#0', group: 'typing', gain: 0,
        playbackRate: 1, retrigger: true,
      });
      await delay(30);
      host.send({ type: 'inspect', group: 'typing' });
      const state = await host.waitFor<PlaybackState>('playbackState');

      assert.strictEqual(state.group, 'typing');
      assert.strictEqual(state.assetId, 'd:typing#0');
      assert.strictEqual(typeof state.mediaOpen, 'boolean');
      assert.strictEqual(typeof state.positionMs, 'number');
    } finally {
      await host.dispose();
    }
  });
});
```

The production-spawn assertion must be added alongside the existing serialized-command assertions:

```ts
let spawnArgs: string[] = [];
const host = new WindowsAudioHost('C:\\extension\\windowsAudioHost.ps1', nullLogger, () => {}, {
  spawn: (_command, args) => { spawnArgs = args; return child; },
  startupTimeoutMs: 1000,
});
assert.strictEqual(spawnArgs.includes('-Diagnostics'), false);
```

Keep the current ready handshake and serialized-command assertions unchanged; place the new assertion immediately after the closing `]);` of the `assert.deepStrictEqual` call whose first argument is `child.stdin.writes.map((line) => JSON.parse(line))`.

- [ ] **Step 3: Run the diagnostics test to verify RED**

Run: `npm run compile-tests`

Expected: TypeScript compilation succeeds.

Run: `npm exec mocha -- out/test/unit/windowsAudioHostRuntime.test.js --grep "reports the active group"`

Expected: FAIL after the bounded wait because the current script ignores `inspect` and emits no `playbackState` message.

- [ ] **Step 4: Implement only diagnostics plumbing**

Add the switch before all executable PowerShell statements:

```powershell
param([switch]$Diagnostics)

$ErrorActionPreference = 'Stop'
```

Add `Id = $id` to the existing active player record created by `play`, then add this protocol case without changing asset loading yet:

```powershell
'inspect' {
    if (-not $Diagnostics) { continue }
    $group = [string]$command.group
    $record = $null
    for ($i = $players.Count - 1; $i -ge 0; $i--) {
        if ($players[$i].Group -eq $group) {
            $record = $players[$i]
            break
        }
    }
    if ($null -eq $record) {
        Write-ProtocolMessage @{
            type = 'playbackState'; group = $group; assetId = $null
            mediaOpen = $false; positionMs = 0
        }
        continue
    }
    Write-ProtocolMessage @{
        type = 'playbackState'
        group = $group
        assetId = [string]$record.Id
        mediaOpen = [bool]$record.Player.NaturalDuration.HasTimeSpan
        positionMs = [Math]::Round($record.Player.Position.TotalMilliseconds, 3)
    }
}
```

- [ ] **Step 5: Run Task 1 tests to verify GREEN**

Run: `npm run compile-tests`

Expected: PASS.

Run: `npm exec mocha -- out/test/unit/windowsAudioHostRuntime.test.js --grep "reports the active group"`

Expected: 1 passing on Windows; pending on non-Windows.

Run: `npm exec mocha -- out/test/unit/windowsAudioHost.test.js`

Expected: all `WindowsAudioHost` serialization/startup/disposal tests pass and the production argument list excludes `-Diagnostics`.

- [ ] **Step 6: Commit the diagnostics seam**

```bash
git add media/native/windowsAudioHost.ps1 test/unit/helpers/windowsAudioHostRuntime.ts test/unit/windowsAudioHostRuntime.test.ts test/unit/windowsAudioHost.test.ts
git commit -m "test: add Windows audio host diagnostics"
```

### Task 2: Preload and Reuse WPF Players

**Files:**
- Modify: `test/unit/windowsAudioHostRuntime.test.ts`
- Modify: `media/native/windowsAudioHost.ps1`

**Interfaces:**
- Consumes: `WindowsAudioHostRuntime.start(scriptPath)`, `send`, `waitFor<PlaybackState>`, `dispose`, and `delay(milliseconds)` from `test/unit/helpers/windowsAudioHostRuntime.ts`.
- Consumes: `{ type: 'assets'; sounds: Array<{ id: string; path: string }> }`, `{ type: 'upsertAssets'; sounds: Array<{ id: string; path: string }> }`, and `{ type: 'play'; id: string; group: string; gain: number; playbackRate: number; retrigger: boolean }`.
- Produces: PowerShell cache records `{ Id: string; Path: string; Player: MediaPlayer }` in `$assets` and active records `{ Id: string; Player: MediaPlayer; StartedAt: DateTime; Group: string }` in `$players`.
- Preserves: missing ids/blank groups as no-ops, different-group overlap, maximum 32 active records, current non-retrigger one-second suppression, gain/rate clamps, mute behavior, and error JSON messages.

- [ ] **Step 1: Write the failing 30 ms repeat regression**

Add a second test to `test/unit/windowsAudioHostRuntime.test.ts` using all four bundled typing MP3s and the bundled delete MP3. The typing loop covers rotating action-specific ids; the deletion loop covers repeatedly restarting the same id. Waiting before `play` is deliberate: it gives pre-opened players time to finish WPF's asynchronous media-open, while it cannot help the current path-only table.

```ts
it('advances held typing and held deletion from pre-opened media', async () => {
  const host = await WindowsAudioHostRuntime.start(hostScript);
  const typingSounds = [1, 2, 3, 4].map((number, index) => ({
    id: `d:typing#${index}`,
    path: path.resolve(__dirname, `../../../media/sounds/key-press-${number}.mp3`),
  }));
  const deleteSound = {
    id: 'd:deleting#0',
    path: path.resolve(__dirname, '../../../media/sounds/key-delete.mp3'),
  };
  try {
    host.send({ type: 'assets', sounds: [...typingSounds, deleteSound] });
    await delay(500);

    const inspectRepeats = async (group: string, ids: string[]): Promise<PlaybackState[]> => {
      const states: PlaybackState[] = [];
      for (let index = 0; index < 12; index += 1) {
        host.send({
          type: 'play', id: ids[index % ids.length], group, gain: 0,
          playbackRate: 1, retrigger: true,
        });
        await delay(30);
        host.send({ type: 'inspect', group });
        states.push(await host.waitFor<PlaybackState>('playbackState'));
      }
      return states;
    };

    const typingStates = await inspectRepeats('typing', typingSounds.map(({ id }) => id));
    const deletingStates = await inspectRepeats('deleting', [deleteSound.id]);
    for (const states of [typingStates, deletingStates]) {
      assert.strictEqual(states.length, 12);
      assert.ok(states.every((state) => state.mediaOpen), JSON.stringify(states));
      assert.ok(states.every((state) => state.positionMs > 0), JSON.stringify(states));
    }
  } finally {
    await host.dispose();
  }
});
```

- [ ] **Step 2: Run the timing test to verify RED**

Run: `npm run compile-tests`

Expected: TypeScript compilation succeeds.

Run: `npm exec mocha -- out/test/unit/windowsAudioHostRuntime.test.js --grep "advances held typing"`

Expected: FAIL on Windows because new players opened inside each `play` remain unopened at 30 ms and report `mediaOpen: false`, `positionMs: 0`; pending on non-Windows.

- [ ] **Step 3: Split active stopping from cached-player disposal**

Replace the old function that always closes an active record with these exact lifecycle helpers:

```powershell
function Stop-ActiveRecord {
    param($Record)
    try { $Record.Player.Stop() } catch {}
}

function Close-AssetRecord {
    param($Record)
    try { $Record.Player.Stop() } catch {}
    try { $Record.Player.Close() } catch {}
}

function New-AssetRecord {
    param([string]$Id, [string]$Path)
    $player = [System.Windows.Media.MediaPlayer]::new()
    try {
        $player.Open([Uri]::new($Path))
        return [pscustomobject]@{ Id = $Id; Path = $Path; Player = $player }
    } catch {
        try { $player.Close() } catch {}
        throw
    }
}
```

All stale-record, same-group retrigger, and 32-record eviction paths must call `Stop-ActiveRecord`; they must not close a cached player.

- [ ] **Step 4: Pre-open assets and replace individual ids safely**

Implement full cache replacement so each failed asset emits an error but the loop continues:

```powershell
'assets' {
    foreach ($asset in $assets.Values) { Close-AssetRecord $asset }
    $players.Clear()
    $assets = @{}
    foreach ($sound in $command.sounds) {
        $id = [string]$sound.id
        $path = [string]$sound.path
        try {
            $assets[$id] = New-AssetRecord $id $path
        } catch {
            Write-ProtocolMessage @{ type = 'error'; message = "Unable to open asset '$id': $($_.Exception.Message)" }
        }
    }
}
'upsertAssets' {
    foreach ($sound in $command.sounds) {
        $id = [string]$sound.id
        for ($i = $players.Count - 1; $i -ge 0; $i--) {
            if ($players[$i].Id -eq $id) {
                Stop-ActiveRecord $players[$i]
                $players.RemoveAt($i)
            }
        }
        if ($assets.ContainsKey($id)) {
            Close-AssetRecord $assets[$id]
            $assets.Remove($id)
        }
        $path = [string]$sound.path
        try {
            $assets[$id] = New-AssetRecord $id $path
        } catch {
            Write-ProtocolMessage @{ type = 'error'; message = "Unable to open asset '$id': $($_.Exception.Message)" }
        }
    }
}
```

- [ ] **Step 5: Reuse the selected cached player on play**

Replace the complete `play` protocol case with cached-record lookup and restart logic:

```powershell
'play' {
    if ($muted) { continue }
    $id = [string]$command.id
    $group = [string]$command.group
    if ([string]::IsNullOrWhiteSpace($group)) { continue }
    $asset = $assets[$id]
    if ($null -eq $asset) { continue }

    $now = [DateTime]::UtcNow
    for ($i = $players.Count - 1; $i -ge 0; $i--) {
        if (($now - $players[$i].StartedAt).TotalSeconds -ge 3) {
            Stop-ActiveRecord $players[$i]
            $players.RemoveAt($i)
        }
    }
    if (-not [bool]$command.retrigger) {
        $hasActiveGroup = $false
        foreach ($record in $players) {
            if ($record.Group -eq $group) {
                $hasActiveGroup = $true
                break
            }
        }
        if ($hasActiveGroup) { continue }
        if ($nonRetriggerUntil.ContainsKey($group)) {
            if ($now -lt $nonRetriggerUntil[$group]) { continue }
            $nonRetriggerUntil.Remove($group)
        }
    } else {
        for ($i = $players.Count - 1; $i -ge 0; $i--) {
            if ($players[$i].Group -eq $group) {
                Stop-ActiveRecord $players[$i]
                $players.RemoveAt($i)
            }
        }
    }
    while ($players.Count -ge $maxPlayers) {
        Stop-ActiveRecord $players[0]
        $players.RemoveAt(0)
    }

    $player = $asset.Player
    $player.Stop()
    $player.Position = [TimeSpan]::Zero
    $volume = $masterGain * [double]$command.gain
    $player.Volume = [Math]::Min(1.0, [Math]::Max(0.0, $volume))
    $rate = [double]$command.playbackRate
    $player.SpeedRatio = [Math]::Min(2.0, [Math]::Max(0.5, $rate))
    $player.Play()
    [void]$players.Add([pscustomobject]@{
        Id = $id
        Player = $player
        StartedAt = $now
        Group = $group
    })
    if (-not [bool]$command.retrigger) {
        $nonRetriggerUntil[$group] = $now.AddSeconds(1)
    }
}
```

Replace final cleanup with exactly one close per cached asset:

```powershell
} finally {
    foreach ($asset in $assets.Values) { Close-AssetRecord $asset }
    $players.Clear()
}
```

- [ ] **Step 6: Run focused tests to verify GREEN**

Run: `npm run compile-tests`

Expected: PASS.

Run: `npm exec mocha -- out/test/unit/windowsAudioHostRuntime.test.js`

Expected: 2 passing on Windows; both pending on non-Windows. On Windows all 12 typing inspections and all 12 deletion inspections report `mediaOpen: true` and `positionMs > 0`.

Run: `npm exec mocha -- out/test/unit/windowsAudioHost.test.js`

Expected: all fake-child protocol and disposal tests pass.

- [ ] **Step 7: Check PowerShell syntax**

Run:

```powershell
powershell.exe -NoProfile -Command "$tokens = $null; $errors = $null; [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path 'media/native/windowsAudioHost.ps1'), [ref]$tokens, [ref]$errors) | Out-Null; if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }"
```

Expected: exit code 0 with no parser errors.

- [ ] **Step 8: Commit the preloaded cache fix**

```bash
git add media/native/windowsAudioHost.ps1 test/unit/windowsAudioHostRuntime.test.ts
git commit -m "fix: preload Windows players for rapid repeats"
```

### Task 3: Version 0.1.5 and Release Verification

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Verify: `media/native/windowsAudioHost.ps1`
- Verify: `fancy-editor-sounds-0.1.5.vsix` (ignored build artifact, do not stage)

**Interfaces:**
- Consumes: the passing diagnostics and rapid-repeat tests from Tasks 1-2.
- Produces: package metadata version `0.1.5` and `fancy-editor-sounds-0.1.5.vsix` containing `extension/media/native/windowsAudioHost.ps1`.

- [ ] **Step 1: Bump all package versions**

Use `apply_patch` to change exactly these three strings and no dependency versions:

```diff
--- package.json
-  "version": "0.1.4",
+  "version": "0.1.5",
--- package-lock.json
-  "version": "0.1.4",
+  "version": "0.1.5",
@@ packages[""]
-      "version": "0.1.4",
+      "version": "0.1.5",
```

- [ ] **Step 2: Run the complete unit suite**

Run: `npm run test:unit`

Expected: every unit test passes; on Windows the two real-host runtime cases pass rather than skip.

- [ ] **Step 3: Run the production build**

Run: `npm run build`

Expected: esbuild exits 0 and emits `dist/extension.js`.

- [ ] **Step 4: Run the VS Code integration suite**

Run: `npm run test:integration`

Expected: the Extension Development Host suite passes with zero failures.

- [ ] **Step 5: Package and inspect version 0.1.5**

Run: `npm run package`

Expected: `fancy-editor-sounds-0.1.5.vsix` is created.

Run: `tar -tf fancy-editor-sounds-0.1.5.vsix`

Expected: the archive listing includes `extension/package.json`, `extension/dist/extension.js`, and `extension/media/native/windowsAudioHost.ps1`.

- [ ] **Step 6: Confirm only intended files are tracked**

Run: `git status --short`

Expected: only `package.json` and `package-lock.json` are modified; `.claude/` remains untracked and the ignored VSIX is absent from status.

- [ ] **Step 7: Commit the release version**

```bash
git add package.json package-lock.json
git commit -m "chore: bump version to 0.1.5"
```

### Task 4: Merge to Main, Push, and Remove Old Branches

**Files:**
- Verify only; no new source edits are expected.

**Interfaces:**
- Consumes: the complete commit sequence on `codex/windows-repeat-preload` and green Task 3 verification.
- Produces: `origin/main` containing version `0.1.5`; no local or remote `codex/windows-repeat-preload` branch; no implementation worktree; preserved `.claude/settings.local.json` in the primary checkout.

- [ ] **Step 1: Perform the completion review**

Invoke `superpowers:requesting-code-review`, address any concrete correctness issue with a focused failing test and a new commit, then invoke `superpowers:verification-before-completion`. Re-run these commands from the feature worktree immediately before integration:

```text
npm run test:unit
npm run build
npm run test:integration
npm run package
```

Expected: every command exits 0 and the package name is `fancy-editor-sounds-0.1.5.vsix`.

- [ ] **Step 2: Resolve the exact primary checkout and worktree paths**

Run: `git worktree list --porcelain`

Expected: one primary checkout at `C:\Users\Raze\Development\fancy-sounds-vscode` and one implementation worktree at `C:\Users\Raze\Development\fancy-sounds-vscode\.worktrees\windows-repeat-preload`. Confirm that exact absolute path before cleanup; do not derive a deletion target from a wildcard or environment variable.

- [ ] **Step 3: Update and merge in the primary checkout**

In `C:\Users\Raze\Development\fancy-sounds-vscode`, first run `git status --short` and confirm the only unrelated entry is `?? .claude/`. Then run each command separately:

```text
git switch main
git pull --ff-only origin main
git merge --no-ff codex/windows-repeat-preload
```

Expected: `main` receives the design, plan, diagnostics, preload fix, and `0.1.5` release commits; `.claude/` remains untracked and unchanged.

- [ ] **Step 4: Verify the merged main branch**

Run each command from the primary checkout:

```text
npm run test:unit
npm run build
npm run test:integration
npm run package
```

Expected: every command exits 0 and regenerates `fancy-editor-sounds-0.1.5.vsix` from `main`.

- [ ] **Step 5: Push main**

Run: `git push origin main`

Expected: `origin/main` advances to the verified merge commit.

- [ ] **Step 6: Remove the isolated worktree if one exists**

After confirming Step 2 reports `C:\Users\Raze\Development\fancy-sounds-vscode\.worktrees\windows-repeat-preload`, run:

```text
git worktree remove C:\Users\Raze\Development\fancy-sounds-vscode\.worktrees\windows-repeat-preload
git worktree prune
```

Expected: the implementation worktree is removed; the primary checkout and `.claude/settings.local.json` remain intact.

- [ ] **Step 7: Delete the merged feature branch locally and remotely if present**

Run: `git branch -d codex/windows-repeat-preload`

Expected: the merged local feature branch is deleted.

Run: `git ls-remote --exit-code --heads origin codex/windows-repeat-preload`

Expected: exit code 2 when no remote feature branch exists. If it exits 0, run `git push origin --delete codex/windows-repeat-preload`, then repeat the `git ls-remote` command and expect exit code 2.

- [ ] **Step 8: Confirm the final branch state**

Run: `git branch --all --verbose --no-abbrev`

Expected: the only project line is `main` plus `remotes/origin/main`; no old feature branch remains.

Run: `git status --short --branch`

Expected: `## main...origin/main` plus only the pre-existing `?? .claude/` entry.
