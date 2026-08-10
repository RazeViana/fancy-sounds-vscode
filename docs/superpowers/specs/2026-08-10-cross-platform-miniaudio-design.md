# Cross-Platform Miniaudio Audio Host Design

## Problem

Fancy Sounds has two related failures that previous fixes did not solve at the
same time:

1. On a fresh VS Code window, the hidden Explorer webview cannot play until the
   user clicks it or toggles mute. VS Code renders the webview in a separate
   Chromium frame, so editor keyboard activity does not resume that frame's
   suspended `AudioContext`.
2. Later native implementations made held keys and held Backspace/Delete sound
   wrong. They reused or stopped a player for a logical group, chopping the
   prior sound instead of overlapping repeated events.

Commit `bb00eb25bb013749f04ffb29d8880897926d8dca` is the behavioral reference
for playback. Every retriggering event creates an independent voice and lets
the previous voice finish. The startup dependency on Web Audio is the part
that must be replaced.

## Decision

Bundle a small persistent native helper, built on miniaudio v0.11.25, inside
each Windows and macOS VSIX. The extension starts the matching helper during
activation and communicates with it over newline-delimited JSON. The helper
predecodes the current sound bank and uses WASAPI on Windows or Core Audio on
macOS through miniaudio.

This is part of the extension package: there is no separate installer,
download, background service, or user-managed executable. At runtime it is a
child process owned by the extension host and is terminated when the extension
shuts down.

The implementation will not rely on Chromium or Electron autoplay flags. An
extension cannot configure the already-created VS Code application window or
its webview autoplay policy, and requiring a global VS Code launch flag would
make the extension dependent on unsupported per-user setup.

Linux remains on the existing Web Audio path. Web Audio also remains the
emergency fallback on Windows and macOS if the bundled helper cannot start or
recover.

## Baseline and Scope

Implementation starts from the current `main` lineage and restores the
known-good `bb00eb2` playback semantics in normal, auditable commits. It removes
the later WPF/PowerShell and `afplay` playback paths, including their
stop-and-restart group behavior, while retaining unrelated packaging and
extension-integration improvements.

The release version is bumped from `0.1.5` to `0.1.6`, including every manifest
and lockfile location that records the extension version.

## Components

### Vendored miniaudio

Pin the single-header miniaudio dependency to v0.11.25 under
`native/vendor/miniaudio/`. Record the upstream version and include its MIT No
Attribution license in the extension's third-party notices. Release builds use
the vendored source so installing or running Fancy Sounds never accesses the
network.

### Native helper

`native/audio-host/` contains the C helper and its build files. One protocol and
source implementation is compiled into these four artifacts:

- Windows x64
- Windows ARM64
- macOS Intel (x64)
- macOS Apple Silicon (ARM64)

The helper owns the miniaudio engine, decoded asset prototypes, live voices,
and JSON-line command loop. It writes protocol responses only to stdout and
diagnostics to stderr.

### Extension process owner

A TypeScript native-audio host selects the packaged binary from
`process.platform` and `process.arch`, spawns it without a shell, sends commands,
tracks protocol readiness, and disposes it with the extension. This replaces
the platform-specific WPF and `afplay` hosts.

The existing audio-backend boundary remains the coordinator between
`AudioEngine`, the native host, and Web Audio fallback. `SoundBank` continues
to expose resolved local asset paths for native loading and encoded assets for
the fallback webview.

### Explorer webview

On Windows and macOS, the Fancy Sounds webview remains responsible for controls
and status only. Native playback readiness does not wait for the view to become
visible or resolve. Linux and emergency fallback continue to use its Web Audio
player.

## Protocol

Every message is one UTF-8 JSON object followed by `\n`. Protocol version 1
uses these host-to-helper messages:

```json
{"type":"loadAssets","generation":1,"sounds":[{"id":"typing-1","path":"C:\\path\\typing-1.wav"}]}
{"type":"upsertAssets","generation":2,"sounds":[{"id":"typing-1","path":"C:\\path\\custom.wav"}]}
{"type":"setMasterGain","gain":0.75}
{"type":"setMuted","muted":false}
{"type":"play","id":"typing-1","group":"typing","gain":1,"playbackRate":1,"retrigger":true}
{"type":"stop"}
```

The helper replies with:

```json
{"type":"ready","protocol":1}
{"type":"assetsReady","generation":1,"loaded":["typing-1"],"failed":[]}
{"type":"error","fatal":false,"message":"asset could not be decoded"}
```

`failed` entries in `assetsReady` contain `id` and `message`. Generations are
monotonically increasing. The extension ignores acknowledgements older than
the currently requested generation, so a delayed asset load cannot make stale
sounds current.

Malformed commands produce a nonfatal error and do not terminate the command
loop. Unsupported protocol versions, device initialization failure, and loss
of the command stream are fatal.

## Startup and Data Flow

Activation is transactional:

1. The extension resolves the platform helper and starts it.
2. The helper initializes the miniaudio playback device and sends `ready`.
3. The extension sends the complete default/current sound bank with a new
   generation.
4. The helper predecodes the assets and sends `assetsReady` for that generation.
5. Only then does the native backend become ready and accept editor events.

This sequence finishes independently of the Explorer view, eliminating the
mute/unmute startup requirement.

After readiness, editor events retain the existing selection rules: typing
rotates through the four typing assets and action sounds use their mapped
asset. `AudioEngine` sends one `play` command for every qualifying event.
Settings updates send master gain or mute commands immediately. Sound-pack and
custom-sound updates send a new asset generation.

## Playback Semantics

Each decoded asset is a reusable prototype. A `play` command allocates a
separate `ma_sound` voice from that prototype, applies the command's effective
gain and playback rate, and starts it. Completed voices are reclaimed.

- `retrigger: true` always starts a new independent voice. It never stops,
  rewinds, or replaces an earlier voice in the same group.
- `retrigger: false` is ignored while its group still has any active voice.
- Repeating Backspace/Delete may therefore have several simultaneous voices
  copied from the same decoded asset.
- Typing may have simultaneous voices across and within its four rotating
  assets.
- The helper supports at most 64 live voices. If all slots are occupied, it
  recycles the oldest voice before starting the newest event.
- Mute and master gain are applied at the engine/mixer level. They do not
  recreate sources or alter voice overlap.

Prototypes are initialized with decode and no-spatialization flags. Streaming
is not used for these short effects, making playback independent of file I/O
after the assets are ready.

## Asset Replacement

Asset changes are atomic per asset. The helper first decodes the replacement
prototype. On success, it swaps the mapping and releases the old prototype
after existing copied voices have finished. On failure, the old mapping remains
usable and the failed asset is reported without taking down the helper.

A missing asset id is a safe no-op with a nonfatal diagnostic. One corrupt
custom sound cannot prevent other sounds from loading or playing.

## Recovery and Shutdown

Miniaudio handles ordinary default-device changes through the platform backend.
If the helper exits or its pipe breaks, the extension starts it once more,
reloads the latest sound generation and settings, and waits for the matching
`assetsReady` acknowledgement. Events received before recovery readiness are
discarded rather than replayed late.

If the restarted helper also fails, the extension switches to Web Audio for
the rest of that extension-host session and shows/logs one actionable warning.
The fallback may still be subject to Chromium autoplay restrictions, but the
extension remains functional instead of repeatedly spawning a broken helper.

On normal disposal, the extension sends `stop`, closes stdin, waits briefly for
clean exit, and terminates a helper that does not exit. The helper stops the
device and releases every live voice and decoded prototype.

## Build and Distribution

Release automation builds and packages platform-specific VSIX files for
`win32-x64`, `win32-arm64`, `darwin-x64`, and `darwin-arm64`. Each VSIX contains
only its matching helper binary plus the shared extension files. The helper is
not downloaded at activation time.

The native build treats warnings as errors and produces release binaries. The
package step verifies the target helper and its third-party notice are present
and that obsolete PowerShell/`afplay` implementation files are absent.

## Verification Scope

Per the user's direction, this change will not add automated unit, integration,
audio-timing, or VS Code lifecycle tests, and existing test suites are not part
of the requested run. Delivery verification is limited to compiling TypeScript,
building the native helper, creating the supported VSIX packages, and
inspecting their contents. The user will perform the auditory and fresh-start
validation on Windows and macOS.

## Out of Scope

- A native Linux helper.
- A separate helper installer, service, or runtime download.
- Changing the sound mappings, sound assets, Explorer controls, or animation
  behavior.
- Configuring global Chromium/Electron autoplay flags for VS Code.
- Guaranteeing Web Audio fallback playback before that webview receives user
  activation.
