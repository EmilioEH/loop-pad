/* Built-in pad sounds.
 *
 * These are synthesized at runtime rather than shipped as audio files: it keeps
 * the app asset-free and instantly installable offline, and it means every pad
 * makes a sound the very first time a child taps it.
 *
 * Each entry renders a mono AudioBuffer. Order matters — a 4-pad grid uses the
 * first four, so the most recognisable characters come first.
 */

const SOUND_DEFS = [
  { id: 'drum', icon: '🥁', name: 'Drum',  color: '#ef476f', seconds: 0.50, fill: drum },
  { id: 'frog', icon: '🐸', name: 'Frog',  color: '#06d6a0', seconds: 0.55, fill: croak },
  { id: 'bird', icon: '🐦', name: 'Bird',  color: '#118ab2', seconds: 0.55, fill: chirp },
  { id: 'bell', icon: '🔔', name: 'Bell',  color: '#ffb703', seconds: 1.40, fill: bell },
  { id: 'star', icon: '⭐', name: 'Star',  color: '#9d4edd', seconds: 0.75, fill: sparkle },
  { id: 'duck', icon: '🦆', name: 'Duck',  color: '#fb5607', seconds: 0.45, fill: honk },
];

/* Played once when every button holds a recording. Not a pad sound — it is
 * rendered separately so a filled grid still has something of its own to say. */
const FANFARE_DEF = { seconds: 1.6, fill: fanfare };

/* ─── Rendering helpers ─── */

function renderSound(ctx, def) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.ceil(def.seconds * sr));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  def.fill(data, sr, len);
  softenEdges(data, sr);
  normalize(data, 0.7);
  return buf;
}

/* Ramp the first and last few milliseconds so pads never click on start/stop. */
function softenEdges(d, sr) {
  const attack = Math.min(d.length, Math.floor(sr * 0.004));
  const release = Math.min(d.length, Math.floor(sr * 0.015));
  for (let i = 0; i < attack; i++) d[i] *= i / attack;
  for (let i = 0; i < release; i++) d[d.length - 1 - i] *= i / release;
}

function normalize(d, peak) {
  let max = 0;
  for (let i = 0; i < d.length; i++) {
    const a = Math.abs(d[i]);
    if (a > max) max = a;
  }
  if (max < 1e-6) return;
  const scale = peak / max;
  for (let i = 0; i < d.length; i++) d[i] *= scale;
}

/* ─── Voices ─── */

/* Pitch-swept sine body plus a noise transient. */
function drum(d, sr, len) {
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = 50 + 120 * Math.exp(-t * 28);
    phase += (2 * Math.PI * freq) / sr;
    const body = Math.sin(phase) * Math.exp(-t * 14);
    const click = (Math.random() * 2 - 1) * Math.exp(-t * 120) * 0.4;
    d[i] = body + click;
  }
}

/* Two buzzy pulses — a saw-ish tone chopped by fast amplitude modulation. */
function croak(d, sr, len) {
  const hits = [0, 0.26];
  const dur = 0.22;
  for (const start of hits) {
    let phase = 0;
    const s0 = Math.floor(start * sr);
    for (let i = s0; i < len; i++) {
      const t = (i - s0) / sr;
      if (t > dur) break;
      const freq = 140 - 45 * (t / dur);
      phase += (2 * Math.PI * freq) / sr;
      const buzz = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase);
      const am = 0.45 + 0.55 * Math.sin(2 * Math.PI * 26 * t);
      d[i] += buzz * am * Math.exp(-t * 9) * 0.4;
    }
  }
}

/* Three short whistles that rise then fall. */
function chirp(d, sr, len) {
  const hits = [0, 0.16, 0.34];
  const dur = 0.11;
  for (const start of hits) {
    let phase = 0;
    const s0 = Math.floor(start * sr);
    for (let i = s0; i < len; i++) {
      const t = (i - s0) / sr;
      if (t > dur) break;
      const k = t / dur;
      const freq = 1500 + 1500 * Math.sin(Math.PI * k);
      phase += (2 * Math.PI * freq) / sr;
      d[i] += Math.sin(phase) * Math.sin(Math.PI * k) * 0.5;
    }
  }
}

/* Inharmonic partials, each with its own decay — the classic bell recipe. */
function bell(d, sr, len) {
  const f0 = 660;
  const partials = [
    [1.00, 1.00, 3.0],
    [2.76, 0.60, 4.2],
    [5.40, 0.35, 5.5],
    [8.93, 0.20, 7.0],
  ];
  for (const [mult, amp, decay] of partials) {
    const freq = f0 * mult;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      d[i] += Math.sin(2 * Math.PI * freq * t) * amp * Math.exp(-t * decay);
    }
  }
}

/* Ascending pentatonic blips. */
function sparkle(d, sr, len) {
  const notes = [880, 1046.5, 1318.5, 1568, 2093];
  notes.forEach((freq, n) => {
    const s0 = Math.floor(n * 0.075 * sr);
    for (let i = s0; i < len; i++) {
      const t = (i - s0) / sr;
      if (t > 0.35) break;
      const tone = Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(4 * Math.PI * freq * t);
      d[i] += tone * Math.exp(-t * 11) * 0.35;
    }
  });
}

/* A rising major arpeggio that lands on an octave — reads as "well done". */
function fanfare(d, sr, len) {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, n) => {
    const s0 = Math.floor(n * 0.13 * sr);
    const last = n === notes.length - 1;
    for (let i = s0; i < len; i++) {
      const t = (i - s0) / sr;
      const tone =
        Math.sin(2 * Math.PI * freq * t) +
        0.35 * Math.sin(4 * Math.PI * freq * t) +
        0.15 * Math.sin(6 * Math.PI * freq * t);
      d[i] += tone * Math.exp(-t * (last ? 2.6 : 6)) * 0.3;
    }
  });
}

/* Odd harmonics for a square-ish honk, with a slight pitch drop. */
function honk(d, sr, len) {
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = 300 - 60 * (t / 0.35);
    phase += (2 * Math.PI * freq) / sr;
    const tone =
      Math.sin(phase) + Math.sin(3 * phase) / 3 + Math.sin(5 * phase) / 5 + Math.sin(7 * phase) / 7;
    const env = Math.min(1, t / 0.02) * Math.exp(-t * 7);
    d[i] = tone * env * 0.5;
  }
}
