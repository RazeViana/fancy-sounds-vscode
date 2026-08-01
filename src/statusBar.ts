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
