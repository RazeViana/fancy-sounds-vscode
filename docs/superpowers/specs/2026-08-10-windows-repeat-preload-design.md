# Windows Preloaded Repeat Playback Design

## Problem

Held typing and held deletion still play only the first sound on Windows. The
editor and `AudioEngine` already emit one `play` command per repeated character,
so the event pipeline is not dropping repeats.

The failure is inside the persistent PowerShell/WPF host. For every repeat it
currently constructs a new `MediaPlayer`, calls `Open()` on an MP3, and calls
`Play()`. The next repeat arrives about 30 ms later and closes that player as
part of same-group retriggering.

A local timing probe reproduced the boundary exactly:

| Playback strategy | Open after 30 ms | Position advanced after 30 ms |
| --- | ---: | ---: |
| New player and `Open()` for every repeat | 0/12 | 0/12 |
| Players opened before the repeat sequence | 12/12 | 12/12 |

The restart policy is therefore correct, but its Windows player lifecycle is
too slow: each repeated voice is closed before its media finishes opening.

## Decision

Pre-open one WPF `MediaPlayer` for every native asset when the `assets` or
`upsertAssets` protocol command arrives. A retriggering `play` command reuses
the cached player, stops the prior player for that group, seeks the requested
player to `TimeSpan.Zero`, applies gain/rate, and calls `Play()`.

This keeps the current dependency-free Windows backend and makes repeat work at
the editor's actual key-repeat cadence. No throttling, batching, or slower
synthetic cadence is introduced.

## Components and State

### Asset cache

`windowsAudioHost.ps1` replaces its path-only asset table with cached records:

```text
asset id -> { Path, Player }
```

- `assets` stops/closes every old cached player, clears active records, then
  constructs and opens the complete replacement cache.
- `upsertAssets` stops/closes only the cached players whose ids are replaced,
  removes active records that reference those ids, then opens their new paths.
- `stop` and process cleanup stop/close every cached player exactly once.
- Missing ids and blank groups remain no-ops.

`SoundBank` assigns action-specific ids (`d:<action>#<index>` and
`c:<action>#<index>`), while previews use `p:` ids. Consequently, the cached
player for an id belongs to the same logical group that selects that id, and
different actions retain independent players even when their files have the
same path.

### Active groups

The host continues to track the currently active asset per explicit group.

- `retrigger: true`: stop the active group's cached player, seek the requested
  cached player to zero, and start it immediately.
- `retrigger: false`: preserve the existing Windows suppression/expiry policy.
- Different groups may play simultaneously.
- The existing active-player/group bound remains in place; cached but idle
  players do not count as active voices.

This change intentionally does not revisit the separate non-retrigger expiry
behavior that was previously left out of scope.

### Settings

Each play applies the current effective volume and playback rate to the cached
player before restarting it. Gain remains clamped to `0..1`; playback rate
remains clamped to `0.5..2`. Mute and master-gain message behavior is unchanged.

## Data Flow

1. Extension startup builds native asset paths and sends `assets`.
2. The Windows host constructs and opens all WPF players without playing them.
3. Every held-key editor event reaches `AudioEngine.play()` and sends its normal
   group/id command.
4. The Windows host stops the previous cached player for that group, resets the
   requested cached player to zero, and plays it.
5. The next repeat restarts another already-open player rather than beginning a
   new asynchronous MP3 open.

## Diagnostics and Testing

The regression must exercise the real Windows WPF host rather than asserting
on PowerShell source text.

The host gains an opt-in diagnostics switch used only by tests. In diagnostics
mode an inspection command reports the active group's asset id, whether its
cached media is open, and its current playback position. Normal extension
startup does not enable this protocol branch.

Test-driven implementation uses two red/green cycles:

1. Add the diagnostics-mode protocol coverage, then implement only the
   inspection plumbing.
2. Launch the real PowerShell host on Windows with the bundled typing MP3s,
   send rapid same-group plays about 30 ms apart at zero volume, and assert
   that every inspected repeat uses open media whose position advances. The
   current cold-open implementation fails this timing assertion; the preloaded
   cache passes it.

Existing protocol serialization, cleanup, webview, macOS, unit, integration,
build, and package tests remain required. Non-Windows environments skip only
the real WPF timing case.

## Error Handling

- Synchronous player creation/open failures are reported through the existing
  error protocol without poisoning unrelated cached assets.
- Replacing an asset closes its old player before installing the replacement.
- Cache reset and disposal tolerate already-failed/already-closed players.
- A play request whose cached player could not be created is ignored and
  logged through the existing host error response.

## Release

Bump `package.json` and both package-lock root versions from `0.1.4` to
`0.1.5`. Package and inspect `fancy-editor-sounds-0.1.5.vsix` after unit,
Windows timing, integration, syntax, and production-build verification pass.

## Out of Scope

- Changing macOS `afplay` or webview playback.
- Changing editor event classification or repeat cadence.
- Adding a Windows audio dependency or downloaded binary.
- Revisiting the previously deferred Windows non-retrigger expiry behavior.
