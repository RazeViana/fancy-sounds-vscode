# Fancy Editor Sounds for VS Code — Design Spec

**Date:** 2026-08-01
**Status:** Approved design, pending implementation plan
**Source project:** [Aventero/Godot-Fancy-Editor-Sounds](https://github.com/Aventero/Godot-Fancy-Editor-Sounds) (MIT), a Godot editor plugin. This project is a faithful port to a VS Code extension.

## 1. Goal

A marketplace-publishable VS Code extension that recreates the full Godot plugin experience:

- **Code editor sounds** for typing, deleting, selecting (pitch-modulated), word-select, select-all, deselect, caret movement, undo, redo, copy, paste, save, and zap-arrival ticks.
- **Delete animations**: Standard drop, Zap-to-caret, and Gravity — plus tab-indent bursts and the typing-balloon animation.
- **Interface sounds** adapted to VS Code-native events (tab switch, terminal, debug, tasks, breakpoints, scroll).
- **Settings** for everything (volumes, per-action toggles, physics parameters) plus **custom sounds**: users can assign their own audio files or any built-in library sound per action, via settings or a guided picker command.

### Non-goals

- No workbench DOM patching (no hover/click sounds on arbitrary VS Code UI — impossible without corrupting the install).
- No sounds for terminal keystrokes (no API), no notification-appearance sounds (no API).
- Desktop VS Code only in v1 (no `vscode.dev` browser build).
- No CI pipeline in v1; `vsce package` runs locally. Structure stays marketplace-ready.

### User decisions on record

1. Interface sounds: **adapt to VS Code events** (not dropped, not DOM-hacked).
2. Settings UX: **native VS Code settings + "Change Sound for Action…" picker command**.
3. Distribution: **publish to Marketplace** (cross-platform required).
4. Architecture: **webview Web Audio engine + baked-SVG decoration animations** (Approach 1).

## 2. Architecture

```
VS Code events ──► EditorEventClassifier ──► action + pitch/volume ──► AudioEngine ──► postMessage ──► SoundHostView (webview, Web Audio)
             └──► InterfaceEventListener ──►                     └──► DeleteAnimator / TypingAnimator ──► SvgAnimationFactory ──► TextEditorDecorationType
Settings (contributes.configuration) ──► live updates to all components
```

TypeScript, esbuild bundle, `engines.vscode: ^1.85.0`, activation event `onStartupFinished`.

### 2.1 Components

| Module | Responsibility |
|---|---|
| `src/extension.ts` | Activation, wiring, disposables. |
| `src/audio/audioEngine.ts` | Facade: `play(actionId, { playbackRate?, gainDb?, soundOverride? })`. Tracks webview readiness; drops plays when host unavailable (sounds are ephemeral — never queued); triggers one-time auto-reveal; exposes status for the status bar. |
| `src/audio/soundHostView.ts` | `WebviewViewProvider` for view id `fancyEditorSounds.audioHost`, contributed to the **Explorer** sidebar, registered with `retainContextWhenHidden: true`. Serves the audio host page; relays messages both ways. |
| `media/webview/audioHost.html/.js` | Web Audio engine: receives sound bytes (base64) → `decodeAudioData` → cached `AudioBuffer`s; `play` creates `AudioBufferSourceNode` (+`playbackRate`) → per-play `GainNode` → master `GainNode` → destination. Calls `audioContext.resume()` before each play until state is `running`. Mini control panel UI: mute toggle, master volume slider, status line (sounds loaded / errors). UI changes post back and are written to settings. |
| `src/audio/soundBank.ts` | Action → default sound + volume multiplier table (§3). Resolves `customSounds` overrides (`builtin:` refs and absolute paths). Reads files via `workspace.fs`, posts bytes to the webview at init and on settings change. Exposes the library list for the picker. |
| `src/events/editorEventClassifier.ts` | Port of `play_editor_sounds` (§4). Subscribes: `workspace.onDidChangeTextDocument`, `window.onDidChangeTextEditorSelection`, `workspace.onWillSaveTextDocument`. Keeps per-document state (`DocState`, §4.1). Emits semantic actions to sound + animation layers. |
| `src/events/interfaceEventListener.ts` | Adapted interface sounds (§5). |
| `src/anim/deleteAnimator.ts` | Extracts deleted text + grid positions from change events (§6.5), spawns burst decorations, schedules zap-arrival sounds, owns the zap accumulator. |
| `src/anim/typingAnimator.ts` | Balloon lifecycle (§6.4): spawn per visible typed char, word-complete signal, swap-to-drop. |
| `src/anim/svgAnimationFactory.ts` | Simulates physics once per burst (seeded-RNG-friendly), emits SVG data-URIs with CSS keyframes; also the standard-drop and balloon SVGs. All decoration CSS-injection lives here + `decorationRenderer.ts`. |
| `src/settings/settings.ts` | Typed accessor for all `fancyEditorSounds.*` keys + `onDidChangeConfiguration` watcher pushing live updates. |
| `src/commands/` | Picker, test-play, mute toggle, open settings, show audio host (§7.3). |
| `src/statusBar.ts` | 🔊/🔇 toggle; warning state ("audio host unavailable — click to fix") when the webview is disposed/unresolved. |
| `src/log.ts` | `LogOutputChannel` "Fancy Editor Sounds" for diagnostics. |

### 2.2 Webview protocol

Host → webview: `init { sounds: [{ id, base64, mime }], masterGainDb, muted }` · `upsertSound { id, base64, mime }` · `play { id, gain, playbackRate }` · `setMasterGainDb` · `setMuted`.
Webview → host: `ready` · `decodeResult { id, ok, error? }` · `setVolumeRequest { percent }` · `toggleMuteRequest` · `log { level, message }`.

### 2.3 Audio host lifecycle

- Views resolve lazily when first visible. On activation, if not resolved and `fancyEditorSounds.audioHost.autoReveal` (default `true`): execute `fancyEditorSounds.audioHost.focus` once, then restore focus. With the Explorer open (the common case) this is invisible.
- Hidden after resolve (`retainContextWhenHidden`) → keeps playing.
- User hides the view / it's disposed → status bar warning state; clicking it re-reveals. No nagging otherwise.
- Autoplay: the main window requires user gesture (`autoplayPolicy: 'user-gesture-required'`), webview iframes carry `allow="autoplay"`; since every sound follows user input, the window always has sticky activation. Belt-and-braces: `resume()` retry per play.

### 2.4 Volume model (ported)

- `baseDb = lerp(-80, 0, masterVolumePercent / 100)`
- Interface sounds add `20 * log10(interfaceVolumePercent / 100)` (−80 if ≤ 0).
- Per action: `+ 20 * log10(volumeMultiplier)`.
- Web Audio linear gain = `10^(db/20)`; mute = master gain 0.
- Godot `pitch_scale` ≡ Web Audio `playbackRate` (both shift speed+pitch).

## 3. Sound table (defaults ported from `plugin.gd`)

All files ship in `media/sounds/` (30 files copied from the original repo).

| Action id | Default sound | Vol × | Pitch |
|---|---|---|---|
| `typing` | random of `key-press-1..4.mp3` | 0.7 | 1.0 |
| `deleting` | `key-delete.mp3` | 0.85 | 1.0 |
| `selecting` | `select-char.wav` | 0.6 | `0.8 + min(len/500, .25) + min(velocity/500, .25)` × rand(0.975–1.025); 25 ms cooldown |
| `selectingWord` | `select-all.wav` | 0.5 | 1.0 |
| `selectingAll` | `select-word.wav` | 1.0 | 1.0 |
| `deselecting` | `deselect.wav` | 0.5 | 1.0 |
| `caretMoving` | `key-movement.mp3` | 0.2 | rand(0.9–1.0) |
| `undo` | `key-invalid.wav` | 1.0 | 1.0 |
| `redo` | `key-invalid.wav` | 1.0 | 1.1 |
| `copy` | `check-on.wav` | 0.4 | 1.0 |
| `paste` | `badge-dink-max.wav` | 0.2 | 1.5 |
| `save` | `date-impact.wav` | 0.18 | 1.0 |
| `zapReached` | `select-char.wav` | 0.3 | rand(0.875–1.025) × `clamp(1 + n/200, 1, 2)` (§6.2) |
| `uiTabSwitch` | `notch-tick.wav` | 0.3 | rand(1.0–1.1) |
| `uiToggleOn` / `uiToggleOff` | `check-on.wav` / `check-off.wav` | 0.5 | 1.0 |
| `uiDebugStart` / `uiDebugStop` | `osd-on.wav` / `osd-off.wav` | 0.5 | 1.0 |
| `uiTaskSuccess` / `uiTaskFail` | `submit-select.wav` / `key-invalid.wav` | 0.5 | 1.0 |
| `uiScrollTick` | `notch-tick-very-short.wav` | 0.2 | up: rand(1.0–1.1), down: rand(0.8–0.9) |

`typing` accepts an array of sounds (random rotation); every other action takes one. "Overwrite playing" semantics ported: `selecting`-cooldown, `zapReached`, `uiScrollTick`, and hover-class sounds don't retrigger while already playing; everything else restarts freely (Web Audio: overlapping voices allowed; "don't retrigger" = skip play if that sound's last voice is still active).

## 4. Editor event classification

### 4.1 Per-document state (`DocState`, port of `SoundEditorInfo`)

Keyed by document URI, kept only for visible editors: full text snapshot (for deleted-text extraction), char count, caret line/col, selection length, last selection time, previous line count. Snapshot updated after each classified change. Dropped when the editor closes.

### 4.2 Classification rules (in order)

Given `onDidChangeTextDocument` for the active editor's document:

1. `event.reason === Undo` → `undo`; `=== Redo` → `redo`. (Multi-change undos = one sound.)
2. Multi-change events: if **all** changes insert identical text (multi-cursor typing/paste), classify by that text and animate each change range (within caps). Otherwise (formatter, rename, replace-all): **silence** — no sound, no animation.
3. Single change, net chars added > 0:
   - insert length 1 → `typing`;
   - insert length 2 with `rangeLength 0` whose 2nd char is a closing pair (`)]}"'` backtick) → `typing` (auto-closing brackets/quotes);
   - insert of one `\n` followed only by whitespace → `typing` (Enter with auto-indent);
   - otherwise ≥ 2 chars → `paste`. (Completion-accepts that replace a prefix land as `paste` — a pleasant plop; documented.)
4. Net chars removed > 0 → `deleting` (+ delete animation, §6). Cut (Ctrl+X) arrives here naturally.
5. `typing` additionally triggers the balloon animation for non-whitespace chars (§6.4).

Given `onDidChangeTextEditorSelection` (no concurrent document change this tick):

1. Selection non-empty and covers entire document → `selectingAll`.
2. Selection grew from empty to ≥ 2 chars in one event with `kind === Mouse`, and the selected text matches `^\w+$` → `selectingWord` (double-click); otherwise falls through to rule 3 as a drag.
3. Selection length changed by exactly ±1, or `kind === Mouse` drag → `selecting` with the velocity/length pitch formula (velocity = |Δlen| / Δt, Δt floored at 1 ms) and 25 ms cooldown.
4. Selection length jumped by > 1 via keyboard (Shift+Ctrl+Arrow, Shift+Down) → `selectingAll`.
5. Selection became empty (was non-empty) → `deselecting`.
6. Caret moved, no selection involved, no document change → `caretMoving`.

Other:

- `workspace.onWillSaveTextDocument` with `reason === Manual` → `save`. (Difference from Godot: fires only for dirty documents, and also covers menu-save. Accepted.)
- **Copy**: contributed keybinding `Ctrl+C` / `Cmd+C`, `when: "editorTextFocus && config.fancyEditorSounds.codeEditor.interceptCopyKeybinding"` → command plays `copy`, then `executeCommand('editor.action.clipboardCopyAction')`. Disclosed in README.
- Word-complete signal (for balloons) fires on: typed whitespace char, `caretMoving`, `deleting`, `paste`, `undo`, `redo`, `deselecting` (ported `should_complete_word_*`).

## 5. Interface events (adapted)

| Trigger | Action |
|---|---|
| `window.onDidChangeActiveTextEditor` (different tab) | `uiTabSwitch` |
| `window.onDidOpenTerminal` / `onDidCloseTerminal` | `uiToggleOn` / `uiToggleOff` |
| `debug.onDidStartDebugSession` / `onDidTerminateDebugSession` | `uiDebugStart` / `uiDebugStop` |
| `tasks.onDidEndTaskProcess` (exitCode 0 / else) | `uiTaskSuccess` / `uiTaskFail` |
| `debug.onDidChangeBreakpoints` (added / removed) | `uiToggleOn` / `uiToggleOff` |
| `window.onDidChangeTextEditorVisibleRanges` (scroll) | `uiScrollTick`, throttled ≥ 60 ms, pitch by direction |

Godot's hover sound has no VS Code trigger; the sound stays in the library, unmapped.

## 6. Animations

All animations are **baked**: at spawn time the extension simulates the motion once and emits a single SVG data-URI containing every character of the burst with CSS `@keyframes` (transform + opacity, GPU-composited). One `TextEditorDecorationType` per burst (balloons: per char), applied via `before` pseudo-element with CSS injection (`textDecoration: 'none; position: absolute; …'`), `z-index` above text, `pointer-events: none`. Disposed by timer at animation end + 200 ms. Technique precedent: vscode-power-mode (stable for years). Isolated in `svgAnimationFactory.ts` + `decorationRenderer.ts` so breakage degrades to sounds-only.

**Shared metrics:** `charWidth = 0.6 × editor.fontSize` (Godot uses the same 0.6), `tabWidth = tabSize × charWidth`, `lineHeight` from editor config (`0` → `1.5 × fontSize`), glyph scale = `fontSize / 14` (Godot parity), font family from `editor.fontFamily`. Char color: `fancyEditorSounds.animation.characterColor`, or auto by `activeColorTheme.kind` (dark `#d4d4d4`, light `#333333`, HC `#ffffff`). Decorations scroll with text (accepted difference from Godot; lifetimes ≤ 3 s).

**Caps:** `maxDeletedCharacters` per burst (default 25, clamp 0–200) with Godot's reservoir-style random replacement for overflow; whitespace advances position but never spawns; ≤ 60 concurrent bursts (oldest disposed); ≤ 24 live balloons.

### 6.1 Standard drop (port of `key_drop.tscn`)

Deleted run rendered as one falling label: 0.5 s, alpha 0.588 → 0 (fast-out curve), position (−8, −11.5) → (+13.7, +9) px via bezier drift down-right, all × glyph scale. Shown only for same-line deletions (backspace/delete/word — not line deletes, not tabbing; ported rule).

### 6.2 Zap to caret (port of `key_zap.gd` `move_towards_cursor`)

Per char: spawn at the char's original grid position; **target = text caret position after the deletion** (adaptation: Godot targets the mouse, unavailable in VS Code).

- `v₀ = (100·rand(−1,1), −startingVelocity·rand(0.7,1)·sign(dirToTarget.y))`; when spawn ≈ target (single backspace at the caret) `sign` is defined as +1, so the char arcs upward and falls back into the caret.
- Per 60 Hz step: `steering = limit(desired − v, steeringForce·dt)` where `desired = dirToTarget × 2000`; `v = limit(v + steering, 2000)`; inside `arrivalRadius = 200`: `v *= d/200` plus lerp pull `pos ← lerp(pos, target, 30·dt·0.5)`; `alpha = d/200`.
- Arrival tick at `d ≤ 25` → schedule `zapReached` at that simulated time (extension-host timer); despawn at `d ≤ 10` or `t > 3 s`.
- Accumulator `n`: +1 per arrival; pitch `rand(0.875–1.025) × clamp(1 + n/200, 1, 2)`; resets on any classified action other than `selecting`/`deselecting`/`deleting`/none (ported).
- Simulation waypoints downsampled (~every 2 frames) into `@keyframes` percentages.

### 6.3 Gravity (port of `apply_gravity`)

`v₀ = (rand(xMin, xMax), rand(yMin, yMax)) × startForceMultiplier` (defaults x ∈ [−600, 100], y ∈ [−500, −200], mult 1). Per step: `vy += gravity·dt·60` (default 10); `vx *= 0.98^(dt·60)`; `vy *= 0.99^(dt·60)`; rotation at per-char `rand(−5, 5)` rad/s. Fade linearly from t = 1.5 s to 0 at 3 s; despawn 3 s.

### 6.4 Typing balloon (port of `key_balloon.gd`)

Per visible typed char, anchored at its column: **rise** — y −25 px over 0.4 s cubic-in-out, alpha 0 → 1 over 0.3 s (0.1 s delay), scale → 0.8; **linger** — infinite bob ±3 px (0.8 s sine) with subtle scale pulses (0.8,0.8)→(0.6,1.0)→(1.2,0.9); **drop** on word-complete — decoration swapped to drop-variant SVG: y → start +10 px over 0.4 s, scale (1.3, 0.5) at 0.2 s → (0.1, 2.0) + fade over 0.25 s, removed at 0.45 s. Toggle `animation.typingBalloon` (default on, matching source behavior).

### 6.5 What gets animated (port of `check_deleted_text`)

Removed text comes from the `DocState` snapshot sliced by the change range (exact, better than Godot's reconstruction). Rules:

| Deletion kind | Standard | Zap/Gravity |
|---|---|---|
| Backspace/Delete/word-delete (same line) | ✔ deleted run | ✔ per char |
| Selection delete | ✖ | ✔ full selection text, chars at original grid offsets from selection start |
| Line delete (Ctrl+X, Shift+Del, multi-line backspace) | ✖ | ✔ removed line(s); lone newline join → `"\n"` skipped as whitespace |
| Tab-indent (`showDeletedOnTabbing`) | ✖ | ✔ affected lines' text (indent inserts at line starts, ≥ 1 line) |

Multi-line bursts lay out chars line by line (`y = lineIdx × lineHeight`), tabs/spaces advance x without spawning (ported `calculate_char_positions`).

## 7. Settings, commands, custom sounds

### 7.1 `contributes.configuration` (all live-update, no reload)

| Key | Type / default |
|---|---|
| `fancyEditorSounds.enabled` | bool `true` |
| `fancyEditorSounds.volume` | number 0–100, `50` |
| `fancyEditorSounds.codeEditor.enabled` | bool `true` |
| `fancyEditorSounds.codeEditor.sounds.{typing,deleting,selecting,selectingWord,selectingAll,deselecting,caretMoving,undo,redo,copy,paste,save,zapReached}` | bool `true` each |
| `fancyEditorSounds.codeEditor.interceptCopyKeybinding` | bool `true` |
| `fancyEditorSounds.interface.enabled` | bool `true` |
| `fancyEditorSounds.interface.volume` | number 0–200, `100` |
| `fancyEditorSounds.interface.sounds.{tabSwitch,terminalToggle,debugSession,taskResult,breakpointToggle,scrollTick}` | bool `true` each |
| `fancyEditorSounds.animation.enabled` | bool `true` |
| `fancyEditorSounds.animation.standardDelete` | bool `false` |
| `fancyEditorSounds.animation.flyingDelete` | bool `true` |
| `fancyEditorSounds.animation.flyingStyle` | enum `zapToCaret` \| `gravity`, default `zapToCaret` |
| `fancyEditorSounds.animation.typingBalloon` | bool `true` |
| `fancyEditorSounds.animation.showDeletedOnTabbing` | bool `true` |
| `fancyEditorSounds.animation.maxDeletedCharacters` | int 0–200, `25` |
| `fancyEditorSounds.animation.characterColor` | string `""` (auto) |
| `fancyEditorSounds.animation.zap.startingVelocity` | number 0–50000, `1000` |
| `fancyEditorSounds.animation.zap.steeringForce` | number 0–50000, `5000` |
| `fancyEditorSounds.animation.gravity.gravity` | number −100–100, `10` |
| `fancyEditorSounds.animation.gravity.startForceMultiplier` | number −5–5, `1` |
| `fancyEditorSounds.animation.gravity.startForceXMin/XMax/YMin/YMax` | number −2000–2000, `−600`/`100`/`−500`/`−200` |
| `fancyEditorSounds.customSounds` | object: actionId → path string or (typing only) string[]; `builtin:<file>` or absolute path; wav/mp3/ogg |
| `fancyEditorSounds.audioHost.autoReveal` | bool `true` |

Godot's `standard_delete=false`, `zap_delete_or_gravity=true`, `gravity_keys=false` defaults are preserved as `standardDelete=false`, `flyingDelete=true`, `flyingStyle=zapToCaret`. Standard + flying may run simultaneously (parity).

### 7.2 Custom sounds flow

`customSounds` resolution: `builtin:<name>` → bundled file; absolute path → read via `workspace.fs`. Failure (missing/undecodable, or > 5 MB) → one warning notification naming the file + fall back to default. The webview reports `decodeResult` so bad picks surface immediately.

### 7.3 Commands

| Command | Behavior |
|---|---|
| `fancyEditorSounds.changeSound` | QuickPick action list → QuickPick: **Reset to default** / **Browse file…** / built-in library entries (highlight = preview-play) → writes `customSounds`. |
| `fancyEditorSounds.testSound` | QuickPick action → plays with current settings. |
| `fancyEditorSounds.toggleMute` | Flips `fancyEditorSounds.enabled`; bound to status bar item. |
| `fancyEditorSounds.openSettings` | Opens settings filtered to `fancyEditorSounds`. |
| `fancyEditorSounds.showAudioHost` | Reveals the audio host view (troubleshooting). |

## 8. Error handling

- Every event-listener body wrapped in try/catch → log to output channel; a failure never breaks typing or other listeners.
- Audio host unavailable → plays dropped silently, status bar warning state, one auto-reveal attempt per session.
- Custom-sound failures → §7.2 (notify once per offending file per session).
- Oversized bursts → caps (§6); decoration disposal always timer-guaranteed.

## 9. Testing

**Unit (mocha, pure Node):** classifier sequences (typing/paste/undo/redo/multi-cursor/formatter-silence/selection kinds/word-select/select-all); deleted-text extraction for every §6.5 case; physics baking with seeded RNG → deterministic keyframes + arrival times; dB→gain math incl. interface adjustment; SVG factory snapshots; `customSounds` resolution (builtin refs, missing files, arrays).

**Integration (@vscode/test-electron):** activation; typed edits produce decorations + engine messages (webview mocked behind the `AudioEngine` interface); commands registered; configuration changes propagate live.

**Manual checklist (release gate):** every action audible with correct pitch behavior; animations visually match the original GIFs; latency subjectively instant (< ~30 ms); webview lifecycle (switch sidebars, hide view, close sidebar, reload window); picker E2E incl. preview; Windows + one of macOS/Linux spot-check; `vsce package` installs clean.

## 10. Packaging & licensing

- `vsce package` → installable VSIX; publisher metadata, icon (original artwork, not Godot's), README with feature previews, settings reference, Ctrl+C-interception disclosure, audio-host explanation.
- Code: MIT, crediting Aventero's Godot plugin as the source work.
- Sounds: from [ppy/osu-resources](https://github.com/ppy/osu-resources) (CC-BY-NC-4.0) — THIRD-PARTY-NOTICES + README attribution, same posture as the original plugin. Extension is free/non-commercial.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Decoration CSS injection is unofficial API surface | Isolated in 2 files; degrades to sounds-only; Power Mode precedent (7+ years stable). |
| Webview autoplay blocked | `allow="autoplay"` + sticky activation from typing + per-play `resume()` retry. |
| Audio latency disappoints | Measure in an early implementation spike; documented fallback = native-process engine behind the same `AudioEngine` interface. |
| SVG-in-`<img>` CSS animation quirk in some VS Code build | Verify in an early implementation spike; fallback technique = per-frame decoration updates (Power Mode style). |
| Keybinding interception conflicts (vim etc.) | Off-switch setting + README disclosure. |

## 12. Success criteria

1. All 13 code-editor actions audible with ported pitch/volume behaviors; all 6 interface events audible.
2. Standard, zap-to-caret, gravity, balloon, and tab-indent animations recognizably match the originals (constants ported).
3. Every setting live-updates; custom sounds assignable via picker and by hand; bad files fail gracefully.
4. Works on Windows/macOS/Linux desktop VS Code ≥ 1.85; typing latency subjectively instant.
5. `vsce package` yields a marketplace-ready VSIX with complete licensing/attribution.
