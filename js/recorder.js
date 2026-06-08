class Recorder {
  constructor(engine) {
    this.engine = engine;
    this.active = false;
  }

  toggle() {
    this.active = !this.active;
    return this.active;
  }

  stop() {
    this.active = false;
    if (this.engine.isRecording()) {
      return this.engine.stopRecording();
    }
    return Promise.resolve(null);
  }
}
