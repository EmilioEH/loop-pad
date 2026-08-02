/* Browser tests for Sound Buttons.
 *
 *     node test/browser.test.mjs
 *
 * Starts its own static server on a free port, so there is nothing to launch
 * first and no fixed port to collide with. Set TEST_URL to point at an already
 * running server instead.
 *
 * Chromium's fake media device supplies microphone audio, so recording is
 * exercised end to end: capture -> encode -> decode -> IndexedDB -> reload.
 *
 * Override the browser location with PLAYWRIGHT_CHROMIUM if Chromium is not on
 * the default Playwright path.
 */
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { startServer } from '../serve.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const host = process.env.TEST_URL ? null : await startServer(root);
const URL = process.env.TEST_URL || `http://127.0.0.1:${host.port}/`;
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
};

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    '--no-sandbox',
  ],
});

const ctx = await browser.newContext({ permissions: ['microphone'], viewport: { width: 420, height: 800 } });
const page = await ctx.newPage();

const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(URL);
await page.waitForTimeout(600);

console.log('\n1. Load & built-in sounds');
ok('no console/page errors', errors.length === 0, errors.join(' | '));
ok('6 pads rendered', (await page.locator('.pad').count()) === 6);
ok('all 6 pads have a buffer at load', await page.evaluate(() => engine.buffers.size) === 6);
ok('audio graph has limiter + master', await page.evaluate(() => !!engine.limiter && !!engine.master));
const peaks = await page.evaluate(() =>
  [...engine.buffers.values()].map((b) => {
    const d = b.getChannelData(0);
    let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
    return +m.toFixed(3);
  }));
ok('every built-in sound is audible & normalized', peaks.every((p) => p > 0.6 && p <= 0.71), JSON.stringify(peaks));
ok('no NaN in rendered audio', await page.evaluate(() =>
  [...engine.buffers.values()].every((b) => { const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) return false; return true; })));

console.log('\n2. Tap plays (no mode, no setup)');
const pad0 = page.locator('.pad[data-id="0"]');
await pad0.click();
await page.waitForTimeout(120);
ok('tap starts a source', await page.evaluate(() => engine.sources.size) >= 1);
ok('pad shows playing state', await pad0.evaluate((el) => el.classList.contains('playing')));
await page.waitForTimeout(900);
ok('playing state clears via onended', !(await pad0.evaluate((el) => el.classList.contains('playing'))));
ok('source map cleaned up', await page.evaluate(() => engine.sources.size) === 0);

console.log('\n3. Hold records, release saves');
ok('mic is NOT acquired before any recording', await page.evaluate(() => engine.stream === null));
/* Stretch the hold threshold well past any plausible round-trip delay, so the
 * "not yet recording" assertion below isn't racing a slow CI runner. */
await page.evaluate(() => { TIMING.holdToRecord = 2000; });
const box = await pad0.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.waitForTimeout(400);
ok('short hold has not started recording yet', !(await pad0.evaluate((el) => el.classList.contains('recording'))));
/* Poll for the transition rather than sleeping a fixed amount. */
await pad0.evaluate((el) => new Promise((done) => {
  const check = () => (el.classList.contains('recording') ? done() : setTimeout(check, 50));
  check();
}));
ok('hold past threshold enters recording', await pad0.evaluate((el) => el.classList.contains('recording')));
ok('engine reports ducked while mic is live', await page.evaluate(() => engine.ducked === true));
/* The real property under test: if anything *does* play while the mic is live,
 * it must come out silent. Triggering a source also forces the graph to render,
 * which is the only way gain.value reflects the automation. */
ok('output is silenced even if a sound is triggered mid-recording', await page.evaluate(async () => {
  const src = engine.play(1);
  await new Promise((r) => setTimeout(r, 200));
  const g = engine.master.gain.value;
  if (src) engine.stop(1);
  return g < 0.05;
}));
ok('mic acquired lazily, only now', await page.evaluate(() => engine.stream !== null));
await page.waitForTimeout(900);
await page.mouse.up();
await page.waitForTimeout(1500);
ok('recording ended', !(await pad0.evaluate((el) => el.classList.contains('recording'))));
ok('pad marked as custom', await pad0.evaluate((el) => el.classList.contains('custom')));
ok('volume restored after recording', await page.evaluate(() => engine.master.gain.value > 0.6));
ok('recorded buffer replaced the built-in', await page.evaluate(() => engine.buffers.get(0).duration > 0.7));
ok('aria-label reflects the recording',
  (await pad0.getAttribute('aria-label')).includes('your recording'));

console.log('\n4. Persistence across reload');
await page.reload();
await page.waitForTimeout(1200);
ok('recording restored after reload', await page.locator('.pad[data-id="0"]').evaluate((el) => el.classList.contains('custom')));
ok('restored buffer is the recording, not the built-in', await page.evaluate(() => engine.buffers.get(0).duration > 0.7));
ok('other pads still have built-ins', await page.evaluate(() => engine.buffers.size === 6));

console.log('\n5. Tap-vs-hold disambiguation on a recorded pad');
await page.locator('.pad[data-id="0"]').click();
await page.waitForTimeout(150);
ok('quick tap plays rather than re-records',
  await page.evaluate(() => engine.sources.size >= 1) &&
  !(await page.locator('.pad[data-id="0"]').evaluate((el) => el.classList.contains('recording'))));

console.log('\n6. Parent gate');
await page.click('#parentBtn');
ok('gate opens', await page.locator('#gate').isVisible());
ok('settings stay hidden behind the gate', !(await page.locator('#parentPanel').isVisible()));
// Wrong answer
await page.locator('.gate-key', { hasText: /^1$/ }).click();
await page.locator('.gate-key', { hasText: /^OK$/ }).click();
await page.waitForTimeout(100);
ok('wrong answer is rejected', !(await page.locator('#parentPanel').isVisible()));
// Correct answer
const answer = String(await page.evaluate(() => gateAnswer));
for (const ch of answer) await page.locator('.gate-key', { hasText: new RegExp(`^${ch}$`) }).click();
await page.locator('.gate-key', { hasText: /^OK$/ }).click();
await page.waitForTimeout(150);
ok('correct answer opens settings', await page.locator('#parentPanel').isVisible());
ok('recording listed for deletion', (await page.locator('.rec-chip').count()) === 1);

console.log('\n7. Dialog accessibility');
ok('background is inert while a dialog is open', await page.evaluate(() => document.querySelector('#app').inert === true));
ok('dialog is announced as a modal',
  (await page.getAttribute('#parentPanel', 'role')) === 'dialog' &&
  (await page.getAttribute('#parentPanel', 'aria-modal')) === 'true');
ok('focus starts inside the dialog',
  await page.evaluate(() => document.querySelector('#parentPanel').contains(document.activeElement)));

console.log('\n8. Undo a deletion');
await page.locator('.rec-chip').first().click();
await page.waitForTimeout(500);
ok('recording removed from list', (await page.locator('.rec-chip').count()) === 0);
ok('pad no longer custom', !(await page.locator('.pad[data-id="0"]').evaluate((el) => el.classList.contains('custom'))));
ok('built-in sound is back', await page.evaluate(() => Math.abs(engine.buffers.get(0).duration - 0.5) < 0.05));
ok('undo is offered', await page.locator('#undoBtn').isVisible());
await page.click('#undoBtn');
await page.waitForTimeout(700);
ok('undo restores the recording', await page.locator('.pad[data-id="0"]').evaluate((el) => el.classList.contains('custom')));
ok('undo restores the recorded audio', await page.evaluate(() => engine.buffers.get(0).duration > 0.7));
ok('undo is no longer offered', !(await page.locator('#undoBtn').isVisible()));
ok('undone recording is back in the list', (await page.locator('.rec-chip').count()) === 1);
await page.reload();
await page.waitForTimeout(1200);
ok('undo persisted across reload', await page.locator('.pad[data-id="0"]').evaluate((el) => el.classList.contains('custom')));

console.log('\n9. Delete for real, and Escape closes the dialog');
await page.click('#parentBtn');
const a3 = String(await page.evaluate(() => gateAnswer));
for (const ch of a3) await page.locator('.gate-key', { hasText: new RegExp(`^${ch}$`) }).click();
await page.locator('.gate-key', { hasText: /^OK$/ }).click();
await page.waitForTimeout(200);
await page.click('#restoreAllBtn');
await page.waitForTimeout(500);
ok('restore all clears every recording', (await page.locator('.rec-chip').count()) === 0);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
ok('Escape closes the dialog', !(await page.locator('#parentPanel').isVisible()));
ok('background is interactive again', await page.evaluate(() => document.querySelector('#app').inert === false));
ok('focus returns to the button that opened it',
  await page.evaluate(() => document.activeElement === document.querySelector('#parentBtn')));
ok('undo does not survive closing the dialog', await page.evaluate(() => undoState === null));
await page.reload();
await page.waitForTimeout(1000);
ok('deletion persisted across reload', !(await page.locator('.pad[data-id="0"]').evaluate((el) => el.classList.contains('custom'))));

console.log('\n10. Recording auto-stops at the cap');
await page.evaluate(() => { TIMING.holdToRecord = 150; TIMING.maxRecord = 1200; });
const capBox = await page.locator('.pad[data-id="1"]').boundingBox();
await page.mouse.move(capBox.x + capBox.width / 2, capBox.y + capBox.height / 2);
await page.mouse.down();
await page.waitForTimeout(2600); // well past the 1200ms cap, still holding
ok('recording stops on its own at the cap',
  !(await page.locator('.pad[data-id="1"]').evaluate((el) => el.classList.contains('recording'))));
ok('the capped recording was still saved',
  await page.locator('.pad[data-id="1"]').evaluate((el) => el.classList.contains('custom')));
await page.mouse.up();
await page.waitForTimeout(300);

console.log('\n11. Idle hint is time-boxed and silent');
await page.evaluate(() => { TIMING.idleHintEvery = 60; TIMING.idleHintFor = 400; });
const hintWiggles = await page.evaluate(async () => {
  let seen = 0;
  const grid = document.querySelector('#padGrid');
  const obs = new MutationObserver((records) => {
    for (const r of records) if (r.target.classList?.contains('wiggle')) seen++;
  });
  obs.observe(grid, { subtree: true, attributes: true, attributeFilter: ['class'] });
  startIdleHint();
  await new Promise((r) => setTimeout(r, 900));
  obs.disconnect();
  return seen;
});
ok('idle hint animates the buttons', hintWiggles > 0, `wiggles=${hintWiggles}`);
ok('idle hint stops itself after its window', await page.evaluate(async () => {
  await new Promise((r) => setTimeout(r, 300));
  return idleHintTimer === null || performance.now() > idleHintUntil;
}));
ok('idle hint never plays a sound', await page.evaluate(() => engine.sources.size === 0));
ok('touching a button cancels the hint', await page.evaluate(async () => {
  TIMING.idleHintFor = 60000;
  startIdleHint();
  document.querySelector('.pad').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 99, bubbles: true }));
  const stopped = idleHintTimer === null;
  window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 99 }));
  document.querySelector('.pad').dispatchEvent(new PointerEvent('pointerup', { pointerId: 99, bubbles: true }));
  return stopped;
}));

console.log('\n12. Celebration when every button is filled');
await page.reload();
await page.waitForTimeout(1200);
/* A grid that is already full when it loads must come up "already celebrated",
 * so re-recording one button later doesn't trigger a spurious fanfare. */
ok('a grid that loads already full does not arm the celebration',
  await page.evaluate(() => {
    pads.forEach((p) => { p.custom = true; });
    syncCelebrated();
    return celebrated === true;
  }));
const celebration = await page.evaluate(async () => {
  /* Fill every button but one, then complete the set and watch for the fanfare. */
  pads.forEach((p) => { p.custom = true; });
  pads[0].custom = false;
  celebrated = false;
  let played = 0;
  const realPlayOnce = engine.playOnce.bind(engine);
  engine.playOnce = (buf) => { played++; return realPlayOnce(buf); };
  pads[0].custom = true;
  maybeCelebrate();
  const first = played;
  maybeCelebrate(); // completing again must not re-fire
  await new Promise((r) => setTimeout(r, 100));
  engine.playOnce = realPlayOnce;
  return { first, after: played, live: document.querySelector('#live').textContent };
});
ok('completing the set plays the fanfare once', celebration.first === 1, JSON.stringify(celebration));
ok('celebration does not repeat', celebration.after === 1);
ok('completion is announced', /every button/i.test(celebration.live), celebration.live);

console.log('\n13. Pad count setting');
await page.click('#parentBtn');
const a2 = String(await page.evaluate(() => gateAnswer));
for (const ch of a2) await page.locator('.gate-key', { hasText: new RegExp(`^${ch}$`) }).click();
await page.locator('.gate-key', { hasText: /^OK$/ }).click();
await page.waitForTimeout(150);
await page.click('.seg-btn[data-size="4"]');
await page.waitForTimeout(300);
ok('switches to 4 pads', (await page.locator('.pad').count()) === 4);
await page.reload();
await page.waitForTimeout(900);
ok('pad count persisted', (await page.locator('.pad').count()) === 4);

console.log('\n14. Mic released when app is backgrounded');
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange')); });
await page.waitForTimeout(200);
ok('mic released on hide', await page.evaluate(() => engine.stream === null));

console.log('\n15. No leftover errors');
ok('still no console/page errors', errors.length === 0, errors.join(' | '));

await page.screenshot({ path: process.env.TEST_SCREENSHOT || 'test-screenshot.png' });
await browser.close();
await host?.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
