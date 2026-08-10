// @ts-check
(function () {
  // @ts-ignore
  const vscode = acquireVsCodeApi();
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {GainNode | null} */
  let masterGain = null;
  const assets = new Map();       // id -> base64 audio data
  const buffers = new Map();      // id -> AudioBuffer
  const activeByGroup = new Map(); // group -> { source, gain }
  const requestGenerationByGroup = new Map(); // group -> latest request generation
  let muted = false;
  let pendingMasterGain = 1;
  let ctxFailed = false;

  const post = (msg) => vscode.postMessage(msg);

  async function ensureCtx() {
    if (ctxFailed) return false;
    if (!ctx) {
      try {
        // @ts-ignore
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        masterGain = ctx.createGain();
        masterGain.gain.value = pendingMasterGain;
        masterGain.connect(ctx.destination);
      } catch (e) {
        ctxFailed = true;
        post({ type: 'log', level: 'error', message: 'AudioContext construction failed: ' + String(e) });
        return false;
      }
    }
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch (e) {
        post({ type: 'log', level: 'warn', message: 'AudioContext resume failed: ' + String(e) });
        return false;
      }
    }
    return ctx.state === 'running';
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  async function decodeAsset(asset) {
    if (!await ensureCtx()) {
      post({ type: 'decodeResult', id: asset.id, ok: false, error: 'no AudioContext' });
      return;
    }
    try {
      const buf = await ctx.decodeAudioData(base64ToArrayBuffer(asset.base64));
      buffers.set(asset.id, buf);
      post({ type: 'decodeResult', id: asset.id, ok: true });
    } catch (e) {
      post({ type: 'decodeResult', id: asset.id, ok: false, error: String(e) });
    }
    updateStatus();
  }

  function stopVoice(voice) {
    try { voice.source.stop(); } catch (e) { /* source already stopped */ }
    try { voice.source.disconnect(); } catch (e) { /* source already disconnected */ }
    try { voice.gain.disconnect(); } catch (e) { /* gain already disconnected */ }
  }

  async function play(msg) {
    if (muted) return;
    const generation = (requestGenerationByGroup.get(msg.group) || 0) + 1;
    requestGenerationByGroup.set(msg.group, generation);
    if (!await ensureCtx() || requestGenerationByGroup.get(msg.group) !== generation) return;
    if (!buffers.has(msg.id)) {
      const base64 = assets.get(msg.id);
      if (!base64) return;
      await decodeAsset({ id: msg.id, base64 });
    }
    if (requestGenerationByGroup.get(msg.group) !== generation) return;
    const buf = buffers.get(msg.id);
    if (!buf || !ctx || !masterGain) return;
    const current = activeByGroup.get(msg.group);
    if (current && !msg.retrigger) return;
    if (current) stopVoice(current);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = msg.playbackRate;
    const g = ctx.createGain();
    g.gain.value = msg.gain;
    src.connect(g);
    g.connect(masterGain);
    src.onended = () => {
      if (activeByGroup.get(msg.group)?.source === src) activeByGroup.delete(msg.group);
      try { src.disconnect(); g.disconnect(); } catch (e) { /* already disconnected */ }
    };
    activeByGroup.set(msg.group, { source: src, gain: g });
    src.start();
  }

  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  function updateStatus() {
    $('status').textContent = muted ? 'muted' : `${assets.size} sounds ready`;
    $('mute').textContent = muted ? '🔇' : '🔊';
  }

  window.addEventListener('message', (e) => {
    const msg = e.data;
    switch (msg.type) {
      case 'init':
        assets.clear();
        buffers.clear();
        for (const voice of activeByGroup.values()) stopVoice(voice);
        activeByGroup.clear();
        for (const [group, generation] of requestGenerationByGroup) {
          requestGenerationByGroup.set(group, generation + 1);
        }
        pendingMasterGain = msg.masterGain;
        if (masterGain) masterGain.gain.value = msg.masterGain;
        muted = msg.muted;
        for (const a of msg.sounds) assets.set(a.id, a.base64);
        updateStatus();
        break;
      case 'upsertSounds':
        for (const a of msg.sounds) {
          assets.set(a.id, a.base64);
          buffers.delete(a.id);
        }
        updateStatus();
        break;
      case 'play': void play(msg); break;
      case 'setMasterGain':
        pendingMasterGain = msg.gain;
        if (masterGain) masterGain.gain.value = msg.gain;
        break;
      case 'setMuted': muted = msg.muted; updateStatus(); break;
    }
  });

  window.addEventListener('DOMContentLoaded', () => {
    $('mute').addEventListener('click', () => post({ type: 'toggleMuteRequest' }));
    updateStatus();
    post({ type: 'ready' });
  });
})();
