import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ActionId, SOUND_TABLE } from './actions';
import { readSettingsFrom, FancySettings } from './settings';
import { AudioEngine } from './audio/audioEngine';
import { AudioBackendCoordinator } from './audio/audioBackend';
import { LoadedSoundAsset, SoundBank } from './audio/soundBank';
import { SoundHostViewProvider } from './audio/soundHostView';
import { WebviewToHostMessage } from './audio/messages';
import { MiniaudioHost } from './audio/miniaudioHost';
import { NativeAudioHost, resolveNativeAudioHostPath } from './audio/nativeAudioHost';
import { NativeAssetFailure } from './audio/nativeProtocol';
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
  let currentAssets: LoadedSoundAsset[] = [];
  let currentMapping: Partial<Record<ActionId, string[]>> = {};
  let nativeHost: NativeAudioHost | undefined;
  let nativeInitialization: Promise<void> | undefined;
  let nativeFailureReported = false;

  function postWebviewInit(): void {
    provider.post({
      type: 'init',
      sounds: currentAssets.map(({ id, base64 }) => ({ id, base64 })),
      masterGain: engine.masterGainLinear(),
      muted: !settings.enabled,
    });
  }

  function mergeCurrentAssets(assets: LoadedSoundAsset[]): void {
    const byId = new Map(currentAssets.map((asset) => [asset.id, asset]));
    for (const asset of assets) byId.set(asset.id, asset);
    currentAssets = [...byId.values()];
  }

  async function rebuildSoundBank(): Promise<LoadedSoundAsset[]> {
    const { assets, mapping } = await bank.buildAssets(settings);
    currentAssets = assets;
    currentMapping = mapping;
    engine.setMapping(currentMapping);
    postWebviewInit();
    return assets;
  }

  async function replaceCustomWithDefault(action: ActionId): Promise<boolean> {
    const { assets, ids } = await bank.buildDefaultAssetsFor(action);
    if (ids.length === 0) return false;
    const customPrefix = `c:${action}#`;
    currentAssets = currentAssets.filter((asset) => !asset.id.startsWith(customPrefix));
    mergeCurrentAssets(assets);
    currentMapping = { ...currentMapping, [action]: ids };
    engine.setMapping(currentMapping);
    provider.post({
      type: 'upsertSounds',
      sounds: assets.map(({ id, base64 }) => ({ id, base64 })),
    });
    return true;
  }

  function actionFromCustomId(id: string): ActionId | undefined {
    const hash = id.indexOf('#', 2);
    if (!id.startsWith('c:') || hash < 0) return undefined;
    const action = id.slice(2, hash);
    return Object.prototype.hasOwnProperty.call(SOUND_TABLE, action)
      ? action as ActionId
      : undefined;
  }

  async function handleAssetFailures(
    failures: NativeAssetFailure[],
    reloadNative: boolean,
  ): Promise<void> {
    const fallbackActions = new Set<ActionId>();
    for (const failure of failures) {
      if (warnedDecodes.has(failure.id)) continue;
      warnedDecodes.add(failure.id);
      log.warn(`decode failed for ${failure.id}: ${failure.message}`);
      const action = actionFromCustomId(failure.id);
      if (action) {
        fallbackActions.add(action);
        void vscode.window.showWarningMessage(
          `Fancy Editor Sounds: could not decode the custom sound for '${action}'. Using the default.`);
      } else if (failure.id.startsWith('p:')) {
        void vscode.window.showWarningMessage(
          `Fancy Editor Sounds: could not decode custom sound (${failure.id}). Using the default.`);
      }
    }

    let mappingChanged = false;
    for (const action of fallbackActions) {
      try {
        mappingChanged = await replaceCustomWithDefault(action) || mappingChanged;
      } catch (error) {
        log.error(`failed to build default assets for ${action}: ${String(error)}`);
      }
    }

    if (mappingChanged && reloadNative && nativeHost) {
      const retry = await nativeHost.setAssets(currentAssets);
      await handleAssetFailures(retry.failed, false);
    }
  }

  function reportNativeFailure(error: unknown): void {
    if (nativeFailureReported) return;
    nativeFailureReported = true;
    const message = error instanceof Error ? error.message : String(error);
    log.warn(`Native audio unavailable; using webview fallback: ${message}`);
    void vscode.window.showWarningMessage(
      'Fancy Editor Sounds: native audio stopped, so the extension switched to its webview fallback.');
    backend.nativeFailed();
  }

  async function reloadAllAssets(): Promise<void> {
    const assets = await rebuildSoundBank();
    if (!nativeHost) return;
    const result = await nativeHost.setAssets(assets);
    await handleAssetFailures(result.failed, true);
  }

  const provider = new SoundHostViewProvider({
    extensionUri: context.extensionUri,
    log,
    onDisposed: () => backend.webviewDisposed(),
    onMessage: (msg: WebviewToHostMessage) => {
      switch (msg.type) {
        case 'ready':
          backend.webviewReady({ post: (m) => provider.post(m) });
          postWebviewInit();
          break;
        case 'decodeResult':
          if (!msg.ok) void handleAssetFailures(
            [{ id: msg.id, message: msg.error ?? 'unknown' }], true).catch((error) =>
            log.error(`failed to apply audio fallback: ${String(error)}`));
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

  const initialAssetsPromise = rebuildSoundBank();
  const nativeExecutable = resolveNativeAudioHostPath(
    context.extensionPath, process.platform, process.arch);
  if (nativeExecutable) {
    nativeHost = new MiniaudioHost({
      executablePath: nativeExecutable,
      log,
      onPermanentFailure: reportNativeFailure,
    });
  }

  if (nativeHost) {
    const host = nativeHost;
    context.subscriptions.push({ dispose: () => host.dispose() });
    const hostStartPromise = host.start();
    nativeInitialization = Promise.all([initialAssetsPromise, hostStartPromise]).then(async ([initialAssets]) => {
      const result = await host.setAssets(initialAssets);
      await handleAssetFailures(result.failed, true);
      backend.nativeReady(host);
      log.info(`${process.platform}-${process.arch} native audio host ready`);
    });
    void nativeInitialization.catch(reportNativeFailure);
  } else {
    void initialAssetsPromise.catch((error) =>
      log.error(`failed to build sound bank: ${String(error)}`));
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
      mergeCurrentAssets(assets);
      provider.post({
        type: 'upsertSounds',
        sounds: assets.map(({ id, base64 }) => ({ id, base64 })),
      });
      const host = nativeHost;
      if (host) {
        void host.upsertAssets(assets).then((result) =>
          handleAssetFailures(result.failed, false)).catch((error) =>
          log.warn(`native preview asset failed: ${String(error)}`));
      }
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
    provider.post({ type: 'setMasterGain', gain: engine.masterGainLinear() });
    provider.post({ type: 'setMuted', muted: !settings.enabled });
    deleteAnimator.updateSettings(settings);
    refreshStatus();
    if (customChanged && engine.ready) {
      const initialization = nativeInitialization?.catch(() => undefined) ?? Promise.resolve();
      void initialization.then(() => reloadAllAssets()).catch((error) =>
        log.error(`failed to reload sound bank: ${String(error)}`));
    }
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
