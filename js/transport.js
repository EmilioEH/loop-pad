class Transport {
  constructor(bpm = 120) {
    this.bpm = bpm;
    this.isPlaying = false;
    this._timer = null;
    this.onTick = null;
    this.onPlay = null;
  }

  setBpm(bpm) {
    this.bpm = Math.max(40, Math.min(240, bpm));
  }

  interval() {
    return 60000 / this.bpm / 4;
  }

  play() {
    if (this.isPlaying) return;
    this.isPlaying = true;
    this._schedule();
    this.onPlay?.(true);
  }

  stop() {
    this.isPlaying = false;
    clearTimeout(this._timer);
    this._timer = null;
    this.onPlay?.(false);
  }

  _schedule() {
    if (!this.isPlaying) return;
    this.onTick?.();
    this._timer = setTimeout(() => this._schedule(), this.interval());
  }
}
