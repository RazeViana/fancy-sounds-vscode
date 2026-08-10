# macOS Native Audio and Key-Repeat Design

## Problem

Fancy Sounds still uses its Chromium webview audio backend on macOS. VS Code
does not transfer editor keyboard activation into the isolated webview frame,
so a fresh macOS window leaves its `AudioContext` suspended until the user
clicks mute/unmute inside the Fancy Sounds view.

Rapid held-key input has a separate playback problem. Windows diagnostics show
that all rapid play requests reach WPF and start successfully, but each typing
sample can last hundreds of milliseconds. The current implementation overlaps
every voice, so inputs arriving about 30 ms apart become a continuous pileup
instead of distinct key attacks.

## Decisions

### Native macOS playback

On macOS, use the built-in `/usr/bin/afplay` executable from the Node extension
host. No webview activation, npm native module, compiler, or downloaded binary
is required. Each active sound is one child process. The host passes the
effective volume and playback rate through `afplay` arguments and opens only
paths resolved by `SoundBank`.

The existing PowerShell/WPF host remains the Windows backend. The webview stays
the Linux backend and the fallback if a native backend cannot initialize.

### Voice-group restart semantics

Every `play` message will include a `group`. Normal action playback uses its
`ActionId`, so all four random typing samples share the `typing` group. Preview
playback uses a stable group derived from its asset id.

- `retrigger: true`: stop the currently active voice in that group, then start
  the new voice immediately.
- `retrigger: false`: ignore the new request while that group still has an
  active voice.

This policy applies to Windows, macOS, and the webview fallback. Held letters
and held Backspace therefore produce one fresh attack per editor event without
long overlapping tails. Different action groups may still overlap.

## Components

### `MacAudioHost`

A TypeScript `AudioSink` stores `id -> absolute path`, master gain, mute state,
and active child processes by group. `start()` verifies that `/usr/bin/afplay`
is executable. `play` applies the group policy and spawns:

```text
/usr/bin/afplay -v <0..1 gain> -r <playback rate> <absolute path>
```

Exit/error handlers remove only the child that is still current for its group.
Disposal kills every active process. A bounded group map prevents leaked
children. Asset replacement does not kill unrelated playing sounds.

### Shared play contract

`HostToWebviewMessage` play messages gain `group: string`. `AudioEngine.play`
sets it to the action id; `playRaw` uses `raw:<asset id>`. The Windows script
and webview runtime track active voices by this explicit value instead of
inferring action names from asset ids.

### Backend activation

`AudioBackendCoordinator` accepts native readiness on Windows and macOS.
Extension activation creates `WindowsAudioHost` for `win32`, `MacAudioHost`
for `darwin`, and no native host for other platforms. Native readiness makes
the engine ready without resolving or auto-revealing the Explorer view.

## Data flow

1. `SoundBank` builds base64 webview assets and absolute native asset paths.
2. The platform-native host initializes and becomes the engine sink.
3. Each editor event calls `AudioEngine.play(action)`.
4. The engine selects an asset and posts play parameters plus the action group.
5. The backend stops or suppresses the prior voice according to `retrigger`,
   then starts the requested sound.

## Error handling

- Missing or inaccessible `afplay` logs one warning and falls back to the
  webview backend.
- A failed macOS child logs the executable error and clears that group without
  stopping other sounds.
- Native backend disposal kills all owned processes.
- Gain is clamped to `0..1`; playback rate is clamped to `0.5..2` before
  spawning, matching the Windows host.
- Paths are passed as child-process arguments, never interpolated shell text.

## Tests

- `AudioEngine`: play messages carry the correct action/raw group.
- `MacAudioHost`: readiness, argument construction, gain/mute behavior,
  same-group restart, non-retrigger suppression, independent-group overlap,
  child cleanup, errors, and disposal with injected process/file adapters.
- `AudioBackendCoordinator`: macOS native readiness works without a webview.
- Windows protocol: group is serialized to the PowerShell host.
- Webview runtime: a second same-group retrigger stops the first source and
  starts another; different groups overlap; non-retrigger requests are skipped.
- Editor controller: a rapid sequence of repeated character events produces
  one typing request per character event.
- Full unit suite, TypeScript compilation, webview syntax check, production
  build, and VSIX content inspection.

## Release

Bump `package.json` and the package-lock root version from `0.1.3` to `0.1.4`.
Package the verified release as `fancy-editor-sounds-0.1.4.vsix`.

## Out of scope

- Replacing Linux webview audio with a native player.
- Distinguishing a multi-character paste containing repeated identical letters
  from OS key-repeat batching; current evidence shows Windows emits and handles
  individual repeat requests.
- Adding third-party audio binaries or native npm modules.
