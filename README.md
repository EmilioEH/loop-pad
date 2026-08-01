# Sound Buttons

A sound toy for children aged 3–6. Tap a button to hear a sound. Hold a button to
record your own.

It runs entirely in the browser, installs as a PWA, works offline, and has no
dependencies and no build step. Open `index.html` from any static server.

```sh
npx http-server -p 8080     # then open http://localhost:8080
```

## How it works

The whole interaction model is two gestures:

| Gesture | What happens |
| --- | --- |
| **Tap** a button | It plays its sound |
| **Hold** a button (0.45s+) | It records while held, up to 5s, and plays back on release |

There are no modes to switch between, no transport, and no text a child has to
read. Every button makes a sound from first launch, so the app is never in a state
where tapping does nothing.

Recording over a button is also how you fix a bad recording, so children never
need a delete action. Restoring the original sounds lives behind the parent gate.

## Design constraints

This app is built for pre-literate users with developing fine motor control, and
those constraints drive most of the decisions:

- **No text in the child-facing UI.** Meaning is carried by icon, colour, size,
  and motion. Names reach assistive tech through `aria-label` instead, and the 🔊
  button speaks the instructions aloud via the Web Speech API.
- **No modes.** Holding to record is directly manipulable — there is no state to
  remember between one press and the next.
- **Buttons fill the screen.** The smallest interactive element in the child UI is
  56px.
- **Failure-free.** Nothing a child can reach destroys their work.
- **One pointer at a time.** Small children rest a whole hand on the screen;
  concurrent presses are ignored rather than starting two recordings.
- `prefers-reduced-motion` is respected, with the recording progress bar exempt
  because it conveys remaining time rather than decoration.

## Safety and privacy

- **Playback is limited.** Everything routes through a gain stage and a
  `DynamicsCompressorNode` acting as a hard limiter before it reaches the speaker.
- **No feedback loops.** Output is muted while the microphone is live, so the
  speaker cannot feed back into the mic.
- **The microphone is not held open.** It is acquired on the first recording,
  released after 45s idle, and released immediately when the app is backgrounded.
- **Nothing leaves the device.** There is no network code in this app. Recordings
  are stored as blobs in IndexedDB on the local origin, and a parent can delete
  them individually or all at once.

## Grown-up settings

Reachable via ⚙️, behind an arithmetic parent gate: volume, 4 or 6 buttons,
per-recording and bulk delete, and the privacy summary. Deletions can be undone
until the panel is closed.

Both sheets are proper modal dialogs: the grid behind them is `inert`, Tab is
trapped, Escape closes, and focus returns to the button that opened them.

## Layout

```
index.html            markup and the parent-gate/settings sheets
css/style.css         all styling
js/sounds.js          the built-in sounds, synthesized at runtime
js/storage.js         IndexedDB persistence + settings
js/audio-engine.js    playback, limiter, recording, microphone lifecycle
js/app.js             pad grid, the press gesture, parent gate
sw.js                 offline caching (relative paths — works from a sub-path)
```

The built-in sounds are generated with maths rather than shipped as audio files,
which is why the app has no assets to download and works offline immediately.
See `js/sounds.js`.

`js/audio-engine.js` and `js/storage.js` have no DOM dependencies.

## Testing

A Playwright suite (52 assertions) covers the press gesture, the record round
trip through IndexedDB, undo, the parent gate, dialog focus behaviour, and the
microphone lifecycle.

```sh
npm install
npm test      # starts a server on :8099 and runs test/browser.test.mjs
npm run lint
```

`PLAYWRIGHT_CHROMIUM` overrides the browser path if Chromium is not on the
default Playwright path.

## Background

`ANALYSIS.md` reviews the original version of this app — a musician's loop pad —
against the 3–6 audience, and records the reasoning behind the changes here.
