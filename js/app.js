/* Sound Buttons — a sound toy for ages 3-6.
 *
 * Interaction model, in full:
 *
 *     Tap a button      -> it plays a sound
 *     Hold a button     -> it records while you hold, and plays back on release
 *
 * That is the whole thing. There are no modes, no transport, and no text a child
 * has to read. Every button makes a sound from the very first launch, so the app
 * is never in a state where tapping does nothing.
 *
 * Anything destructive or configurable lives behind a parent gate.
 */

/* Gesture timings, in milliseconds. Grouped in one mutable object rather than
 * inlined as constants so tests can retune them: assertions like "not recording
 * yet" are otherwise racing a fixed 450ms deadline against however long a loaded
 * CI runner takes to answer, which is exactly how a suite becomes flaky. */
const TIMING = {
  holdToRecord: 450, // shorter than this is a tap, not a hold
  maxRecord: 5000,
  minRecord: 300, // discard fumbles that would just be a click
  idleHintEvery: 3500,
  idleHintFor: 20000, // stop hinting after this long; never nag
};

const DEFAULT_SETTINGS = { padCount: 6, volume: 0.7 };

const engine = new SamplerEngine();
const settings = PadStore.loadSettings(DEFAULT_SETTINGS);

/* One entry per visible button. `custom` means the child recorded over it. */
const pads = [];

/* The in-flight press, if any. Exactly one button can be pressed at a time —
 * small children rest their whole hand on the screen, and multi-touch here would
 * mean recording two pads at once. */
let press = null;
/* True while a recording is being decoded and saved. Blocks new presses. */
let busy = false;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ─── Init ─── */

document.addEventListener('DOMContentLoaded', async () => {
  try {
    engine.start();
  } catch (err) {
    fatal('This browser cannot play audio.', err);
    return;
  }
  engine.setVolume(settings.volume);
  engine.onPadEnded = (padId) => padEl(padId)?.classList.remove('playing');

  buildPads();
  bindChrome();

  /* Built-in sounds first so the grid is playable immediately, then swap in any
   * saved recordings as they decode. */
  await restoreRecordings();
  syncCelebrated();
  startIdleHint();
});

function buildPads() {
  const count = settings.padCount;
  const grid = $('#padGrid');
  grid.dataset.count = count;
  grid.textContent = '';
  pads.length = 0;

  for (let id = 0; id < count; id++) {
    const def = SOUND_DEFS[id];
    pads.push({ id, def, custom: false });
    engine.setBuffer(id, renderSound(engine.ctx, def));
    grid.appendChild(createPadElement(id, def));
  }
}

function createPadElement(id, def) {
  const el = document.createElement('button');
  el.className = 'pad';
  el.dataset.id = id;
  el.style.setProperty('--pad-color', def.color);
  el.innerHTML =
    `<span class="icon">${def.icon}</span>` +
    `<span class="mic-overlay" aria-hidden="true">🎤</span>` +
    `<span class="badge" aria-hidden="true">🎤</span>` +
    `<span class="recbar"><i></i></span>`;

  el.addEventListener('pointerdown', (e) => onPointerDown(e, id));
  el.addEventListener('pointerup', endPress);
  el.addEventListener('pointercancel', endPress);
  /* A long press is our record gesture, so suppress the platform's own
   * long-press behaviours (context menu, text selection, image drag). */
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('dragstart', (e) => e.preventDefault());

  updatePadLabel(el, id, def, false);
  return el;
}

function padEl(id) {
  return $(`.pad[data-id="${id}"]`);
}

function updatePadLabel(el, id, def, custom) {
  el.classList.toggle('custom', custom);
  el.setAttribute(
    'aria-label',
    custom ? `${def.name} button, your recording` : `${def.name} button`
  );
}

async function restoreRecordings() {
  let saved;
  try {
    saved = await PadStore.loadAll();
  } catch {
    return;
  }
  for (const [id, blob] of saved) {
    if (id < 0 || id >= pads.length) continue;
    try {
      engine.setBuffer(id, await engine.decodeBlob(blob));
      pads[id].custom = true;
      updatePadLabel(padEl(id), id, pads[id].def, true);
    } catch {
      /* Unreadable recording — drop it and keep the built-in sound. */
      PadStore.removePad(id);
    }
  }
}

/* ─── The press gesture ─── */

function onPointerDown(e, id) {
  if (press || busy) return;
  e.preventDefault();
  stopIdleHint(); // the child has found the buttons; stop pointing at them

  const el = padEl(id);
  /* Pointer capture keeps the gesture alive if a small finger slides off the
   * button mid-hold, and guarantees we get the matching pointerup. */
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    /* not fatal — we still get pointerup in the common case */
  }

  engine.resume();
  press = { id, el, pointerId: e.pointerId, armed: false, recording: false };
  el.classList.add('pressed');
  press.holdTimer = setTimeout(() => beginRecording(press), TIMING.holdToRecord);
}

function endPress(e) {
  if (!press) return;
  if (e && e.pointerId !== undefined && e.pointerId !== press.pointerId) return;

  const current = press;
  press = null;
  clearTimeout(current.holdTimer);
  clearTimeout(current.maxTimer);
  current.el.classList.remove('pressed', 'arming');

  if (current.recording) {
    finishRecording(current);
  } else if (current.armed) {
    /* Released while the mic was still being acquired. `beginRecording` sees
     * that `press` has moved on and tears its own recorder down. */
    current.cancelled = true;
  } else {
    playPad(current.id);
  }
}

async function beginRecording(current) {
  if (press !== current) return;

  current.armed = true;
  current.el.classList.add('arming');
  engine.stopAll();
  engine.duck(true); // no speaker output while the mic is live

  let started = true;
  try {
    await engine.startRecording();
  } catch (err) {
    started = false;
    reportMicProblem(err);
  }

  /* The mic prompt can take seconds on first use; the child may have let go. */
  if (!started || current.cancelled || press !== current) {
    if (started) await engine.stopRecording();
    engine.duck(false);
    engine.scheduleMicRelease();
    current.el.classList.remove('pressed', 'arming');
    if (press === current) press = null;
    return;
  }

  current.recording = true;
  current.recordStart = performance.now();
  current.el.classList.remove('arming');
  current.el.classList.add('recording');
  startRecordBar(current.el);
  announce('Recording');

  current.maxTimer = setTimeout(endPress, TIMING.maxRecord);
}

async function finishRecording(current) {
  busy = true;
  const held = performance.now() - current.recordStart;
  current.el.classList.remove('recording');
  stopRecordBar(current.el);

  try {
    const blob = await engine.stopRecording();
    engine.duck(false);
    engine.scheduleMicRelease();

    if (!blob || held < TIMING.minRecord) {
      /* Too brief to be intentional. Play the existing sound so the press still
       * produces a response rather than silently doing nothing. */
      playPad(current.id);
      return;
    }

    const buffer = await engine.decodeBlob(blob);
    engine.setBuffer(current.id, buffer);
    pads[current.id].custom = true;
    updatePadLabel(current.el, current.id, pads[current.id].def, true);
    await PadStore.savePad(current.id, blob);

    announce('Saved your sound');
    playPad(current.id); // immediate payoff: hear it back straight away
    maybeCelebrate();
  } catch (err) {
    console.warn('Could not save that recording', err);
    engine.duck(false);
    flash(current.el, 'shake');
    announce("That recording didn't work. Try again.");
  } finally {
    busy = false;
  }
}

/* Marked `!important` so it survives the prefers-reduced-motion reset in the
 * stylesheet: this bar tells a child how much recording time is left, which is
 * information rather than decoration. */
function startRecordBar(el) {
  const bar = el.querySelector('.recbar i');
  bar.style.setProperty('transition', 'none', 'important');
  bar.style.width = '0%';
  /* Force a reflow so the transition starts from zero every time. */
  void bar.offsetWidth;
  bar.style.setProperty('transition', `width ${TIMING.maxRecord}ms linear`, 'important');
  bar.style.width = '100%';
}

function stopRecordBar(el) {
  const bar = el.querySelector('.recbar i');
  bar.style.setProperty('transition', 'none', 'important');
  bar.style.width = '0%';
}

/* ─── Playback ─── */

function playPad(id) {
  engine.resume();
  const src = engine.play(id);
  if (!src) return;
  const el = padEl(id);
  el.classList.add('playing');
  flash(el, 'pop');
  burst(el);
}

/* ─── Idle hint ─── */

/* Pre-readers work out what is interactive from motion, so the buttons wave once
 * in a while just after launch. It is deliberately visual-only and time-boxed:
 * a toy aimed at a three-year-old should signal "you can touch me", then stop.
 * It never makes a sound and never resumes once the child has touched anything. */
let idleHintTimer = null;
let idleHintUntil = 0;

function startIdleHint() {
  if (reduceMotion) return;
  idleHintUntil = performance.now() + TIMING.idleHintFor;
  scheduleIdleHint();
}

function scheduleIdleHint() {
  clearTimeout(idleHintTimer);
  idleHintTimer = setTimeout(() => {
    if (performance.now() > idleHintUntil || !pads.length) return;
    flash(padEl(pads[Math.floor(Math.random() * pads.length)].id), 'wiggle');
    scheduleIdleHint();
  }, TIMING.idleHintEvery);
}

function stopIdleHint() {
  clearTimeout(idleHintTimer);
  idleHintTimer = null;
  idleHintUntil = 0;
}

/* ─── Celebration ─── */

let celebrated = false;

function allButtonsFilled() {
  return pads.length > 0 && pads.every((pad) => pad.custom);
}

/* Match the flag to reality after a load, a deletion, or an undo, so the
 * celebration only ever fires on the recording that completes the set. */
function syncCelebrated() {
  celebrated = allButtonsFilled();
}

/* Fires once when the last empty button gets a recording. This is the app's only
 * sense of an ending, and it exists to give a natural stopping point rather than
 * to pull anyone back for another round. */
function maybeCelebrate() {
  if (!allButtonsFilled()) {
    celebrated = false;
    return;
  }
  if (celebrated) return;
  celebrated = true;

  announce('You filled every button!');
  engine.playOnce(renderSound(engine.ctx, FANFARE_DEF));
  pads.forEach((pad, i) => {
    setTimeout(() => {
      const el = padEl(pad.id);
      if (!el) return;
      flash(el, 'pop');
      burst(el);
    }, i * 90);
  });
}

/* ─── Feedback ─── */

function burst(el) {
  if (reduceMotion) return;
  for (let i = 0; i < 6; i++) {
    const spark = document.createElement('span');
    spark.className = 'spark';
    spark.style.setProperty('--dx', `${(Math.random() * 2 - 1) * 70}px`);
    spark.style.setProperty('--dy', `${-40 - Math.random() * 60}px`);
    spark.style.setProperty('--delay', `${i * 25}ms`);
    spark.addEventListener('animationend', () => spark.remove());
    el.appendChild(spark);
  }
}

function flash(el, className) {
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  el.addEventListener('animationend', () => el.classList.remove(className), { once: true });
}

function announce(text) {
  $('#live').textContent = text;
}

/* Spoken instructions, for children who can't read yet. Progressive
 * enhancement — silently absent if the browser has no speech synthesis. */
function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return false;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.85;
    utterance.pitch = 1.15;
    speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

function reportMicProblem(err) {
  console.warn('Microphone unavailable', err);
  announce('Recording needs microphone permission.');
  speak('I need permission to use the microphone.');
}

function fatal(message, err) {
  console.error(message, err);
  const grid = $('#padGrid');
  if (grid) grid.innerHTML = `<p class="fatal">${message}</p>`;
}

/* ─── Chrome: help, parent gate, parent settings ─── */

function bindChrome() {
  $('#helpBtn').addEventListener('click', () => {
    engine.resume();
    speak('Tap a button to hear a sound. Hold a button to record your own!');
    announce('Tap a button to hear a sound. Hold a button to record your own.');
    demonstrate();
  });

  $('#parentBtn').addEventListener('click', openGate);

  $$('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeOverlay($(`#${btn.dataset.close}`)));
  });

  $('#volumeSlider').value = Math.round(settings.volume * 100);
  $('#volumeSlider').addEventListener('input', (e) => {
    settings.volume = Number(e.target.value) / 100;
    engine.setVolume(settings.volume);
    PadStore.saveSettings(settings);
  });

  $$('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setPadCount(Number(btn.dataset.size)));
  });
  syncSizeButtons();

  $('#restoreAllBtn').addEventListener('click', restoreAll);
  $('#undoBtn').addEventListener('click', undoRestore);

  /* Don't hold the microphone while the app is in the background. */
  window.addEventListener('pagehide', () => engine.releaseMic());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) engine.releaseMic();
  });
}

/* Wiggle each button in turn so a pre-reader can see what's tappable. */
function demonstrate() {
  if (reduceMotion) return;
  pads.forEach((pad, i) => {
    setTimeout(() => flash(padEl(pad.id), 'wiggle'), i * 140);
  });
}

function setPadCount(count) {
  if (count === settings.padCount) return;
  settings.padCount = count;
  PadStore.saveSettings(settings);
  engine.stopAll();
  buildPads();
  restoreRecordings().then(() => {
    syncCelebrated();
    refreshRecordingsSection();
  });
  syncSizeButtons();
  refreshRecordingsSection();
}

function syncSizeButtons() {
  $$('.seg-btn').forEach((btn) => {
    const active = Number(btn.dataset.size) === settings.padCount;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

/* ─── Parent gate ─── */

let gateAnswer = 0;
let gateEntry = '';

function openGate() {
  const a = 3 + Math.floor(Math.random() * 7);
  const b = 3 + Math.floor(Math.random() * 7);
  gateAnswer = a * b;
  gateEntry = '';
  $('#gateQuestion').textContent = `${a} × ${b}`;
  $('#gateAnswer').textContent = ' ';
  buildGateKeys();
  openOverlay($('#gate'));
}

function buildGateKeys() {
  const keys = $('#gateKeys');
  if (keys.childElementCount) return;
  for (let n = 1; n <= 9; n++) keys.appendChild(gateKey(String(n)));
  keys.appendChild(gateKey('←'));
  keys.appendChild(gateKey('0'));
  keys.appendChild(gateKey('OK'));
}

function gateKey(label) {
  const btn = document.createElement('button');
  btn.className = 'gate-key';
  btn.textContent = label;
  btn.addEventListener('click', () => onGateKey(label));
  return btn;
}

function onGateKey(label) {
  if (label === '←') gateEntry = gateEntry.slice(0, -1);
  else if (label === 'OK') return submitGate();
  else if (gateEntry.length < 3) gateEntry += label;
  $('#gateAnswer').textContent = gateEntry || ' ';
}

function submitGate() {
  if (Number(gateEntry) === gateAnswer) {
    closeOverlay($('#gate'));
    refreshRecordingsSection();
    openOverlay($('#parentPanel'));
  } else {
    gateEntry = '';
    $('#gateAnswer').textContent = ' ';
    flash($('#gate .sheet'), 'shake');
  }
}

/* ─── Parent panel: recordings ─── */

function renderRecordingList() {
  const list = $('#recordingList');
  const hint = $('#recordingsHint');
  list.textContent = '';

  const recorded = pads.filter((pad) => pad.custom);
  hint.textContent = recorded.length
    ? 'Tap a button below to delete that recording and bring back its original sound.'
    : 'No recordings yet. Hold a button on the main screen to record one.';
  $('#restoreAllBtn').disabled = recorded.length === 0;

  recorded.forEach((pad) => {
    const btn = document.createElement('button');
    btn.className = 'rec-chip';
    btn.style.setProperty('--pad-color', pad.def.color);
    btn.innerHTML = `<span>${pad.def.icon}</span> ${pad.def.name} <span class="x">✕</span>`;
    btn.setAttribute('aria-label', `Delete the recording on the ${pad.def.name} button`);
    btn.addEventListener('click', () => restorePad(pad.id));
    list.appendChild(btn);
  });
}

/* Deleting a recording is the one irreversible thing a grown-up can do here, so
 * the deleted blobs are held in memory until the panel closes. */
let undoState = null;

async function restorePad(id) {
  const blob = await PadStore.getPad(id);
  await revertPads([id]);
  undoState = blob ? [{ id, blob }] : null;
  refreshRecordingsSection();
}

async function restoreAll() {
  const saved = await PadStore.loadAll();
  await revertPads(pads.map((pad) => pad.id));
  const entries = [...saved].map(([id, blob]) => ({ id, blob }));
  undoState = entries.length ? entries : null;
  refreshRecordingsSection();
}

async function revertPads(ids) {
  for (const id of ids) {
    if (!pads[id]) continue;
    engine.stop(id);
    engine.setBuffer(id, renderSound(engine.ctx, pads[id].def));
    pads[id].custom = false;
    updatePadLabel(padEl(id), id, pads[id].def, false);
    await PadStore.removePad(id);
  }
  syncCelebrated();
}

async function undoRestore() {
  if (!undoState) return;
  for (const { id, blob } of undoState) {
    if (!pads[id]) continue;
    try {
      engine.setBuffer(id, await engine.decodeBlob(blob));
      pads[id].custom = true;
      updatePadLabel(padEl(id), id, pads[id].def, true);
      await PadStore.savePad(id, blob);
    } catch (err) {
      console.warn('Could not undo that deletion', err);
    }
  }
  undoState = null;
  syncCelebrated();
  refreshRecordingsSection();
}

function refreshRecordingsSection() {
  renderRecordingList();
  $('#undoBtn').hidden = !undoState;
  keepFocusInDialog();
}

/* Deleting the last recording disables or removes the control that was just
 * activated, which drops focus to <body> and strands a keyboard user outside
 * the dialog. Pull focus back in whenever that happens. */
function keepFocusInDialog() {
  if (!activeOverlay) return;
  const active = document.activeElement;
  if (active && active !== document.body && activeOverlay.contains(active) && !active.disabled) return;
  focusables(activeOverlay)[0]?.focus();
}

/* ─── Overlays ─── */

let lastFocused = null;
let activeOverlay = null;

function openOverlay(el) {
  lastFocused = document.activeElement;
  activeOverlay = el;
  el.hidden = false;
  /* Keep the pad grid out of the tab order and away from assistive tech while a
   * dialog is up — otherwise the gate is trivially tabbed past. */
  $('#app').inert = true;
  /* Bound to the document rather than the overlay: focus can legitimately end up
   * on <body> (see `keepFocusInDialog`), and a listener on the overlay would
   * never see those key events. */
  document.addEventListener('keydown', onOverlayKeydown, true);
  focusables(el)[0]?.focus();
}

function closeOverlay(el) {
  el.hidden = true;
  if (activeOverlay === el) {
    activeOverlay = null;
    document.removeEventListener('keydown', onOverlayKeydown, true);
  }
  if (!$$('.overlay').some((o) => !o.hidden)) $('#app').inert = false;
  if (el === $('#parentPanel')) undoState = null;
  lastFocused?.focus?.();
}

function focusables(root) {
  return Array.from(
    root.querySelectorAll('button:not([hidden]):not(:disabled), input, [href], [tabindex]:not([tabindex="-1"])')
  ).filter((el) => el.offsetParent !== null);
}

function onOverlayKeydown(e) {
  const overlay = activeOverlay;
  if (!overlay) return;
  if (e.key === 'Escape') {
    closeOverlay(overlay);
    return;
  }
  if (e.key !== 'Tab') return;

  /* Cycle focus within the dialog. */
  const items = focusables(overlay);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
