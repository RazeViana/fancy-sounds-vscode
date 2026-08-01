# Fancy Editor Sounds (VS Code) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A marketplace-ready VS Code extension porting Aventero's Godot-Fancy-Editor-Sounds: typing/editing sounds with pitch behaviors, delete animations (standard drop, zap-to-caret, gravity), typing balloons, adapted interface sounds, full settings incl. custom sounds.

**Architecture:** Web Audio engine inside a `WebviewView` (Explorer sidebar, `retainContextWhenHidden`) receives base64 sound bytes and `play` messages from the extension host. Editor events are classified by pure functions (ported from `plugin.gd`); animations are physics-simulated once per burst and rendered as SVG-data-URI CSS-keyframe decorations (Power-Mode-style CSS injection). Everything impure takes injected deps so unit tests run in plain Node.

**Tech Stack:** TypeScript strict, esbuild bundle, mocha unit tests (compiled by tsc to `out/`), @vscode/test-electron integration test, @vscode/vsce packaging. No runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-08-01-fancy-editor-sounds-design.md` — the authority for all constants and behaviors.

## Global Constraints

- `engines.vscode: ^1.85.0`; activation event `onStartupFinished`; main `./dist/extension.js`.
- Zero runtime npm dependencies. `vscode` is the only external in the bundle.
- **No module except** `src/extension.ts`, `src/audio/soundHostView.ts`, and `src/vscodeGlue.ts` may import `vscode` at runtime. Everything else uses `import type * as vscode from 'vscode'` (type-only) and receives instances via constructor/params — this keeps unit tests vscode-free.
- All user-visible strings/settings live under prefix `fancyEditorSounds.`; command IDs `fancyEditorSounds.*`; view id `fancyEditorSounds.audioHost`.
- Ported constants are law (spec §3, §6): do not "improve" numbers.
- Windows dev machine: run commands in PowerShell unless a step says otherwise. `npx` invokes local devDeps.
- Every event-listener body is wrapped in try/catch that logs and never rethrows.
- Commit after every task with the exact message given.

## File Structure (final)

```
package.json esbuild.mjs tsconfig.json .vscodeignore .gitignore .mocharc.json
LICENSE THIRD-PARTY-NOTICES.md README.md
media/icon.png
media/sounds/*.wav|*.mp3            (30 files, Task 2)
media/webview/audioHost.js          (Web Audio engine + mini panel)
src/extension.ts                    (composition root — imports vscode)
src/vscodeGlue.ts                   (thin real-API adapters — imports vscode)
src/log.ts                          (Logger interface + no-op)
src/actions.ts                      (ActionId, SOUND_TABLE, BUILTIN_SOUND_FILES)
src/volume.ts                       (dB math)
src/settings.ts                     (FancySettings snapshot, readSettingsFrom, isActionEnabled)
src/audio/messages.ts               (host<->webview message types)
src/audio/audioEngine.ts            (play facade)
src/audio/soundBank.ts              (asset resolution/bytes/base64)
src/audio/soundHostView.ts          (WebviewViewProvider + HTML)
src/events/docClassifier.ts         (pure doc-change classification)
src/events/selectionClassifier.ts   (pure selection classification)
src/events/editorEventController.ts (wires events -> engine/animators)
src/events/interfaceEvents.ts       (adapted UI sounds)
src/anim/metrics.ts                 (font metrics from config)
src/anim/physics.ts                 (simulateZap/simulateGravity)
src/anim/svgFactory.ts              (burst/standard/balloon SVGs)
src/anim/decorationRenderer.ts      (decoration types, caps, disposal)
src/anim/deleteAnimator.ts          (sprites, bursts, arrival sounds)
src/anim/typingAnimator.ts          (balloons)
src/commands/commands.ts            (picker/test/mute/settings/reveal)
src/statusBar.ts
test/unit/*.test.ts                 (mocha)
test/integration/runTest.ts, test/integration/suite/index.ts, test/integration/suite/extension.test.ts
```

---

### Task 1: Scaffold — package.json, build, test harness, hello activation

**Files:**
- Create: `package.json`, `tsconfig.json`, `esbuild.mjs`, `.gitignore`, `.vscodeignore`, `.mocharc.json`, `src/extension.ts`, `src/log.ts`, `test/unit/smoke.test.ts`

**Interfaces:**
- Produces: npm scripts `build`, `watch`, `compile-tests`, `test:unit`; `Logger` interface `{ info(msg: string): void; warn(msg: string): void; error(msg: string): void }` and `nullLogger` from `src/log.ts`. The full `contributes` block (configuration/commands/view/keybinding) that all later tasks rely on.

- [ ] **Step 1: Write package.json** (complete — later tasks implement what it declares)

```json
{
  "name": "fancy-editor-sounds",
  "displayName": "Fancy Editor Sounds",
  "description": "Typing sounds and delete animations — a port of the Godot Fancy Editor Sounds plugin. Standard, zap and gravity delete animations, typing balloons, UI sounds, custom sounds.",
  "version": "0.1.0",
  "publisher": "fancy-editor-sounds-dev",
  "repository": { "type": "git", "url": "https://github.com/placeholder/fancy-sounds-vscode" },
  "license": "MIT",
  "icon": "media/icon.png",
  "engines": { "vscode": "^1.85.0" },
  "categories": ["Other"],
  "keywords": ["sounds", "typing", "keyboard", "fun", "animations"],
  "main": "./dist/extension.js",
  "activationEvents": ["onStartupFinished"],
  "contributes": {
    "views": {
      "explorer": [
        {
          "type": "webview",
          "id": "fancyEditorSounds.audioHost",
          "name": "Fancy Sounds",
          "icon": "media/icon.png",
          "contextualTitle": "Fancy Editor Sounds",
          "visibility": "visible"
        }
      ]
    },
    "commands": [
      { "command": "fancyEditorSounds.changeSound", "title": "Change Sound for Action…", "category": "Fancy Editor Sounds" },
      { "command": "fancyEditorSounds.testSound", "title": "Test Play Action…", "category": "Fancy Editor Sounds" },
      { "command": "fancyEditorSounds.toggleMute", "title": "Toggle Mute", "category": "Fancy Editor Sounds" },
      { "command": "fancyEditorSounds.openSettings", "title": "Open Settings", "category": "Fancy Editor Sounds" },
      { "command": "fancyEditorSounds.showAudioHost", "title": "Show Audio Host View", "category": "Fancy Editor Sounds" },
      { "command": "fancyEditorSounds.copyWithSound", "title": "Copy (with sound)", "category": "Fancy Editor Sounds" }
    ],
    "keybindings": [
      {
        "command": "fancyEditorSounds.copyWithSound",
        "key": "ctrl+c",
        "mac": "cmd+c",
        "when": "editorTextFocus && config.fancyEditorSounds.enabled && config.fancyEditorSounds.codeEditor.interceptCopyKeybinding"
      }
    ],
    "configuration": {
      "title": "Fancy Editor Sounds",
      "properties": {
        "fancyEditorSounds.enabled": { "type": "boolean", "default": true, "description": "Master switch for all sounds and animations." },
        "fancyEditorSounds.volume": { "type": "number", "default": 50, "minimum": 0, "maximum": 100, "description": "Master volume percent (0 = -80 dB, 100 = 0 dB)." },
        "fancyEditorSounds.codeEditor.enabled": { "type": "boolean", "default": true, "description": "Enable code editor sounds." },
        "fancyEditorSounds.codeEditor.interceptCopyKeybinding": { "type": "boolean", "default": true, "description": "Bind Ctrl+C/Cmd+C to play the copy sound before copying. Disable if it conflicts with other extensions." },
        "fancyEditorSounds.codeEditor.sounds.typing": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.deleting": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.selecting": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.selectingWord": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.selectingAll": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.deselecting": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.caretMoving": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.undo": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.redo": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.copy": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.paste": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.save": { "type": "boolean", "default": true },
        "fancyEditorSounds.codeEditor.sounds.zapReached": { "type": "boolean", "default": true },
        "fancyEditorSounds.interface.enabled": { "type": "boolean", "default": true, "description": "Enable adapted interface sounds (tabs, terminal, debug, tasks, breakpoints, scroll)." },
        "fancyEditorSounds.interface.volume": { "type": "number", "default": 100, "minimum": 0, "maximum": 200, "description": "Interface volume percent relative to master (100 = +0 dB, 200 = +6 dB)." },
        "fancyEditorSounds.interface.sounds.tabSwitch": { "type": "boolean", "default": true },
        "fancyEditorSounds.interface.sounds.terminalToggle": { "type": "boolean", "default": true },
        "fancyEditorSounds.interface.sounds.debugSession": { "type": "boolean", "default": true },
        "fancyEditorSounds.interface.sounds.taskResult": { "type": "boolean", "default": true },
        "fancyEditorSounds.interface.sounds.breakpointToggle": { "type": "boolean", "default": true },
        "fancyEditorSounds.interface.sounds.scrollTick": { "type": "boolean", "default": true },
        "fancyEditorSounds.animation.enabled": { "type": "boolean", "default": true, "description": "Enable delete/typing animations." },
        "fancyEditorSounds.animation.standardDelete": { "type": "boolean", "default": false, "description": "Deleted text drops down and fades (standard animation)." },
        "fancyEditorSounds.animation.flyingDelete": { "type": "boolean", "default": true, "description": "Deleted characters fly (zap-to-caret or gravity, see flyingStyle)." },
        "fancyEditorSounds.animation.flyingStyle": { "type": "string", "enum": ["zapToCaret", "gravity"], "default": "zapToCaret", "description": "Flying delete style: steer into the caret, or launch with gravity physics." },
        "fancyEditorSounds.animation.typingBalloon": { "type": "boolean", "default": true, "description": "Typed characters float up like balloons and drop when the word completes." },
        "fancyEditorSounds.animation.showDeletedOnTabbing": { "type": "boolean", "default": true, "description": "Indenting lines animates the affected lines' text." },
        "fancyEditorSounds.animation.maxDeletedCharacters": { "type": "number", "default": 25, "minimum": 0, "maximum": 200, "description": "Max characters animated per delete burst." },
        "fancyEditorSounds.animation.characterColor": { "type": "string", "default": "", "description": "CSS color for animated characters. Empty = auto by theme." },
        "fancyEditorSounds.animation.zap.startingVelocity": { "type": "number", "default": 1000, "minimum": 0, "maximum": 50000 },
        "fancyEditorSounds.animation.zap.steeringForce": { "type": "number", "default": 5000, "minimum": 0, "maximum": 50000 },
        "fancyEditorSounds.animation.gravity.gravity": { "type": "number", "default": 10, "minimum": -100, "maximum": 100 },
        "fancyEditorSounds.animation.gravity.startForceMultiplier": { "type": "number", "default": 1, "minimum": -5, "maximum": 5 },
        "fancyEditorSounds.animation.gravity.startForceXMin": { "type": "number", "default": -600, "minimum": -2000, "maximum": 2000 },
        "fancyEditorSounds.animation.gravity.startForceXMax": { "type": "number", "default": 100, "minimum": -2000, "maximum": 2000 },
        "fancyEditorSounds.animation.gravity.startForceYMin": { "type": "number", "default": -500, "minimum": -2000, "maximum": 2000 },
        "fancyEditorSounds.animation.gravity.startForceYMax": { "type": "number", "default": -200, "minimum": -2000, "maximum": 2000 },
        "fancyEditorSounds.customSounds": {
          "type": "object",
          "default": {},
          "description": "Per-action sound overrides. Key: action id (e.g. 'typing', 'deleting', 'uiTabSwitch'). Value: absolute path to a wav/mp3/ogg, 'builtin:<file>' (e.g. 'builtin:notch-tick.wav'), or for 'typing' an array of those.",
          "additionalProperties": { "anyOf": [{ "type": "string" }, { "type": "array", "items": { "type": "string" } }] }
        },
        "fancyEditorSounds.audioHost.autoReveal": { "type": "boolean", "default": true, "description": "Reveal the audio host view once per window so sounds can start without interaction." }
      }
    }
  },
  "scripts": {
    "build": "node esbuild.mjs --production",
    "watch": "node esbuild.mjs --watch",
    "compile-tests": "tsc -p ./",
    "test:unit": "npm run compile-tests && mocha",
    "test:integration": "npm run compile-tests && npm run build && node out/test/integration/runTest.js",
    "vscode:prepublish": "npm run build",
    "package": "vsce package"
  },
  "devDependencies": {
    "@types/mocha": "^10.0.6",
    "@types/node": "^18.19.0",
    "@types/vscode": "^1.85.0",
    "@vscode/test-electron": "^2.4.0",
    "@vscode/vsce": "^2.26.0",
    "esbuild": "^0.21.0",
    "mocha": "^10.4.0",
    "typescript": "^5.4.0"
  }
}
```

Note: `publisher` and `repository.url` must be replaced with the user's real marketplace publisher id / repo before `vsce publish`; `vsce package` works as-is.

- [ ] **Step 2: Write tsconfig.json, esbuild.mjs, .mocharc.json, .gitignore, .vscodeignore**

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "module": "commonjs",
    "target": "ES2022",
    "lib": ["ES2022"],
    "outDir": "out",
    "rootDir": ".",
    "strict": true,
    "sourceMap": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true
  },
  "include": ["src/**/*", "test/**/*"],
  "exclude": ["node_modules", "out", "dist", "media"]
}
```

`esbuild.mjs`:
```js
import esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const ctx = await esbuild.context({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: !production,
  minify: production,
});

if (watch) {
  await ctx.watch();
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
```

`.mocharc.json`:
```json
{ "spec": "out/test/unit/**/*.test.js", "timeout": 5000 }
```

`.gitignore`:
```
node_modules/
out/
dist/
*.vsix
```

`.vscodeignore`:
```
.vscode/**
.gitignore
.mocharc.json
src/**
test/**
out/**
node_modules/**
esbuild.mjs
tsconfig.json
docs/**
**/*.map
```

- [ ] **Step 3: Write src/log.ts and minimal src/extension.ts**

`src/log.ts`:
```ts
export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

export const nullLogger: Logger = { info() {}, warn() {}, error() {} };
```

`src/extension.ts`:
```ts
import * as vscode from 'vscode';

export function activate(_context: vscode.ExtensionContext): void {
  console.log('[fancy-editor-sounds] activated');
}

export function deactivate(): void {}
```

- [ ] **Step 4: Write the smoke test** — `test/unit/smoke.test.ts`:

```ts
import * as assert from 'assert';
import { nullLogger } from '../../src/log';

describe('smoke', () => {
  it('test harness compiles and runs', () => {
    nullLogger.info('hello');
    assert.strictEqual(1 + 1, 2);
  });
});
```

- [ ] **Step 5: Install and verify**

Run: `npm install` then `npm run build` then `npm run test:unit`
Expected: install succeeds; `dist/extension.js` exists; mocha reports `1 passing`.

- [ ] **Step 6: Commit**

```powershell
git add -A; git commit -m "chore: scaffold extension (build, tests, manifest)"
```

---

### Task 2: Bundle the 30 original sounds + licensing files

**Files:**
- Create: `media/sounds/*` (30 files), `LICENSE`, `THIRD-PARTY-NOTICES.md`, `test/unit/assets.test.ts`

**Interfaces:**
- Produces: `media/sounds/<file>` paths used by `SoundBank` (Task 6); the canonical 30-file list also lives in `src/actions.ts` as `BUILTIN_SOUND_FILES` (Task 3).

- [ ] **Step 1: Copy sounds from the original repo**

```powershell
$clone = "$env:TEMP\godot-fancy-sounds-clone"
if (-not (Test-Path "$clone\addons\fancy_editor_sounds\keyboard_sounds")) {
  git clone --depth 1 https://github.com/Aventero/Godot-Fancy-Editor-Sounds $clone
}
New-Item -ItemType Directory -Force media\sounds | Out-Null
Copy-Item "$clone\addons\fancy_editor_sounds\keyboard_sounds\*.wav" media\sounds
Copy-Item "$clone\addons\fancy_editor_sounds\keyboard_sounds\*.mp3" media\sounds
(Get-ChildItem media\sounds | Measure-Object).Count
```
Expected final count printed: `30`.

- [ ] **Step 2: Write LICENSE (MIT)**

```
MIT License

Copyright (c) 2026 Fancy Editor Sounds contributors
Copyright (c) 2025 Aventero (original Godot plugin "Godot Fancy Editor Sounds")

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 3: Write THIRD-PARTY-NOTICES.md**

```markdown
# Third-Party Notices

## Sounds (media/sounds/)

All audio files bundled in `media/sounds/` originate from
[ppy/osu-resources](https://github.com/ppy/osu-resources) (assets of the
osu!(lazer) client) and are licensed under
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
© ppy Pty Ltd. This extension is free and non-commercial and is not
affiliated with osu!/ppy — it just uses some of its wonderful sounds.

They reach this project by way of
[Aventero/Godot-Fancy-Editor-Sounds](https://github.com/Aventero/Godot-Fancy-Editor-Sounds)
(MIT), the Godot editor plugin this extension is a port of.
```

- [ ] **Step 4: Write the asset completeness test** — `test/unit/assets.test.ts`:

```ts
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const EXPECTED = [
  'badge-dink-max.wav', 'button-hover.wav', 'button-sidebar-hover-megashort.wav',
  'button-sidebar-hover.wav', 'button-sidebar-select.wav', 'check-off.wav', 'check-on.wav',
  'date-impact.wav', 'default-hover.wav', 'deselect.wav', 'key-confirm.mp3', 'key-delete.mp3',
  'key-invalid.wav', 'key-movement.mp3', 'key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3',
  'key-press-4.mp3', 'notch-tick-deeper.wav', 'notch-tick-short.wav', 'notch-tick-very-short.wav',
  'notch-tick.wav', 'osd-change.wav', 'osd-off.wav', 'osd-on.wav', 'select-all.wav',
  'select-char.wav', 'select-difficulty.wav', 'select-word.wav', 'submit-select.wav',
];

describe('bundled sound assets', () => {
  const dir = path.join(__dirname, '..', '..', '..', 'media', 'sounds');

  it('contains exactly the 30 expected files, none empty', () => {
    const actual = fs.readdirSync(dir).sort();
    assert.deepStrictEqual(actual, [...EXPECTED].sort());
    for (const f of EXPECTED) {
      assert.ok(fs.statSync(path.join(dir, f)).size > 1000, `${f} suspiciously small`);
    }
  });
});
```

- [ ] **Step 5: Run tests** — `npm run test:unit` → Expected: `2 passing`.

- [ ] **Step 6: Commit**

```powershell
git add -A; git commit -m "feat: bundle original osu! sound assets with attribution"
```

---

### Task 3: `actions.ts` (sound table) + `volume.ts` (dB math)

**Files:**
- Create: `src/actions.ts`, `src/volume.ts`, `test/unit/actions.test.ts`, `test/unit/volume.test.ts`

**Interfaces:**
- Produces:
  - `type ActionId` — the 20 ids: `'typing'|'deleting'|'selecting'|'selectingWord'|'selectingAll'|'deselecting'|'caretMoving'|'undo'|'redo'|'copy'|'paste'|'save'|'zapReached'|'uiTabSwitch'|'uiToggleOn'|'uiToggleOff'|'uiDebugStart'|'uiDebugStop'|'uiTaskSuccess'|'uiTaskFail'|'uiScrollTick'` (21 literals — `uiTaskFail` included).
  - `interface SoundDef { files: string[]; volumeMultiplier: number; category: 'codeEditor' | 'interface'; toggleKey: string }`
  - `const SOUND_TABLE: Record<ActionId, SoundDef>`, `const ALL_ACTIONS: ActionId[]`, `const BUILTIN_SOUND_FILES: string[]` (30), `const NO_RETRIGGER: Set<ActionId>`
  - `volume.ts`: `baseVolumeDb(percent: number): number`, `interfaceAdjustmentDb(percent: number): number`, `multiplierDb(mult: number): number`, `dbToLinear(db: number): number`

- [ ] **Step 1: Write failing tests** — `test/unit/volume.test.ts`:

```ts
import * as assert from 'assert';
import { baseVolumeDb, interfaceAdjustmentDb, multiplierDb, dbToLinear } from '../../src/volume';

const close = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

describe('volume math (ported from plugin.gd)', () => {
  it('baseVolumeDb maps 0..100% to -80..0 dB linearly', () => {
    close(baseVolumeDb(0), -80);
    close(baseVolumeDb(50), -40);
    close(baseVolumeDb(100), 0);
  });
  it('interfaceAdjustmentDb: 100% = 0 dB, 200% = +6.02 dB, 50% = -6.02 dB, <=0 = -80', () => {
    close(interfaceAdjustmentDb(100), 0);
    close(interfaceAdjustmentDb(200), 20 * Math.log10(2), 1e-9);
    close(interfaceAdjustmentDb(50), -20 * Math.log10(2), 1e-9);
    close(interfaceAdjustmentDb(0), -80);
  });
  it('multiplierDb: 1.0 = 0 dB, 0.7 ≈ -3.098 dB', () => {
    close(multiplierDb(1), 0);
    close(multiplierDb(0.7), 20 * Math.log10(0.7), 1e-9);
  });
  it('dbToLinear: 0 dB = 1, -20 dB = 0.1, -80 dB ≈ 0.0001', () => {
    close(dbToLinear(0), 1);
    close(dbToLinear(-20), 0.1, 1e-9);
    close(dbToLinear(-80), 0.0001, 1e-9);
  });
});
```

`test/unit/actions.test.ts`:

```ts
import * as assert from 'assert';
import { ALL_ACTIONS, SOUND_TABLE, BUILTIN_SOUND_FILES, NO_RETRIGGER } from '../../src/actions';

describe('SOUND_TABLE (ported defaults)', () => {
  it('has all 21 actions', () => {
    assert.strictEqual(ALL_ACTIONS.length, 21);
  });
  it('every action has files that exist in BUILTIN_SOUND_FILES', () => {
    for (const a of ALL_ACTIONS) {
      const def = SOUND_TABLE[a];
      assert.ok(def.files.length >= 1, a);
      for (const f of def.files) assert.ok(BUILTIN_SOUND_FILES.includes(f), `${a}: ${f}`);
    }
  });
  it('spot-checks ported values', () => {
    assert.deepStrictEqual(SOUND_TABLE.typing.files,
      ['key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3', 'key-press-4.mp3']);
    assert.strictEqual(SOUND_TABLE.typing.volumeMultiplier, 0.7);
    assert.strictEqual(SOUND_TABLE.save.volumeMultiplier, 0.18);
    assert.deepStrictEqual(SOUND_TABLE.save.files, ['date-impact.wav']);
    assert.strictEqual(SOUND_TABLE.selectingAll.files[0], 'select-word.wav');
    assert.strictEqual(SOUND_TABLE.selectingWord.files[0], 'select-all.wav');
    assert.strictEqual(SOUND_TABLE.zapReached.volumeMultiplier, 0.3);
    assert.strictEqual(SOUND_TABLE.uiScrollTick.category, 'interface');
    assert.strictEqual(SOUND_TABLE.uiScrollTick.toggleKey, 'scrollTick');
    assert.strictEqual(SOUND_TABLE.deleting.volumeMultiplier, 0.85);
    assert.strictEqual(BUILTIN_SOUND_FILES.length, 30);
  });
  it('no-retrigger set', () => {
    assert.deepStrictEqual([...NO_RETRIGGER].sort(), ['selecting', 'uiScrollTick', 'zapReached']);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → Expected: FAIL (cannot find module `../../src/volume`).

- [ ] **Step 3: Implement** — `src/volume.ts`:

```ts
// Ported from plugin.gd: base_volume_from_percentage / additional_db_from_percentage.
export function baseVolumeDb(percent: number): number {
  return -80 + (0 - -80) * (percent / 100);
}

export function interfaceAdjustmentDb(percent: number): number {
  if (percent <= 0) return -80;
  return 20 * Math.log10(percent / 100);
}

export function multiplierDb(mult: number): number {
  return 20 * Math.log10(mult);
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}
```

`src/actions.ts`:

```ts
export type ActionId =
  | 'typing' | 'deleting' | 'selecting' | 'selectingWord' | 'selectingAll'
  | 'deselecting' | 'caretMoving' | 'undo' | 'redo' | 'copy' | 'paste' | 'save'
  | 'zapReached'
  | 'uiTabSwitch' | 'uiToggleOn' | 'uiToggleOff' | 'uiDebugStart' | 'uiDebugStop'
  | 'uiTaskSuccess' | 'uiTaskFail' | 'uiScrollTick';

export interface SoundDef {
  files: string[];               // file names inside media/sounds/
  volumeMultiplier: number;      // ported per-player multiplier
  category: 'codeEditor' | 'interface';
  toggleKey: string;             // settings key under codeEditor.sounds.* / interface.sounds.*
}

// Volumes/files ported 1:1 from plugin.gd initialize(); ui* rows are the
// adapted interface mapping from the spec (§3/§5).
export const SOUND_TABLE: Record<ActionId, SoundDef> = {
  typing:        { files: ['key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3', 'key-press-4.mp3'], volumeMultiplier: 0.7, category: 'codeEditor', toggleKey: 'typing' },
  deleting:      { files: ['key-delete.mp3'], volumeMultiplier: 0.85, category: 'codeEditor', toggleKey: 'deleting' },
  selecting:     { files: ['select-char.wav'], volumeMultiplier: 0.6, category: 'codeEditor', toggleKey: 'selecting' },
  selectingWord: { files: ['select-all.wav'], volumeMultiplier: 0.5, category: 'codeEditor', toggleKey: 'selectingWord' },
  selectingAll:  { files: ['select-word.wav'], volumeMultiplier: 1.0, category: 'codeEditor', toggleKey: 'selectingAll' },
  deselecting:   { files: ['deselect.wav'], volumeMultiplier: 0.5, category: 'codeEditor', toggleKey: 'deselecting' },
  caretMoving:   { files: ['key-movement.mp3'], volumeMultiplier: 0.2, category: 'codeEditor', toggleKey: 'caretMoving' },
  undo:          { files: ['key-invalid.wav'], volumeMultiplier: 1.0, category: 'codeEditor', toggleKey: 'undo' },
  redo:          { files: ['key-invalid.wav'], volumeMultiplier: 1.0, category: 'codeEditor', toggleKey: 'redo' },
  copy:          { files: ['check-on.wav'], volumeMultiplier: 0.4, category: 'codeEditor', toggleKey: 'copy' },
  paste:         { files: ['badge-dink-max.wav'], volumeMultiplier: 0.2, category: 'codeEditor', toggleKey: 'paste' },
  save:          { files: ['date-impact.wav'], volumeMultiplier: 0.18, category: 'codeEditor', toggleKey: 'save' },
  zapReached:    { files: ['select-char.wav'], volumeMultiplier: 0.3, category: 'codeEditor', toggleKey: 'zapReached' },
  uiTabSwitch:       { files: ['notch-tick.wav'], volumeMultiplier: 0.3, category: 'interface', toggleKey: 'tabSwitch' },
  uiToggleOn:        { files: ['check-on.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'terminalToggle' },
  uiToggleOff:       { files: ['check-off.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'terminalToggle' },
  uiDebugStart:      { files: ['osd-on.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'debugSession' },
  uiDebugStop:       { files: ['osd-off.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'debugSession' },
  uiTaskSuccess:     { files: ['submit-select.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'taskResult' },
  uiTaskFail:        { files: ['key-invalid.wav'], volumeMultiplier: 0.5, category: 'interface', toggleKey: 'taskResult' },
  uiScrollTick:      { files: ['notch-tick-very-short.wav'], volumeMultiplier: 0.2, category: 'interface', toggleKey: 'scrollTick' },
};

export const ALL_ACTIONS = Object.keys(SOUND_TABLE) as ActionId[];

// Ported "should_overwrite_playing = false" behaviors.
export const NO_RETRIGGER: Set<ActionId> = new Set(['selecting', 'zapReached', 'uiScrollTick']);

export const BUILTIN_SOUND_FILES: string[] = [
  'badge-dink-max.wav', 'button-hover.wav', 'button-sidebar-hover-megashort.wav',
  'button-sidebar-hover.wav', 'button-sidebar-select.wav', 'check-off.wav', 'check-on.wav',
  'date-impact.wav', 'default-hover.wav', 'deselect.wav', 'key-confirm.mp3', 'key-delete.mp3',
  'key-invalid.wav', 'key-movement.mp3', 'key-press-1.mp3', 'key-press-2.mp3', 'key-press-3.mp3',
  'key-press-4.mp3', 'notch-tick-deeper.wav', 'notch-tick-short.wav', 'notch-tick-very-short.wav',
  'notch-tick.wav', 'osd-change.wav', 'osd-off.wav', 'osd-on.wav', 'select-all.wav',
  'select-char.wav', 'select-difficulty.wav', 'select-word.wav', 'submit-select.wav',
];
```

Note the test asserts `ALL_ACTIONS.length === 21` — the ActionId union lists 21 ids.

- [ ] **Step 4: Run tests** — `npm run test:unit` → Expected: all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: action/sound table and dB math (ported constants)"
```

---

### Task 4: `settings.ts` — snapshot, reader, enablement

**Files:**
- Create: `src/settings.ts`, `test/unit/settings.test.ts`

**Interfaces:**
- Consumes: `ActionId`, `SOUND_TABLE` from `src/actions.ts`.
- Produces:
  - `interface FancySettings` (exact shape below — later tasks receive this whole object)
  - `type ConfigGetter = <T>(key: string, defaultValue: T) => T` (keys WITHOUT the `fancyEditorSounds.` prefix)
  - `function readSettingsFrom(get: ConfigGetter): FancySettings`
  - `function isActionEnabled(s: FancySettings, action: ActionId): boolean`

- [ ] **Step 1: Write failing tests** — `test/unit/settings.test.ts`:

```ts
import * as assert from 'assert';
import { readSettingsFrom, isActionEnabled, ConfigGetter, FancySettings } from '../../src/settings';

function getterWith(overrides: Record<string, unknown>): ConfigGetter {
  return <T>(key: string, def: T): T =>
    (Object.prototype.hasOwnProperty.call(overrides, key) ? (overrides[key] as T) : def);
}

describe('settings', () => {
  it('reads defaults when nothing is set', () => {
    const s = readSettingsFrom(getterWith({}));
    assert.strictEqual(s.enabled, true);
    assert.strictEqual(s.volume, 50);
    assert.strictEqual(s.interfaceVolume, 100);
    assert.strictEqual(s.animation.standardDelete, false);
    assert.strictEqual(s.animation.flyingDelete, true);
    assert.strictEqual(s.animation.flyingStyle, 'zapToCaret');
    assert.strictEqual(s.animation.maxDeletedCharacters, 25);
    assert.strictEqual(s.animation.zap.startingVelocity, 1000);
    assert.strictEqual(s.animation.gravity.startForceXMin, -600);
    assert.deepStrictEqual(s.customSounds, {});
  });
  it('clamps maxDeletedCharacters to 0..200', () => {
    const s = readSettingsFrom(getterWith({ 'animation.maxDeletedCharacters': 5000 }));
    assert.strictEqual(s.animation.maxDeletedCharacters, 200);
  });
  it('isActionEnabled honors master, category and per-action toggles', () => {
    const base = readSettingsFrom(getterWith({}));
    assert.strictEqual(isActionEnabled(base, 'typing'), true);
    assert.strictEqual(isActionEnabled(base, 'uiTabSwitch'), true);

    const offMaster = readSettingsFrom(getterWith({ 'enabled': false }));
    assert.strictEqual(isActionEnabled(offMaster, 'typing'), false);

    const offCategory = readSettingsFrom(getterWith({ 'codeEditor.enabled': false }));
    assert.strictEqual(isActionEnabled(offCategory, 'typing'), false);
    assert.strictEqual(isActionEnabled(offCategory, 'uiTabSwitch'), true);

    const offOne = readSettingsFrom(getterWith({ 'codeEditor.sounds.paste': false }));
    assert.strictEqual(isActionEnabled(offOne, 'paste'), false);
    assert.strictEqual(isActionEnabled(offOne, 'typing'), true);

    const offUi = readSettingsFrom(getterWith({ 'interface.sounds.taskResult': false }));
    assert.strictEqual(isActionEnabled(offUi, 'uiTaskSuccess'), false);
    assert.strictEqual(isActionEnabled(offUi, 'uiTaskFail'), false);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL (module not found).

- [ ] **Step 3: Implement** — `src/settings.ts`:

```ts
import { ActionId, SOUND_TABLE } from './actions';

export type ConfigGetter = <T>(key: string, defaultValue: T) => T;

export interface FancySettings {
  enabled: boolean;
  volume: number;
  codeEditorEnabled: boolean;
  interceptCopy: boolean;
  codeEditorSounds: Record<string, boolean>;
  interfaceEnabled: boolean;
  interfaceVolume: number;
  interfaceSounds: Record<string, boolean>;
  animation: {
    enabled: boolean;
    standardDelete: boolean;
    flyingDelete: boolean;
    flyingStyle: 'zapToCaret' | 'gravity';
    typingBalloon: boolean;
    showDeletedOnTabbing: boolean;
    maxDeletedCharacters: number;
    characterColor: string;
    zap: { startingVelocity: number; steeringForce: number };
    gravity: {
      gravity: number; startForceMultiplier: number;
      startForceXMin: number; startForceXMax: number;
      startForceYMin: number; startForceYMax: number;
    };
  };
  customSounds: Record<string, string | string[]>;
  audioHostAutoReveal: boolean;
}

const CODE_TOGGLES = ['typing', 'deleting', 'selecting', 'selectingWord', 'selectingAll',
  'deselecting', 'caretMoving', 'undo', 'redo', 'copy', 'paste', 'save', 'zapReached'];
const UI_TOGGLES = ['tabSwitch', 'terminalToggle', 'debugSession', 'taskResult',
  'breakpointToggle', 'scrollTick'];

export function readSettingsFrom(get: ConfigGetter): FancySettings {
  const codeEditorSounds: Record<string, boolean> = {};
  for (const k of CODE_TOGGLES) codeEditorSounds[k] = get(`codeEditor.sounds.${k}`, true);
  const interfaceSounds: Record<string, boolean> = {};
  for (const k of UI_TOGGLES) interfaceSounds[k] = get(`interface.sounds.${k}`, true);

  return {
    enabled: get('enabled', true),
    volume: get('volume', 50),
    codeEditorEnabled: get('codeEditor.enabled', true),
    interceptCopy: get('codeEditor.interceptCopyKeybinding', true),
    codeEditorSounds,
    interfaceEnabled: get('interface.enabled', true),
    interfaceVolume: get('interface.volume', 100),
    interfaceSounds,
    animation: {
      enabled: get('animation.enabled', true),
      standardDelete: get('animation.standardDelete', false),
      flyingDelete: get('animation.flyingDelete', true),
      flyingStyle: get<'zapToCaret' | 'gravity'>('animation.flyingStyle', 'zapToCaret'),
      typingBalloon: get('animation.typingBalloon', true),
      showDeletedOnTabbing: get('animation.showDeletedOnTabbing', true),
      maxDeletedCharacters: Math.max(0, Math.min(200, get('animation.maxDeletedCharacters', 25))),
      characterColor: get('animation.characterColor', ''),
      zap: {
        startingVelocity: get('animation.zap.startingVelocity', 1000),
        steeringForce: get('animation.zap.steeringForce', 5000),
      },
      gravity: {
        gravity: get('animation.gravity.gravity', 10),
        startForceMultiplier: get('animation.gravity.startForceMultiplier', 1),
        startForceXMin: get('animation.gravity.startForceXMin', -600),
        startForceXMax: get('animation.gravity.startForceXMax', 100),
        startForceYMin: get('animation.gravity.startForceYMin', -500),
        startForceYMax: get('animation.gravity.startForceYMax', -200),
      },
    },
    customSounds: get<Record<string, string | string[]>>('customSounds', {}),
    audioHostAutoReveal: get('audioHost.autoReveal', true),
  };
}

export function isActionEnabled(s: FancySettings, action: ActionId): boolean {
  if (!s.enabled) return false;
  const def = SOUND_TABLE[action];
  if (def.category === 'codeEditor') {
    return s.codeEditorEnabled && s.codeEditorSounds[def.toggleKey] !== false;
  }
  return s.interfaceEnabled && s.interfaceSounds[def.toggleKey] !== false;
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: settings snapshot reader and action enablement"
```

---

### Task 5: Audio messages + `AudioEngine`

**Files:**
- Create: `src/audio/messages.ts`, `src/audio/audioEngine.ts`, `test/unit/audioEngine.test.ts`

**Interfaces:**
- Consumes: `ActionId`, `SOUND_TABLE`, `NO_RETRIGGER` (Task 3); `FancySettings`, `isActionEnabled` (Task 4); `baseVolumeDb`, `interfaceAdjustmentDb`, `multiplierDb`, `dbToLinear` (Task 3).
- Produces:
  - `messages.ts`: `interface SoundAsset { id: string; base64: string }`; `type HostToWebviewMessage = { type: 'init'; sounds: SoundAsset[]; masterGain: number; muted: boolean; volumePercent: number } | { type: 'upsertSounds'; sounds: SoundAsset[] } | { type: 'play'; id: string; gain: number; playbackRate: number; retrigger: boolean } | { type: 'setMasterGain'; gain: number; volumePercent: number } | { type: 'setMuted'; muted: boolean }`; `type WebviewToHostMessage = { type: 'ready' } | { type: 'decodeResult'; id: string; ok: boolean; error?: string } | { type: 'setVolumeRequest'; percent: number } | { type: 'toggleMuteRequest' } | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }`
  - `audioEngine.ts`:
    ```ts
    interface AudioSink { post(msg: HostToWebviewMessage): void }
    class AudioEngine {
      constructor(rng?: () => number)
      setSink(sink: AudioSink | undefined): void          // undefined = host gone
      markReady(): void                                    // call on 'ready' message
      get ready(): boolean
      onStatusChange(cb: (ready: boolean) => void): void
      updateSettings(s: FancySettings): void               // pushes setMasterGain/setMuted
      setMapping(mapping: Partial<Record<ActionId, string[]>>): void
      play(action: ActionId, opts?: { playbackRate?: number }): void
      playRaw(id: string, gainLinear: number, playbackRate: number): void
      masterGainLinear(): number
    }
    ```

- [ ] **Step 1: Write failing tests** — `test/unit/audioEngine.test.ts`:

```ts
import * as assert from 'assert';
import { AudioEngine } from '../../src/audio/audioEngine';
import { HostToWebviewMessage } from '../../src/audio/messages';
import { readSettingsFrom } from '../../src/settings';
import { dbToLinear, multiplierDb, interfaceAdjustmentDb, baseVolumeDb } from '../../src/volume';

function makeEngine(rngValues: number[] = [0]) {
  let i = 0;
  const engine = new AudioEngine(() => rngValues[i++ % rngValues.length]);
  const posted: HostToWebviewMessage[] = [];
  engine.setSink({ post: (m) => posted.push(m) });
  engine.markReady();
  engine.updateSettings(readSettingsFrom(<T,>(_k: string, d: T) => d));
  engine.setMapping({ typing: ['d:typing#0', 'd:typing#1', 'd:typing#2', 'd:typing#3'], paste: ['d:paste#0'], uiTabSwitch: ['d:uiTabSwitch#0'], zapReached: ['d:zapReached#0'] });
  posted.length = 0; // drop messages emitted during setup
  return { engine, posted };
}

describe('AudioEngine', () => {
  it('play posts a play message with ported gain and given playbackRate', () => {
    const { engine, posted } = makeEngine();
    engine.play('paste', { playbackRate: 1.5 });
    assert.strictEqual(posted.length, 1);
    const m = posted[0] as Extract<HostToWebviewMessage, { type: 'play' }>;
    assert.strictEqual(m.type, 'play');
    assert.strictEqual(m.id, 'd:paste#0');
    assert.strictEqual(m.playbackRate, 1.5);
    assert.ok(Math.abs(m.gain - dbToLinear(multiplierDb(0.2))) < 1e-9); // paste mult 0.2
    assert.strictEqual(m.retrigger, true);
  });
  it('interface actions add the interface dB adjustment', () => {
    const { engine, posted } = makeEngine();
    engine.updateSettings(readSettingsFrom(<T,>(k: string, d: T): T =>
      (k === 'interface.volume' ? (200 as unknown as T) : d)));
    posted.length = 0;
    engine.play('uiTabSwitch');
    const m = posted[0] as Extract<HostToWebviewMessage, { type: 'play' }>;
    const expected = dbToLinear(multiplierDb(0.3) + interfaceAdjustmentDb(200));
    assert.ok(Math.abs(m.gain - expected) < 1e-9);
  });
  it('typing picks a random file via rng', () => {
    const { engine, posted } = makeEngine([0.99]);
    engine.play('typing');
    assert.strictEqual((posted[0] as { id: string }).id, 'd:typing#3');
  });
  it('zapReached is sent with retrigger:false', () => {
    const { engine, posted } = makeEngine();
    engine.play('zapReached');
    assert.strictEqual((posted[0] as { retrigger: boolean }).retrigger, false);
  });
  it('disabled action / master off / no sink / not ready => no post', () => {
    const { engine, posted } = makeEngine();
    engine.updateSettings(readSettingsFrom(<T,>(k: string, d: T): T =>
      (k === 'codeEditor.sounds.paste' ? (false as unknown as T) : d)));
    posted.length = 0;
    engine.play('paste');
    assert.strictEqual(posted.length, 0);
    engine.setSink(undefined);
    engine.play('typing');
    assert.strictEqual(posted.length, 0);
  });
  it('updateSettings pushes setMasterGain from master volume and setMuted from enabled', () => {
    const { engine, posted } = makeEngine();
    engine.updateSettings(readSettingsFrom(<T,>(k: string, d: T): T =>
      (k === 'volume' ? (25 as unknown as T) : k === 'enabled' ? (false as unknown as T) : d)));
    const gains = posted.filter((m) => m.type === 'setMasterGain');
    const mutes = posted.filter((m) => m.type === 'setMuted');
    assert.strictEqual((gains[0] as { gain: number }).gain, dbToLinear(baseVolumeDb(25)));
    assert.strictEqual((mutes[0] as { muted: boolean }).muted, true);
  });
  it('ready flips on markReady and notifies onStatusChange; setSink(undefined) unreadies', () => {
    const engine = new AudioEngine(() => 0);
    const states: boolean[] = [];
    engine.onStatusChange((r) => states.push(r));
    assert.strictEqual(engine.ready, false);
    engine.setSink({ post: () => {} });
    engine.markReady();
    assert.strictEqual(engine.ready, true);
    engine.setSink(undefined);
    assert.strictEqual(engine.ready, false);
    assert.deepStrictEqual(states, [true, false]);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL (module not found).

- [ ] **Step 3: Implement** — `src/audio/messages.ts`:

```ts
export interface SoundAsset { id: string; base64: string }

export type HostToWebviewMessage =
  | { type: 'init'; sounds: SoundAsset[]; masterGain: number; muted: boolean; volumePercent: number }
  | { type: 'upsertSounds'; sounds: SoundAsset[] }
  | { type: 'play'; id: string; gain: number; playbackRate: number; retrigger: boolean }
  | { type: 'setMasterGain'; gain: number; volumePercent: number }
  | { type: 'setMuted'; muted: boolean };

export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'decodeResult'; id: string; ok: boolean; error?: string }
  | { type: 'setVolumeRequest'; percent: number }
  | { type: 'toggleMuteRequest' }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };
```

`src/audio/audioEngine.ts`:

```ts
import { ActionId, SOUND_TABLE, NO_RETRIGGER } from '../actions';
import { FancySettings, isActionEnabled } from '../settings';
import { baseVolumeDb, interfaceAdjustmentDb, multiplierDb, dbToLinear } from '../volume';
import { HostToWebviewMessage } from './messages';

export interface AudioSink { post(msg: HostToWebviewMessage): void }

export class AudioEngine {
  private sink: AudioSink | undefined;
  private isReady = false;
  private settings: FancySettings | undefined;
  private mapping: Partial<Record<ActionId, string[]>> = {};
  private statusCbs: Array<(ready: boolean) => void> = [];

  constructor(private rng: () => number = Math.random) {}

  get ready(): boolean { return this.isReady && !!this.sink; }

  onStatusChange(cb: (ready: boolean) => void): void { this.statusCbs.push(cb); }

  private notify(): void { for (const cb of this.statusCbs) cb(this.ready); }

  setSink(sink: AudioSink | undefined): void {
    const wasReady = this.ready;
    this.sink = sink;
    if (!sink) this.isReady = false;
    if (wasReady !== this.ready) this.notify();
  }

  markReady(): void {
    const wasReady = this.ready;
    this.isReady = true;
    if (wasReady !== this.ready) this.notify();
    if (this.settings) this.updateSettings(this.settings);
  }

  masterGainLinear(): number {
    return this.settings ? dbToLinear(baseVolumeDb(this.settings.volume)) : 1;
  }

  updateSettings(s: FancySettings): void {
    this.settings = s;
    if (!this.sink) return;
    this.sink.post({ type: 'setMasterGain', gain: dbToLinear(baseVolumeDb(s.volume)), volumePercent: s.volume });
    this.sink.post({ type: 'setMuted', muted: !s.enabled });
  }

  setMapping(mapping: Partial<Record<ActionId, string[]>>): void { this.mapping = mapping; }

  play(action: ActionId, opts?: { playbackRate?: number }): void {
    const s = this.settings;
    if (!s || !this.ready || !this.sink) return;
    if (!isActionEnabled(s, action)) return;
    const ids = this.mapping[action];
    if (!ids || ids.length === 0) return;
    const id = ids.length === 1 ? ids[0] : ids[Math.floor(this.rng() * ids.length)];
    const def = SOUND_TABLE[action];
    let db = multiplierDb(def.volumeMultiplier);
    if (def.category === 'interface') db += interfaceAdjustmentDb(s.interfaceVolume);
    this.sink.post({
      type: 'play',
      id,
      gain: dbToLinear(db),
      playbackRate: opts?.playbackRate ?? 1,
      retrigger: !NO_RETRIGGER.has(action),
    });
  }

  playRaw(id: string, gainLinear: number, playbackRate: number): void {
    if (!this.ready || !this.sink) return;
    this.sink.post({ type: 'play', id, gain: gainLinear, playbackRate, retrigger: true });
  }
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: audio engine facade and webview message protocol"
```

---

### Task 6: `SoundBank` — asset resolution and bytes

**Files:**
- Create: `src/audio/soundBank.ts`, `test/unit/soundBank.test.ts`, `test/fixtures/tiny.wav` (generated in Step 1)

**Interfaces:**
- Consumes: `ActionId`, `ALL_ACTIONS`, `SOUND_TABLE`, `BUILTIN_SOUND_FILES` (Task 3); `FancySettings` (Task 4); `SoundAsset` (Task 5); `Logger` (Task 1).
- Produces:
  ```ts
  interface BankDeps {
    soundsDir: string;                                  // abs path to media/sounds
    readFile(absPath: string): Promise<Uint8Array>;     // node fs in prod
    warn(message: string): void;                        // shows a notification in prod
    log: Logger;
  }
  interface BankResult { assets: SoundAsset[]; mapping: Partial<Record<ActionId, string[]>> }
  class SoundBank {
    constructor(deps: BankDeps)
    buildAssets(s: FancySettings): Promise<BankResult>  // dedupes; falls back on bad custom files
    loadPreviewAsset(fileNameOrPath: string): Promise<SoundAsset | undefined> // id 'p:<basename>'
  }
  ```
  Asset id scheme: default `d:<action>#<i>`, custom `c:<action>#<i>`, preview `p:<basename>`. Max custom file size 5 MB (larger → warn + fallback). A failing custom file warns **once per path per bank instance**.

- [ ] **Step 1: Create the fixture** (a 100-byte fake "wav" — content is irrelevant, the bank never decodes):

```powershell
New-Item -ItemType Directory -Force test\fixtures | Out-Null
$bytes = New-Object byte[] 100; (New-Object Random).NextBytes($bytes)
[IO.File]::WriteAllBytes("test\fixtures\tiny.wav", $bytes)
```

Add to `tsconfig.json` nothing (fixtures aren't compiled), but tests reference it via `path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'tiny.wav')`.

- [ ] **Step 2: Write failing tests** — `test/unit/soundBank.test.ts`:

```ts
import * as assert from 'assert';
import * as path from 'path';
import * as fs from 'fs';
import { SoundBank } from '../../src/audio/soundBank';
import { readSettingsFrom } from '../../src/settings';
import { nullLogger } from '../../src/log';

const root = path.join(__dirname, '..', '..', '..');
const soundsDir = path.join(root, 'media', 'sounds');
const fixture = path.join(root, 'test', 'fixtures', 'tiny.wav');

function makeBank(warnSink: string[] = []) {
  return new SoundBank({
    soundsDir,
    readFile: async (p) => new Uint8Array(fs.readFileSync(p)),
    warn: (m) => warnSink.push(m),
    log: nullLogger,
  });
}
const settingsWith = (customSounds: Record<string, string | string[]>) =>
  readSettingsFrom(<T,>(k: string, d: T): T => (k === 'customSounds' ? (customSounds as unknown as T) : d));

describe('SoundBank', () => {
  it('builds default assets: typing has 4 ids, dedupe shares repeated files', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({}));
    assert.deepStrictEqual(r.mapping.typing, ['d:typing#0', 'd:typing#1', 'd:typing#2', 'd:typing#3']);
    assert.deepStrictEqual(r.mapping.paste, ['d:paste#0']);
    // undo and redo share key-invalid.wav but have distinct ids
    assert.deepStrictEqual(r.mapping.undo, ['d:undo#0']);
    const ids = r.assets.map((a) => a.id);
    assert.ok(ids.includes('d:undo#0') && ids.includes('d:redo#0'));
    for (const a of r.assets) assert.ok(a.base64.length > 0);
  });
  it('custom absolute path override produces c: ids', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({ deleting: fixture }));
    assert.deepStrictEqual(r.mapping.deleting, ['c:deleting#0']);
  });
  it('builtin: override resolves into media/sounds', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({ paste: 'builtin:notch-tick.wav' }));
    assert.deepStrictEqual(r.mapping.paste, ['c:paste#0']);
  });
  it('typing accepts an array override', async () => {
    const bank = makeBank();
    const r = await bank.buildAssets(settingsWith({ typing: [fixture, 'builtin:check-on.wav'] }));
    assert.deepStrictEqual(r.mapping.typing, ['c:typing#0', 'c:typing#1']);
  });
  it('missing custom file warns once and falls back to default', async () => {
    const warns: string[] = [];
    const bank = makeBank(warns);
    const bad = path.join(root, 'nope', 'missing.wav');
    let r = await bank.buildAssets(settingsWith({ deleting: bad }));
    assert.deepStrictEqual(r.mapping.deleting, ['d:deleting#0']);
    r = await bank.buildAssets(settingsWith({ deleting: bad }));
    assert.strictEqual(warns.length, 1);
    assert.ok(warns[0].includes('missing.wav'));
  });
  it('loadPreviewAsset returns p:<basename> for builtin names and absolute paths', async () => {
    const bank = makeBank();
    const a = await bank.loadPreviewAsset('notch-tick.wav');
    assert.strictEqual(a?.id, 'p:notch-tick.wav');
    const b = await bank.loadPreviewAsset(fixture);
    assert.strictEqual(b?.id, 'p:tiny.wav');
  });
});
```

- [ ] **Step 3: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 4: Implement** — `src/audio/soundBank.ts`:

```ts
import { ActionId, ALL_ACTIONS, SOUND_TABLE } from '../actions';
import { FancySettings } from '../settings';
import { SoundAsset } from './messages';
import { Logger } from '../log';

export interface BankDeps {
  soundsDir: string;
  readFile(absPath: string): Promise<Uint8Array>;
  warn(message: string): void;
  log: Logger;
}

export interface BankResult { assets: SoundAsset[]; mapping: Partial<Record<ActionId, string[]>> }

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
    const assets: SoundAsset[] = [];
    const mapping: Partial<Record<ActionId, string[]>> = {};

    for (const action of ALL_ACTIONS) {
      const override = s.customSounds[action];
      const specs: string[] | undefined =
        typeof override === 'string' ? [override] : Array.isArray(override) ? override : undefined;

      if (specs && specs.length > 0) {
        const ids: string[] = [];
        for (let i = 0; i < specs.length; i++) {
          const b64 = await this.readBase64(this.resolvePath(specs[i]), true);
          if (b64 !== undefined) {
            const id = `c:${action}#${ids.length}`;
            assets.push({ id, base64: b64 });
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
        const b64 = await this.readBase64(joinPath(this.deps.soundsDir, files[i]), false);
        if (b64 !== undefined) {
          const id = `d:${action}#${i}`;
          assets.push({ id, base64: b64 });
          ids.push(id);
        }
      }
      mapping[action] = ids;
    }
    return { assets, mapping };
  }

  async loadPreviewAsset(fileNameOrPath: string): Promise<SoundAsset | undefined> {
    const abs = /[\\/]/.test(fileNameOrPath)
      ? fileNameOrPath
      : joinPath(this.deps.soundsDir, fileNameOrPath);
    const b64 = await this.readBase64(abs, true);
    return b64 === undefined ? undefined : { id: `p:${basename(abs)}`, base64: b64 };
  }
}
```

- [ ] **Step 5: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 6: Commit**

```powershell
git add -A; git commit -m "feat: sound bank with builtin/custom resolution and fallbacks"
```

---

### Task 7: Webview audio host — `audioHost.js` + `SoundHostView`

**Files:**
- Create: `media/webview/audioHost.js`, `src/audio/soundHostView.ts`, `test/unit/soundHostHtml.test.ts`

**Interfaces:**
- Consumes: `HostToWebviewMessage`, `WebviewToHostMessage` (Task 5).
- Produces:
  - `function buildAudioHostHtml(scriptUri: string, nonce: string, cspSource: string): string` (exported for tests)
  - ```ts
    interface SoundHostDeps {
      extensionUri: vscode.Uri;
      onMessage(msg: WebviewToHostMessage): void;   // controller handles ready/decode/ui requests
      onDisposed(): void;
      log: Logger;
    }
    class SoundHostViewProvider implements vscode.WebviewViewProvider {
      static readonly viewId = 'fancyEditorSounds.audioHost';
      constructor(deps: SoundHostDeps)
      resolveWebviewView(view: vscode.WebviewView): void
      post(msg: HostToWebviewMessage): void          // no-op if unresolved
      get resolved(): boolean
    }
    ```
    `soundHostView.ts` is one of the three files allowed to `import * as vscode from 'vscode'`.

- [ ] **Step 1: Write failing test for the HTML builder** — `test/unit/soundHostHtml.test.ts`:

```ts
import * as assert from 'assert';
import { buildAudioHostHtml } from '../../src/audio/soundHostView';

describe('audio host HTML', () => {
  it('includes CSP with nonce, the script uri, and the UI skeleton', () => {
    const html = buildAudioHostHtml('vscode-resource://x/audioHost.js', 'NONCE123', 'vscode-webview://csp');
    assert.ok(html.includes(`script-src 'nonce-NONCE123'`));
    assert.ok(html.includes('vscode-resource://x/audioHost.js'));
    assert.ok(html.includes('id="mute"'));
    assert.ok(html.includes('id="volume"'));
    assert.ok(html.includes('id="status"'));
    assert.ok(!html.includes('<!DOCTYPE') === false); // doctype present
  });
});
```

Note: `soundHostView.ts` imports `vscode` at runtime, which plain mocha can't load. Guard it: put `buildAudioHostHtml` in the same file but **import vscode lazily** — use `import type * as vscode from 'vscode'` for types and `const vscodeApi: typeof vscode = require('vscode')` **inside** the class methods that need it. The test then only touches the pure function. (This keeps the file count down while honoring the no-vscode-in-tests constraint.)

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement `media/webview/audioHost.js`** (plain browser JS, no build step):

```js
// @ts-check
(function () {
  // @ts-ignore
  const vscode = acquireVsCodeApi();
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {GainNode | null} */
  let masterGain = null;
  const buffers = new Map();      // id -> AudioBuffer
  const playingUntil = new Map(); // id -> ms timestamp
  let muted = false;
  let pendingMasterGain = 1;

  const post = (msg) => vscode.postMessage(msg);

  function ensureCtx() {
    if (!ctx) {
      // @ts-ignore
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      masterGain = ctx.createGain();
      masterGain.gain.value = pendingMasterGain;
      masterGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') { ctx.resume().catch(() => {}); }
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  async function decodeAsset(asset) {
    ensureCtx();
    try {
      const buf = await ctx.decodeAudioData(base64ToArrayBuffer(asset.base64));
      buffers.set(asset.id, buf);
      post({ type: 'decodeResult', id: asset.id, ok: true });
    } catch (e) {
      post({ type: 'decodeResult', id: asset.id, ok: false, error: String(e) });
    }
    updateStatus();
  }

  function play(msg) {
    if (muted) return;
    ensureCtx();
    const buf = buffers.get(msg.id);
    if (!buf || !ctx || !masterGain) return;
    const now = performance.now();
    if (!msg.retrigger && (playingUntil.get(msg.id) || 0) > now) return;
    playingUntil.set(msg.id, now + (buf.duration / msg.playbackRate) * 1000);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = msg.playbackRate;
    const g = ctx.createGain();
    g.gain.value = msg.gain;
    src.connect(g);
    g.connect(masterGain);
    src.start();
  }

  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  function updateStatus() {
    $('status').textContent = muted ? 'muted' : `${buffers.size} sounds ready`;
    $('mute').textContent = muted ? '🔇' : '🔊';
  }

  window.addEventListener('message', (e) => {
    const msg = e.data;
    switch (msg.type) {
      case 'init':
        buffers.clear();
        pendingMasterGain = msg.masterGain;
        if (masterGain) masterGain.gain.value = msg.masterGain;
        muted = msg.muted;
        /** @type {HTMLInputElement} */ ($('volume')).value = String(msg.volumePercent);
        for (const a of msg.sounds) decodeAsset(a);
        break;
      case 'upsertSounds':
        for (const a of msg.sounds) decodeAsset(a);
        break;
      case 'play': play(msg); break;
      case 'setMasterGain':
        pendingMasterGain = msg.gain;
        if (masterGain) masterGain.gain.value = msg.gain;
        /** @type {HTMLInputElement} */ ($('volume')).value = String(msg.volumePercent);
        break;
      case 'setMuted': muted = msg.muted; updateStatus(); break;
    }
  });

  window.addEventListener('DOMContentLoaded', () => {
    $('mute').addEventListener('click', () => post({ type: 'toggleMuteRequest' }));
    $('volume').addEventListener('input', (e) =>
      post({ type: 'setVolumeRequest', percent: Number(/** @type {HTMLInputElement} */ (e.target).value) }));
    updateStatus();
    post({ type: 'ready' });
  });
})();
```

- [ ] **Step 4: Implement `src/audio/soundHostView.ts`**:

```ts
import type * as vscode from 'vscode';
import { HostToWebviewMessage, WebviewToHostMessage } from './messages';
import { Logger } from '../log';

export function buildAudioHostHtml(scriptUri: string, nonce: string, cspSource: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; style-src 'unsafe-inline' ${cspSource}; script-src 'nonce-${nonce}';">
<style>
  body { display: flex; align-items: center; gap: 8px; padding: 4px 8px; font-size: 12px; }
  button { background: none; border: none; cursor: pointer; font-size: 16px; }
  input[type=range] { flex: 1; min-width: 60px; }
  #status { opacity: 0.7; white-space: nowrap; }
</style>
</head>
<body>
  <button id="mute" title="Toggle mute">🔊</button>
  <input id="volume" type="range" min="0" max="100" step="1" title="Master volume">
  <span id="status">starting…</span>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

export interface SoundHostDeps {
  extensionUri: vscode.Uri;
  onMessage(msg: WebviewToHostMessage): void;
  onDisposed(): void;
  log: Logger;
}

export class SoundHostViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'fancyEditorSounds.audioHost';
  private view: vscode.WebviewView | undefined;

  constructor(private deps: SoundHostDeps) {}

  get resolved(): boolean { return this.view !== undefined; }

  post(msg: HostToWebviewMessage): void {
    void this.view?.webview.postMessage(msg);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    const vscodeApi: typeof vscode = require('vscode');
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscodeApi.Uri.joinPath(this.deps.extensionUri, 'media')],
    };
    const scriptUri = view.webview.asWebviewUri(
      vscodeApi.Uri.joinPath(this.deps.extensionUri, 'media', 'webview', 'audioHost.js'));
    const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    view.webview.html = buildAudioHostHtml(scriptUri.toString(), nonce, view.webview.cspSource);
    view.webview.onDidReceiveMessage((m: WebviewToHostMessage) => {
      try { this.deps.onMessage(m); } catch (e) { this.deps.log.error(`onMessage: ${String(e)}`); }
    });
    view.onDidDispose(() => {
      this.view = undefined;
      this.deps.onDisposed();
    });
    this.deps.log.info('audio host resolved');
  }
}
```

Registration (done in Task 15's `extension.ts`): `vscode.window.registerWebviewViewProvider(SoundHostViewProvider.viewId, provider, { webviewOptions: { retainContextWhenHidden: true } })`.

- [ ] **Step 5: Run tests** — `npm run test:unit` → all passing. Also `npm run build` → bundle still builds.

- [ ] **Step 6: Commit**

```powershell
git add -A; git commit -m "feat: webview audio host (Web Audio engine + mini panel)"
```

---

### Task 8: `docClassifier.ts` — pure document-change classification

**Files:**
- Create: `src/events/docClassifier.ts`, `test/unit/docClassifier.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface SimpleChange { rangeOffset: number; rangeLength: number; text: string; startLine: number; startCharacter: number }
  interface DocChangeEvent { reason?: 1 | 2; changes: SimpleChange[] }   // 1=Undo 2=Redo (vscode values)
  interface DeletionInfo { removedText: string; startLine: number; startCharacter: number; insertedText: string }
  type DocClassification =
    | { kind: 'silence' } | { kind: 'undo' } | { kind: 'redo' }
    | { kind: 'typing'; typedChar: string; changes: SimpleChange[] }
    | { kind: 'paste' }
    | { kind: 'deleting'; deletions: DeletionInfo[] }
    | { kind: 'indent'; lines: string[]; anchorLine: number };
  function classifyDocumentChange(ev: DocChangeEvent, prevText: string, tabSize: number): DocClassification
  function getLine(text: string, line: number): string     // helper, exported
  ```
  Spec §4.2 rules. `prevText` is the document text BEFORE the change.

- [ ] **Step 1: Write failing tests** — `test/unit/docClassifier.test.ts`:

```ts
import * as assert from 'assert';
import { classifyDocumentChange, getLine, SimpleChange } from '../../src/events/docClassifier';

const ch = (o: Partial<SimpleChange>): SimpleChange =>
  ({ rangeOffset: 0, rangeLength: 0, text: '', startLine: 0, startCharacter: 0, ...o });

describe('classifyDocumentChange (spec §4.2)', () => {
  it('undo/redo by reason, regardless of changes', () => {
    assert.strictEqual(classifyDocumentChange({ reason: 1, changes: [ch({ text: 'xyz' })] }, '', 4).kind, 'undo');
    assert.strictEqual(classifyDocumentChange({ reason: 2, changes: [ch({})] }, '', 4).kind, 'redo');
  });
  it('single visible char => typing with typedChar', () => {
    const c = classifyDocumentChange({ changes: [ch({ text: 'a', startCharacter: 3 })] }, 'abc', 4);
    assert.deepStrictEqual(c, { kind: 'typing', typedChar: 'a', changes: [ch({ text: 'a', startCharacter: 3 })] });
  });
  it('auto-closing pair "()" counts as typing of "("', () => {
    const c = classifyDocumentChange({ changes: [ch({ text: '()', startCharacter: 1 })] }, 'x', 4);
    assert.strictEqual(c.kind, 'typing');
    assert.strictEqual((c as { typedChar: string }).typedChar, '(');
  });
  it('Enter with auto-indent counts as typing of newline', () => {
    const c = classifyDocumentChange({ changes: [ch({ text: '\n    ' })] }, 'if x:', 4);
    assert.strictEqual(c.kind, 'typing');
    assert.strictEqual((c as { typedChar: string }).typedChar, '\n');
    const crlf = classifyDocumentChange({ changes: [ch({ text: '\r\n\t' })] }, 'if x:', 4);
    assert.strictEqual(crlf.kind, 'typing');
  });
  it('multi-char insert => paste', () => {
    assert.strictEqual(classifyDocumentChange({ changes: [ch({ text: 'hello' })] }, '', 4).kind, 'paste');
  });
  it('completion-accept (replace prefix with longer word) => paste', () => {
    const c = classifyDocumentChange({ changes: [ch({ rangeLength: 3, text: 'console' })] }, 'con', 4);
    assert.strictEqual(c.kind, 'paste');
  });
  it('deletion extracts removedText from prevText', () => {
    const prev = 'hello world';
    const c = classifyDocumentChange({ changes: [ch({ rangeOffset: 5, rangeLength: 6 })] }, prev, 4);
    assert.strictEqual(c.kind, 'deleting');
    assert.deepStrictEqual((c as { deletions: { removedText: string }[] }).deletions[0].removedText, ' world');
  });
  it('typing one char over a 3-char selection => deleting (net -2, Godot parity)', () => {
    const c = classifyDocumentChange({ changes: [ch({ rangeOffset: 0, rangeLength: 3, text: 'x' })] }, 'abc', 4);
    assert.strictEqual(c.kind, 'deleting');
    assert.strictEqual((c as { deletions: { removedText: string; insertedText: string }[] }).deletions[0].insertedText, 'x');
  });
  it('multi-cursor identical typing classifies as typing; mixed changes are silence', () => {
    const same = classifyDocumentChange(
      { changes: [ch({ text: 'a', rangeOffset: 0 }), ch({ text: 'a', rangeOffset: 10, startLine: 1 })] }, 'x\ny', 4);
    assert.strictEqual(same.kind, 'typing');
    assert.strictEqual((same as { changes: SimpleChange[] }).changes.length, 2);
    const mixed = classifyDocumentChange(
      { changes: [ch({ text: 'a' }), ch({ text: 'bb', rangeOffset: 5 })] }, 'xxxxxxx', 4);
    assert.strictEqual(mixed.kind, 'silence');
  });
  it('multi-cursor identical backspace => deleting with one DeletionInfo per change', () => {
    const c = classifyDocumentChange(
      { changes: [ch({ rangeOffset: 1, rangeLength: 1 }), ch({ rangeOffset: 4, rangeLength: 1, startLine: 1 })] },
      'ab\ncd', 4);
    assert.strictEqual(c.kind, 'deleting');
    assert.strictEqual((c as { deletions: unknown[] }).deletions.length, 2);
  });
  it('indent: tab inserts at column 0 across lines => indent with prev line texts', () => {
    const prev = 'one\ntwo\nthree';
    const c = classifyDocumentChange({ changes: [
      ch({ text: '\t', startLine: 1, startCharacter: 0, rangeOffset: 4 }),
      ch({ text: '\t', startLine: 2, startCharacter: 0, rangeOffset: 8 }),
    ] }, prev, 4);
    assert.deepStrictEqual(c, { kind: 'indent', lines: ['two', 'three'], anchorLine: 1 });
  });
  it('space-indent uses tabSize spaces; single space at col0 is typing not indent', () => {
    const spaces = classifyDocumentChange({ changes: [ch({ text: '    ', startCharacter: 0 })] }, 'one', 4);
    assert.strictEqual(spaces.kind, 'indent');
    const single = classifyDocumentChange({ changes: [ch({ text: ' ', startCharacter: 0 })] }, 'one', 4);
    assert.strictEqual(single.kind, 'typing');
  });
  it('equal-length replace and empty change list => silence', () => {
    assert.strictEqual(classifyDocumentChange({ changes: [ch({ rangeLength: 1, text: 'x' })] }, 'a', 4).kind, 'silence');
    assert.strictEqual(classifyDocumentChange({ changes: [] }, '', 4).kind, 'silence');
  });
  it('getLine helper', () => {
    assert.strictEqual(getLine('a\nbb\nccc', 1), 'bb');
    assert.strictEqual(getLine('a\r\nbb', 1), 'bb');
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/events/docClassifier.ts`:

```ts
export interface SimpleChange {
  rangeOffset: number;
  rangeLength: number;
  text: string;
  startLine: number;
  startCharacter: number;
}

export interface DocChangeEvent { reason?: 1 | 2; changes: SimpleChange[] }

export interface DeletionInfo {
  removedText: string;
  startLine: number;
  startCharacter: number;
  insertedText: string;
}

export type DocClassification =
  | { kind: 'silence' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'typing'; typedChar: string; changes: SimpleChange[] }
  | { kind: 'paste' }
  | { kind: 'deleting'; deletions: DeletionInfo[] }
  | { kind: 'indent'; lines: string[]; anchorLine: number };

const CLOSING_PAIR = new Set([')', ']', '}', '"', "'", '`']);

export function getLine(text: string, line: number): string {
  return (text.split('\n')[line] ?? '').replace(/\r$/, '');
}

function isIndentUnit(text: string, tabSize: number): boolean {
  return text === '\t' || (tabSize > 1 && text === ' '.repeat(tabSize));
}

export function classifyDocumentChange(
  ev: DocChangeEvent, prevText: string, tabSize: number,
): DocClassification {
  if (ev.reason === 1) return { kind: 'undo' };
  if (ev.reason === 2) return { kind: 'redo' };
  const changes = ev.changes;
  if (changes.length === 0) return { kind: 'silence' };

  // Indent burst: every change inserts one indent unit at column 0 (spec §4.2 + §6.5).
  if (changes.every((c) => c.rangeLength === 0 && c.startCharacter === 0 && isIndentUnit(c.text, tabSize))) {
    const sorted = [...changes].sort((a, b) => a.startLine - b.startLine);
    return {
      kind: 'indent',
      lines: sorted.map((c) => getLine(prevText, c.startLine)),
      anchorLine: sorted[0].startLine,
    };
  }

  // Multi-change: multi-cursor edits have identical text; anything else is tooling noise.
  if (changes.length > 1 && !changes.every((c) => c.text === changes[0].text && c.rangeLength === changes[0].rangeLength)) {
    return { kind: 'silence' };
  }

  const c = changes[0];
  const net = c.text.length - c.rangeLength;

  if (net > 0) {
    if (c.text.length === 1) return { kind: 'typing', typedChar: c.text, changes };
    if (c.rangeLength === 0 && c.text.length === 2 && CLOSING_PAIR.has(c.text[1])) {
      return { kind: 'typing', typedChar: c.text[0], changes };
    }
    if (/^\r?\n[ \t]*$/.test(c.text)) return { kind: 'typing', typedChar: '\n', changes };
    return { kind: 'paste' };
  }
  if (net < 0) {
    return {
      kind: 'deleting',
      deletions: changes.map((d) => ({
        removedText: prevText.substr(d.rangeOffset, d.rangeLength),
        startLine: d.startLine,
        startCharacter: d.startCharacter,
        insertedText: d.text,
      })),
    };
  }
  return { kind: 'silence' };
}
```

Note: `String.prototype.substr` is deliberate (offset+length slice); if lint objects use `slice(d.rangeOffset, d.rangeOffset + d.rangeLength)`.

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: pure document-change classifier (typing/paste/delete/indent/silence)"
```

---

### Task 9: `selectionClassifier.ts` — pure selection classification

**Files:**
- Create: `src/events/selectionClassifier.ts`, `test/unit/selectionClassifier.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface SelPrevState { length: number; lastSelectionTimeMs: number; activeLine: number; activeCharacter: number }
  interface SelectionSnapshot { length: number; isEmpty: boolean; activeLine: number; activeCharacter: number; text: string }
  interface SelectionResult { action: 'selecting'|'selectingWord'|'selectingAll'|'deselecting'|'caretMoving'|'none'; playbackRate?: number; next: SelPrevState }
  function classifySelectionChange(prev: SelPrevState, snap: SelectionSnapshot, kind: 1|2|3|undefined, nowMs: number, docLength: number, rng: () => number): SelectionResult
  const INITIAL_SEL_STATE: SelPrevState
  ```
  kind values are `vscode.TextEditorSelectionChangeKind`: 1=Keyboard, 2=Mouse, 3=Command. Caller (Task 13) skips events with `kind === undefined` entirely — but the function must still handle it (treat as Keyboard-like for safety, tested).

- [ ] **Step 1: Write failing tests** — `test/unit/selectionClassifier.test.ts`:

```ts
import * as assert from 'assert';
import { classifySelectionChange, INITIAL_SEL_STATE, SelPrevState } from '../../src/events/selectionClassifier';

const snap = (o: Partial<{ length: number; isEmpty: boolean; activeLine: number; activeCharacter: number; text: string }>) =>
  ({ length: 0, isEmpty: true, activeLine: 0, activeCharacter: 0, text: '', ...o });
const rng0 = () => 0;   // rand(a,b) -> a
const rng1 = () => 0.999999;

describe('classifySelectionChange (spec §4.2)', () => {
  it('full-document selection => selectingAll', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({ length: 50, isEmpty: false, text: 'x'.repeat(50) }), 3, 1000, 50, rng0);
    assert.strictEqual(r.action, 'selectingAll');
  });
  it('mouse empty->word => selectingWord', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({ length: 5, isEmpty: false, text: 'hello' }), 2, 1000, 100, rng0);
    assert.strictEqual(r.action, 'selectingWord');
  });
  it('mouse empty->non-word (drag over space) => selecting', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({ length: 3, isEmpty: false, text: 'a b' }), 2, 1000, 100, rng0);
    assert.strictEqual(r.action, 'selecting');
  });
  it('keyboard +1 char => selecting with ported pitch formula', () => {
    const prev: SelPrevState = { length: 100, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    // nowMs=1000 -> dt=1s, velocity=1 char/s; lengthFactor=min(101/500,.25)=0.202; velFactor=min(1/500,.25)=0.002
    const r = classifySelectionChange(prev, snap({ length: 101, isEmpty: false, text: 'x'.repeat(101) }), 1, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selecting');
    const expected = (0.8 + 101 / 500 + 1 / 500) * 0.975; // rng0 -> low end of rand(0.975,1.025)
    assert.ok(Math.abs((r.playbackRate ?? 0) - expected) < 1e-9, String(r.playbackRate));
    assert.strictEqual(r.next.lastSelectionTimeMs, 1000);
    assert.strictEqual(r.next.length, 101);
  });
  it('selecting respects the 25ms cooldown: updates state but returns none', () => {
    const prev: SelPrevState = { length: 10, lastSelectionTimeMs: 990, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 11, isEmpty: false, text: 'x'.repeat(11) }), 1, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'none');
    assert.strictEqual(r.next.length, 11);
    assert.strictEqual(r.next.lastSelectionTimeMs, 990); // unchanged: no sound played
  });
  it('keyboard jump >1 => selectingAll', () => {
    const prev: SelPrevState = { length: 5, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 25, isEmpty: false, text: 'x'.repeat(25) }), 1, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selectingAll');
  });
  it('mouse drag jump >1 => selecting (velocity-pitched), not selectingAll', () => {
    const prev: SelPrevState = { length: 5, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({ length: 25, isEmpty: false, text: 'x y '.repeat(7) }), 2, 1000, 5000, rng0);
    assert.strictEqual(r.action, 'selecting');
  });
  it('selection -> empty => deselecting, resets length', () => {
    const prev: SelPrevState = { length: 8, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const r = classifySelectionChange(prev, snap({}), 1, 1000, 100, rng0);
    assert.strictEqual(r.action, 'deselecting');
    assert.strictEqual(r.next.length, 0);
  });
  it('bare caret move => caretMoving with pitch in [0.9, 1.0]', () => {
    const prev: SelPrevState = { length: 0, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };
    const lo = classifySelectionChange(prev, snap({ activeLine: 1 }), 1, 1000, 100, rng0);
    assert.strictEqual(lo.action, 'caretMoving');
    assert.ok(Math.abs((lo.playbackRate ?? 0) - 0.9) < 1e-9);
    const hi = classifySelectionChange(prev, snap({ activeCharacter: 4 }), 1, 1000, 100, rng1);
    assert.ok((hi.playbackRate ?? 0) <= 1.0 && (hi.playbackRate ?? 0) > 0.99);
  });
  it('no movement, no selection => none', () => {
    const r = classifySelectionChange(INITIAL_SEL_STATE, snap({}), 1, 1000, 100, rng0);
    assert.strictEqual(r.action, 'none');
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/events/selectionClassifier.ts`:

```ts
export interface SelPrevState {
  length: number;
  lastSelectionTimeMs: number;
  activeLine: number;
  activeCharacter: number;
}

export interface SelectionSnapshot {
  length: number;
  isEmpty: boolean;
  activeLine: number;
  activeCharacter: number;
  text: string;
}

export interface SelectionResult {
  action: 'selecting' | 'selectingWord' | 'selectingAll' | 'deselecting' | 'caretMoving' | 'none';
  playbackRate?: number;
  next: SelPrevState;
}

export const INITIAL_SEL_STATE: SelPrevState =
  { length: 0, lastSelectionTimeMs: 0, activeLine: 0, activeCharacter: 0 };

const SELECTION_COOLDOWN_MS = 25;           // ported: 0.025s
const rand = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

export function classifySelectionChange(
  prev: SelPrevState,
  snap: SelectionSnapshot,
  kind: 1 | 2 | 3 | undefined,
  nowMs: number,
  docLength: number,
  rng: () => number,
): SelectionResult {
  const pos = { activeLine: snap.activeLine, activeCharacter: snap.activeCharacter };

  if (!snap.isEmpty && snap.length > 0) {
    if (docLength > 0 && snap.length === docLength) {
      return { action: 'selectingAll', next: { ...prev, ...pos, length: snap.length } };
    }
    if (prev.length === 0 && kind === 2 && snap.length >= 2 && /^\w+$/.test(snap.text)) {
      return { action: 'selectingWord', next: { ...prev, ...pos, length: snap.length } };
    }
    if (snap.length !== prev.length) {
      const delta = Math.abs(snap.length - prev.length);
      if (delta > 1 && kind !== 2) {
        return { action: 'selectingAll', next: { ...prev, ...pos, length: snap.length } };
      }
      // Ported play_selection_sound: velocity & cooldown share lastSelectionTime.
      const dtSec = Math.max(0.001, (nowMs - prev.lastSelectionTimeMs) / 1000);
      const velocity = delta / dtSec;
      const pitch =
        (0.8 + Math.min(snap.length / 500, 0.25) + Math.min(velocity / 500, 0.25)) *
        rand(rng, 0.975, 1.025);
      if (nowMs - prev.lastSelectionTimeMs >= SELECTION_COOLDOWN_MS) {
        return {
          action: 'selecting', playbackRate: pitch,
          next: { ...pos, length: snap.length, lastSelectionTimeMs: nowMs },
        };
      }
      return { action: 'none', next: { ...prev, ...pos, length: snap.length } };
    }
    return { action: 'none', next: { ...prev, ...pos, length: snap.length } };
  }

  if (snap.isEmpty && prev.length > 0) {
    return { action: 'deselecting', next: { ...pos, length: 0, lastSelectionTimeMs: prev.lastSelectionTimeMs } };
  }
  if (snap.isEmpty && (snap.activeLine !== prev.activeLine || snap.activeCharacter !== prev.activeCharacter)) {
    return {
      action: 'caretMoving', playbackRate: rand(rng, 0.9, 1.0),
      next: { ...prev, ...pos, length: 0 },
    };
  }
  return { action: 'none', next: { ...prev, ...pos } };
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: pure selection classifier with ported pitch/cooldown"
```

---

### Task 10: `metrics.ts` + `physics.ts` — font metrics and baked trajectories

**Files:**
- Create: `src/anim/metrics.ts`, `src/anim/physics.ts`, `test/unit/physics.test.ts`, `test/unit/metrics.test.ts`

**Interfaces:**
- Produces:
  - `metrics.ts`: `interface EditorMetrics { fontSize: number; fontFamily: string; lineHeight: number; charWidth: number; tabSize: number; fontScale: number }`; `function computeMetrics(get: <T>(section: string, key: string, def: T) => T, tabSize: number): EditorMetrics` — reads `editor.fontSize` (default 14), `editor.fontFamily` (default `Consolas, 'Courier New', monospace`), `editor.lineHeight` (0 → `round(1.5 × fontSize)`; values 1–8 are multipliers per VS Code semantics: `round(value × fontSize)`). `charWidth = 0.6 × fontSize`, `fontScale = fontSize / 14`.
  - `physics.ts`:
    ```ts
    interface Waypoint { t: number; x: number; y: number; rotation: number; alpha: number }  // x/y relative to spawn, px
    interface BakedPath { waypoints: Waypoint[]; durationSec: number; arrivalTimeSec?: number }
    interface ZapParams { startingVelocity: number; steeringForce: number }
    function simulateZap(targetX: number, targetY: number, p: ZapParams, rng: () => number): BakedPath
    interface GravityParams { gravity: number; startForceMultiplier: number; startForceXMin: number; startForceXMax: number; startForceYMin: number; startForceYMax: number }
    function simulateGravity(p: GravityParams, rng: () => number): BakedPath
    ```
    Constants (spec §6.2/§6.3): DT=1/60, MAX_SPEED=2000, ARRIVAL_RADIUS=200, LERP=30, tick at d≤25, despawn d≤10, max 3s; gravity: `vy += g·1` per frame (dt·60=1), drag vx×0.98 vy×0.99 per frame, rotation rand(−5,5) rad/s, alpha 1 until 1.5s then linear→0 at 3s. Waypoint every 2 frames + final frame. `target≈spawn ⇒ vertical launch sign +1`.

- [ ] **Step 1: Write failing tests** — `test/unit/physics.test.ts`:

```ts
import * as assert from 'assert';
import { simulateZap, simulateGravity } from '../../src/anim/physics';

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('simulateZap (ported key_zap.gd)', () => {
  const params = { startingVelocity: 1000, steeringForce: 5000 };
  it('is deterministic for a given rng', () => {
    const a = simulateZap(300, 100, params, seeded(42));
    const b = simulateZap(300, 100, params, seeded(42));
    assert.deepStrictEqual(a, b);
  });
  it('reaches the target within 3s: has arrivalTime and final waypoint near target', () => {
    const p = simulateZap(300, 100, params, seeded(1));
    assert.ok(p.durationSec <= 3.0);
    assert.ok(p.arrivalTimeSec !== undefined && p.arrivalTimeSec! <= p.durationSec);
    const last = p.waypoints[p.waypoints.length - 1];
    const d = Math.hypot(last.x - 300, last.y - 100);
    assert.ok(d <= 15, `final distance ${d}`);
  });
  it('fades inside the 200px arrival radius', () => {
    const p = simulateZap(300, 0, params, seeded(2));
    const inside = p.waypoints.filter((w) => Math.hypot(w.x - 300, w.y - 0) < 190);
    assert.ok(inside.length > 0);
    for (const w of inside) assert.ok(w.alpha <= 1 && w.alpha >= 0);
    assert.ok(inside[inside.length - 1].alpha < 0.2);
  });
  it('launches vertically first (|vy| dominates) and upward when target is at spawn', () => {
    const p = simulateZap(0, 0, params, seeded(3));
    const first = p.waypoints[1] ?? p.waypoints[0];
    assert.ok(first.y < 0, 'should move up initially when spawn==target');
  });
});

describe('simulateGravity (ported apply_gravity)', () => {
  const params = { gravity: 10, startForceMultiplier: 1, startForceXMin: -600, startForceXMax: 100, startForceYMin: -500, startForceYMax: -200 };
  it('deterministic; lasts exactly 3s; fades after 1.5s', () => {
    const a = simulateGravity(params, seeded(7));
    const b = simulateGravity(params, seeded(7));
    assert.deepStrictEqual(a, b);
    assert.ok(Math.abs(a.durationSec - 3) < 1e-9);
    const early = a.waypoints.filter((w) => w.t < 1.4);
    for (const w of early) assert.ok(Math.abs(w.alpha - 1) < 1e-9);
    const last = a.waypoints[a.waypoints.length - 1];
    assert.ok(last.alpha < 0.05);
  });
  it('initial velocity is upward (negative y) with default params and eventually falls', () => {
    const p = simulateGravity(params, seeded(9));
    const early = p.waypoints[1] ?? p.waypoints[0];
    assert.ok(early.y < 0, 'launches upward');
    const last = p.waypoints[p.waypoints.length - 1];
    const peak = Math.min(...p.waypoints.map((w) => w.y));
    assert.ok(last.y > peak, 'falls after peak');
  });
  it('rotates with constant angular velocity', () => {
    const p = simulateGravity(params, seeded(11));
    const w1 = p.waypoints[10], w2 = p.waypoints[20];
    const dr1 = (w2.rotation - w1.rotation) / (w2.t - w1.t);
    const w3 = p.waypoints[40], w4 = p.waypoints[50];
    const dr2 = (w4.rotation - w3.rotation) / (w4.t - w3.t);
    assert.ok(Math.abs(dr1 - dr2) < 1e-6);
    assert.ok(Math.abs(dr1) <= 5.0);
  });
});
```

`test/unit/metrics.test.ts`:

```ts
import * as assert from 'assert';
import { computeMetrics } from '../../src/anim/metrics';

describe('computeMetrics', () => {
  const get = (overrides: Record<string, unknown>) =>
    (<T,>(_section: string, key: string, def: T): T =>
      (Object.prototype.hasOwnProperty.call(overrides, key) ? (overrides[key] as T) : def));

  it('defaults: fontSize 14, lineHeight 21, charWidth 8.4, fontScale 1', () => {
    const m = computeMetrics(get({}), 4);
    assert.strictEqual(m.fontSize, 14);
    assert.strictEqual(m.lineHeight, 21);
    assert.ok(Math.abs(m.charWidth - 8.4) < 1e-9);
    assert.strictEqual(m.fontScale, 1);
    assert.strictEqual(m.tabSize, 4);
  });
  it('lineHeight 0 => 1.5x; small values are multipliers; big values are px', () => {
    assert.strictEqual(computeMetrics(get({ fontSize: 20, lineHeight: 0 }), 4).lineHeight, 30);
    assert.strictEqual(computeMetrics(get({ fontSize: 20, lineHeight: 2 }), 4).lineHeight, 40);
    assert.strictEqual(computeMetrics(get({ fontSize: 20, lineHeight: 25 }), 4).lineHeight, 25);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/anim/metrics.ts`:

```ts
export interface EditorMetrics {
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  charWidth: number;
  tabSize: number;
  fontScale: number;
}

export function computeMetrics(
  get: <T>(section: string, key: string, def: T) => T,
  tabSize: number,
): EditorMetrics {
  const fontSize = get('editor', 'fontSize', 14);
  const fontFamily = get('editor', 'fontFamily', "Consolas, 'Courier New', monospace");
  const rawLineHeight = get('editor', 'lineHeight', 0);
  const lineHeight =
    rawLineHeight === 0 ? Math.round(1.5 * fontSize)
    : rawLineHeight <= 8 ? Math.round(rawLineHeight * fontSize)
    : Math.round(rawLineHeight);
  return {
    fontSize, fontFamily, lineHeight,
    charWidth: 0.6 * fontSize,       // same 0.6 approximation the Godot plugin uses
    tabSize,
    fontScale: fontSize / 14,
  };
}
```

`src/anim/physics.ts`:

```ts
export interface Waypoint { t: number; x: number; y: number; rotation: number; alpha: number }
export interface BakedPath { waypoints: Waypoint[]; durationSec: number; arrivalTimeSec?: number }
export interface ZapParams { startingVelocity: number; steeringForce: number }
export interface GravityParams {
  gravity: number; startForceMultiplier: number;
  startForceXMin: number; startForceXMax: number;
  startForceYMin: number; startForceYMax: number;
}

const DT = 1 / 60;
const MAX_T = 3.0;
const MAX_SPEED = 2000;
const ARRIVAL_RADIUS = 200;
const LERP_SPEED = 30;
const TICK_DIST = 25;   // arrival_radius / 8
const DONE_DIST = 10;

const rand = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

function limitLen(x: number, y: number, max: number): [number, number] {
  const len = Math.hypot(x, y);
  if (len <= max || len === 0) return [x, y];
  return [(x / len) * max, (y / len) * max];
}

// Ported from key_zap.gd move_towards_cursor(); target replaces the mouse.
// Spawn is the origin (0,0); waypoints are relative to it.
export function simulateZap(targetX: number, targetY: number, p: ZapParams, rng: () => number): BakedPath {
  let px = 0, py = 0;
  const d0 = Math.hypot(targetX, targetY);
  const sign = d0 < 1e-3 ? 1 : (targetY - 0 >= 0 ? 1 : -1);
  let vx = 100 * rand(rng, -1, 1);
  let vy = -p.startingVelocity * rand(rng, 0.7, 1.0) * sign;

  const waypoints: Waypoint[] = [];
  let arrivalTimeSec: number | undefined;
  let t = 0;
  let frame = 0;

  const record = (alpha: number) => waypoints.push({ t, x: px, y: py, rotation: 0, alpha });

  record(1);
  while (t < MAX_T) {
    t += DT;
    frame++;
    const dx = targetX - px, dy = targetY - py;
    const d = Math.hypot(dx, dy);
    const desired: [number, number] = d > 0 ? [(dx / d) * MAX_SPEED, (dy / d) * MAX_SPEED] : [0, 0];
    const [sx, sy] = limitLen(desired[0] - vx, desired[1] - vy, p.steeringForce * DT);
    if (d < ARRIVAL_RADIUS) {
      const [lvx, lvy] = limitLen(vx + sx, vy + sy, MAX_SPEED);
      const scale = d / ARRIVAL_RADIUS;
      vx = lvx * scale; vy = lvy * scale;
      const l = LERP_SPEED * DT * 0.5;
      px += (targetX - px) * l; py += (targetY - py) * l;
      px += vx * DT; py += vy * DT;
    } else {
      [vx, vy] = limitLen(vx + sx, vy + sy, MAX_SPEED);
      px += vx * DT; py += vy * DT;
    }
    const dNow = Math.hypot(targetX - px, targetY - py);
    const alpha = dNow <= ARRIVAL_RADIUS ? dNow / ARRIVAL_RADIUS : 1;
    if (dNow <= TICK_DIST && arrivalTimeSec === undefined) arrivalTimeSec = t;
    if (frame % 2 === 0) record(alpha);
    if (dNow <= DONE_DIST) { record(0); break; }
  }
  const last = waypoints[waypoints.length - 1];
  if (last.t < t) record(last.alpha);
  return { waypoints, durationSec: t, arrivalTimeSec };
}

// Ported from key_zap.gd apply_gravity(). dt*60 == 1 at 60Hz, so the
// per-frame forms are: vy += gravity; vx *= 0.98; vy *= 0.99.
export function simulateGravity(p: GravityParams, rng: () => number): BakedPath {
  let vx = rand(rng, p.startForceXMin, p.startForceXMax) * p.startForceMultiplier;
  let vy = rand(rng, p.startForceYMin, p.startForceYMax) * p.startForceMultiplier;
  const rotSpeed = rand(rng, -5, 5);
  let px = 0, py = 0, rot = 0, t = 0, frame = 0;
  const waypoints: Waypoint[] = [{ t: 0, x: 0, y: 0, rotation: 0, alpha: 1 }];

  while (t < MAX_T - 1e-9) {
    t += DT;
    frame++;
    vy += p.gravity;         // gravity * dt * 60
    vx *= 0.98;
    vy *= 0.99;
    rot += rotSpeed * DT;
    px += vx * DT; py += vy * DT;
    const alpha = t <= MAX_T * 0.5 ? 1 : Math.max(0, 1 - (t - MAX_T * 0.5) / (MAX_T * 0.5));
    if (frame % 2 === 0 || t >= MAX_T - 1e-9) {
      waypoints.push({ t, x: px, y: py, rotation: rot, alpha });
    }
  }
  return { waypoints, durationSec: MAX_T };
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing. If the zap "reaches target" test fails because the char orbits: verify LERP pull and the `scale = d/ARRIVAL_RADIUS` velocity damping match the code above exactly (they are what guarantees convergence).

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: editor metrics and baked zap/gravity physics"
```

---

### Task 11: `svgFactory.ts` — burst / standard-drop / balloon SVGs

**Files:**
- Create: `src/anim/svgFactory.ts`, `test/unit/svgFactory.test.ts`

**Interfaces:**
- Consumes: `Waypoint`, `BakedPath` (Task 10); `EditorMetrics` (Task 10).
- Produces:
  ```ts
  interface BuiltSvg { dataUri: string; width: number; height: number; offsetX: number; offsetY: number; durationMs: number }
  interface CharSprite { char: string; x: number; y: number; path: BakedPath }   // x/y = grid offset from anchor cell top-left
  interface SvgStyle { fontFamily: string; fontSize: number; lineHeight: number; color: string; fontScale: number }
  function buildBurstSvg(sprites: CharSprite[], style: SvgStyle): BuiltSvg
  function buildStandardDropSvg(text: string, style: SvgStyle): BuiltSvg
  function buildBalloonSvg(char: string, style: SvgStyle, phase: 'float' | 'drop'): BuiltSvg
  function escapeXml(s: string): string
  ```
  All animations use CSS `@keyframes` inside `<style>` in the SVG; sprites are `<text>` elements with `transform-box: fill-box; transform-origin: center`. Data URI form: `data:image/svg+xml;base64,<b64>`. Padding around content: `2 × fontSize`. Balloon float: `<g class="rise"><text class="bob">` (rise = translateY 0→−25·s over 0.4s cubic + opacity 0→1 0.3s delay 0.1s; bob = infinite ±3·s px 1.6s ease-in-out delay 0.4s with scale pulses 0.8→(0.6,1)→(1.2,0.9)). Balloon drop: `<g class="drop"><text class="squish">` (drop = translateY(−25·s → +10·s) 0.4s; squish keyframes 0% scale(1,1) → 45% scale(1.3,0.5) → 100% scale(0.1,2) opacity 0; total 450ms). Standard drop: single text, keyframes 0% translate(−8·s,−11.5·s) opacity 0.588 → 100% translate(13.7·s, 9·s) opacity 0, 500ms ease-out. (·s = × fontScale.)

- [ ] **Step 1: Write failing tests** — `test/unit/svgFactory.test.ts`:

```ts
import * as assert from 'assert';
import { buildBurstSvg, buildStandardDropSvg, buildBalloonSvg, escapeXml } from '../../src/anim/svgFactory';
import { BakedPath } from '../../src/anim/physics';

const style = { fontFamily: 'Consolas', fontSize: 14, lineHeight: 21, color: '#d4d4d4', fontScale: 1 };
const path = (pts: Array<[number, number, number]>): BakedPath => ({
  waypoints: pts.map(([t, x, y]) => ({ t, x, y, rotation: 0, alpha: 1 })),
  durationSec: pts[pts.length - 1][0],
});

function decode(uri: string): string {
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'));
  return Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
}

describe('svgFactory', () => {
  it('escapeXml escapes &<>\'"', () => {
    assert.strictEqual(escapeXml(`<&>'"`), '&lt;&amp;&gt;&apos;&quot;');
  });
  it('burst svg contains one text element and keyframes per sprite; duration is max', () => {
    const svg = buildBurstSvg([
      { char: 'a', x: 0, y: 0, path: path([[0, 0, 0], [1, 50, -30]]) },
      { char: '<', x: 8.4, y: 0, path: path([[0, 0, 0], [2, 100, 40]]) },
    ], style);
    const xml = decode(svg.dataUri);
    assert.ok(xml.includes('@keyframes k0'));
    assert.ok(xml.includes('@keyframes k1'));
    assert.ok(xml.includes('&lt;'));
    assert.strictEqual(svg.durationMs, 2000);
    assert.ok((xml.match(/<text/g) ?? []).length === 2);
  });
  it('burst svg bounds cover waypoint extremes plus padding, offsets relative to anchor', () => {
    const svg = buildBurstSvg([{ char: 'x', x: 0, y: 0, path: path([[0, 0, 0], [1, 200, -100]]) }], style);
    // padding = 2*fontSize = 28
    assert.ok(svg.offsetX <= -28 + 1e-9);
    assert.ok(svg.offsetY <= -100 - 28 + 1e-9);
    assert.ok(svg.width >= 200 + 2 * 28);
    assert.ok(svg.height >= 100 + 21 + 2 * 28 - 1); // travel + one line height + padding
  });
  it('standard drop svg has 500ms duration and fading keyframes', () => {
    const svg = buildStandardDropSvg('abc', style);
    const xml = decode(svg.dataUri);
    assert.strictEqual(svg.durationMs, 500);
    assert.ok(xml.includes('0.588'));
    assert.ok(xml.includes('abc'));
  });
  it('balloon float loops (infinite) while drop ends fixed at 450ms', () => {
    const float = buildBalloonSvg('q', style, 'float');
    assert.ok(decode(float.dataUri).includes('infinite'));
    const drop = buildBalloonSvg('q', style, 'drop');
    assert.strictEqual(drop.durationMs, 450);
    assert.ok(decode(drop.dataUri).includes('scale(1.3'));
  });
  it('fontScale scales geometry', () => {
    const big = buildStandardDropSvg('a', { ...style, fontSize: 28, fontScale: 2 });
    const xml = decode(big.dataUri);
    assert.ok(xml.includes('translate(-16px'));  // -8 * 2
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/anim/svgFactory.ts`:

```ts
import { BakedPath } from './physics';

export interface BuiltSvg {
  dataUri: string;
  width: number;
  height: number;
  offsetX: number;   // css left offset of the svg box relative to the anchor cell's top-left
  offsetY: number;   // css top offset, same
  durationMs: number;
}

export interface CharSprite { char: string; x: number; y: number; path: BakedPath }

export interface SvgStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  color: string;
  fontScale: number;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>'"]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === "'" ? '&apos;' : '&quot;');
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function wrap(inner: string, w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${round2(w)}" height="${round2(h)}" viewBox="0 0 ${round2(w)} ${round2(h)}">${inner}</svg>`;
}

function toDataUri(svg: string): string {
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
}

function textEl(cls: string, x: number, y: number, style: SvgStyle, char: string): string {
  return `<text class="${cls}" x="${round2(x)}" y="${round2(y)}" text-anchor="middle" dominant-baseline="central" ` +
    `font-family="${escapeXml(style.fontFamily)}" font-size="${style.fontSize}" fill="${escapeXml(style.color)}" ` +
    `style="transform-box: fill-box; transform-origin: center">${escapeXml(char)}</text>`;
}

// One SVG per delete burst: each sprite gets its own @keyframes from its baked path.
export function buildBurstSvg(sprites: CharSprite[], style: SvgStyle): BuiltSvg {
  const pad = 2 * style.fontSize;
  let minX = 0, minY = 0, maxX = 0, maxY = style.lineHeight;
  let durationSec = 0;
  for (const s of sprites) {
    durationSec = Math.max(durationSec, s.path.durationSec);
    for (const w of s.path.waypoints) {
      minX = Math.min(minX, s.x + w.x);
      minY = Math.min(minY, s.y + w.y);
      maxX = Math.max(maxX, s.x + w.x + style.fontSize * 0.6);
      maxY = Math.max(maxY, s.y + w.y + style.lineHeight);
    }
  }
  const width = maxX - minX + 2 * pad;
  const height = maxY - minY + 2 * pad;
  const originX = -minX + pad;   // svg-space x of anchor cell left
  const originY = -minY + pad;

  let css = '';
  let texts = '';
  sprites.forEach((s, i) => {
    const frames = s.path.waypoints.map((w) => {
      const pct = round2((w.t / durationSec) * 100);
      return `${pct}%{transform:translate(${round2(w.x)}px,${round2(w.y)}px) rotate(${round2(w.rotation)}rad);opacity:${round2(w.alpha)}}`;
    });
    const lastPct = round2((s.path.durationSec / durationSec) * 100);
    if (lastPct < 100) frames.push(`${round2(lastPct + 0.01)}%{opacity:0}`, `100%{opacity:0}`);
    css += `@keyframes k${i}{${frames.join('')}}\n.c${i}{animation:k${i} ${round2(durationSec)}s linear forwards}\n`;
    // char center inside its cell
    texts += textEl(`c${i}`, originX + s.x + style.fontSize * 0.3, originY + s.y + style.lineHeight / 2, style, s.char);
  });

  const svg = wrap(`<style>${css}</style>${texts}`, width, height);
  return {
    dataUri: toDataUri(svg),
    width, height,
    offsetX: minX - pad,
    offsetY: minY - pad,
    durationMs: Math.round(durationSec * 1000),
  };
}

// Ported key_drop.tscn "default" animation (values at 14px, scaled by fontScale).
export function buildStandardDropSvg(text: string, style: SvgStyle): BuiltSvg {
  const s = style.fontScale;
  const pad = 2 * style.fontSize;
  const travel = { x0: -8 * s, y0: -11.5 * s, x1: 13.7 * s, y1: 9 * s };
  const width = Math.abs(travel.x1 - travel.x0) + text.length * style.fontSize * 0.6 + 2 * pad;
  const height = Math.abs(travel.y1 - travel.y0) + style.lineHeight + 2 * pad;
  const originX = pad + Math.max(0, -travel.x0);
  const originY = pad + Math.max(0, -travel.y0);
  const css =
    `@keyframes drop{0%{transform:translate(${round2(travel.x0)}px,${round2(travel.y0)}px);opacity:0.588}` +
    `100%{transform:translate(${round2(travel.x1)}px,${round2(travel.y1)}px);opacity:0}}` +
    `.d{animation:drop 0.5s cubic-bezier(0.2,0.6,0.4,1) forwards}`;
  const el =
    `<text class="d" x="${round2(originX)}" y="${round2(originY + style.lineHeight / 2)}" ` +
    `dominant-baseline="central" font-family="${escapeXml(style.fontFamily)}" font-size="${style.fontSize}" ` +
    `fill="${escapeXml(style.color)}" style="transform-box: fill-box; transform-origin: center">${escapeXml(text)}</text>`;
  return {
    dataUri: toDataUri(wrap(`<style>${css}</style>${el}`, width, height)),
    width, height,
    offsetX: -originX,
    offsetY: -originY,
    durationMs: 500,
  };
}

// Ported key_balloon.gd phases.
export function buildBalloonSvg(char: string, style: SvgStyle, phase: 'float' | 'drop'): BuiltSvg {
  const s = style.fontScale;
  const pad = 2 * style.fontSize;
  const rise = 25 * s, fall = 10 * s, bobAmp = 3 * s;
  const width = style.fontSize + 2 * pad;
  const height = rise + fall + style.lineHeight + 2 * pad;
  const originX = width / 2;
  const originY = pad + rise + style.lineHeight / 2;

  let css: string;
  let durationMs: number;
  if (phase === 'float') {
    css =
      `@keyframes rise{0%{transform:translateY(0);opacity:0}25%{opacity:0}100%{transform:translateY(${round2(-rise)}px);opacity:1}}` +
      `@keyframes bob{0%{transform:translateY(0) scale(0.8,0.8)}25%{transform:translateY(${round2(-bobAmp)}px) scale(0.6,1)}` +
      `50%{transform:translateY(0) scale(1.2,0.9)}75%{transform:translateY(${round2(bobAmp)}px) scale(0.8,0.8)}100%{transform:translateY(0) scale(0.8,0.8)}}` +
      `.rise{animation:rise 0.4s cubic-bezier(0.65,0,0.35,1) forwards}` +
      `.bob{animation:bob 1.6s ease-in-out 0.4s infinite}`;
    durationMs = 0; // caller keeps it alive until word-complete
  } else {
    css =
      `@keyframes fall{0%{transform:translateY(${round2(-rise)}px)}100%{transform:translateY(${round2(fall)}px)}}` +
      `@keyframes squish{0%{transform:scale(1,1);opacity:1}45%{transform:scale(1.3,0.5);opacity:1}100%{transform:scale(0.1,2);opacity:0}}` +
      `.fall{animation:fall 0.4s cubic-bezier(0.65,0,0.35,1) forwards}` +
      `.squish{animation:squish 0.45s cubic-bezier(0.65,0,0.35,1) forwards}`;
    durationMs = 450;
  }
  const outerCls = phase === 'float' ? 'rise' : 'fall';
  const innerCls = phase === 'float' ? 'bob' : 'squish';
  const inner =
    `<style>${css}</style>` +
    `<g class="${outerCls}" style="transform-box: fill-box; transform-origin: center">` +
    textEl(innerCls, originX, originY, style, char) +
    `</g>`;
  return {
    dataUri: toDataUri(wrap(inner, width, height)),
    width, height,
    offsetX: -originX + style.fontSize * 0.3,
    offsetY: -(pad + rise) - style.lineHeight / 2,
    durationMs,
  };
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: SVG factory for burst/standard/balloon animations"
```

---

### Task 12: `decorationRenderer.ts` — decoration lifecycle with caps

**Files:**
- Create: `src/anim/decorationRenderer.ts`, `test/unit/decorationRenderer.test.ts`

**Interfaces:**
- Consumes: `BuiltSvg` (Task 11); `EditorMetrics` (Task 10).
- Produces:
  ```ts
  interface AnchorPos { line: number; character: number }
  interface DecorationHandle { swap(svg: BuiltSvg): void; dispose(): void; readonly disposed: boolean }
  interface RendererDeps {
    createDecoration(css: string): { key: unknown; dispose(): void }        // wraps createTextEditorDecorationType
    applyDecoration(key: unknown, editorId: string, anchor: AnchorPos): void // wraps editor.setDecorations
    setTimeoutFn?: (cb: () => void, ms: number) => unknown
    clearTimeoutFn?: (h: unknown) => void
  }
  class DecorationRenderer {
    constructor(deps: RendererDeps)
    showBurst(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): void  // auto-dispose at durationMs+200
    showPersistent(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): DecorationHandle
    buildCss(anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): string   // exported for tests
    disposeAll(): void
    get liveCount(): number
  }
  const MAX_CONCURRENT_BURSTS = 60;
  ```
  CSS injection string (the technique): `none; position: absolute; z-index: 1000; pointer-events: none; top: <svg.offsetY>px; left: <anchor.character*charWidth + svg.offsetX>px; width: <w>px; height: <h>px; background: url('<dataUri>') no-repeat; background-size: <w>px <h>px;` — used as `before.textDecoration` with `contentText: ''`. The real vscode glue (Task 15) passes `createDecoration`/`applyDecoration` implementations; tests pass fakes. When over cap, the oldest live burst is disposed first. `swap` disposes the old type and creates+applies the new one at the same anchor.

- [ ] **Step 1: Write failing tests** — `test/unit/decorationRenderer.test.ts`:

```ts
import * as assert from 'assert';
import { DecorationRenderer, MAX_CONCURRENT_BURSTS } from '../../src/anim/decorationRenderer';
import { BuiltSvg } from '../../src/anim/svgFactory';
import { EditorMetrics } from '../../src/anim/metrics';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'x', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };
const svg: BuiltSvg = { dataUri: 'data:image/svg+xml;base64,AA==', width: 100, height: 50, offsetX: -10, offsetY: -20, durationMs: 500 };

function makeRenderer() {
  const created: string[] = [];
  const disposedIdx: number[] = [];
  const applied: Array<{ key: unknown; editorId: string }> = [];
  const timers: Array<{ cb: () => void; ms: number }> = [];
  const r = new DecorationRenderer({
    createDecoration: (css) => {
      const idx = created.push(css) - 1;
      return { key: idx, dispose: () => disposedIdx.push(idx) };
    },
    applyDecoration: (key, editorId) => applied.push({ key, editorId }),
    setTimeoutFn: (cb, ms) => timers.push({ cb, ms }),
    clearTimeoutFn: () => {},
  });
  return { r, created, disposedIdx, applied, timers };
}

describe('DecorationRenderer', () => {
  it('buildCss injects position/size/background at the anchored column', () => {
    const { r } = makeRenderer();
    const css = r.buildCss({ line: 3, character: 10 }, svg, metrics);
    assert.ok(css.startsWith('none; position: absolute;'));
    assert.ok(css.includes('top: -20px'));
    assert.ok(css.includes(`left: ${10 * 8.4 + -10}px`));
    assert.ok(css.includes('width: 100px'));
    assert.ok(css.includes("url('data:image/svg+xml;base64,AA==')"));
  });
  it('showBurst creates+applies and schedules disposal at durationMs+200', () => {
    const { r, created, applied, timers } = makeRenderer();
    r.showBurst('e1', { line: 0, character: 0 }, svg, metrics);
    assert.strictEqual(created.length, 1);
    assert.strictEqual(applied.length, 1);
    assert.strictEqual(timers[0].ms, 700);
    assert.strictEqual(r.liveCount, 1);
    timers[0].cb();
    assert.strictEqual(r.liveCount, 0);
  });
  it('evicts oldest when exceeding MAX_CONCURRENT_BURSTS', () => {
    const { r, disposedIdx } = makeRenderer();
    for (let i = 0; i < MAX_CONCURRENT_BURSTS + 2; i++) {
      r.showBurst('e1', { line: 0, character: 0 }, svg, metrics);
    }
    assert.strictEqual(r.liveCount, MAX_CONCURRENT_BURSTS);
    assert.deepStrictEqual(disposedIdx, [0, 1]);
  });
  it('persistent handles swap and dispose', () => {
    const { r, created, disposedIdx } = makeRenderer();
    const h = r.showPersistent('e1', { line: 1, character: 2 }, { ...svg, durationMs: 0 }, metrics);
    assert.strictEqual(created.length, 1);
    h.swap({ ...svg, durationMs: 450 });
    assert.strictEqual(created.length, 2);
    assert.deepStrictEqual(disposedIdx, [0]);
    h.dispose();
    assert.deepStrictEqual(disposedIdx, [0, 1]);
    assert.ok(h.disposed);
  });
  it('disposeAll clears everything', () => {
    const { r, disposedIdx } = makeRenderer();
    r.showBurst('e1', { line: 0, character: 0 }, svg, metrics);
    r.showPersistent('e1', { line: 0, character: 0 }, { ...svg, durationMs: 0 }, metrics);
    r.disposeAll();
    assert.strictEqual(r.liveCount, 0);
    assert.strictEqual(disposedIdx.length, 2);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/anim/decorationRenderer.ts`:

```ts
import { BuiltSvg } from './svgFactory';
import { EditorMetrics } from './metrics';

export interface AnchorPos { line: number; character: number }

export interface DecorationHandle {
  swap(svg: BuiltSvg): void;
  dispose(): void;
  readonly disposed: boolean;
}

export interface RendererDeps {
  createDecoration(css: string): { key: unknown; dispose(): void };
  applyDecoration(key: unknown, editorId: string, anchor: AnchorPos): void;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
}

export const MAX_CONCURRENT_BURSTS = 60;

interface Live { dispose(): void; timer?: unknown }

export class DecorationRenderer {
  private bursts: Live[] = [];
  private persistents = new Set<DecorationHandle>();
  private setT: (cb: () => void, ms: number) => unknown;
  private clearT: (h: unknown) => void;

  constructor(private deps: RendererDeps) {
    this.setT = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearT = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  }

  get liveCount(): number { return this.bursts.length + this.persistents.size; }

  buildCss(anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): string {
    const left = anchor.character * metrics.charWidth + svg.offsetX;
    return `none; position: absolute; z-index: 1000; pointer-events: none; ` +
      `top: ${svg.offsetY}px; left: ${left}px; width: ${svg.width}px; height: ${svg.height}px; ` +
      `background: url('${svg.dataUri}') no-repeat; background-size: ${svg.width}px ${svg.height}px;`;
  }

  private create(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics) {
    const dec = this.deps.createDecoration(this.buildCss(anchor, svg, metrics));
    this.deps.applyDecoration(dec.key, editorId, anchor);
    return dec;
  }

  showBurst(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): void {
    const dec = this.create(editorId, anchor, svg, metrics);
    const live: Live = {
      dispose: () => {
        dec.dispose();
        if (live.timer !== undefined) this.clearT(live.timer);
        const i = this.bursts.indexOf(live);
        if (i >= 0) this.bursts.splice(i, 1);
      },
    };
    live.timer = this.setT(() => live.dispose(), svg.durationMs + 200);
    this.bursts.push(live);
    while (this.bursts.length > MAX_CONCURRENT_BURSTS) this.bursts[0].dispose();
  }

  showPersistent(editorId: string, anchor: AnchorPos, svg: BuiltSvg, metrics: EditorMetrics): DecorationHandle {
    let dec = this.create(editorId, anchor, svg, metrics);
    let disposed = false;
    const self = this;
    const handle: DecorationHandle = {
      get disposed() { return disposed; },
      swap(next: BuiltSvg) {
        if (disposed) return;
        dec.dispose();
        dec = self.create(editorId, anchor, next, metrics);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        dec.dispose();
        self.persistents.delete(handle);
      },
    };
    this.persistents.add(handle);
    return handle;
  }

  disposeAll(): void {
    while (this.bursts.length > 0) this.bursts[0].dispose();
    for (const h of [...this.persistents]) h.dispose();
  }
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: decoration renderer with burst caps and persistent handles"
```

---

### Task 13: `deleteAnimator.ts` — sprites, bursts, zap-arrival sounds

**Files:**
- Create: `src/anim/deleteAnimator.ts`, `test/unit/deleteAnimator.test.ts`

**Interfaces:**
- Consumes: `DeletionInfo` (Task 8); `FancySettings` (Task 4); `EditorMetrics` (Task 10); `simulateZap`, `simulateGravity`, `BakedPath` (Task 10); `buildBurstSvg`, `buildStandardDropSvg`, `CharSprite`, `SvgStyle` (Task 11); `DecorationRenderer`, `AnchorPos` (Task 12); `ActionId` (Task 3).
- Produces:
  ```ts
  interface DeleteAnimatorDeps {
    renderer: Pick<DecorationRenderer, 'showBurst'>
    playZapReached(playbackRate: number): void
    rng?: () => number
    setTimeoutFn?: (cb: () => void, ms: number) => unknown
    clearTimeoutFn?: (h: unknown) => void
  }
  class DeleteAnimator {
    constructor(deps: DeleteAnimatorDeps)
    updateSettings(s: FancySettings): void
    onDeletion(editorId: string, deletions: DeletionInfo[], metrics: EditorMetrics, color: string): void
    onIndent(editorId: string, lines: string[], anchorLine: number, metrics: EditorMetrics, color: string): void
    resetZapAccumulator(): void
    noteAction(action: ActionId | 'none'): void   // ported reset rule: resets unless selecting/deselecting/deleting/none
    dispose(): void
    buildSprites(removedText: string, anchorCharacter: number, metrics: EditorMetrics, max: number): Array<{ char: string; x: number; y: number }>   // exported for tests, no physics attached
  }
  ```
  Behavior (spec §6): standard bursts only when `removedText` has no `\n` and settings.animation.standardDelete; flying bursts when settings.animation.flyingDelete (style per flyingStyle); indent bursts only when flyingDelete && showDeletedOnTabbing. Zap target per sprite = caret cell center minus sprite grid position: `(charWidth/2 − sx, lineHeight/2 − sy)` (caret = anchor after deletion). Arrival: schedule `playZapReached((0.875 + 0.15·rng()) × clamp(1 + n/200, 1, 2))` at `arrivalTimeSec×1000` ms, n incremented per scheduled arrival in burst order. Accumulator resets per `noteAction` rule. All timers cleared on dispose.

- [ ] **Step 1: Write failing tests** — `test/unit/deleteAnimator.test.ts`:

```ts
import * as assert from 'assert';
import { DeleteAnimator } from '../../src/anim/deleteAnimator';
import { readSettingsFrom, FancySettings } from '../../src/settings';
import { EditorMetrics } from '../../src/anim/metrics';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'C', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };
const settings = (over: Record<string, unknown> = {}): FancySettings =>
  readSettingsFrom(<T,>(k: string, d: T): T =>
    (Object.prototype.hasOwnProperty.call(over, k) ? (over[k] as T) : d));

function makeAnimator(over: Record<string, unknown> = {}) {
  const bursts: Array<{ editorId: string; anchor: { line: number; character: number } }> = [];
  const zaps: number[] = [];
  const timers: Array<{ cb: () => void; ms: number }> = [];
  const a = new DeleteAnimator({
    renderer: { showBurst: (editorId, anchor) => bursts.push({ editorId, anchor }) },
    playZapReached: (rate) => zaps.push(rate),
    rng: () => 0.5,
    setTimeoutFn: (cb, ms) => { timers.push({ cb, ms }); return timers.length - 1; },
    clearTimeoutFn: () => {},
  });
  a.updateSettings(settings(over));
  return { a, bursts, zaps, timers };
}

describe('DeleteAnimator.buildSprites (ported calculate_char_positions)', () => {
  const { a } = makeAnimator();
  it('lays out visible chars, skips whitespace but advances x', () => {
    const s = a.buildSprites('a b', 5, metrics, 25);
    assert.deepStrictEqual(s.map((x) => x.char), ['a', 'b']);
    assert.strictEqual(s[0].x, 0);
    assert.ok(Math.abs(s[1].x - 2 * 8.4) < 1e-9);
  });
  it('tabs advance by tabSize * charWidth', () => {
    const s = a.buildSprites('\tz', 0, metrics, 25);
    assert.ok(Math.abs(s[0].x - 4 * 8.4) < 1e-9);
  });
  it('multi-line: later lines restart at column 0 (x = -anchorChar*charWidth) and step lineHeight down', () => {
    const s = a.buildSprites('ab\ncd', 3, metrics, 25);
    const c = s.find((x) => x.char === 'c')!;
    assert.ok(Math.abs(c.x - -3 * 8.4) < 1e-9);
    assert.strictEqual(c.y, 21);
  });
  it('caps at max with reservoir replacement (deterministic rng 0.5)', () => {
    const s = a.buildSprites('abcdefghij', 0, metrics, 5);
    assert.strictEqual(s.length, 5);
  });
  it('max 0 disables sprites entirely', () => {
    assert.deepStrictEqual(a.buildSprites('abc', 0, metrics, 0), []);
  });
});

describe('DeleteAnimator bursts', () => {
  it('flying delete (default settings) spawns one burst at deletion start', () => {
    const { a, bursts } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'abc', startLine: 2, startCharacter: 4, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 1);
    assert.deepStrictEqual(bursts[0].anchor, { line: 2, character: 4 });
  });
  it('standard-only settings spawn standard for same-line, nothing for multi-line', () => {
    const { a, bursts } = makeAnimator({ 'animation.standardDelete': true, 'animation.flyingDelete': false });
    a.onDeletion('e1', [{ removedText: 'ab', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 1);
    a.onDeletion('e1', [{ removedText: 'a\nb', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 1); // unchanged
  });
  it('both styles on spawn two bursts (Godot parity)', () => {
    const { a, bursts } = makeAnimator({ 'animation.standardDelete': true });
    a.onDeletion('e1', [{ removedText: 'x', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 2);
  });
  it('animation.enabled=false suppresses everything', () => {
    const { a, bursts } = makeAnimator({ 'animation.enabled': false });
    a.onDeletion('e1', [{ removedText: 'x', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(bursts.length, 0);
  });
  it('zap schedules arrival sounds with rising accumulator pitch; noteAction resets', () => {
    const { a, zaps, timers } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'ab', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.ok(timers.length >= 2, `expected arrival timers, got ${timers.length}`);
    timers.forEach((t) => t.cb());
    assert.strictEqual(zaps.length, 2);
    // rng 0.5 -> base 0.875+0.15*0.5 = 0.95; n=0 then n=1
    assert.ok(Math.abs(zaps[0] - 0.95 * Math.min(2, 1 + 0 / 200)) < 1e-9);
    assert.ok(Math.abs(zaps[1] - 0.95 * Math.min(2, 1 + 1 / 200)) < 1e-9);
    a.noteAction('typing');           // resets accumulator
    a.onDeletion('e1', [{ removedText: 'c', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    timers.slice(2).forEach((t) => t.cb());
    assert.ok(Math.abs(zaps[2] - 0.95 * (1 + 0 / 200)) < 1e-9);
  });
  it('noteAction keeps accumulator for selecting/deselecting/deleting/none', () => {
    const { a, zaps, timers } = makeAnimator();
    a.onDeletion('e1', [{ removedText: 'a', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    a.noteAction('deleting'); a.noteAction('selecting'); a.noteAction('none');
    a.onDeletion('e1', [{ removedText: 'b', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    timers.forEach((t) => t.cb());
    assert.ok(zaps[1] > zaps[0]); // accumulator kept growing
  });
  it('onIndent spawns flying burst of line texts at column 0; disabled by showDeletedOnTabbing=false', () => {
    const { a, bursts } = makeAnimator();
    a.onIndent('e1', ['line one', 'line two'], 3, metrics, '#fff');
    assert.strictEqual(bursts.length, 1);
    assert.deepStrictEqual(bursts[0].anchor, { line: 3, character: 0 });
    const off = makeAnimator({ 'animation.showDeletedOnTabbing': false });
    off.a.onIndent('e1', ['x'], 0, metrics, '#fff');
    assert.strictEqual(off.bursts.length, 0);
  });
  it('gravity style suppresses arrival sounds', () => {
    const { a, timers } = makeAnimator({ 'animation.flyingStyle': 'gravity' });
    a.onDeletion('e1', [{ removedText: 'ab', startLine: 0, startCharacter: 0, insertedText: '' }], metrics, '#fff');
    assert.strictEqual(timers.length, 0);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/anim/deleteAnimator.ts`:

```ts
import { DeletionInfo } from '../events/docClassifier';
import { FancySettings } from '../settings';
import { EditorMetrics } from './metrics';
import { simulateZap, simulateGravity, BakedPath } from './physics';
import { buildBurstSvg, buildStandardDropSvg, CharSprite, SvgStyle } from './svgFactory';
import { AnchorPos } from './decorationRenderer';
import { ActionId } from '../actions';

export interface DeleteAnimatorDeps {
  renderer: { showBurst(editorId: string, anchor: AnchorPos, svg: ReturnType<typeof buildBurstSvg>, metrics: EditorMetrics): void };
  playZapReached(playbackRate: number): void;
  rng?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
}

const KEEP_ACCUMULATOR: Set<ActionId | 'none'> = new Set(['selecting', 'deselecting', 'deleting', 'none']);

export class DeleteAnimator {
  private settings: FancySettings | undefined;
  private zapAccumulator = 0;
  private timers = new Set<unknown>();
  private rng: () => number;
  private setT: (cb: () => void, ms: number) => unknown;
  private clearT: (h: unknown) => void;

  constructor(private deps: DeleteAnimatorDeps) {
    this.rng = deps.rng ?? Math.random;
    this.setT = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearT = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  }

  updateSettings(s: FancySettings): void { this.settings = s; }

  resetZapAccumulator(): void { this.zapAccumulator = 0; }

  noteAction(action: ActionId | 'none'): void {
    if (!KEEP_ACCUMULATOR.has(action)) this.zapAccumulator = 0;
  }

  dispose(): void {
    for (const t of this.timers) this.clearT(t);
    this.timers.clear();
  }

  // Ported calculate_char_positions: whitespace advances, visible chars spawn,
  // reservoir replacement beyond max. anchorCharacter shifts later lines to col 0.
  buildSprites(removedText: string, anchorCharacter: number, metrics: EditorMetrics, max: number):
    Array<{ char: string; x: number; y: number }> {
    if (max <= 0) return [];
    const out: Array<{ char: string; x: number; y: number }> = [];
    const lines = removedText.split('\n');
    let valid = 0;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li].replace(/\r$/, '');
      const y = li * metrics.lineHeight;
      let x = li === 0 ? 0 : -anchorCharacter * metrics.charWidth;
      for (const char of line) {
        if (char === '\t') { x += metrics.tabSize * metrics.charWidth; continue; }
        if (char === ' ') { x += metrics.charWidth; continue; }
        valid++;
        if (valid <= max) {
          out.push({ char, x, y });
        } else {
          const r = Math.floor(this.rng() * valid);
          if (r < max) out[r] = { char, x, y };
        }
        x += metrics.charWidth;
      }
    }
    return out;
  }

  private style(metrics: EditorMetrics, color: string): SvgStyle {
    return {
      fontFamily: metrics.fontFamily, fontSize: metrics.fontSize,
      lineHeight: metrics.lineHeight, color, fontScale: metrics.fontScale,
    };
  }

  private spawnFlying(editorId: string, removedText: string, anchor: AnchorPos, metrics: EditorMetrics, color: string): void {
    const s = this.settings!;
    const grid = this.buildSprites(removedText, anchor.character, metrics, s.animation.maxDeletedCharacters);
    if (grid.length === 0) return;
    const isZap = s.animation.flyingStyle === 'zapToCaret';
    const sprites: CharSprite[] = grid.map((g) => {
      let path: BakedPath;
      if (isZap) {
        // Target = caret cell center; caret sits at the anchor after the deletion.
        path = simulateZap(metrics.charWidth / 2 - g.x, metrics.lineHeight / 2 - g.y, s.animation.zap, this.rng);
      } else {
        path = simulateGravity(s.animation.gravity, this.rng);
      }
      return { char: g.char, x: g.x, y: g.y, path };
    });
    if (isZap) {
      for (const sp of sprites) {
        if (sp.path.arrivalTimeSec === undefined) continue;
        const n = this.zapAccumulator++;
        const rate = (0.875 + 0.15 * this.rng()) * Math.min(2, Math.max(1, 1 + n / 200));
        const timer = this.setT(() => {
          this.timers.delete(timer);
          this.deps.playZapReached(rate);
        }, Math.round(sp.path.arrivalTimeSec * 1000));
        this.timers.add(timer);
      }
    }
    this.deps.renderer.showBurst(editorId, anchor, buildBurstSvg(sprites, this.style(metrics, color)), metrics);
  }

  onDeletion(editorId: string, deletions: DeletionInfo[], metrics: EditorMetrics, color: string): void {
    const s = this.settings;
    if (!s || !s.enabled || !s.animation.enabled) return;
    for (const d of deletions) {
      if (d.removedText.length === 0) continue;
      const anchor: AnchorPos = { line: d.startLine, character: d.startCharacter };
      if (s.animation.standardDelete && !d.removedText.includes('\n')) {
        this.deps.renderer.showBurst(editorId, anchor,
          buildStandardDropSvg(d.removedText, this.style(metrics, color)), metrics);
      }
      if (s.animation.flyingDelete) {
        this.spawnFlying(editorId, d.removedText, anchor, metrics, color);
      }
    }
  }

  onIndent(editorId: string, lines: string[], anchorLine: number, metrics: EditorMetrics, color: string): void {
    const s = this.settings;
    if (!s || !s.enabled || !s.animation.enabled) return;
    if (!s.animation.flyingDelete || !s.animation.showDeletedOnTabbing) return;
    this.spawnFlying(editorId, lines.join('\n'), { line: anchorLine, character: 0 }, metrics, color);
  }
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: delete animator with sprite layout, physics bursts, zap arrivals"
```

---

### Task 14: `typingAnimator.ts` — balloons

**Files:**
- Create: `src/anim/typingAnimator.ts`, `test/unit/typingAnimator.test.ts`

**Interfaces:**
- Consumes: `FancySettings` (Task 4); `EditorMetrics` (Task 10); `buildBalloonSvg` (Task 11); `DecorationHandle`, `AnchorPos` (Task 12).
- Produces:
  ```ts
  interface TypingAnimatorDeps {
    showPersistent(editorId: string, anchor: AnchorPos, phase: 'float' | 'drop', metrics: EditorMetrics, color: string): DecorationHandle
    setTimeoutFn?: (cb: () => void, ms: number) => unknown
    clearTimeoutFn?: (h: unknown) => void
  }
  const MAX_BALLOONS = 24;
  class TypingAnimator {
    constructor(deps: TypingAnimatorDeps)
    updateSettings(s: FancySettings): void
    onTyped(editorId: string, char: string, line: number, character: number, metrics: EditorMetrics, color: string): void
    completeWord(): void
    dispose(): void
    get liveCount(): number
  }
  ```
  `onTyped` ignores whitespace (`char` of space/tab/newline/CR — ported `is_word_boundary_char`) and does nothing when `!settings.animation.enabled || !settings.animation.typingBalloon`. The balloon anchors at `{ line, character }` (the typed char's cell — caller passes caret column − 1). `completeWord()` swaps every live balloon to the drop phase and schedules its dispose at 450 + 200 ms. Oldest balloon is dropped+disposed immediately when exceeding `MAX_BALLOONS`. The deps-level `showPersistent` wraps renderer+svgFactory so this module needs no SVG knowledge (the Task 15 glue builds the SVG via `buildBalloonSvg(char, style, phase)` — pass the char through: extend the signature to `showPersistent(editorId, anchor, phase, char, metrics, color)`).

  **Exact deps signature (use this, it includes `char`):**
  ```ts
  showPersistent(editorId: string, anchor: AnchorPos, phase: 'float' | 'drop', char: string, metrics: EditorMetrics, color: string): DecorationHandle
  ```

- [ ] **Step 1: Write failing tests** — `test/unit/typingAnimator.test.ts`:

```ts
import * as assert from 'assert';
import { TypingAnimator, MAX_BALLOONS } from '../../src/anim/typingAnimator';
import { readSettingsFrom, FancySettings } from '../../src/settings';
import { EditorMetrics } from '../../src/anim/metrics';
import { DecorationHandle } from '../../src/anim/decorationRenderer';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'C', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };
const settings = (over: Record<string, unknown> = {}): FancySettings =>
  readSettingsFrom(<T,>(k: string, d: T): T =>
    (Object.prototype.hasOwnProperty.call(over, k) ? (over[k] as T) : d));

function makeAnimator(over: Record<string, unknown> = {}) {
  const shown: Array<{ phase: string; char: string; anchor: { line: number; character: number }; swaps: string[]; disposed: boolean }> = [];
  const timers: Array<{ cb: () => void; ms: number }> = [];
  const a = new TypingAnimator({
    showPersistent: (_e, anchor, phase, char) => {
      const rec = { phase, char, anchor, swaps: [] as string[], disposed: false };
      shown.push(rec);
      const h: DecorationHandle = {
        get disposed() { return rec.disposed; },
        swap: () => rec.swaps.push('drop'),
        dispose: () => { rec.disposed = true; },
      };
      return h;
    },
    setTimeoutFn: (cb, ms) => { timers.push({ cb, ms }); return timers.length - 1; },
    clearTimeoutFn: () => {},
  });
  a.updateSettings(settings(over));
  return { a, shown, timers };
}

describe('TypingAnimator', () => {
  it('spawns a float balloon for visible chars at the typed cell', () => {
    const { a, shown } = makeAnimator();
    a.onTyped('e1', 'x', 3, 7, metrics, '#fff');
    assert.strictEqual(shown.length, 1);
    assert.strictEqual(shown[0].phase, 'float');
    assert.deepStrictEqual(shown[0].anchor, { line: 3, character: 7 });
    assert.strictEqual(a.liveCount, 1);
  });
  it('ignores whitespace and disabled settings', () => {
    const { a, shown } = makeAnimator();
    for (const c of [' ', '\t', '\n', '\r']) a.onTyped('e1', c, 0, 0, metrics, '#fff');
    assert.strictEqual(shown.length, 0);
    const off = makeAnimator({ 'animation.typingBalloon': false });
    off.a.onTyped('e1', 'x', 0, 0, metrics, '#fff');
    assert.strictEqual(off.shown.length, 0);
  });
  it('completeWord swaps all live balloons to drop and schedules disposal at 650ms', () => {
    const { a, shown, timers } = makeAnimator();
    a.onTyped('e1', 'a', 0, 0, metrics, '#fff');
    a.onTyped('e1', 'b', 0, 1, metrics, '#fff');
    a.completeWord();
    assert.deepStrictEqual(shown.map((s) => s.swaps.length), [1, 1]);
    assert.deepStrictEqual(timers.map((t) => t.ms), [650, 650]);
    timers.forEach((t) => t.cb());
    assert.strictEqual(a.liveCount, 0);
    assert.ok(shown.every((s) => s.disposed));
  });
  it('completeWord with no balloons is a no-op; balloons spawned after complete are fresh', () => {
    const { a, shown } = makeAnimator();
    a.completeWord();
    a.onTyped('e1', 'z', 0, 0, metrics, '#fff');
    assert.strictEqual(shown[0].swaps.length, 0);
  });
  it('evicts oldest above MAX_BALLOONS', () => {
    const { a, shown } = makeAnimator();
    for (let i = 0; i < MAX_BALLOONS + 3; i++) a.onTyped('e1', 'x', 0, i, metrics, '#fff');
    assert.strictEqual(a.liveCount, MAX_BALLOONS);
    assert.strictEqual(shown.filter((s) => s.disposed).length, 3);
  });
  it('dispose clears everything', () => {
    const { a, shown } = makeAnimator();
    a.onTyped('e1', 'x', 0, 0, metrics, '#fff');
    a.dispose();
    assert.strictEqual(a.liveCount, 0);
    assert.ok(shown[0].disposed);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/anim/typingAnimator.ts`:

```ts
import { FancySettings } from '../settings';
import { EditorMetrics } from './metrics';
import { DecorationHandle, AnchorPos } from './decorationRenderer';

export interface TypingAnimatorDeps {
  showPersistent(editorId: string, anchor: AnchorPos, phase: 'float' | 'drop', char: string,
    metrics: EditorMetrics, color: string): DecorationHandle;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
}

export const MAX_BALLOONS = 24;
const DROP_LIFETIME_MS = 450 + 200;
const WORD_BOUNDARY = new Set([' ', '\t', '\n', '\r']);

interface Balloon {
  editorId: string; anchor: AnchorPos; char: string;
  metrics: EditorMetrics; color: string;
  handle: DecorationHandle; timer?: unknown;
}

export class TypingAnimator {
  private settings: FancySettings | undefined;
  private balloons: Balloon[] = [];
  private setT: (cb: () => void, ms: number) => unknown;
  private clearT: (h: unknown) => void;

  constructor(private deps: TypingAnimatorDeps) {
    this.setT = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearT = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as NodeJS.Timeout));
  }

  updateSettings(s: FancySettings): void { this.settings = s; }

  get liveCount(): number { return this.balloons.length; }

  onTyped(editorId: string, char: string, line: number, character: number,
    metrics: EditorMetrics, color: string): void {
    const s = this.settings;
    if (!s || !s.enabled || !s.animation.enabled || !s.animation.typingBalloon) return;
    if (char.length === 0 || WORD_BOUNDARY.has(char)) return;
    const anchor: AnchorPos = { line, character };
    const balloon: Balloon = {
      editorId, anchor, char, metrics, color,
      handle: this.deps.showPersistent(editorId, anchor, 'float', char, metrics, color),
    };
    this.balloons.push(balloon);
    while (this.balloons.length > MAX_BALLOONS) this.evict(this.balloons[0]);
  }

  private evict(b: Balloon): void {
    const i = this.balloons.indexOf(b);
    if (i >= 0) this.balloons.splice(i, 1);
    b.handle.dispose();
  }

  completeWord(): void {
    const toDrop = this.balloons;
    this.balloons = [];
    for (const b of toDrop) this.startDrop(b);
  }

  private startDrop(b: Balloon): void {
    // Swap the float decoration for the drop-phase one, then dispose after its run.
    b.handle.dispose();
    const dropHandle = this.deps.showPersistent(b.editorId, b.anchor, 'drop', b.char, b.metrics, b.color);
    b.timer = this.setT(() => dropHandle.dispose(), DROP_LIFETIME_MS);
  }

  dispose(): void {
    for (const b of this.balloons) {
      b.handle.dispose();
      if (b.timer !== undefined) this.clearT(b.timer);
    }
    this.balloons = [];
  }
}
```

Note on the balloon `swap` design: `startDrop` deliberately disposes the float handle and creates a fresh drop-phase decoration (rather than `handle.swap`) so the drop starts from a clean animation timeline; `DecorationHandle.swap` remains used only by callers that keep the same handle identity. Eviction disposes immediately without a drop animation — matching the tests.

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: typing balloon animator with word-complete drops"
```

---

### Task 15: `interfaceEvents.ts` — adapted UI sounds

**Files:**
- Create: `src/events/interfaceEvents.ts`, `test/unit/interfaceEvents.test.ts`

**Interfaces:**
- Consumes: `AudioEngine`-shaped player (only `play`), `Logger` (Task 1).
- Produces:
  ```ts
  type Handler<T> = (e: T) => void
  interface InterfaceEventSources {
    onDidChangeActiveTextEditor(h: Handler<{ id: string } | undefined>): void
    onDidOpenTerminal(h: Handler<void>): void
    onDidCloseTerminal(h: Handler<void>): void
    onDidStartDebugSession(h: Handler<void>): void
    onDidTerminateDebugSession(h: Handler<void>): void
    onDidEndTaskProcess(h: Handler<{ exitCode: number | undefined }>): void
    onDidChangeBreakpoints(h: Handler<{ addedCount: number; removedCount: number }>): void
    onDidChangeVisibleRanges(h: Handler<{ editorId: string; topLine: number }>): void
  }
  interface InterfacePlayer { play(action: ActionId, opts?: { playbackRate?: number }): void }
  class InterfaceEventListener {
    constructor(sources: InterfaceEventSources, player: InterfacePlayer, log: Logger, nowMs?: () => number, rng?: () => number)
  }
  const SCROLL_THROTTLE_MS = 60;
  ```
  Behavior (spec §5): tab switch → `uiTabSwitch` pitch rand(1.0–1.1) (skips the first event and `undefined` editors); terminal open/close → `uiToggleOn`/`uiToggleOff`; debug start/stop → `uiDebugStart`/`uiDebugStop`; task exitCode 0 → `uiTaskSuccess` else `uiTaskFail` (undefined exitCode → `uiTaskFail`); breakpoints added → `uiToggleOn`, removed → `uiToggleOff` (added wins if both); scroll → `uiScrollTick` pitch up rand(1.0–1.1)/down rand(0.8–0.9), per-editor direction tracking, ≥60 ms between ticks, no tick when topLine unchanged. Every handler body try/catch → `log.error`.

- [ ] **Step 1: Write failing tests** — `test/unit/interfaceEvents.test.ts`:

```ts
import * as assert from 'assert';
import { InterfaceEventListener, InterfaceEventSources, SCROLL_THROTTLE_MS } from '../../src/events/interfaceEvents';
import { ActionId } from '../../src/actions';
import { nullLogger } from '../../src/log';

type H<T> = (e: T) => void;

function makeSources() {
  const handlers: Record<string, unknown> = {};
  const sources: InterfaceEventSources = {
    onDidChangeActiveTextEditor: (h) => { handlers.tab = h; },
    onDidOpenTerminal: (h) => { handlers.termOpen = h; },
    onDidCloseTerminal: (h) => { handlers.termClose = h; },
    onDidStartDebugSession: (h) => { handlers.dbgStart = h; },
    onDidTerminateDebugSession: (h) => { handlers.dbgStop = h; },
    onDidEndTaskProcess: (h) => { handlers.task = h; },
    onDidChangeBreakpoints: (h) => { handlers.bp = h; },
    onDidChangeVisibleRanges: (h) => { handlers.scroll = h; },
  };
  return { handlers, sources };
}

function setup() {
  const { handlers, sources } = makeSources();
  const played: Array<{ action: ActionId; rate?: number }> = [];
  let now = 10_000;
  const listener = new InterfaceEventListener(
    sources,
    { play: (action, opts) => played.push({ action, rate: opts?.playbackRate }) },
    nullLogger,
    () => now,
    () => 0.5,
  );
  return { handlers, played, advance: (ms: number) => { now += ms; }, listener };
}

describe('InterfaceEventListener', () => {
  it('tab switch plays uiTabSwitch with pitch in [1.0,1.1], skipping first/undefined', () => {
    const { handlers, played } = setup();
    (handlers.tab as H<{ id: string } | undefined>)({ id: 'a' });   // first: silent baseline
    (handlers.tab as H<{ id: string } | undefined>)(undefined);      // silent
    (handlers.tab as H<{ id: string } | undefined>)({ id: 'b' });
    assert.deepStrictEqual(played.map((p) => p.action), ['uiTabSwitch']);
    assert.ok(Math.abs((played[0].rate ?? 0) - 1.05) < 1e-9); // rng 0.5
  });
  it('terminal, debug, task, breakpoint mappings', () => {
    const { handlers, played } = setup();
    (handlers.termOpen as H<void>)(undefined as void);
    (handlers.termClose as H<void>)(undefined as void);
    (handlers.dbgStart as H<void>)(undefined as void);
    (handlers.dbgStop as H<void>)(undefined as void);
    (handlers.task as H<{ exitCode: number | undefined }>)({ exitCode: 0 });
    (handlers.task as H<{ exitCode: number | undefined }>)({ exitCode: 1 });
    (handlers.task as H<{ exitCode: number | undefined }>)({ exitCode: undefined });
    (handlers.bp as H<{ addedCount: number; removedCount: number }>)({ addedCount: 1, removedCount: 0 });
    (handlers.bp as H<{ addedCount: number; removedCount: number }>)({ addedCount: 0, removedCount: 2 });
    assert.deepStrictEqual(played.map((p) => p.action), [
      'uiToggleOn', 'uiToggleOff', 'uiDebugStart', 'uiDebugStop',
      'uiTaskSuccess', 'uiTaskFail', 'uiTaskFail', 'uiToggleOn', 'uiToggleOff',
    ]);
  });
  it('scroll ticks respect direction pitch and 60ms throttle per listener', () => {
    const { handlers, played, advance } = setup();
    const scroll = handlers.scroll as H<{ editorId: string; topLine: number }>;
    scroll({ editorId: 'e', topLine: 10 });        // baseline, no sound
    advance(100);
    scroll({ editorId: 'e', topLine: 12 });        // down
    assert.deepStrictEqual(played.map((p) => p.action), ['uiScrollTick']);
    assert.ok(Math.abs((played[0].rate ?? 0) - 0.85) < 1e-9);  // down: rand(0.8,0.9) rng .5
    scroll({ editorId: 'e', topLine: 14 });        // throttled (0ms later)
    assert.strictEqual(played.length, 1);
    advance(SCROLL_THROTTLE_MS);
    scroll({ editorId: 'e', topLine: 9 });         // up after throttle
    assert.strictEqual(played.length, 2);
    assert.ok(Math.abs((played[1].rate ?? 0) - 1.05) < 1e-9);  // up: rand(1.0,1.1)
    advance(100);
    scroll({ editorId: 'e', topLine: 9 });         // no movement => silent
    assert.strictEqual(played.length, 2);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/events/interfaceEvents.ts`:

```ts
import { ActionId } from '../actions';
import { Logger } from '../log';

type Handler<T> = (e: T) => void;

export interface InterfaceEventSources {
  onDidChangeActiveTextEditor(h: Handler<{ id: string } | undefined>): void;
  onDidOpenTerminal(h: Handler<void>): void;
  onDidCloseTerminal(h: Handler<void>): void;
  onDidStartDebugSession(h: Handler<void>): void;
  onDidTerminateDebugSession(h: Handler<void>): void;
  onDidEndTaskProcess(h: Handler<{ exitCode: number | undefined }>): void;
  onDidChangeBreakpoints(h: Handler<{ addedCount: number; removedCount: number }>): void;
  onDidChangeVisibleRanges(h: Handler<{ editorId: string; topLine: number }>): void;
}

export interface InterfacePlayer {
  play(action: ActionId, opts?: { playbackRate?: number }): void;
}

export const SCROLL_THROTTLE_MS = 60;

export class InterfaceEventListener {
  private lastActiveEditorId: string | undefined;
  private sawFirstActiveEditor = false;
  private scrollTops = new Map<string, number>();
  private lastScrollTickMs = 0;
  private now: () => number;
  private rng: () => number;

  constructor(
    sources: InterfaceEventSources,
    private player: InterfacePlayer,
    private log: Logger,
    nowMs?: () => number,
    rng?: () => number,
  ) {
    this.now = nowMs ?? (() => Date.now());
    this.rng = rng ?? Math.random;
    const safe = <T>(fn: (e: T) => void): Handler<T> => (e) => {
      try { fn(e); } catch (err) { this.log.error(`interface event: ${String(err)}`); }
    };

    sources.onDidChangeActiveTextEditor(safe((e) => {
      if (!this.sawFirstActiveEditor) {
        this.sawFirstActiveEditor = true;
        this.lastActiveEditorId = e?.id;
        return;
      }
      if (e === undefined || e.id === this.lastActiveEditorId) { this.lastActiveEditorId = e?.id; return; }
      this.lastActiveEditorId = e.id;
      this.player.play('uiTabSwitch', { playbackRate: this.rand(1.0, 1.1) });
    }));
    sources.onDidOpenTerminal(safe(() => this.player.play('uiToggleOn')));
    sources.onDidCloseTerminal(safe(() => this.player.play('uiToggleOff')));
    sources.onDidStartDebugSession(safe(() => this.player.play('uiDebugStart')));
    sources.onDidTerminateDebugSession(safe(() => this.player.play('uiDebugStop')));
    sources.onDidEndTaskProcess(safe((e) =>
      this.player.play(e.exitCode === 0 ? 'uiTaskSuccess' : 'uiTaskFail')));
    sources.onDidChangeBreakpoints(safe((e) => {
      if (e.addedCount > 0) this.player.play('uiToggleOn');
      else if (e.removedCount > 0) this.player.play('uiToggleOff');
    }));
    sources.onDidChangeVisibleRanges(safe((e) => this.onScroll(e.editorId, e.topLine)));
  }

  private rand(a: number, b: number): number { return a + (b - a) * this.rng(); }

  private onScroll(editorId: string, topLine: number): void {
    const prev = this.scrollTops.get(editorId);
    this.scrollTops.set(editorId, topLine);
    if (prev === undefined || prev === topLine) return;
    const now = this.now();
    if (now - this.lastScrollTickMs < SCROLL_THROTTLE_MS) return;
    this.lastScrollTickMs = now;
    const up = topLine < prev;
    this.player.play('uiScrollTick', { playbackRate: up ? this.rand(1.0, 1.1) : this.rand(0.8, 0.9) });
  }
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: adapted interface sounds (tabs/terminal/debug/tasks/breakpoints/scroll)"
```

---

### Task 16: `editorEventController.ts` — the conductor

**Files:**
- Create: `src/events/editorEventController.ts`, `test/unit/editorEventController.test.ts`

**Interfaces:**
- Consumes: `classifyDocumentChange`, `DocChangeEvent`, `SimpleChange` (Task 8); `classifySelectionChange`, `INITIAL_SEL_STATE`, `SelPrevState` (Task 9); `DeleteAnimator` (Task 13, only `onDeletion`/`onIndent`/`noteAction`); `TypingAnimator` (Task 14, only `onTyped`/`completeWord`); `EditorMetrics` (Task 10); `ActionId` (Task 3).
- Produces:
  ```ts
  interface ControllerPlayer { play(action: ActionId, opts?: { playbackRate?: number }): void }
  interface ControllerSources {
    onDocChange(h: (e: { uri: string; event: DocChangeEvent; prevTextProvider: () => string; isActiveEditor: boolean; editorId: string; tabSize: number }) => void): void
    onSelectionChange(h: (e: { uri: string; kind: 1|2|3|undefined; length: number; isEmpty: boolean; activeLine: number; activeCharacter: number; text: string; docLength: number; editorId: string }) => void): void
    onWillSave(h: (e: { reason: 1|2|3; isActiveDocument: boolean }) => void): void   // 1=Manual
    onDocClosed(h: (uri: string) => void): void
  }
  interface ControllerDeps {
    player: ControllerPlayer
    deleteAnimator: Pick<DeleteAnimator, 'onDeletion' | 'onIndent' | 'noteAction'>
    typingAnimator: Pick<TypingAnimator, 'onTyped' | 'completeWord'>
    getMetrics(): EditorMetrics
    getCharColor(): string
    log: Logger
    nowMs?: () => number
    rng?: () => number
  }
  class EditorEventController {
    constructor(sources: ControllerSources, deps: ControllerDeps)
    handleCopyCommand(): void       // plays 'copy'; extension.ts forwards to the builtin copy after calling this
  }
  ```
  Responsibilities:
  - Per-URI state: previous full text (from `prevTextProvider` **before** applying the change — the glue passes a snapshot map, see Task 17 wiring note), selection state (`SelPrevState`).
  - Doc change flow: ignore non-active editors → classify → play sound (`undo`/`redo`/`typing`/`paste`/`deleting` per table; pitch: paste 1.5, redo 1.1) → animations (`typing` → `onTyped` at column max(0, startCharacter + typedChar-cell) using the change's start position; `deleting` → `onDeletion`; `indent` → `onIndent`, **no sound** for indent itself — the typing sound for the tab char never happens since indent classification wins, matching Godot where tab still typed a char; to preserve the typing tick on plain tab, single-change single-line indents ALSO play `typing`) → word-complete triggers (`typedChar` whitespace, or kind ∈ deleting/paste/undo/redo) → `deleteAnimator.noteAction(kind as ActionId | 'none')` for the zap accumulator.
  - Selection flow: skip `kind === undefined`; classify; play with pitch; `deselecting`/`caretMoving` also trigger `completeWord`; note action.
  - Save flow: reason 1 (Manual) and active document → play `save`; completeWord NOT triggered (Godot doesn't).
  - Word-complete on typing: whitespace `typedChar` (space/tab/`\n`).
  - Every handler try/catch-logs.
  Balloon anchor rule: for a typing change at `{startLine, startCharacter}`, the typed char cell is `{ line: startLine, character: startCharacter }` (VS Code reports the insert position = where the char landed). Multi-cursor typing: `onTyped` per change (the animator caps at 24).

- [ ] **Step 1: Write failing tests** — `test/unit/editorEventController.test.ts`:

```ts
import * as assert from 'assert';
import { EditorEventController, ControllerSources } from '../../src/events/editorEventController';
import { DocChangeEvent } from '../../src/events/docClassifier';
import { ActionId } from '../../src/actions';
import { EditorMetrics } from '../../src/anim/metrics';
import { nullLogger } from '../../src/log';

const metrics: EditorMetrics = { fontSize: 14, fontFamily: 'C', lineHeight: 21, charWidth: 8.4, tabSize: 4, fontScale: 1 };

function setup() {
  const handlers: Record<string, Function> = {};
  const sources: ControllerSources = {
    onDocChange: (h) => { handlers.doc = h; },
    onSelectionChange: (h) => { handlers.sel = h; },
    onWillSave: (h) => { handlers.save = h; },
    onDocClosed: (h) => { handlers.closed = h; },
  };
  const played: Array<{ action: ActionId; rate?: number }> = [];
  const deletions: string[] = [];
  const indents: string[][] = [];
  const noted: string[] = [];
  const typed: Array<{ char: string; line: number; character: number }> = [];
  let completions = 0;
  let now = 100_000;
  const controller = new EditorEventController(sources, {
    player: { play: (a, o) => played.push({ action: a, rate: o?.playbackRate }) },
    deleteAnimator: {
      onDeletion: (_e, ds) => deletions.push(ds.map((d) => d.removedText).join('|')),
      onIndent: (_e, lines) => indents.push(lines),
      noteAction: (a) => noted.push(a),
    },
    typingAnimator: {
      onTyped: (_e, char, line, character) => typed.push({ char, line, character }),
      completeWord: () => completions++,
    },
    getMetrics: () => metrics,
    getCharColor: () => '#fff',
    log: nullLogger,
    nowMs: () => now,
    rng: () => 0.5,
  });
  const doc = (event: DocChangeEvent, prevText: string, over: Record<string, unknown> = {}) =>
    (handlers.doc as Function)({
      uri: 'file:///a.ts', event, prevTextProvider: () => prevText,
      isActiveEditor: true, editorId: 'e1', tabSize: 4, ...over,
    });
  const sel = (over: Record<string, unknown>) =>
    (handlers.sel as Function)({
      uri: 'file:///a.ts', kind: 1, length: 0, isEmpty: true, activeLine: 0,
      activeCharacter: 0, text: '', docLength: 100, editorId: 'e1', ...over,
    });
  return { handlers, played, deletions, indents, noted, typed, completions: () => completions, controller, doc, sel, advance: (ms: number) => { now += ms; } };
}

const ch = (o: Partial<{ rangeOffset: number; rangeLength: number; text: string; startLine: number; startCharacter: number }>) =>
  ({ rangeOffset: 0, rangeLength: 0, text: '', startLine: 0, startCharacter: 0, ...o });

describe('EditorEventController', () => {
  it('typing plays typing sound and spawns balloon at the change position', () => {
    const { doc, played, typed } = setup();
    doc({ changes: [ch({ text: 'a', startLine: 2, startCharacter: 5 })] }, 'prev');
    assert.deepStrictEqual(played.map((p) => p.action), ['typing']);
    assert.deepStrictEqual(typed, [{ char: 'a', line: 2, character: 5 }]);
  });
  it('whitespace typing completes the word instead of ballooning', () => {
    const { doc, completions, typed } = setup();
    doc({ changes: [ch({ text: ' ' })] }, 'prev');
    assert.strictEqual(completions(), 1);
    assert.strictEqual(typed.length, 0);
  });
  it('paste plays at rate 1.5 and completes word', () => {
    const { doc, played, completions } = setup();
    doc({ changes: [ch({ text: 'hello world' })] }, '');
    assert.deepStrictEqual(played, [{ action: 'paste', rate: 1.5 }]);
    assert.strictEqual(completions(), 1);
  });
  it('undo/redo play (redo at 1.1) and complete word', () => {
    const { doc, played, completions } = setup();
    doc({ reason: 1, changes: [ch({})] }, '');
    doc({ reason: 2, changes: [ch({})] }, '');
    assert.deepStrictEqual(played, [{ action: 'undo', rate: undefined }, { action: 'redo', rate: 1.1 }]);
    assert.strictEqual(completions(), 2);
  });
  it('deleting plays sound, animates removed text, completes word', () => {
    const { doc, played, deletions, completions } = setup();
    doc({ changes: [ch({ rangeOffset: 2, rangeLength: 3 })] }, 'abcdef');
    assert.deepStrictEqual(played.map((p) => p.action), ['deleting']);
    assert.deepStrictEqual(deletions, ['cde']);
    assert.strictEqual(completions(), 1);
  });
  it('indent animates lines and still ticks typing for the tab', () => {
    const { doc, played, indents } = setup();
    doc({ changes: [
      ch({ text: '\t', startLine: 0, startCharacter: 0 }),
      ch({ text: '\t', startLine: 1, startCharacter: 0, rangeOffset: 4 }),
    ] }, 'one\ntwo');
    assert.deepStrictEqual(indents, [['one', 'two']]);
    assert.deepStrictEqual(played.map((p) => p.action), ['typing']);
  });
  it('inactive editors are ignored', () => {
    const { doc, played } = setup();
    doc({ changes: [ch({ text: 'a' })] }, '', { isActiveEditor: false });
    assert.strictEqual(played.length, 0);
  });
  it('noteAction is called with the classified kind for accumulator reset', () => {
    const { doc, noted } = setup();
    doc({ changes: [ch({ text: 'a' })] }, '');
    doc({ changes: [ch({ rangeLength: 1 })] }, 'a');
    assert.deepStrictEqual(noted, ['typing', 'deleting']);
  });
  it('selection: kind undefined is skipped entirely', () => {
    const { sel, played } = setup();
    sel({ kind: undefined, activeLine: 5 });
    assert.strictEqual(played.length, 0);
  });
  it('caret move plays caretMoving and completes word; deselect likewise', () => {
    const { sel, played, completions } = setup();
    sel({ activeLine: 1 });                       // caret move
    sel({ length: 4, isEmpty: false, text: 'abcd' }); // grows selection (jump>1 kb => selectingAll)
    sel({ length: 0, isEmpty: true });            // deselect
    assert.deepStrictEqual(played.map((p) => p.action), ['caretMoving', 'selectingAll', 'deselecting']);
    assert.strictEqual(completions(), 2);         // caretMoving + deselecting
  });
  it('save plays only for manual reason on the active document', () => {
    const { handlers, played } = setup();
    (handlers.save as Function)({ reason: 2, isActiveDocument: true });
    (handlers.save as Function)({ reason: 1, isActiveDocument: false });
    (handlers.save as Function)({ reason: 1, isActiveDocument: true });
    assert.deepStrictEqual(played.map((p) => p.action), ['save']);
  });
  it('handleCopyCommand plays copy', () => {
    const { controller, played } = setup();
    controller.handleCopyCommand();
    assert.deepStrictEqual(played.map((p) => p.action), ['copy']);
  });
  it('selection state is kept per uri and cleared on close', () => {
    const { sel, handlers, played } = setup();
    sel({ length: 5, isEmpty: false, text: 'x'.repeat(5), uri: 'file:///b.ts' });
    (handlers.closed as Function)('file:///b.ts');
    sel({ length: 0, isEmpty: true, uri: 'file:///b.ts' });  // fresh state: no deselect (prev length 0)
    assert.deepStrictEqual(played.map((p) => p.action), ['selectingAll']); // 5-char jump from fresh state
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/events/editorEventController.ts`:

```ts
import { classifyDocumentChange, DocChangeEvent, DeletionInfo } from './docClassifier';
import { classifySelectionChange, INITIAL_SEL_STATE, SelPrevState } from './selectionClassifier';
import { ActionId } from '../actions';
import { EditorMetrics } from '../anim/metrics';
import { Logger } from '../log';

export interface ControllerPlayer { play(action: ActionId, opts?: { playbackRate?: number }): void }

export interface ControllerSources {
  onDocChange(h: (e: {
    uri: string; event: DocChangeEvent; prevTextProvider: () => string;
    isActiveEditor: boolean; editorId: string; tabSize: number;
  }) => void): void;
  onSelectionChange(h: (e: {
    uri: string; kind: 1 | 2 | 3 | undefined; length: number; isEmpty: boolean;
    activeLine: number; activeCharacter: number; text: string; docLength: number; editorId: string;
  }) => void): void;
  onWillSave(h: (e: { reason: 1 | 2 | 3; isActiveDocument: boolean }) => void): void;
  onDocClosed(h: (uri: string) => void): void;
}

export interface ControllerDeps {
  player: ControllerPlayer;
  deleteAnimator: {
    onDeletion(editorId: string, deletions: DeletionInfo[], metrics: EditorMetrics, color: string): void;
    onIndent(editorId: string, lines: string[], anchorLine: number, metrics: EditorMetrics, color: string): void;
    noteAction(action: ActionId | 'none'): void;
  };
  typingAnimator: {
    onTyped(editorId: string, char: string, line: number, character: number, metrics: EditorMetrics, color: string): void;
    completeWord(): void;
  };
  getMetrics(): EditorMetrics;
  getCharColor(): string;
  log: Logger;
  nowMs?: () => number;
  rng?: () => number;
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r']);

export class EditorEventController {
  private selStates = new Map<string, SelPrevState>();
  private now: () => number;
  private rng: () => number;

  constructor(sources: ControllerSources, private deps: ControllerDeps) {
    this.now = deps.nowMs ?? (() => Date.now());
    this.rng = deps.rng ?? Math.random;
    const safe = <T>(fn: (e: T) => void) => (e: T) => {
      try { fn(e); } catch (err) { deps.log.error(`editor event: ${String(err)}`); }
    };
    sources.onDocChange(safe((e) => this.onDocChange(e)));
    sources.onSelectionChange(safe((e) => this.onSelectionChange(e)));
    sources.onWillSave(safe((e) => {
      if (e.reason === 1 && e.isActiveDocument) this.deps.player.play('save');
    }));
    sources.onDocClosed(safe((uri) => this.selStates.delete(uri)));
  }

  handleCopyCommand(): void {
    this.deps.player.play('copy');
  }

  private onDocChange(e: {
    uri: string; event: DocChangeEvent; prevTextProvider: () => string;
    isActiveEditor: boolean; editorId: string; tabSize: number;
  }): void {
    if (!e.isActiveEditor) return;
    const c = classifyDocumentChange(e.event, e.prevTextProvider(), e.tabSize);
    const metrics = this.deps.getMetrics();
    const color = this.deps.getCharColor();

    switch (c.kind) {
      case 'silence':
        return;
      case 'undo':
        this.deps.player.play('undo');
        this.deps.typingAnimator.completeWord();
        break;
      case 'redo':
        this.deps.player.play('redo', { playbackRate: 1.1 });
        this.deps.typingAnimator.completeWord();
        break;
      case 'paste':
        this.deps.player.play('paste', { playbackRate: 1.5 });
        this.deps.typingAnimator.completeWord();
        break;
      case 'typing':
        this.deps.player.play('typing');
        if (WHITESPACE.has(c.typedChar)) {
          this.deps.typingAnimator.completeWord();
        } else {
          for (const change of c.changes) {
            this.deps.typingAnimator.onTyped(e.editorId, c.typedChar, change.startLine, change.startCharacter, metrics, color);
          }
        }
        break;
      case 'deleting':
        this.deps.player.play('deleting');
        this.deps.deleteAnimator.onDeletion(e.editorId, c.deletions, metrics, color);
        this.deps.typingAnimator.completeWord();
        break;
      case 'indent':
        // The tab keystroke still ticks like typing (Godot parity), plus the burst.
        this.deps.player.play('typing');
        this.deps.deleteAnimator.onIndent(e.editorId, c.lines, c.anchorLine, metrics, color);
        break;
    }
    const noteKind: ActionId | 'none' =
      c.kind === 'indent' ? 'typing' : (c.kind as ActionId);
    this.deps.deleteAnimator.noteAction(noteKind);
  }

  private onSelectionChange(e: {
    uri: string; kind: 1 | 2 | 3 | undefined; length: number; isEmpty: boolean;
    activeLine: number; activeCharacter: number; text: string; docLength: number; editorId: string;
  }): void {
    if (e.kind === undefined) return;
    const prev = this.selStates.get(e.uri) ?? INITIAL_SEL_STATE;
    const r = classifySelectionChange(
      prev,
      { length: e.length, isEmpty: e.isEmpty, activeLine: e.activeLine, activeCharacter: e.activeCharacter, text: e.text },
      e.kind, this.now(), e.docLength, this.rng,
    );
    this.selStates.set(e.uri, r.next);
    if (r.action === 'none') return;
    this.deps.player.play(r.action, r.playbackRate !== undefined ? { playbackRate: r.playbackRate } : undefined);
    if (r.action === 'deselecting' || r.action === 'caretMoving') {
      this.deps.typingAnimator.completeWord();
    }
    this.deps.deleteAnimator.noteAction(r.action);
  }
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: editor event controller wiring classification to sounds and animations"
```

---

### Task 17: Commands + status bar

**Files:**
- Create: `src/commands/commands.ts`, `src/statusBar.ts`, `test/unit/commands.test.ts`, `test/unit/statusBar.test.ts`

**Interfaces:**
- Consumes: `ALL_ACTIONS`, `SOUND_TABLE`, `BUILTIN_SOUND_FILES`, `ActionId` (Task 3); `AudioEngine` (`play`, `playRaw`, `masterGainLinear`, `ready`, `onStatusChange`) (Task 5); `SoundBank.loadPreviewAsset` (Task 6); `SoundAsset` (Task 5).
- Produces:
  - `commands.ts`:
    ```ts
    interface QuickPickItemLite { label: string; description?: string; value: string }
    interface CommandsDeps {
      engine: { play(action: ActionId, opts?: { playbackRate?: number }): void; playRaw(id: string, gain: number, rate: number): void; masterGainLinear(): number }
      bank: { loadPreviewAsset(fileNameOrPath: string): Promise<SoundAsset | undefined> }
      upsertAssets(assets: SoundAsset[]): void      // posts upsertSounds to the webview
      showQuickPick(items: QuickPickItemLite[], placeholder: string, onDidChangeActive?: (item: QuickPickItemLite) => void): Promise<QuickPickItemLite | undefined>
      showOpenDialog(): Promise<string | undefined>  // returns fsPath of a wav/mp3/ogg
      getCustomSounds(): Record<string, string | string[]>
      updateCustomSounds(v: Record<string, string | string[]>): Promise<void>
      showInfo(msg: string): void
    }
    function registerCommandHandlers(deps: CommandsDeps): {
      changeSound(): Promise<void>
      testSound(): Promise<void>
    }
    ```
    `changeSound` flow: pick action (`ALL_ACTIONS`, label = action id, description = default file) → pick from: `[{label:'$(discard) Reset to default', value:'!reset'}, {label:'$(folder-opened) Browse file…', value:'!browse'}, ...BUILTIN_SOUND_FILES.map(f => ({label:'$(music) '+f, value:'builtin:'+f}))]` with `onDidChangeActive` preview: for `builtin:`/path values `loadPreviewAsset` → `upsertAssets([asset])` → `playRaw(asset.id, masterGainLinear(), 1)`. Result: `!reset` deletes the action key; `!browse` opens dialog (cancel = no-op); otherwise writes the value. `testSound`: pick action → `engine.play(action)`.
  - `statusBar.ts`:
    ```ts
    interface StatusBarLike { text: string; tooltip: string; command: string; show(): void }
    class StatusController {
      constructor(item: StatusBarLike)
      update(enabled: boolean, audioReady: boolean): void
    }
    ```
    States: `enabled && ready` → text `$(unmute) Fancy`, tooltip `Fancy Editor Sounds: on — click to mute`, command `fancyEditorSounds.toggleMute`; `!enabled` → `$(mute) Fancy`, tooltip `Fancy Editor Sounds: muted — click to unmute`, command toggleMute; `enabled && !ready` → `$(warning) Fancy`, tooltip `Fancy Editor Sounds: audio host not running — click to open it`, command `fancyEditorSounds.showAudioHost`.

- [ ] **Step 1: Write failing tests** — `test/unit/commands.test.ts`:

```ts
import * as assert from 'assert';
import { registerCommandHandlers, QuickPickItemLite } from '../../src/commands/commands';
import { SoundAsset } from '../../src/audio/messages';

function setup(pickResults: Array<QuickPickItemLite | undefined>, browse?: string) {
  const played: string[] = [];
  const raw: string[] = [];
  const upserted: string[] = [];
  let custom: Record<string, string | string[]> = {};
  let lastActiveCb: ((i: QuickPickItemLite) => void) | undefined;
  let pickIdx = 0;
  const h = registerCommandHandlers({
    engine: {
      play: (a) => played.push(a),
      playRaw: (id) => raw.push(id),
      masterGainLinear: () => 0.5,
    },
    bank: { loadPreviewAsset: async (f) => ({ id: `p:${f.split(/[\\/]/).pop()}`, base64: 'AA==' } as SoundAsset) },
    upsertAssets: (assets) => upserted.push(...assets.map((a) => a.id)),
    showQuickPick: async (items, _ph, onActive) => { lastActiveCb = onActive; return pickResults[pickIdx++]; },
    showOpenDialog: async () => browse,
    getCustomSounds: () => custom,
    updateCustomSounds: async (v) => { custom = v; },
    showInfo: () => {},
  });
  return { h, played, raw, upserted, custom: () => custom, active: (i: QuickPickItemLite) => lastActiveCb?.(i) };
}

describe('commands', () => {
  it('changeSound writes builtin: value for the chosen action', async () => {
    const { h, custom } = setup([
      { label: 'deleting', value: 'deleting' },
      { label: 'x', value: 'builtin:notch-tick.wav' },
    ]);
    await h.changeSound();
    assert.deepStrictEqual(custom(), { deleting: 'builtin:notch-tick.wav' });
  });
  it('changeSound reset deletes the key', async () => {
    const { h, custom } = setup([
      { label: 'deleting', value: 'deleting' },
      { label: 'r', value: '!reset' },
    ]);
    await h.changeSound();
    assert.deepStrictEqual(custom(), {});
  });
  it('changeSound browse writes the picked path; cancel is a no-op', async () => {
    const withFile = setup([{ label: 'paste', value: 'paste' }, { label: 'b', value: '!browse' }], 'C:\\snd\\pop.mp3');
    await withFile.h.changeSound();
    assert.deepStrictEqual(withFile.custom(), { paste: 'C:\\snd\\pop.mp3' });
    const cancelled = setup([{ label: 'paste', value: 'paste' }, { label: 'b', value: '!browse' }], undefined);
    await cancelled.h.changeSound();
    assert.deepStrictEqual(cancelled.custom(), {});
  });
  it('highlighting a builtin entry previews it via upsert+playRaw', async () => {
    const { h, raw, upserted, active } = setup([
      { label: 'typing', value: 'typing' },
      undefined,
    ]);
    const p = h.changeSound();
    await Promise.resolve();
    active({ label: 'x', value: 'builtin:check-on.wav' });
    await p;
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(upserted, ['p:check-on.wav']);
    assert.deepStrictEqual(raw, ['p:check-on.wav']);
  });
  it('testSound plays the picked action', async () => {
    const { h, played } = setup([{ label: 'undo', value: 'undo' }]);
    await h.testSound();
    assert.deepStrictEqual(played, ['undo']);
  });
});
```

`test/unit/statusBar.test.ts`:

```ts
import * as assert from 'assert';
import { StatusController } from '../../src/statusBar';

describe('StatusController', () => {
  const item = { text: '', tooltip: '', command: '', shown: false, show() { this.shown = true; } };
  const c = new StatusController(item);
  it('on state', () => {
    c.update(true, true);
    assert.strictEqual(item.text, '$(unmute) Fancy');
    assert.strictEqual(item.command, 'fancyEditorSounds.toggleMute');
  });
  it('muted state', () => {
    c.update(false, true);
    assert.strictEqual(item.text, '$(mute) Fancy');
    assert.strictEqual(item.command, 'fancyEditorSounds.toggleMute');
  });
  it('warning state routes to showAudioHost', () => {
    c.update(true, false);
    assert.strictEqual(item.text, '$(warning) Fancy');
    assert.strictEqual(item.command, 'fancyEditorSounds.showAudioHost');
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm run test:unit` → FAIL.

- [ ] **Step 3: Implement** — `src/commands/commands.ts`:

```ts
import { ALL_ACTIONS, SOUND_TABLE, BUILTIN_SOUND_FILES, ActionId } from '../actions';
import { SoundAsset } from '../audio/messages';

export interface QuickPickItemLite { label: string; description?: string; value: string }

export interface CommandsDeps {
  engine: {
    play(action: ActionId, opts?: { playbackRate?: number }): void;
    playRaw(id: string, gain: number, rate: number): void;
    masterGainLinear(): number;
  };
  bank: { loadPreviewAsset(fileNameOrPath: string): Promise<SoundAsset | undefined> };
  upsertAssets(assets: SoundAsset[]): void;
  showQuickPick(items: QuickPickItemLite[], placeholder: string,
    onDidChangeActive?: (item: QuickPickItemLite) => void): Promise<QuickPickItemLite | undefined>;
  showOpenDialog(): Promise<string | undefined>;
  getCustomSounds(): Record<string, string | string[]>;
  updateCustomSounds(v: Record<string, string | string[]>): Promise<void>;
  showInfo(msg: string): void;
}

export function registerCommandHandlers(deps: CommandsDeps): {
  changeSound(): Promise<void>;
  testSound(): Promise<void>;
} {
  const actionItems = (): QuickPickItemLite[] =>
    ALL_ACTIONS.map((a) => ({ label: a, description: SOUND_TABLE[a].files.join(', '), value: a }));

  const preview = (value: string): void => {
    if (value.startsWith('!')) return;
    const file = value.startsWith('builtin:') ? value.slice('builtin:'.length) : value;
    void deps.bank.loadPreviewAsset(file).then((asset) => {
      if (!asset) return;
      deps.upsertAssets([asset]);
      deps.engine.playRaw(asset.id, deps.engine.masterGainLinear(), 1);
    });
  };

  return {
    async changeSound(): Promise<void> {
      const action = await deps.showQuickPick(actionItems(), 'Which action should get a new sound?');
      if (!action) return;
      const items: QuickPickItemLite[] = [
        { label: '$(discard) Reset to default', value: '!reset' },
        { label: '$(folder-opened) Browse file…', value: '!browse' },
        ...BUILTIN_SOUND_FILES.map((f) => ({ label: `$(music) ${f}`, value: `builtin:${f}` })),
      ];
      const chosen = await deps.showQuickPick(items,
        `Sound for "${action.value}" — highlight to preview`, (i) => preview(i.value));
      if (!chosen) return;
      const current = { ...deps.getCustomSounds() };
      if (chosen.value === '!reset') {
        delete current[action.value];
        await deps.updateCustomSounds(current);
        deps.showInfo(`Fancy Editor Sounds: "${action.value}" reset to default.`);
        return;
      }
      let value: string | undefined = chosen.value;
      if (chosen.value === '!browse') {
        value = await deps.showOpenDialog();
        if (!value) return;
      }
      current[action.value] = value;
      await deps.updateCustomSounds(current);
      deps.showInfo(`Fancy Editor Sounds: "${action.value}" now plays ${value}.`);
    },
    async testSound(): Promise<void> {
      const action = await deps.showQuickPick(actionItems(), 'Which action should be test-played?');
      if (!action) return;
      deps.engine.play(action.value as ActionId);
    },
  };
}
```

`src/statusBar.ts`:

```ts
export interface StatusBarLike { text: string; tooltip: string; command: string; show(): void }

export class StatusController {
  constructor(private item: StatusBarLike) { item.show(); }

  update(enabled: boolean, audioReady: boolean): void {
    if (!enabled) {
      this.item.text = '$(mute) Fancy';
      this.item.tooltip = 'Fancy Editor Sounds: muted — click to unmute';
      this.item.command = 'fancyEditorSounds.toggleMute';
    } else if (!audioReady) {
      this.item.text = '$(warning) Fancy';
      this.item.tooltip = 'Fancy Editor Sounds: audio host not running — click to open it';
      this.item.command = 'fancyEditorSounds.showAudioHost';
    } else {
      this.item.text = '$(unmute) Fancy';
      this.item.tooltip = 'Fancy Editor Sounds: on — click to mute';
      this.item.command = 'fancyEditorSounds.toggleMute';
    }
  }
}
```

- [ ] **Step 4: Run tests** — `npm run test:unit` → all passing.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: sound picker/test commands and status bar controller"
```

---

### Task 18: `extension.ts` composition root + integration test

**Files:**
- Modify: `src/extension.ts` (replace the Task-1 stub entirely)
- Create: `test/integration/runTest.ts`, `test/integration/suite/index.ts`, `test/integration/suite/extension.test.ts`

**Interfaces:**
- Consumes: everything produced by Tasks 3–17 (exact imports in the code below).
- Produces: the running extension. No new interfaces.

- [ ] **Step 1: Write `src/extension.ts`** (the only file with free rein on the `vscode` API):

```ts
import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ActionId } from './actions';
import { readSettingsFrom, FancySettings } from './settings';
import { AudioEngine } from './audio/audioEngine';
import { SoundBank } from './audio/soundBank';
import { SoundHostViewProvider } from './audio/soundHostView';
import { WebviewToHostMessage } from './audio/messages';
import { EditorEventController } from './events/editorEventController';
import { InterfaceEventListener } from './events/interfaceEvents';
import { computeMetrics, EditorMetrics } from './anim/metrics';
import { DecorationRenderer, AnchorPos } from './anim/decorationRenderer';
import { DeleteAnimator } from './anim/deleteAnimator';
import { TypingAnimator } from './anim/typingAnimator';
import { buildBalloonSvg, BuiltSvg, SvgStyle } from './anim/svgFactory';
import { registerCommandHandlers } from './commands/commands';
import { StatusController } from './statusBar';
import { Logger } from './log';

const MAX_TRACKED_DOC_BYTES = 5_000_000;

function getConfig(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('fancyEditorSounds');
}

function readSettings(): FancySettings {
  const cfg = getConfig();
  return readSettingsFrom(<T,>(key: string, def: T): T => cfg.get<T>(key, def));
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Fancy Editor Sounds', { log: true });
  const log: Logger = {
    info: (m) => output.info(m),
    warn: (m) => output.warn(m),
    error: (m) => output.error(m),
  };
  context.subscriptions.push(output);

  let settings = readSettings();

  // ---------- audio ----------
  const engine = new AudioEngine();
  const bank = new SoundBank({
    soundsDir: path.join(context.extensionPath, 'media', 'sounds'),
    readFile: async (p) => new Uint8Array(await fs.readFile(p)),
    warn: (m) => void vscode.window.showWarningMessage(m),
    log,
  });
  const warnedDecodes = new Set<string>();

  async function pushAllAssets(): Promise<void> {
    const { assets, mapping } = await bank.buildAssets(settings);
    engine.setMapping(mapping);
    provider.post({
      type: 'init', sounds: assets,
      masterGain: engine.masterGainLinear(),
      muted: !settings.enabled,
      volumePercent: settings.volume,
    });
  }

  const provider = new SoundHostViewProvider({
    extensionUri: context.extensionUri,
    log,
    onDisposed: () => engine.setSink(undefined),
    onMessage: (msg: WebviewToHostMessage) => {
      switch (msg.type) {
        case 'ready':
          engine.setSink({ post: (m) => provider.post(m) });
          engine.updateSettings(settings);
          engine.markReady();
          void pushAllAssets();
          break;
        case 'decodeResult':
          if (!msg.ok && !warnedDecodes.has(msg.id)) {
            warnedDecodes.add(msg.id);
            log.warn(`decode failed for ${msg.id}: ${msg.error ?? 'unknown'}`);
            if (msg.id.startsWith('c:') || msg.id.startsWith('p:')) {
              void vscode.window.showWarningMessage(
                `Fancy Editor Sounds: could not decode custom sound (${msg.id}). Using the default.`);
            }
          }
          break;
        case 'setVolumeRequest':
          void getConfig().update('volume', msg.percent, vscode.ConfigurationTarget.Global);
          break;
        case 'toggleMuteRequest':
          void getConfig().update('enabled', !settings.enabled, vscode.ConfigurationTarget.Global);
          break;
        case 'log':
          log[msg.level](`[webview] ${msg.message}`);
          break;
      }
    },
  });
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SoundHostViewProvider.viewId, provider,
      { webviewOptions: { retainContextWhenHidden: true } }));

  // ---------- metrics / colors ----------
  function getMetrics(): EditorMetrics {
    const editorCfg = vscode.workspace.getConfiguration('editor');
    const tabSizeRaw = vscode.window.activeTextEditor?.options.tabSize;
    const tabSize = typeof tabSizeRaw === 'number' ? tabSizeRaw : 4;
    return computeMetrics(
      <T,>(section: string, key: string, def: T): T =>
        vscode.workspace.getConfiguration(section).get<T>(key, def),
      tabSize);
  }
  function getCharColor(): string {
    if (settings.animation.characterColor) return settings.animation.characterColor;
    switch (vscode.window.activeColorTheme.kind) {
      case vscode.ColorThemeKind.Light:
      case vscode.ColorThemeKind.HighContrastLight:
        return '#333333';
      case vscode.ColorThemeKind.HighContrast:
        return '#ffffff';
      default:
        return '#d4d4d4';
    }
  }

  // ---------- decorations ----------
  const renderer = new DecorationRenderer({
    createDecoration: (css) => {
      const type = vscode.window.createTextEditorDecorationType({
        before: { contentText: '', textDecoration: css },
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      });
      return { key: type, dispose: () => type.dispose() };
    },
    applyDecoration: (key, editorId, anchor) => {
      const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === editorId);
      if (!editor) { (key as vscode.TextEditorDecorationType).dispose(); return; }
      const clampedLine = Math.min(anchor.line, editor.document.lineCount - 1);
      const pos = new vscode.Position(clampedLine, 0);
      editor.setDecorations(key as vscode.TextEditorDecorationType, [new vscode.Range(pos, pos)]);
    },
  });
  context.subscriptions.push({ dispose: () => renderer.disposeAll() });

  const styleFor = (metrics: EditorMetrics, color: string): SvgStyle => ({
    fontFamily: metrics.fontFamily, fontSize: metrics.fontSize,
    lineHeight: metrics.lineHeight, color, fontScale: metrics.fontScale,
  });

  const deleteAnimator = new DeleteAnimator({
    renderer,
    playZapReached: (rate) => engine.play('zapReached', { playbackRate: rate }),
  });
  const typingAnimator = new TypingAnimator({
    showPersistent: (editorId, anchor: AnchorPos, phase, char, metrics, color) => {
      const svg: BuiltSvg = buildBalloonSvg(char, styleFor(metrics, color), phase);
      return renderer.showPersistent(editorId, anchor, svg, metrics);
    },
  });
  deleteAnimator.updateSettings(settings);
  typingAnimator.updateSettings(settings);
  context.subscriptions.push({ dispose: () => { deleteAnimator.dispose(); typingAnimator.dispose(); } });

  // Note: DecorationRenderer anchors at column 0 of the anchor line (see applyDecoration
  // clamping) — buildCss computes the left offset from anchor.character, so decorations
  // land on the right column even though the range is at column 0.

  // ---------- document snapshots ----------
  // Only real editing surfaces are tracked; output/log/git virtual documents
  // change constantly and must not be snapshotted (perf) or sounded.
  const TRACKED_SCHEMES = new Set(['file', 'untitled', 'vscode-notebook-cell']);
  const snapshots = new Map<string, string>();
  const snapshot = (doc: vscode.TextDocument): void => {
    if (!TRACKED_SCHEMES.has(doc.uri.scheme)) return;
    const text = doc.getText();
    snapshots.set(doc.uri.toString(), text.length > MAX_TRACKED_DOC_BYTES ? '' : text);
  };
  for (const doc of vscode.workspace.textDocuments) snapshot(doc);

  // ---------- editor events ----------
  const controller = new EditorEventController({
    onDocChange: (h) => context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
      const uri = e.document.uri.toString();
      const prev = snapshots.get(uri);
      const active = vscode.window.activeTextEditor;
      h({
        uri,
        event: {
          reason: e.reason as 1 | 2 | undefined,
          changes: e.contentChanges.map((c) => ({
            rangeOffset: c.rangeOffset, rangeLength: c.rangeLength, text: c.text,
            startLine: c.range.start.line, startCharacter: c.range.start.character,
          })),
        },
        prevTextProvider: () => prev ?? '',
        isActiveEditor: active !== undefined && active.document === e.document && prev !== undefined,
        editorId: uri,
        tabSize: typeof active?.options.tabSize === 'number' ? active.options.tabSize : 4,
      });
      snapshot(e.document);
    })),
    onSelectionChange: (h) => context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor !== vscode.window.activeTextEditor) return;
      const doc = e.textEditor.document;
      const sel = e.selections[0];
      if (!sel) return;
      const length = doc.offsetAt(sel.end) - doc.offsetAt(sel.start);
      const lastLine = doc.lineAt(doc.lineCount - 1);
      h({
        uri: doc.uri.toString(),
        kind: e.kind as 1 | 2 | 3 | undefined,
        length,
        isEmpty: sel.isEmpty,
        activeLine: sel.active.line,
        activeCharacter: sel.active.character,
        text: !sel.isEmpty && length >= 2 && length <= 64 ? doc.getText(sel) : '',
        docLength: doc.offsetAt(lastLine.range.end),
        editorId: doc.uri.toString(),
      });
    })),
    onWillSave: (h) => context.subscriptions.push(vscode.workspace.onWillSaveTextDocument((e) => {
      h({
        reason: e.reason as 1 | 2 | 3,
        isActiveDocument: vscode.window.activeTextEditor?.document === e.document,
      });
    })),
    onDocClosed: (h) => context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((d) => {
      snapshots.delete(d.uri.toString());
      h(d.uri.toString());
    })),
  }, {
    player: engine,
    deleteAnimator,
    typingAnimator,
    getMetrics,
    getCharColor,
    log,
  });
  context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(snapshot));

  // ---------- interface events ----------
  new InterfaceEventListener({
    onDidChangeActiveTextEditor: (h) => context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((e) =>
        h(e ? { id: e.document.uri.toString() } : undefined))),
    onDidOpenTerminal: (h) => context.subscriptions.push(vscode.window.onDidOpenTerminal(() => h())),
    onDidCloseTerminal: (h) => context.subscriptions.push(vscode.window.onDidCloseTerminal(() => h())),
    onDidStartDebugSession: (h) => context.subscriptions.push(vscode.debug.onDidStartDebugSession(() => h())),
    onDidTerminateDebugSession: (h) => context.subscriptions.push(vscode.debug.onDidTerminateDebugSession(() => h())),
    onDidEndTaskProcess: (h) => context.subscriptions.push(vscode.tasks.onDidEndTaskProcess((e) => h({ exitCode: e.exitCode }))),
    onDidChangeBreakpoints: (h) => context.subscriptions.push(vscode.debug.onDidChangeBreakpoints((e) =>
      h({ addedCount: e.added.length, removedCount: e.removed.length }))),
    onDidChangeVisibleRanges: (h) => context.subscriptions.push(vscode.window.onDidChangeTextEditorVisibleRanges((e) =>
      h({ editorId: e.textEditor.document.uri.toString(), topLine: e.visibleRanges[0]?.start.line ?? 0 }))),
  }, engine, log);

  // ---------- status bar ----------
  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  context.subscriptions.push(statusItem);
  const status = new StatusController({
    get text() { return statusItem.text; },
    set text(v: string) { statusItem.text = v; },
    get tooltip() { return String(statusItem.tooltip ?? ''); },
    set tooltip(v: string) { statusItem.tooltip = v; },
    get command() { return String(statusItem.command ?? ''); },
    set command(v: string) { statusItem.command = v; },
    show: () => statusItem.show(),
  });
  const refreshStatus = (): void => status.update(settings.enabled, engine.ready);
  engine.onStatusChange(refreshStatus);
  refreshStatus();

  // ---------- commands ----------
  const handlers = registerCommandHandlers({
    engine,
    bank,
    upsertAssets: (assets) => provider.post({ type: 'upsertSounds', sounds: assets }),
    showQuickPick: (items, placeholder, onDidChangeActive) => new Promise((resolve) => {
      const qp = vscode.window.createQuickPick();
      qp.items = items.map((i) => ({ label: i.label, description: i.description }));
      qp.placeholder = placeholder;
      qp.matchOnDescription = true;
      const byLabel = new Map(items.map((i) => [i.label, i]));
      if (onDidChangeActive) {
        qp.onDidChangeActive((active) => {
          const item = active[0] && byLabel.get(active[0].label);
          if (item) onDidChangeActive(item);
        });
      }
      qp.onDidAccept(() => {
        const item = qp.selectedItems[0] && byLabel.get(qp.selectedItems[0].label);
        qp.hide();
        resolve(item);
      });
      qp.onDidHide(() => { qp.dispose(); resolve(undefined); });
      qp.show();
    }),
    showOpenDialog: async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { Audio: ['wav', 'mp3', 'ogg'] },
        title: 'Pick a sound file',
      });
      return picked?.[0]?.fsPath;
    },
    getCustomSounds: () => settings.customSounds,
    updateCustomSounds: async (v) => {
      await getConfig().update('customSounds', v, vscode.ConfigurationTarget.Global);
    },
    showInfo: (m) => void vscode.window.showInformationMessage(m),
  });

  context.subscriptions.push(
    vscode.commands.registerCommand('fancyEditorSounds.changeSound', () => handlers.changeSound()),
    vscode.commands.registerCommand('fancyEditorSounds.testSound', () => handlers.testSound()),
    vscode.commands.registerCommand('fancyEditorSounds.toggleMute', () =>
      getConfig().update('enabled', !settings.enabled, vscode.ConfigurationTarget.Global)),
    vscode.commands.registerCommand('fancyEditorSounds.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', 'fancyEditorSounds')),
    vscode.commands.registerCommand('fancyEditorSounds.showAudioHost', () =>
      vscode.commands.executeCommand('fancyEditorSounds.audioHost.focus')),
    vscode.commands.registerCommand('fancyEditorSounds.copyWithSound', async () => {
      controller.handleCopyCommand();
      await vscode.commands.executeCommand('editor.action.clipboardCopyAction');
    }),
  );

  // ---------- settings watcher ----------
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (!e.affectsConfiguration('fancyEditorSounds')) return;
    const customChanged = e.affectsConfiguration('fancyEditorSounds.customSounds');
    settings = readSettings();
    engine.updateSettings(settings);
    deleteAnimator.updateSettings(settings);
    typingAnimator.updateSettings(settings);
    refreshStatus();
    if (customChanged && engine.ready) void pushAllAssets();
  }));

  // ---------- audio host auto-reveal ----------
  setTimeout(() => {
    if (provider.resolved || !settings.audioHostAutoReveal) return;
    log.info('auto-revealing audio host view');
    void vscode.commands.executeCommand('fancyEditorSounds.audioHost.focus').then(() =>
      setTimeout(() => void vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'), 600));
  }, 3000);

  log.info('fancy-editor-sounds activated');
}

export function deactivate(): void {}
```

- [ ] **Step 2: Build and unit-test** — `npm run build` and `npm run test:unit` → Expected: bundle builds, all unit tests still pass (extension.ts is not unit-tested).

- [ ] **Step 3: Write the integration test** — `test/integration/runTest.ts`:

```ts
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '..', '..', '..');
  const extensionTestsPath = path.resolve(__dirname, 'suite', 'index');
  try {
    await runTests({ extensionDevelopmentPath, extensionTestsPath, launchArgs: ['--disable-extensions'] });
  } catch {
    console.error('Integration tests failed');
    process.exit(1);
  }
}
void main();
```

`test/integration/suite/index.ts`:

```ts
import * as path from 'path';
import Mocha from 'mocha';

export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', timeout: 20000 });
  mocha.addFile(path.resolve(__dirname, 'extension.test.js'));
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} tests failed`)) : resolve()));
  });
}
```

`test/integration/suite/extension.test.ts`:

```ts
import * as assert from 'assert';
import * as vscode from 'vscode';

describe('fancy-editor-sounds integration', () => {
  it('activates and registers commands', async () => {
    const ext = vscode.extensions.getExtension('fancy-editor-sounds-dev.fancy-editor-sounds');
    assert.ok(ext, 'extension not found');
    await ext!.activate();
    const commands = await vscode.commands.getCommands(true);
    for (const c of ['fancyEditorSounds.changeSound', 'fancyEditorSounds.testSound',
      'fancyEditorSounds.toggleMute', 'fancyEditorSounds.openSettings',
      'fancyEditorSounds.showAudioHost', 'fancyEditorSounds.copyWithSound']) {
      assert.ok(commands.includes(c), `missing command ${c}`);
    }
  });
  it('reads default configuration', () => {
    const cfg = vscode.workspace.getConfiguration('fancyEditorSounds');
    assert.strictEqual(cfg.get('volume'), 50);
    assert.strictEqual(cfg.get('animation.flyingStyle'), 'zapToCaret');
  });
  it('survives typing and deleting in a real document', async () => {
    const doc = await vscode.workspace.openTextDocument({ content: 'hello world\nsecond line\n', language: 'plaintext' });
    const editor = await vscode.window.showTextDocument(doc);
    await editor.edit((b) => b.insert(new vscode.Position(0, 0), 'x'));
    await editor.edit((b) => b.delete(new vscode.Range(0, 0, 0, 5)));
    await editor.edit((b) => b.delete(new vscode.Range(0, 0, 1, 3)));
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(true, 'no exception thrown');
  });
});
```

- [ ] **Step 4: Run integration tests** — `npm run test:integration`
Expected: downloads VS Code on first run (minutes), then `3 passing`. If the activation test fails with "extension not found", check `publisher`/`name` in package.json match the id used in the test.

- [ ] **Step 5: Manual smoke (required before commit)** — open this folder in VS Code, press F5 (Run Extension). In the Extension Development Host:
1. Explorer shows a "Fancy Sounds" view whose status reads "N sounds ready" (30+ decoded).
2. Typing in any file clicks; Backspace plays delete sound and characters fly into the caret.
3. Select text with Shift+Arrow (rising ticks), Ctrl+A (thock), Escape/click (deselect).
4. Ctrl+S plays the save impact; Ctrl+Z/Ctrl+Y play undo/redo; Ctrl+C ticks; pasting plops.
5. Status bar shows `$(unmute) Fancy`; clicking mutes (icon flips, sounds stop).
6. Toggle `fancyEditorSounds.animation.flyingStyle` to `gravity` in settings — deletions tumble instead of zapping, with no reload.
Record any deviation as a bug to fix before committing.

- [ ] **Step 6: Commit**

```powershell
git add -A; git commit -m "feat: extension activation wiring + integration tests"
```

---

### Task 19: Icon, README, packaging

**Files:**
- Create: `media/icon.png`, `README.md`
- Modify: none

- [ ] **Step 1: Generate the icon** (256×256 gradient + note glyph):

```powershell
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 256,256
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$rect = New-Object System.Drawing.Rectangle 0,0,256,256
$c1 = [System.Drawing.Color]::FromArgb(255,255,121,184)
$c2 = [System.Drawing.Color]::FromArgb(255,122,120,255)
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, 45)
$g.FillRectangle($bg, $rect)
$font = New-Object System.Drawing.Font('Segoe UI Symbol', 110)
$sf = New-Object System.Drawing.StringFormat
$sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
$g.DrawString([char]0x266A, $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF 0,10,256,246), $sf)
$bmp.Save("media\icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Get-Item media\icon.png | Select-Object Length
```
Expected: `media/icon.png` exists, a few KB.

- [ ] **Step 2: Write README.md**

```markdown
# Fancy Editor Sounds

Sounds and animations for typing in VS Code — a port of the Godot editor plugin
[Godot Fancy Editor Sounds](https://github.com/Aventero/Godot-Fancy-Editor-Sounds) by Aventero.

## What it does

- **Code editor sounds** — typing (4 rotating key samples), deleting, selecting
  (pitch rises with selection size and speed), word-select, select-all, deselect,
  caret movement, undo/redo, copy, paste, and save.
- **Delete animations** — deleted characters *fly into your caret* with steering
  physics (zap), or tumble away under **gravity**, or simply drop and fade
  (**standard**). Indenting lines animates them too.
- **Typing balloons** — typed characters float above the caret and squish down
  when you complete a word.
- **Interface sounds** — editor tab switches, terminal open/close, debug
  start/stop, task success/failure, breakpoints, and scroll ticks.
- **Custom sounds** — swap any action's sound for one of the 30 bundled samples
  or your own wav/mp3/ogg via `Fancy Editor Sounds: Change Sound for Action…`.

## How it works (and one thing to know)

Sounds play through a tiny **"Fancy Sounds" view in the Explorer sidebar**
(Web Audio). It keeps playing when hidden, but it must exist once per window —
the extension reveals it briefly on startup if needed (disable via
`fancyEditorSounds.audioHost.autoReveal`). If sounds stop, click the status bar
item or run `Fancy Editor Sounds: Show Audio Host View`.

**Keybinding note:** to hear the copy sound, the extension binds
`Ctrl+C`/`Cmd+C` (only while an editor has focus) to a command that plays the
tick and then performs the normal copy. Disable with
`fancyEditorSounds.codeEditor.interceptCopyKeybinding` if it conflicts.

## Settings

Everything lives under `fancyEditorSounds.*`: master `volume`, per-action
toggles under `codeEditor.sounds.*` and `interface.sounds.*`, animation
switches (`standardDelete`, `flyingDelete`, `flyingStyle` = `zapToCaret` |
`gravity`, `typingBalloon`, `showDeletedOnTabbing`, `maxDeletedCharacters`),
zap physics (`zap.startingVelocity`, `zap.steeringForce`), gravity physics
(`gravity.*`), and `customSounds`. All changes apply instantly.

## Credits & licenses

- Code: MIT. A port of [Aventero/Godot-Fancy-Editor-Sounds](https://github.com/Aventero/Godot-Fancy-Editor-Sounds) (MIT).
- **The amazing sounds are not ours**: they come from
  [osu!/ppy's lazer client assets](https://github.com/ppy/osu-resources)
  (CC BY-NC 4.0, © ppy Pty Ltd). This extension is free, non-commercial, and
  not affiliated with osu!/ppy. See THIRD-PARTY-NOTICES.md.
```

- [ ] **Step 3: Package**

Run: `npx vsce package`
Expected: `fancy-editor-sounds-0.1.0.vsix` created. Then `npx vsce ls | Select-String "media/sounds" | Measure-Object` → 30 sound files included; verify `dist/extension.js`, `media/webview/audioHost.js`, `media/icon.png`, `README.md`, `LICENSE`, `THIRD-PARTY-NOTICES.md` are all listed by `npx vsce ls`.

- [ ] **Step 4: Install the VSIX locally and smoke it**

Run: `code --install-extension .\fancy-editor-sounds-0.1.0.vsix` then reload VS Code (not the dev host) and repeat the Task 18 Step 5 checklist items 1–5.

- [ ] **Step 5: Commit**

```powershell
git add -A; git commit -m "feat: icon, README, marketplace packaging"
```

Publishing later (user action, not part of this plan): set real `publisher` + `repository` in package.json, `npx vsce login <publisher>`, `npx vsce publish`.

---

## Manual Release Checklist (run after Task 19)

- [ ] Every code-editor action audible: typing, deleting, selecting (pitch rises with speed), word-select (double-click), select-all (Ctrl+A), deselect, caret move, undo, redo, copy (Ctrl+C), paste, save (Ctrl+S only when dirty), zap arrival ticks during zap deletes.
- [ ] Interface: switching tabs ticks; terminal open/close; debug F5/stop; task success/fail; breakpoint click; scrolling ticks with direction pitch.
- [ ] Animations: zap flies into caret (hold Backspace on a word); selection delete zaps the whole block; gravity mode tumbles; standard mode drops; Tab-indent with selection animates lines; balloons float and squish on word completion.
- [ ] Settings live-update: volume slider in the Fancy Sounds view, `maxDeletedCharacters`, `flyingStyle`, per-action toggles.
- [ ] Custom sounds: picker previews on highlight; browse a personal mp3; bad path shows one warning and falls back.
- [ ] Webview lifecycle: hide the Fancy Sounds view (sounds continue), close the sidebar (continue), kill the view via right-click → status bar shows warning → clicking restores.
- [ ] Reload window: sounds return without interaction (auto-reveal or restored view).
- [ ] Latency feels instant while typing quickly.

## Plan Self-Review Notes (kept for the record)

1. **Spec coverage** — §2 architecture: Tasks 5–7, 18. §3 sound table: Task 3. §4 classification: Tasks 8, 9, 16 (+copy keybinding in Task 1 manifest & Task 18 command). §5 interface: Task 15. §6 animations: Tasks 10–14 (standard/zap/gravity/balloon/indent/caps/reservoir). §7 settings/commands/custom sounds: Tasks 1, 4, 6, 17. §8 error handling: try/catch-log pattern in Tasks 7, 15, 16; bank warnings Task 6; decode warnings Task 18. §9 testing: unit tests throughout, integration Task 18, manual checklist above. §10 packaging/licensing: Tasks 2, 19. §11 risks: CSS injection isolated in Tasks 11–12; autoplay resume-retry in Task 7 webview JS; fallback engine interface boundary is `AudioSink` (Task 5).
2. **Known simplifications vs spec** (accepted): decoration ranges anchor at column 0 with the column offset baked into CSS `left` (simpler and robust against edits); interface volume changes reuse the full `setMasterGain`-independent per-play gain so no webview change needed; `SoundBank` caches file bytes per instance (settings changes reuse the cache; a changed file on disk re-reads only after window reload); text snapshots cover all open file/untitled/notebook documents rather than only visible editors (superset, guarded by the 5 MB cap and the scheme filter).
3. **Type consistency check** — `AudioEngine.play` signature matches `ControllerPlayer`/`InterfacePlayer`; `DeletionInfo` fields used by `DeleteAnimator.onDeletion` match Task 8; `BuiltSvg`/`AnchorPos`/`DecorationHandle` shapes consistent across Tasks 11–14 and 18; `showPersistent(editorId, anchor, phase, char, metrics, color)` consistent between Task 14 deps and Task 18 glue.





