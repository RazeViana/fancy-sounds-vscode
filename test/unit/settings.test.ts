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

    const offBreakpoint = readSettingsFrom(getterWith({ 'interface.sounds.breakpointToggle': false }));
    assert.strictEqual(isActionEnabled(offBreakpoint, 'uiBreakpointOn'), false);
    assert.strictEqual(isActionEnabled(offBreakpoint, 'uiBreakpointOff'), false);
    assert.strictEqual(isActionEnabled(offBreakpoint, 'uiToggleOn'), true);
  });
});
