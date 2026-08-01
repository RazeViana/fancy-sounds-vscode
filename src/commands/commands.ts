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
