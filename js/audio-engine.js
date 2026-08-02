/* Audio playback, recording, and microphone lifecycle.
 *
 * Playback always runs through a gain stage and a hard limiter before it reaches
 * the speaker. This is a child-safety requirement, not a mixing nicety: the app
 * plays back through the speaker while a microphone may be live, which is a
 * textbook acoustic feedback path. The limiter caps how loud that can get, and
 * `duck()` mutes playback outright while recording so the loop can't form.
 *
 * The microphone is acquired lazily on the first recording and released after a
 * short idle period, so the browser's recording indicator is not lit for the
 * whole session.
 *
 * Signal chain:  source -> master gain -> limiter -> destination
 */

const MIC_IDLE_RELEASE_MS = 45000;

class SamplerEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.limiter = null;
    this.stream = null;
    this.recorder = null;
    this.mimeType = '';
    this.volume = 0.7;
    this.ducked = false;
    this.buffers = new Map(); // padId -> AudioBuffer
    this.sources = new Map(); // padId -> AudioBufferSourceNode
    this.onPadEnded = null;
    this._chunks = [];
    this._micIdleTimer = null;
  }

  /* Safe to call at load. The context starts suspended; `resume()` on the first
   * user gesture starts it. Building it early means built-in sounds are already
   * rendered and the very first tap makes a sound immediately. */
  start() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Web Audio is not supported in this browser');

    this.ctx = new AudioCtx();

    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.25;

    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;

    this.master.connect(this.limiter);
    this.limiter.connect(this.ctx.destination);

    this.mimeType =
      [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find((type) => window.MediaRecorder && MediaRecorder.isTypeSupported(type)) || '';
  }

  resume() {
    if (!this.ctx || this.ctx.state === 'running') return Promise.resolve();
    return this.ctx.resume().catch(() => {});
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master) this._rampMaster(this.volume);
  }

  /* Mute playback while recording so the mic can't pick up the speaker. */
  duck(on) {
    this.ducked = on;
    if (this.master) this._rampMaster(on ? 0 : this.volume);
  }

  _rampMaster(target) {
    const gain = this.master.gain;
    const now = this.ctx.currentTime;
    /* Hold the curve at its true current value before retargeting.
     * `gain.value` is not a substitute: the getter reports the last *rendered*
     * quantum, which goes stale whenever nothing is playing, so using it as the
     * ramp origin can step the gain audibly. */
    if (typeof gain.cancelAndHoldAtTime === 'function') {
      gain.cancelAndHoldAtTime(now);
    } else {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
    }
    gain.linearRampToValueAtTime(target, now + 0.05);
  }

  /* ─── Playback ─── */

  setBuffer(padId, buffer) {
    this.buffers.set(padId, buffer);
  }

  hasBuffer(padId) {
    return this.buffers.has(padId);
  }

  play(padId) {
    const buffer = this.buffers.get(padId);
    if (!buffer || !this.ctx) return null;

    this.stop(padId);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.master);
    src.onended = () => {
      if (this.sources.get(padId) !== src) return;
      this.sources.delete(padId);
      this.onPadEnded?.(padId);
    };
    this.sources.set(padId, src);
    src.start();
    return src;
  }

  /* Fire-and-forget playback for a buffer that isn't bound to a pad. Still goes
   * through the master gain, so it obeys the volume setting and the limiter. */
  playOnce(buffer) {
    if (!buffer || !this.ctx) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.master);
    src.start();
    return src;
  }

  /* Cleanup is left to `onended`, which fires for explicit stops too. Keeping a
   * single teardown path means the UI can't be left showing a pad as playing. */
  stop(padId) {
    const src = this.sources.get(padId);
    if (!src) return;
    try {
      src.stop();
    } catch {
      /* already stopped — onended has run or is about to */
    }
  }

  stopAll() {
    for (const padId of Array.from(this.sources.keys())) this.stop(padId);
  }

  /* ─── Microphone ─── */

  async ensureMic() {
    clearTimeout(this._micIdleTimer);
    const live = this.stream && this.stream.getAudioTracks().some((t) => t.readyState === 'live');
    if (live) return this.stream;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot record audio');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return this.stream;
  }

  releaseMic() {
    clearTimeout(this._micIdleTimer);
    if (!this.stream) return;
    this.stream.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  scheduleMicRelease(delay = MIC_IDLE_RELEASE_MS) {
    clearTimeout(this._micIdleTimer);
    this._micIdleTimer = setTimeout(() => this.releaseMic(), delay);
  }

  /* ─── Recording ─── */

  async startRecording() {
    const stream = await this.ensureMic();
    if (!window.MediaRecorder) throw new Error('This browser cannot record audio');
    this._chunks = [];
    this.recorder = new MediaRecorder(stream, this.mimeType ? { mimeType: this.mimeType } : {});
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this._chunks.push(e.data);
    };
    this.recorder.start();
  }

  isRecording() {
    return this.recorder !== null && this.recorder.state === 'recording';
  }

  /* Resolves with the encoded Blob, or null if nothing was captured. */
  stopRecording() {
    return new Promise((resolve) => {
      const rec = this.recorder;
      if (!rec || rec.state === 'inactive') {
        this.recorder = null;
        resolve(null);
        return;
      }
      rec.onstop = () => {
        this.recorder = null;
        if (!this._chunks.length) {
          resolve(null);
          return;
        }
        resolve(new Blob(this._chunks, { type: rec.mimeType || 'audio/webm' }));
      };
      rec.onerror = () => {
        this.recorder = null;
        resolve(null);
      };
      try {
        rec.stop();
      } catch {
        this.recorder = null;
        resolve(null);
      }
    });
  }

  async decodeBlob(blob) {
    const bytes = await blob.arrayBuffer();
    /* Older Safari only implements the callback form of decodeAudioData. */
    return new Promise((resolve, reject) => {
      const maybePromise = this.ctx.decodeAudioData(bytes, resolve, reject);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    });
  }
}
