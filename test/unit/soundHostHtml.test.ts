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
