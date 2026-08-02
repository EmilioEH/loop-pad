/* The app is loaded as classic <script> tags sharing one global scope, so each
 * file legitimately references names defined in another. Those are declared as
 * globals here — otherwise every cross-file reference reads as `no-undef`.
 */

const browser = [
  'window', 'document', 'navigator', 'console', 'location',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'requestAnimationFrame', 'performance', 'localStorage', 'indexedDB',
  'Blob', 'FileReader', 'URL', 'Event', 'CustomEvent',
  'MediaRecorder', 'AudioContext', 'webkitAudioContext',
  'SpeechSynthesisUtterance', 'speechSynthesis',
  'caches', 'fetch', 'self', 'clients', 'matchMedia',
  'MutationObserver', 'PointerEvent', 'AudioBuffer',
];

const node = ['process'];

/* Cross-file globals defined by this app's own scripts. */
const app = [
  'SamplerEngine', 'PadStore', 'SOUND_DEFS', 'renderSound', 'FANFARE_DEF',
  /* Reached from the test suite inside page.evaluate() callbacks. */
  'engine', 'pads', 'gateAnswer', 'undoState', 'TIMING', 'celebrated',
  'syncCelebrated', 'maybeCelebrate', 'startIdleHint', 'idleHintTimer', 'idleHintUntil',
];

const asReadonly = (names) => Object.fromEntries(names.map((n) => [n, 'readonly']));

export default [
  {
    files: ['js/**/*.js', 'sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: { ...asReadonly(browser), ...asReadonly(app) },
    },
    rules: {
      'no-undef': 'error',
      /* The names in `app` are defined in one file and consumed in another, so
       * they read as unused at their definition site. */
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: `^(${app.join('|')})$` }],
      eqeqeq: ['warn', 'smart'],
      'no-var': 'error',
      'prefer-const': 'warn',
    },
  },
  {
    /* Node globals, plus the page globals reachable inside page.evaluate()
     * callbacks — those closures are serialised and run in the browser. */
    files: ['test/**/*.mjs', '*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...asReadonly(node), ...asReadonly(browser), ...asReadonly(app) },
    },
    rules: { 'no-undef': 'error', 'no-unused-vars': ['warn', { args: 'none' }] },
  },
];
