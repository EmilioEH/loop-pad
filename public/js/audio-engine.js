class SamplerEngine {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.recorder = null;
    this._chunks = [];
    this._recordingPad = null;
    this._resolveStop = null;
    this.buffers = {};
    this.activeSources = {};
    this.mimeType = '';
  }

  async init() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx.resume();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    this.mimeType = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
    ].find(t => MediaRecorder.isTypeSupported(t)) || '';
  }

  ensure() {
    if (this.ctx.state === 'suspended') return this.ctx.resume();
    return Promise.resolve();
  }

  isRecording() {
    return this.recorder !== null && this.recorder.state === 'recording';
  }

  recordingPad() {
    return this._recordingPad;
  }

  startRecording(padId) {
    this._chunks = [];
    this.recorder = new MediaRecorder(this.stream, this.mimeType ? { mimeType: this.mimeType } : {});
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this._chunks.push(e.data);
    };
    this._recordingPad = padId;
    this.recorder.start();
  }

  stopRecording() {
    return new Promise((resolve) => {
      if (!this.recorder || this.recorder.state === 'inactive') {
        resolve(null);
        return;
      }
      this.recorder.onstop = async () => {
        const blob = new Blob(this._chunks, { type: this.recorder.mimeType || 'audio/webm' });
        const padId = this._recordingPad;
        this._recordingPad = null;
        this.recorder = null;
        try {
          const ab = await blob.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(ab);
          this.buffers[padId] = buf;
          resolve({ pad: padId, duration: buf.duration, blob });
        } catch {
          resolve(null);
        }
      };
      this.recorder.stop();
    });
  }

  playPad(padId, loop = false, startTime = 0) {
    const buf = this.buffers[padId];
    if (!buf) return null;
    this.stopPad(padId);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    const t = this.ctx.currentTime;
    src.start(t + startTime, 0);
    src.connect(this.ctx.destination);
    this.activeSources[padId] = src;
    src.onended = () => {
      if (this.activeSources[padId] === src) delete this.activeSources[padId];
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
    delete this.buffers[padId];
  }

  clearAll() {
    this.stopAll();
    this.buffers = {};
  }
}
