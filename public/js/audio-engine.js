class SamplerEngine {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this._micPromise = null;
    // The take being recorded: { recorder, chunks, padId, seq, gen, done }.
    // Each take keeps its own recorder and chunks, so finishing one take can
    // never clobber the next (e.g. tapping pads quickly while one is decoding).
    this._take = null;
    this._seq = 0;
    this._gen = 0;
    this._latestTake = {};
    this.buffers = {};
    this.activeSources = {};
    this.mimeType = '';
  }

  // Only creates the AudioContext. The microphone is opened separately
  // (openMic) when record mode is switched on, so nothing prompts on page load
  // and the mic isn't held open while you're just playing.
  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) {
      this.mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find(t => MediaRecorder.isTypeSupported(t)) || '';
    }
    // Not awaited: before the first user gesture resume() just stays pending.
    this.ensure();
  }

  ensure() {
    // 'interrupted' (Safari after a call / backgrounding) needs a resume too.
    if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
      return this.ctx.resume().catch(() => {});
    }
    return Promise.resolve();
  }

  micOpen() {
    return !!this.stream && this.stream.getAudioTracks().some(t => t.readyState === 'live');
  }

  openMic() {
    if (this.micOpen()) return Promise.resolve(this.stream);
    if (!this._micPromise) {
      this._micPromise = Promise.resolve()
        .then(() => navigator.mediaDevices.getUserMedia({
          // Voice-call processing ruins music loops: noise suppression eats
          // sustained notes, auto gain pumps the level, and echo cancellation
          // makes Android route audio like a phone call (quieter, thinner).
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        }))
        .then((stream) => { this.stream = stream; return stream; })
        .finally(() => { this._micPromise = null; });
    }
    return this._micPromise;
  }

  closeMic() {
    if (this._take) return;
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
  }

  isRecording() {
    return this._take !== null;
  }

  recordingPad() {
    return this._take ? this._take.padId : null;
  }

  // Throws if the mic isn't available; the caller shows a message.
  startRecording(padId) {
    const recorder = new MediaRecorder(this.stream, this.mimeType ? { mimeType: this.mimeType } : {});
    const take = { recorder, chunks: [], padId, seq: ++this._seq, gen: this._gen, done: null };
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) take.chunks.push(e.data);
    };
    take.done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    this._latestTake[padId] = take.seq;
    this._take = take;
  }

  // Resolves to { pad, duration, blob }, or null if the take was discarded,
  // superseded, empty or undecodable. On null the pad keeps its old sound.
  async stopRecording(discard = false) {
    const take = this._take;
    if (!take) return null;
    this._take = null;
    if (take.recorder.state !== 'inactive') take.recorder.stop();
    await take.done;
    if (discard || take.chunks.length === 0) return null;

    const blob = new Blob(take.chunks, { type: take.recorder.mimeType || this.mimeType || 'audio/webm' });
    let buf;
    try {
      buf = await this.ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      return null;
    }
    // Pads were cleared, or this pad was re-recorded, while we were decoding.
    if (take.gen !== this._gen || this._latestTake[take.padId] !== take.seq) return null;
    this.buffers[take.padId] = buf;
    return { pad: take.padId, duration: buf.duration, blob };
  }

  // `when` is an absolute AudioContext time; 0 (the default) means "now".
  playPad(padId, loop = false, when = 0) {
    const buf = this.buffers[padId];
    if (!buf) return null;
    this.stopPad(padId);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    src.connect(this.ctx.destination);
    src.start(Math.max(when, this.ctx.currentTime), 0);
    this.activeSources[padId] = src;
    src.onended = () => {
      if (this.activeSources[padId] === src) delete this.activeSources[padId];
      src.disconnect();
    };
    return src;
  }

  stopPad(padId) {
    if (this.activeSources[padId]) {
      try { this.activeSources[padId].stop(); } catch {}
      delete this.activeSources[padId];
    }
  }

  stopAll() {
    for (const id of Object.keys(this.activeSources)) this.stopPad(id);
  }

  hasPad(padId) {
    return !!this.buffers[padId];
  }

  getDuration(padId) {
    return this.buffers[padId] ? this.buffers[padId].duration : 0;
  }

  clearPad(padId) {
    this.stopPad(padId);
    this._latestTake[padId] = -1;
    delete this.buffers[padId];
  }

  clearAll() {
    this._gen++;
    this.stopAll();
    this.buffers = {};
  }
}
