const PAD_COLORS = [
  '#e63946', '#00b4d8', '#adb5bd',
  '#7b2cbf', '#2d6a4f', '#52b788',
  '#ffb703', '#fb8500', '#e76f51',
];

const state = {
  recording: false,
  loop: true,
  selectedPad: null,
  recStart: 0,
  recTimer: null,
  recBusy: false,
};

const engine = new SamplerEngine();
const transport = new Transport(120);
const recorder = new Recorder(engine);

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let initError = null;

/* ─── INIT ─── */
document.addEventListener('DOMContentLoaded', () => {
  buildGrid();
  bindTransport();
  $('#helpBar').textContent = 'Tap ● to record, then tap a pad to capture sound';
  if (!audioReady()) {
    $('#helpBar').textContent = '⚠️ Audio isn’t available in this browser';
  }
});

// Mobile browsers only let audio start from a real gesture, and touch
// pointerdown doesn't count as one, so also resume on the gestures that do,
// and when coming back to the app.
['pointerup', 'touchend', 'keydown'].forEach((type) => {
  document.addEventListener(type, () => { if (engine.ctx) engine.ensure(); }, { passive: true });
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && engine.ctx) engine.ensure();
});

// Creates the AudioContext (retrying if it failed before) and resumes it.
function audioReady() {
  if (initError || !engine.ctx) {
    try {
      engine.init();
      initError = null;
      $('#app').classList.add('ready');
    } catch (e) {
      initError = e;
      return false;
    }
  }
  engine.ensure();
  return true;
}

function setHelp(text) {
  $('#helpBar').textContent = text;
}

/* ─── BUILD PAD GRID ─── */
function buildGrid() {
  const grid = $('#padGrid');
  for (let i = 0; i < 9; i++) {
    const btn = document.createElement('button');
    btn.className = 'pad empty';
    btn.dataset.id = i;
    btn.style.setProperty('--pad-color', PAD_COLORS[i]);
    btn.innerHTML = `<span class="label">${i + 1}</span><span class="dur"></span><span class="led"></span>`;
    btn.addEventListener('pointerdown', () => onPadDown(i));
    grid.appendChild(btn);
  }
}

function getPad(id) {
  return $(`.pad[data-id="${id}"]`);
}

// Draw a pad's idle look from what the engine actually holds.
function renderPad(id) {
  const el = getPad(id);
  const has = engine.hasPad(id);
  el.className = has ? 'pad recorded' : 'pad empty';
  el.style.background = has ? PAD_COLORS[id] : '';
  el.querySelector('.label').textContent = `${+id + 1}`;
  el.querySelector('.dur').textContent = has ? engine.getDuration(id).toFixed(1) + 's' : '';
}

/* ─── PAD INTERACTION ─── */
function onPadDown(id) {
  if (!audioReady()) return;

  if (state.recording) {
    handleRecordTap(id);
  } else {
    handlePlayTap(id);
  }
}

function handleRecordTap(id) {
  if (state.recBusy) return;
  if (engine.isRecording()) {
    const currentPad = engine.recordingPad();
    stopPadRecording(currentPad);
    // Start the next take right away instead of after the last one decodes,
    // so the start of the new take isn't cut off.
    if (currentPad !== id) startPadRecording(id);
  } else {
    startPadRecording(id);
  }
}

function startPadRecording(id) {
  // Don't let the pad's old sound keep looping into the new take.
  engine.stopPad(id);
  try {
    engine.startRecording(id);
  } catch {
    renderPad(id);
    setHelp('⚠️ Microphone unavailable — tap ● twice to reconnect');
    return;
  }
  const el = getPad(id);
  el.className = 'pad recording';
  el.querySelector('.label').textContent = '● REC';
  el.querySelector('.dur').textContent = '';
  state.recStart = Date.now();

  clearInterval(state.recTimer);
  state.recTimer = setInterval(() => {
    const dur = ((Date.now() - state.recStart) / 1000).toFixed(1);
    el.querySelector('.dur').textContent = dur + 's';
  }, 100);
}

function stopPadRecording(id) {
  clearInterval(state.recTimer);
  state.recTimer = null;
  return engine.stopRecording().then(() => {
    // If this pad is being recorded again already, leave its REC look alone.
    if (engine.recordingPad() !== id) renderPad(id);
    if (state.recording) setHelp('Tap another pad to record, or ● to stop');
  });
}

function handlePlayTap(id) {
  if (!engine.hasPad(id)) return;

  const el = getPad(id);
  if (engine.activeSources[id]) {
    engine.stopPad(id);
    el.classList.remove('playing');
    return;
  }

  const loop = transport.isPlaying && state.loop;
  playPadWithUI(id, loop);
}

// Start a pad and reset its look when that particular playback ends (or is
// stopped), rather than on a timer that could fire for a different playback.
function playPadWithUI(id, loop, when = 0) {
  const src = engine.playPad(id, loop, when);
  if (!src) return;
  const el = getPad(id);
  el.classList.add('playing');
  if (!loop) el.querySelector('.dur').textContent = '▶';
  src.addEventListener('ended', () => {
    // Replaced by a newer playback, cleared, or being re-recorded: not ours to reset.
    if (engine.activeSources[id] || !engine.hasPad(id) || engine.recordingPad() === id) return;
    el.classList.remove('playing');
    el.querySelector('.dur').textContent = engine.getDuration(id).toFixed(1) + 's';
  });
}

/* ─── TRANSPORT ─── */
function bindTransport() {
  $('#playBtn').addEventListener('click', () => {
    if (!audioReady()) return;
    if (transport.isPlaying) {
      transport.stop();
      stopAllLoops();
    } else {
      transport.play();
      startAllLoops();
    }
  });

  transport.onPlay = (playing) => {
    $('#playBtn').classList.toggle('active', playing);
  };

  transport.onTick = () => {
    if (!transport.isPlaying) return;
    // Pulse the playing pads for visual sync
    for (let i = 0; i < 9; i++) {
      if (engine.activeSources[i]) {
        const el = getPad(i);
        if (el) {
          el.classList.add('playing');
          setTimeout(() => el.classList.remove('playing'), 50);
        }
      }
    }
  };

  $('#recBtn').addEventListener('click', async () => {
    if (!audioReady() || state.recBusy) return;
    state.recBusy = true;
    try {
      if (!state.recording) {
        setHelp('Opening microphone…');
        try {
          await engine.openMic();
        } catch {
          setHelp('⚠️ Microphone access required — tap ● to retry');
          return;
        }
        setRecordMode(true);
        setHelp('Tap a pad to record sound');
      } else {
        setRecordMode(false);
        setHelp('Tap pads to play ● to record new sounds');
        if (engine.isRecording()) await stopPadRecording(engine.recordingPad());
        // Release the mic so the phone stops showing it in use and playback
        // goes back to normal media audio.
        engine.closeMic();
      }
    } finally {
      state.recBusy = false;
    }
  });

  $('#clrBtn').addEventListener('click', () => {
    if (engine.isRecording()) {
      clearInterval(state.recTimer);
      state.recTimer = null;
      engine.stopRecording(true);
    }
    engine.clearAll();
    $$('.pad').forEach(el => renderPad(+el.dataset.id));
    if (state.recording) setHelp('Tap a pad to record sound');
  });

  $('#loopToggle').addEventListener('change', (e) => {
    state.loop = e.target.checked;
    if (transport.isPlaying) {
      restartAllLoops();
    }
  });

  $('#bpmSlider').addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    transport.setBpm(val);
    $('#bpmDisplay').textContent = val;
  });
}

function setRecordMode(on) {
  state.recording = on;
  recorder.active = on;
  $('#recBtn').classList.toggle('active', on);
  $('#app').classList.toggle('recording', on);
}

function startAllLoops() {
  // One shared start time a moment ahead, so every loop starts on the same sample.
  const when = engine.ctx.currentTime + 0.05;
  for (let i = 0; i < 9; i++) {
    if (engine.hasPad(i) && engine.recordingPad() !== i) {
      playPadWithUI(i, state.loop, when);
    }
  }
}

function stopAllLoops() {
  engine.stopAll();
  $$('.pad').forEach(el => el.classList.remove('playing'));
}

function restartAllLoops() {
  stopAllLoops();
  startAllLoops();
}
