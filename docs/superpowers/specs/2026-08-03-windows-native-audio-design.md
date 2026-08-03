# Windows Native Audio Design

## Problem

VS Code renders extension webviews in an isolated Chromium frame. On a fresh
window, editor input does not activate the Fancy Sounds frame, so its
`AudioContext` stays suspended until the user clicks inside the view. Deferring
context construction cannot transfer activation across that frame boundary.

## Decision

On Windows, play sounds through one persistent PowerShell child process backed
by the built-in WPF `MediaPlayer`. Keep the existing webview player as the
macOS/Linux implementation and as a Windows fallback if the native host fails
to start. This avoids extra downloads, native Node ABI dependencies, and a new
process for every keystroke.

## Components

### `WindowsAudioHost`

A TypeScript class owns the child process. It accepts the same play semantics
as `AudioEngine`: asset id, gain, playback rate, and retrigger policy. Asset
updates include an absolute local path rather than base64 data. It writes one
JSON command per line to stdin and exposes readiness/failure through callbacks.
Disposal closes stdin and terminates the child.

### PowerShell player script

The script loads `PresentationCore`, reads JSON lines, and keeps a bounded pool
of `MediaPlayer` objects. Each `play` command opens a local asset through the
codecs installed in Windows Media Foundation, sets volume and speed, and plays
it. The bundled WAV and MP3 files require no extra codec. Separate players permit overlapping
keypress sounds. Non-retriggering ids are ignored while their prior player is
still active. Ended/failed players are closed and removed. `clear` and `stop`
commands release resources.

### Sound asset paths

`SoundBank` will retain the resolved absolute path alongside each encoded
webview asset. Built-in and custom-sound fallback behavior remains unchanged.
The Windows host receives paths; the webview continues receiving base64.

### Activation wiring

At extension activation on Windows, start the native host and make it the
`AudioEngine` sink when ready. The webview view remains registered for its mute
UI, but Windows playback does not depend on the view resolving. On host failure,
log one warning and use the existing webview sink. Other platforms keep the
current flow.

## Data flow

1. Extension reads settings and builds the sound mapping.
2. On Windows, the bank supplies `id -> absolute path` assets to the native
   host and `AudioEngine` becomes ready without resolving the webview.
3. Editor/interface events call `AudioEngine.play` as before.
4. The engine posts a play message to the native sink, which serializes it to
   the persistent process.
5. Settings changes update gain/mute behavior in the engine; custom-sound
   changes rebuild and replace native assets.

## Error handling

- Failure to launch or initialize the native process logs one warning and
  falls back to the webview implementation.
- Missing or undecodable individual files (including custom formats without an
  installed Windows codec) are reported by the child and do not stop later
  playback.
- Broken pipes mark the native sink unavailable and allow webview fallback.
- The child accepts only paths produced by `SoundBank`; commands are JSON, not
  interpolated PowerShell source.

## Testing

- Unit-test command serialization, readiness, disposal, and failure behavior
  with an injected child-process adapter.
- Unit-test that the Windows activation coordinator prefers the native sink
  without waiting for the webview and falls back after failure.
- Test `SoundBank` path mappings for defaults, custom sounds, and fallback.
- Run the PowerShell host protocol test with a controlled tiny WAV while
  suppressing actual playback where possible.
- Run all unit tests, TypeScript compilation, webview syntax checking, and the
  production build.

## Out of scope

- Replacing Web Audio on macOS/Linux.
- Shipping third-party audio binaries.
- Changing sound selection, animation behavior, or the Explorer view UI.
