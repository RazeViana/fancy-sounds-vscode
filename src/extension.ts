import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ActionId } from './actions';
import { readSettingsFrom, FancySettings } from './settings';
import { AudioEngine } from './audio/audioEngine';
import { AudioBackendCoordinator } from './audio/audioBackend';
import { SoundBank } from './audio/soundBank';
import { SoundHostViewProvider } from './audio/soundHostView';
import { WebviewToHostMessage } from './audio/messages';
import { MacAudioHost } from './audio/macAudioHost';
import { NativeAudioHost } from './audio/nativeAudioHost';
import { WindowsAudioHost } from './audio/windowsAudioHost';
import { EditorEventController } from './events/editorEventController';
import { InterfaceEventListener } from './events/interfaceEvents';
import { computeMetrics, EditorMetrics } from './anim/metrics';
import { DecorationRenderer } from './anim/decorationRenderer';
import { DeleteAnimator } from './anim/deleteAnimator';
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
  engine.updateSettings(settings);
  const backend = new AudioBackendCoordinator(engine, process.platform);
  const bank = new SoundBank({
    soundsDir: path.join(context.extensionPath, 'media', 'sounds'),
    readFile: async (p) => new Uint8Array(await fs.readFile(p)),
    warn: (m) => void vscode.window.showWarningMessage(m),
    log,
  });
  const warnedDecodes = new Set<string>();
  let currentMapping: Partial<Record<ActionId, string[]>> = {};
  let nativeHost: NativeAudioHost | undefined;

  async function pushAllAssets(): Promise<void> {
    const { assets, mapping } = await bank.buildAssets(settings);
    currentMapping = mapping;
    engine.setMapping(currentMapping);
    nativeHost?.setAssets(assets);
    provider.post({
      type: 'init', sounds: assets.map(({ id, base64 }) => ({ id, base64 })),
      masterGain: engine.masterGainLinear(),
      muted: !settings.enabled,
    });
  }

  const provider = new SoundHostViewProvider({
    extensionUri: context.extensionUri,
    log,
    onDisposed: () => backend.webviewDisposed(),
    onMessage: (msg: WebviewToHostMessage) => {
      switch (msg.type) {
        case 'ready':
          backend.webviewReady({ post: (m) => provider.post(m) });
          void pushAllAssets();
          break;
        case 'decodeResult':
          if (!msg.ok && !warnedDecodes.has(msg.id)) {
            warnedDecodes.add(msg.id);
            log.warn(`decode failed for ${msg.id}: ${msg.error ?? 'unknown'}`);
            if (msg.id.startsWith('c:')) {
              const action = msg.id.slice(2, msg.id.indexOf('#')) as ActionId;
              void vscode.window.showWarningMessage(
                `Fancy Editor Sounds: could not decode the custom sound for '${action}'. Using the default.`);
              void (async () => {
                try {
                  const { assets, ids } = await bank.buildDefaultAssetsFor(action);
                  if (ids.length) {
                    provider.post({
                      type: 'upsertSounds',
                      sounds: assets.map(({ id, base64 }) => ({ id, base64 })),
                    });
                    nativeHost?.upsertAssets(assets);
                    currentMapping[action] = ids;
                    engine.setMapping(currentMapping);
                  }
                } catch (e) {
                  log.error(`failed to build default assets for ${action}: ${String(e)}`);
                }
              })();
            } else if (msg.id.startsWith('p:')) {
              void vscode.window.showWarningMessage(
                `Fancy Editor Sounds: could not decode custom sound (${msg.id}). Using the default.`);
            }
          }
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

  if (process.platform === 'win32') {
    nativeHost = new WindowsAudioHost(
      path.join(context.extensionPath, 'media', 'native', 'windowsAudioHost.ps1'),
      log,
      (error) => {
        log.error(`Windows native audio host stopped: ${error.message}`);
        backend.nativeFailed();
      },
    );
  } else if (process.platform === 'darwin') {
    nativeHost = new MacAudioHost(log, {}, '/usr/bin/afplay');
  }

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

  // ---------- metrics / colors ----------
  function getMetrics(): EditorMetrics {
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

  const deleteAnimator = new DeleteAnimator({ renderer });
  deleteAnimator.updateSettings(settings);
  context.subscriptions.push({ dispose: () => deleteAnimator.dispose() });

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
      const tabSize = typeof active?.options.tabSize === 'number' ? active.options.tabSize : 4;
      h({
        uri,
        event: {
          reason: e.reason as 1 | 2 | undefined,
          changes: e.contentChanges.map((c) => {
            // Tabs before the anchor render tabSize-wide but count as one character;
            // convert to visual columns so decoration pixel math lands on the glyph.
            // The prefix before the change start is identical pre/post edit, so
            // reading the post-edit line here is safe.
            const prefix = e.document.lineAt(c.range.start.line).text.slice(0, c.range.start.character);
            const tabs = (prefix.match(/\t/g) ?? []).length;
            return {
              rangeOffset: c.rangeOffset, rangeLength: c.rangeLength, text: c.text,
              startLine: c.range.start.line,
              startCharacter: c.range.start.character + tabs * (tabSize - 1),
            };
          }),
        },
        prevTextProvider: () => prev ?? '',
        isActiveEditor: active !== undefined && active.document === e.document && prev !== undefined,
        editorId: uri,
        tabSize,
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
    upsertAssets: (assets) => {
      provider.post({
        type: 'upsertSounds',
        sounds: assets.map(({ id, base64 }) => ({ id, base64 })),
      });
      nativeHost?.upsertAssets(assets);
    },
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
    refreshStatus();
    if (customChanged && engine.ready) void pushAllAssets();
  }));

  // ---------- audio host auto-reveal ----------
  setTimeout(() => {
    if (provider.resolved || backend.nativeActive || !settings.audioHostAutoReveal) return;
    log.info('auto-revealing audio host view');
    void vscode.commands.executeCommand('fancyEditorSounds.audioHost.focus').then(() =>
      setTimeout(() => void vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'), 600));
  }, 3000);

  log.info('fancy-editor-sounds activated');
}

export function deactivate(): void {}
