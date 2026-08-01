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
