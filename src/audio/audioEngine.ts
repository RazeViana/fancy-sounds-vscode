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
    this.sink.post({ type: 'setMasterGain', gain: dbToLinear(baseVolumeDb(s.volume)) });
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
      group: action,
      gain: dbToLinear(db),
      playbackRate: opts?.playbackRate ?? 1,
      retrigger: !NO_RETRIGGER.has(action),
    });
  }

  playRaw(id: string, gainLinear: number, playbackRate: number): void {
    if (!this.ready || !this.sink) return;
    this.sink.post({ type: 'play', id, group: `raw:${id}`, gain: gainLinear, playbackRate, retrigger: true });
  }
}
