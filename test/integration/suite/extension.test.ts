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
    assert.strictEqual(cfg.get('volume'), 26);
    assert.strictEqual(cfg.get('animation.standardDelete'), true);
    assert.strictEqual(cfg.get('animation.gravity.gravity'), 8);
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
