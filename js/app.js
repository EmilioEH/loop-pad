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
};

const engine = new SamplerEngine();
const transport = new Transport(120);
const recorder = new Recorder(engine);

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let initError = null;

/* ─── INIT ─── */
document.addEventListener('DOMContentLoaded', async () => {
  try {
    await engine.init();
    $('#app').classList.add('ready');
  } catch (e) {
    initError = e;
    $('#helpBar').textContent = '⚠️ Microphone access required — tap ▶ to retry';
  }

  buildGrid();
  bindTransport();
  $('#helpBar').textContent = 'Tap ● to record, then tap a pad to capture sound';
});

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

/* ─── PAD INTERACTION ─── */
function onPadDown(id) {
  if (initError) {
    engine.init().then(() => { initError = null; $('#app').classList.add('ready'); }).catch(() => {});
    return;
  }

  engine.ensure();

  if (state.recording) {
    handleRecordTap(id);
  } else {
    handlePlayTap(id);
  }
}

function handleRecordTap(id) {
  if (engine.isRecording()) {
    const currentPad = engine.recordingPad();
    if (currentPad === id) {
      stopPadRecording(id);
    } else {
      stopPadRecording(currentPad).then(() => startPadRecording(id));
    }
  } else {
    startPadRecording(id);
  }
}

function startPadRecording(id) {
  engine.startRecording(id);
  const el = getPad(id);
  el.className = 'pad recording';
  el.querySelector('.label').textContent = '● REC';
  state.recStart = Date.now();

  if (transport.isPlaying) {
    // quantize recording start to next beat
  }

  clearInterval(state.recTimer);
  state.recTimer = setInterval(() => {
    const dur = ((Date.now() - state.recStart) / 1000).toFixed(1);
    el.querySelector('.dur').textContent = dur + 's';
  }, 100);
}

function stopPadRecording(id) {
  clearInterval(state.recTimer);
  return engine.stopRecording().then((result) => {
    const el = getPad(id);
    if (result) {
      el.className = 'pad recorded';
      el.querySelector('.label').textContent = `${+id + 1}`;
      el.querySelector('.dur').textContent = result.duration.toFixed(1) + 's';
      el.style.background = PAD_COLORS[id];
    } else {
      el.className = 'pad empty';
      el.querySelector('.label').textContent = `${+id + 1}`;
      el.querySelector('.dur').textContent = '';
    }
    if (state.recording) $('#helpBar').textContent = 'Tap another pad to record, or ● to stop';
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
  engine.playPad(id, loop);
  el.classList.add('playing');
  if (!loop) {
    el.querySelector('.dur').textContent = '▶';
    setTimeout(() => {
      el.querySelector('.dur').textContent = engine.getDuration(id).toFixed(1) + 's';
      el.classList.remove('playing');
    }, engine.getDuration(id) * 1000);
  }
}

/* ─── TRANSPORT ─── */
function bindTransport() {
  $('#playBtn').addEventListener('click', () => {
    engine.ensure();
    if (initError) {
      engine.init().then(() => { initError = null; $('#app').classList.add('ready'); }).catch(() => {});
      return;
    }
    if (transport.isPlaying) {
      transport.stop();
      if (!state.recording) stopAllLoops();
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

  $('#recBtn').addEventListener('click', () => {
    engine.ensure();
    if (initError) {
      engine.init().then(() => { initError = null; $('#app').classList.add('ready'); }).catch(() => {});
      return;
    }

    state.recording = recorder.toggle();
    $('#recBtn').classList.toggle('active', state.recording);
    $('#app').classList.toggle('recording', state.recording);

    if (state.recording) {
      $('#helpBar').textContent = 'Tap a pad to record sound';
    } else {
      if (engine.isRecording()) {
        stopPadRecording(engine.recordingPad());
      }
      $('#helpBar').textContent = 'Tap pads to play ● to record new sounds';
    }
  });

  $('#clrBtn').addEventListener('click', () => {
    engine.clearAll();
    $$('.pad').forEach(el => {
      el.className = 'pad empty';
      el.style.background = '';
      el.querySelector('.label').textContent = el.dataset.id * 1 + 1;
      el.querySelector('.dur').textContent = '';
      el.classList.remove('playing');
    });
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

function startAllLoops() {
  for (let i = 0; i < 9; i++) {
    if (engine.hasPad(i) && engine.recordingPad() !== i) {
      engine.playPad(i, state.loop);
      getPad(i)?.classList.add('playing');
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
