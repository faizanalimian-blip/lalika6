// <lilika-booking>: the whole booking page (reservation, registration, payment, confirmation).
//
// A Wix custom element cannot call the backend itself, so it talks to the page code
// (public/bookingPage.js) with the same pattern as the other projects:
//   in:  attributes   slug (trip), rpc-reply (answer to a request), rpc-ack (request received),
//                     home-url, cgv-url
//   out: events       rpc (a request for the backend), navigate, contentResize
// Every price shown comes from the server (backend/bookings/pricing.js). Nothing is calculated here.
//
// Editor setup: Add > Embed Code > Custom Element, choose this file, tag name `lilika-booking`,
// element ID `lilikaBooking`, stretch it to the full width of the page.

const TAG = 'lilika-booking';

// Debug logs (temporary): open the browser console (F12) and look for "[debug booking element]".
// Never logs what a visitor typed, nor the content of an answer. Set DEBUG to false to silence them.
const DEBUG = true;
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug booking element]', ...args);
  }
};
const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600&family=Raleway:wght@400;500;600;700&display=swap';

const STEP_LABELS = ['Séjour', 'Réservation', 'Inscription', 'Paiement', 'Confirmation'];
const DEFAULT_ERROR = 'Une erreur est survenue. Merci de réessayer.';
const TIMEOUT_ERROR = 'Le serveur met trop de temps à répondre. Merci de réessayer dans un instant.';
const RPC_TIMEOUT_MS = 30000;
// Wix connects the page code's listeners to the element a little after the element starts. A request
// sent before that is lost, so every request is sent again until the page code confirms (rpc-ack) that
// it received it. The page code ignores a request it has already seen, so nothing runs twice.
const RESEND_DELAYS_MS = [300, 700, 1200, 2000];
const MAX_RESENDS = 20;
// The progress is kept in this browser tab only (sessionStorage), so a refresh does not lose what was typed.
// It is gone when the tab closes, and it is ignored after this time.
const DRAFT_KEY = 'lilika-booking:';
const DRAFT_MAX_MS = 2 * 60 * 60 * 1000;
const CONFIRMATION_MAX_MS = 30 * 60 * 1000;
const BOOKING_TIMEOUT_MS = 60000;
const START_TIMEOUT_MS = 10000;
const LOW_PLACES = 3;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_PATTERN = /^[+\d][\d\s.\-()]{7,}$/;

const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  mountain: '<path d="M2.5 19.5 9 8.5l3.4 5.6 2.4-3.6 6.7 9Z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.2 2.9 7.6 7 9.5 4.1-1.9 7-5.3 7-9.5V6Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'
};

function icon(name, size = 20) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function esc(value) {
  return String(value == null ? '' : value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );
}

// Only a web address may become a link (the CMS is edited by people: never trust javascript: or data:).
const safeHref = (url) => (typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim()) ? url.trim() : '');
const linkButton = (url, label, kind = '') =>
  safeHref(url) ? `<a class="btn ${kind}" href="${esc(safeHref(url))}" target="_blank" rel="noopener">${esc(label)}</a>` : '';

const plural = (count, one, many) => `${count} ${count > 1 ? many : one}`;

// Browsers ignore @font-face inside a shadow root, so the fonts are linked once in the page head.
function ensureFonts() {
  if (!document.head || document.querySelector('link[data-lilika-fonts]')) {
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS_URL;
  link.setAttribute('data-lilika-fonts', '');
  document.head.appendChild(link);
}

const CSS = `
:host {
  display: block; width: 100%; scroll-margin-top: 90px;
  --orange: #DB7414; --orange-dark: #924D0D; --orange-mid: #F0A259; --orange-light: #F7D1AC; --orange-soft: #FDF3EA;
  --ink: #111; --text: #404040; --muted: #6B6B6B; --line: #E5E5E5; --field: #CFCFCF;
  --green: #587D55; --green-soft: #E5EDE5; --danger: #B3261E; --danger-soft: #FCEDEC;
  --radius: 12px; --shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  font-family: 'Raleway', system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--text);
  font-size: 16px; line-height: 1.5; -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; }
.wrap { max-width: 1120px; margin: 0 auto; padding: 24px 16px 40px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
[hidden] { display: none !important; }
button, input, select, textarea { font: inherit; }
h2, h3, h4, p { margin: 0; }
h2 { font-family: 'Oswald', 'Arial Narrow', Arial, sans-serif; font-weight: 500; font-size: 30px; line-height: 1.2; color: #000; letter-spacing: 0.01em; }
h2:focus { outline: none; }
h3 { font-family: 'Oswald', 'Arial Narrow', Arial, sans-serif; font-weight: 500; font-size: 20px; color: #000; }
.sub { margin: 4px 0 22px; color: var(--muted); }
.ic { flex: none; color: var(--orange); }

/* stepper */
.stepper { list-style: none; display: flex; gap: 8px; margin: 0 0 24px; padding: 0; }
.stepper li { flex: 1; display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 14px; color: var(--muted); min-width: 0; }
.stepper .num { width: 32px; height: 32px; border-radius: 50%; border: 2px solid var(--line); display: grid; place-items: center; font-family: 'Oswald', sans-serif; font-size: 15px; background: #fff; flex: none; }
.stepper li.current { color: var(--ink); }
.stepper li.current .num { background: var(--orange); border-color: var(--orange); color: #fff; }
.stepper li.done .num { background: var(--orange-soft); border-color: var(--orange); color: var(--orange-dark); }
.stepper li:not(:last-child)::after { content: ''; flex: 1; height: 2px; background: var(--line); margin-left: 4px; min-width: 8px; }
.stepper li.done:not(:last-child)::after { background: var(--orange); }

/* layout */
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 24px; align-items: start; }
.layout.full { grid-template-columns: minmax(0, 780px); justify-content: center; }
.summary { position: sticky; top: 16px; }
.panel, .card { background: #fff; border-radius: var(--radius); box-shadow: var(--shadow); }
.panel { padding: 30px; }

/* form blocks */
.label { font-weight: 700; font-size: 14px; letter-spacing: 0.02em; margin: 26px 0 10px; color: var(--ink); }
.sub + .label { margin-top: 0; }
.hint { font-size: 14px; color: var(--muted); margin-top: 8px; }
.tiles { display: grid; gap: 10px; }
.tile { position: relative; display: flex; gap: 14px; align-items: flex-start; padding: 14px 16px; border: 2px solid var(--line); border-radius: 10px; cursor: pointer; background: #fff; transition: border-color 0.15s, background 0.15s; }
.tile:hover { border-color: var(--orange-mid); }
.tile.selected { border-color: var(--orange); background: var(--orange-soft); }
.tile input { position: absolute; opacity: 0; pointer-events: none; }
.tile:focus-within { outline: 3px solid rgba(219, 116, 20, 0.35); outline-offset: 2px; }
.dot { width: 20px; height: 20px; border-radius: 50%; border: 2px solid #B5B5B5; flex: none; margin-top: 2px; display: grid; place-items: center; }
.tile.selected .dot { border-color: var(--orange); }
.tile.selected .dot::after { content: ''; width: 10px; height: 10px; border-radius: 50%; background: var(--orange); }
.tile .main { flex: 1; min-width: 0; display: block; }
.t-title { display: block; font-weight: 700; color: #000; }
.t-desc { display: block; font-size: 14px; color: var(--muted); margin-top: 2px; }
.t-price { font-family: 'Oswald', sans-serif; font-size: 20px; font-weight: 500; color: var(--orange); white-space: nowrap; }
.detail { margin-top: 12px; font-size: 14px; }
.detail a, .check a { color: var(--orange-dark); font-weight: 600; }
.counter { display: inline-flex; align-items: center; gap: 18px; }
.counter output { font-family: 'Oswald', sans-serif; font-size: 26px; min-width: 28px; text-align: center; color: #000; }
.round { width: 44px; height: 44px; border-radius: 50%; border: 2px solid var(--orange); background: #fff; color: var(--orange-dark); font-size: 22px; line-height: 1; cursor: pointer; }
.round:hover:not(:disabled) { background: var(--orange-soft); }
.round:disabled { opacity: 0.4; cursor: not-allowed; }

.notice { background: var(--orange-soft); border-left: 4px solid var(--orange); padding: 12px 14px; border-radius: 6px; font-size: 14px; margin-top: 12px; color: var(--ink); }
.notice.error { background: var(--danger-soft); border-color: var(--danger); color: var(--danger); font-weight: 600; }
.notice.ok { background: var(--green-soft); border-color: var(--green); }

/* registration */
.participant { border: 1px solid var(--line); border-radius: 10px; padding: 20px; margin-top: 16px; }
.participant:first-of-type { margin-top: 0; }
.participant-head { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; }
.role { font-size: 12px; font-weight: 700; background: var(--orange-soft); color: var(--orange-dark); border-radius: 20px; padding: 3px 10px; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.field { min-width: 0; }
.field.wide { grid-column: 1 / -1; }
/* Label, box and error message share the rows of the form, so a long label that wraps on two or
   more lines never pushes its box lower than the box next to it. Older browsers keep the plain layout. */
@supports (grid-template-rows: subgrid) {
  .grid2 { row-gap: 0; }
  .grid2 > .field { display: grid; grid-template-rows: subgrid; grid-row: span 3; row-gap: 0; padding-bottom: 14px; }
  .grid2 > .sub-block { margin-bottom: 14px; }
}
.field label { display: block; font-size: 14px; font-weight: 600; color: var(--ink); margin-bottom: 4px; }
.opt { font-weight: 400; color: var(--muted); }
.field input, .field select, .field textarea { width: 100%; padding: 12px 14px; border: 1.5px solid var(--field); border-radius: 6px; font-size: 16px; color: #000; background: #fff; }
.field textarea { min-height: 84px; resize: vertical; }
.field input:focus, .field select:focus, .field textarea:focus { outline: none; border-color: var(--orange); box-shadow: 0 0 0 3px rgba(219, 116, 20, 0.25); }
.err { display: none; color: var(--danger); font-size: 13px; margin-top: 4px; }
.invalid input, .invalid select, .invalid textarea { border-color: var(--danger); }
.invalid .err { display: block; }
.sub-block { grid-column: 1 / -1; background: var(--orange-soft); border-radius: 8px; padding: 14px; }
.sub-title { display: flex; align-items: center; gap: 8px; font-weight: 700; color: var(--ink); margin-bottom: 12px; }
.check { display: flex; gap: 10px; align-items: flex-start; margin-top: 22px; font-size: 15px; cursor: pointer; }
.check input { width: 20px; height: 20px; margin-top: 2px; accent-color: var(--orange); flex: none; }
.check-wrap.invalid .check { color: var(--danger); }

/* payment */
.pay-amount { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; background: var(--orange-soft); border-radius: 10px; padding: 16px 18px; margin-bottom: 8px; }
.pay-amount strong { font-family: 'Oswald', sans-serif; font-size: 32px; font-weight: 500; color: var(--orange); }
.offline-box { margin-top: 16px; border: 1px dashed var(--orange-mid); border-radius: 10px; padding: 16px 18px; }
.offline-box h4 { font-weight: 700; color: #000; margin-bottom: 6px; }
.offline-box p + p { margin-top: 8px; }
a.btn { text-decoration: none; }
.offline-box .btn { margin-top: 4px; }
.sum-link { display: inline-block; margin-top: 12px; font-weight: 600; color: var(--orange-dark); }
.doc-links { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; margin: 22px 0 4px; }
.pre { white-space: pre-line; }

/* buttons */
.nav { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 30px; flex-wrap: wrap; }
.btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; padding: 12px 26px; border: 2px solid var(--orange); border-radius: 4px; background: var(--orange); color: #fff; font-weight: 600; font-size: 16px; cursor: pointer; transition: background 0.15s, border-color 0.15s; }
.btn:hover:not(:disabled) { background: var(--orange-dark); border-color: var(--orange-dark); }
.btn:focus-visible, .round:focus-visible, .link-btn:focus-visible { outline: 3px solid rgba(219, 116, 20, 0.45); outline-offset: 2px; }
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn.secondary { background: #fff; color: var(--orange-dark); }
.btn.secondary:hover:not(:disabled) { color: #fff; }
.btn.ghost { background: transparent; border-color: transparent; color: var(--orange-dark); padding-left: 0; padding-right: 8px; }
.btn.ghost:hover:not(:disabled) { background: transparent; color: var(--ink); border-color: transparent; }
.spinner { width: 16px; height: 16px; border: 2px solid rgba(255, 255, 255, 0.5); border-top-color: #fff; border-radius: 50%; animation: spin 0.7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* summary card, like the trip cards of the list */
.summary .card { overflow: hidden; }
.sum-art { position: relative; aspect-ratio: 16 / 9; background: linear-gradient(160deg, var(--orange-light), #fff 70%); overflow: hidden; }
.sum-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
.sum-art .fallback { position: absolute; inset: auto 0 0 0; height: 70%; color: var(--orange); opacity: 0.55; }
.badge { position: absolute; top: 12px; right: 12px; background: rgba(255, 255, 255, 0.94); color: #000; font-weight: 700; font-size: 14px; border-radius: 20px; padding: 4px 12px; }
.sum-body { padding: 18px 20px 20px; }
.sum-body h3 { font-size: 22px; line-height: 1.2; }
.meta { display: grid; gap: 6px; margin: 12px 0 14px; font-size: 14px; }
.meta div { display: flex; gap: 10px; align-items: center; color: var(--ink); }
.sum-rows { border-top: 1px solid var(--line); padding-top: 12px; display: grid; gap: 6px; }
.sum-row { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; }
.sum-row.total { font-weight: 700; color: #000; }
.sum-row.due { font-family: 'Oswald', sans-serif; font-size: 20px; color: var(--orange); }
.sum-row.muted { color: var(--muted); }
.sum-row.discount { color: #3F6B3C; font-weight: 600; }
.sum-row.discount .amt { white-space: nowrap; }
.card-slot { margin: 18px 0 16px; }
.coupon { margin: 0 0 22px; }
.coupon-row { display: flex; gap: 10px; align-items: stretch; }
.coupon-row input { flex: 1; min-width: 0; text-transform: uppercase; }
.coupon-row input::placeholder { text-transform: none; }
.coupon-ok { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; background: #E5EDE5; border-radius: 8px; padding: 10px 14px; color: #2F4F2C; }
.coupon-error { color: var(--danger); font-size: 14px; margin-top: 6px; }
.amt { transition: opacity 0.15s; }
.loading .amt { opacity: 0.4; }
.perks { list-style: none; margin: 14px 0 0; padding: 0; display: grid; gap: 6px; font-size: 13px; color: var(--muted); }
.perks li { display: flex; gap: 8px; align-items: center; }
.perks .ic { color: var(--green); }

/* confirmation */
.confirm { text-align: center; padding: 6px 0 24px; }
.confirm-icon { width: 64px; height: 64px; border-radius: 50%; background: var(--orange-soft); color: var(--orange); display: grid; place-items: center; margin: 0 auto 14px; }
.ref { display: inline-block; margin-top: 14px; padding: 6px 16px; border-radius: 20px; background: #000; color: #fff; font-weight: 700; letter-spacing: 0.04em; }
.boxes { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; text-align: left; }
.box { border: 1px solid var(--line); border-radius: 10px; padding: 18px; }
.box h4 { font-family: 'Oswald', sans-serif; font-weight: 500; font-size: 18px; color: #000; margin-bottom: 10px; }
.box .sum-rows { border: 0; padding: 0; }
.timeline { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
.timeline li { display: flex; gap: 12px; align-items: flex-start; font-weight: 600; color: var(--ink); }
.timeline small { display: block; font-weight: 400; color: var(--muted); font-size: 13px; }
.tl-dot { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--orange); flex: none; margin-top: 5px; }
.tl-dot.ok { background: var(--orange); }

/* loader */
.sk { border-radius: 8px; background: linear-gradient(90deg, #EFEFEF 25%, #F8F8F8 37%, #EFEFEF 63%); background-size: 400% 100%; animation: shimmer 1.3s ease-in-out infinite; }
@keyframes shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }
.sk.h1 { height: 34px; width: 60%; margin-bottom: 12px; }
.sk.line { height: 18px; width: 40%; margin-bottom: 26px; }
.sk.tile-sk { height: 64px; margin-bottom: 10px; }
.sk.art { aspect-ratio: 16 / 9; border-radius: 0; }
.message { text-align: center; padding: 28px 10px; }
.message p { margin: 10px auto 0; max-width: 460px; color: var(--muted); }
.message .btn { margin-top: 22px; }

@media (max-width: 899px) {
  .layout { grid-template-columns: minmax(0, 1fr); }
  .summary { position: static; order: -1; }
  .sum-art { aspect-ratio: 21 / 9; }
  .boxes { grid-template-columns: 1fr; }
}
@media (max-width: 560px) {
  .wrap { padding: 16px 12px 32px; }
  .panel { padding: 20px 16px; }
  h2 { font-size: 26px; }
  .stepper { gap: 4px; margin-bottom: 16px; }
  .stepper .label-text { display: none; }
  .stepper li.current .label-text { display: inline; }
  .stepper li:not(.current) { flex: 0 0 auto; }
  .stepper li.current { flex: 1; }
  .stepper li:not(:last-child)::after { min-width: 6px; margin-left: 2px; }
  .grid2 { grid-template-columns: 1fr; }
  .nav { flex-direction: column-reverse; align-items: stretch; }
  .nav .btn { width: 100%; }
  .btn.ghost { justify-content: center; padding-left: 12px; }
  .participant { padding: 16px 14px; }
  .t-price { font-size: 18px; }
  .pay-amount strong { font-size: 28px; }
  .sum-body { padding: 14px 16px 16px; }
  .sum-art { aspect-ratio: 3 / 1; }
  .badge { top: 8px; right: 8px; font-size: 13px; padding: 3px 10px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
`;

class LilikaBooking extends HTMLElement {
  static get observedAttributes() {
    return ['slug', 'rpc-reply', 'rpc-ack', 'home-url', 'cgv-url'];
  }

  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'open' });
    this._built = false;
    this._seq = 0;
    this._session = Math.random().toString(36).slice(2, 10);
    this._queue = [];
    this._inflight = null;
    this._startedFor = null;
    this._quoteSeq = 0;
    this._quote = null;
    this._quoteLoading = false;
    this._quoteError = '';
    this._modeShape = '';
    this._view = 'loading';
    this._step = 2;
    this._config = null;
    this._choice = { optionId: '', participants: 1, insuranceId: '', paymentMode: 'deposit', method: '' };
    this._people = [];
    this._accepted = false;
    this._busy = false;
    this._result = null;
    this._couponText = '';
    this._couponError = '';
    this._resumeStep = 0;
    this._resumed = false;
    this._firstName = '';
    this._cardOutcome = ''; // '' (not paid yet), 'paid' or 'pending'
  }

  connectedCallback() {
    const box = this.getBoundingClientRect();
    debug('connected | slug attribute:', JSON.stringify(this.getAttribute('slug')), '| size:', Math.round(box.width) + 'x' + Math.round(box.height));
    ensureFonts();
    if (!this._built) {
      this._build();
    }
    this._resumeJob();
    if (this.getAttribute('slug') !== null) {
      this._start(this.getAttribute('slug'));
    } else {
      // The page code sets the slug when it is ready. If it never does, do not spin forever.
      this._watchdog = setTimeout(() => {
        if (this._startedFor === null) {
          debug('no slug attribute after', START_TIMEOUT_MS, 'ms: the page code never answered. Is the page code of "Réservation" running and the element ID #lilikaBooking?');
          this._showMessage('Réservation indisponible', 'Impossible de charger la réservation pour le moment. Merci de réessayer plus tard.');
        }
      }, START_TIMEOUT_MS);
    }
  }

  disconnectedCallback() {
    clearTimeout(this._watchdog);
    // Wix can create a first copy of the element and drop it when the page code starts. A copy that
    // is no longer on the page stops asking the page code and stops counting down.
    this._pauseJob();
    if (this._resizer) {
      this._resizer.disconnect();
    }
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (newValue === null) {
      return;
    }
    debug('attribute', name, name === 'rpc-reply' ? '(an answer of ' + String(newValue).length + ' characters)' : JSON.stringify(newValue));
    if (name === 'rpc-reply') {
      this._onReply(newValue);
    } else if (name === 'rpc-ack') {
      this._onAck(newValue);
    } else if (name === 'slug' && this.isConnected && this._built) {
      this._start(newValue);
    }
  }

  // ---------- shell ----------

  _build() {
    this._built = true;
    this._root.innerHTML = `<style>${CSS}</style>
      <div class="wrap" role="region" aria-label="Réservation">
        <div class="visually-hidden" id="live" aria-live="polite"></div>
        <ol class="stepper" id="stepper" aria-label="Étapes de réservation" hidden></ol>
        <div class="layout" id="layout">
          <div class="panel" id="main"></div>
          <aside class="summary" id="summary" hidden></aside>
        </div>
      </div>`;
    this._main = this._root.getElementById('main');
    this._summary = this._root.getElementById('summary');
    this._stepper = this._root.getElementById('stepper');
    this._layout = this._root.getElementById('layout');

    // What happens inside the card form is its own business.
    const inCard = (event) => Boolean(this._card && this._card.contains(event.target));
    this._root.addEventListener('click', (event) => {
      if (inCard(event)) return;
      const target = event.target.closest('[data-action]');
      if (target && !target.disabled) {
        this._act(target.dataset.action);
      }
    });
    this._root.addEventListener('change', (event) => inCard(event) || this._onChange(event.target));
    this._root.addEventListener('input', (event) => inCard(event) || this._onInput(event.target));
    this._root.addEventListener('submit', (event) => {
      if (inCard(event)) return;
      event.preventDefault();
      const form = event.target.closest('[data-submit]');
      if (form) {
        this._act(form.dataset.submit);
      }
    });

    this._setupResizeReport();
    this._renderLoading();
  }

  // Wix re-measures a custom element only after an attribute is set, so the page code answers
  // this event with a benign attribute. Without it the page grows under the footer.
  _setupResizeReport() {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    let last = 0;
    let frame = 0;
    this._resizer = new ResizeObserver(() => {
      if (frame) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        const height = Math.round(this._root.querySelector('.wrap').getBoundingClientRect().height);
        if (height > 0 && Math.abs(height - last) >= 1) {
          last = height;
          this.dispatchEvent(new CustomEvent('contentResize', { detail: { height }, bubbles: true, composed: true }));
        }
      });
    });
    this._resizer.observe(this._root.querySelector('.wrap'));
  }

  // ---------- talking to the page code ----------

  _rpc(action, payload, timeout = RPC_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      this._seq += 1;
      this._queue.push({ id: this._seq, action, payload, timeout, resolve, reject });
      this._pump();
    });
  }

  // One request at a time, so two answers can never overwrite each other in the attribute.
  _pump() {
    if (this._inflight || !this._queue.length) {
      return;
    }
    const job = this._queue.shift();
    this._inflight = job;
    job.attempts = 0;
    job.acked = false;
    this._arm(job);
  }

  // Starts the countdown of a request and sends it until the page code confirms it.
  _arm(job) {
    clearTimeout(job.timer);
    clearTimeout(job.resend);
    job.timer = setTimeout(() => {
      if (this._inflight === job) {
        debug('request #' + job.id, job.action, 'TIMED OUT after', job.timeout, 'ms: no answer from the page code', job.acked ? '(it had received the request)' : '(it NEVER confirmed receiving the request)');
        clearTimeout(job.resend);
        this._inflight = null;
        job.reject(Object.assign(new Error(TIMEOUT_ERROR), { timeout: true }));
        this._pump();
      }
    }, job.timeout);
    if (!job.acked) {
      this._sendRpc(job);
      this._scheduleResend(job);
    }
  }

  _pauseJob() {
    const job = this._inflight;
    if (job) {
      clearTimeout(job.timer);
      clearTimeout(job.resend);
      job.paused = true;
    }
  }

  _resumeJob() {
    const job = this._inflight;
    if (job && job.paused) {
      job.paused = false;
      job.attempts = 0;
      debug('back on the page, request #' + job.id, job.action, 'goes on');
      this._arm(job);
    }
  }

  _sendRpc(job) {
    debug('sending request #' + job.id, job.action, job.attempts ? '(attempt ' + (job.attempts + 1) + ')' : '');
    this.dispatchEvent(
      new CustomEvent('rpc', {
        detail: { session: this._session, id: job.id, action: job.action, payload: job.payload },
        bubbles: true,
        composed: true
      })
    );
  }

  // Sends the request again until the page code confirms it has it.
  _scheduleResend(job) {
    const delay = RESEND_DELAYS_MS[Math.min(job.attempts, RESEND_DELAYS_MS.length - 1)];
    job.resend = setTimeout(() => {
      if (this._inflight !== job || job.acked || job.attempts >= MAX_RESENDS) {
        return;
      }
      job.attempts += 1;
      debug('request #' + job.id, job.action, 'not confirmed by the page code yet, sending it again');
      this._sendRpc(job);
      this._scheduleResend(job);
    }, delay);
  }

  // The page code says it received request <id>: no need to send it again.
  _onAck(value) {
    const job = this._inflight;
    if (job && String(job.id) === String(value) && !job.acked) {
      job.acked = true;
      clearTimeout(job.resend);
      debug('request #' + job.id, job.action, 'confirmed by the page code');
    }
  }

  _onReply(raw) {
    let reply;
    try {
      reply = JSON.parse(raw);
    } catch (error) {
      return;
    }
    const job = this._inflight;
    if (!job || !reply || reply.id !== job.id) {
      debug('an answer arrived that no request is waiting for, ignored | answer id:', reply && reply.id, '| waiting for:', job && job.id);
      return;
    }
    debug('answer for request #' + job.id, job.action, reply.ok ? 'ok' : 'ERROR: ' + reply.error);
    clearTimeout(job.timer);
    clearTimeout(job.resend);
    this._inflight = null;
    if (reply.ok) {
      job.resolve(reply.data);
    } else {
      job.reject(new Error(reply.error || DEFAULT_ERROR));
    }
    this._pump();
  }

  // A newer price request makes the waiting ones useless.
  _dropQueued(action) {
    this._queue = this._queue.filter((job) => {
      if (job.action === action) {
        job.reject(Object.assign(new Error('superseded'), { superseded: true }));
        return false;
      }
      return true;
    });
  }

  _errorText(error) {
    return error && typeof error.message === 'string' && error.message ? error.message : DEFAULT_ERROR;
  }

  _navigate(to) {
    // The part after "?" can hold the customer's secret key: it is never logged.
    debug('asking the page to go to', String(to).split('?')[0]);
    this.dispatchEvent(new CustomEvent('navigate', { detail: { to }, bubbles: true, composed: true }));
  }

  // ---------- start ----------

  async _start(slug) {
    if (this._startedFor === slug) {
      return;
    }
    debug('starting for trip', JSON.stringify(slug));
    this._startedFor = slug;
    clearTimeout(this._watchdog);
    this._quote = null;
    if (!slug) {
      this._showMessage('Aucun séjour sélectionné', 'Choisissez un séjour dans la liste pour le réserver.');
      return;
    }
    this._renderLoading();
    try {
      const config = await this._rpc('getConfig', { slug });
      if (this._startedFor === slug) {
        this._enterTrip(config);
      }
    } catch (error) {
      if (this._startedFor === slug) {
        this._showMessage('Séjour indisponible', this._errorText(error));
      }
    }
  }

  _enterTrip(config) {
    this._config = config;
    this._people = [];
    this._accepted = false;
    this._result = null;
    this._modeShape = '';
    this._resumeStep = 0;
    this._resumed = false;
    this._firstName = '';
    this._cardOutcome = '';
    const draft = this._readDraft(config);
    // A booking just made in this tab: its payment or its confirmation, not an empty form (so nobody books twice by mistake).
    if (draft && draft.result) {
      this._choice = draft.choice;
      this._firstName = draft.firstName || '';
      this._cardOutcome = draft.cardOutcome || '';
      this._result = draft.result;
      this._resumed = true;
      this._view = 'booking';
      this._goTo(this._awaitsCard() ? 4 : 5, true);
      if (this._cardOutcome === 'pending') this._checkPending();
      return;
    }
    // A full trip offers the waitlist, whatever else is missing.
    if (config.trip.isFull || config.maxParticipants < 1) {
      this._view = 'full';
      this._renderFull();
      return;
    }
    if (!config.options.length) {
      this._showMessage('Séjour indisponible', "Ce séjour n'est pas encore ouvert aux réservations.");
      return;
    }
    this._choice = {
      optionId: config.options[0]._id,
      participants: 1,
      insuranceId: '',
      paymentMode: 'deposit',
      method: config.methods.length ? config.methods[0].value : ''
    };
    this._couponText = '';
    this._couponError = '';
    if (draft) {
      this._useDraft(draft);
    }
    if (this._resumeStep) {
      // Steps 3 and 4 need the price: the loading screen stays until it is there (see _requestQuote).
      this._requestQuote();
      return;
    }
    this._view = 'booking';
    this._goTo(2, true);
    this._requestQuote();
  }

  // ---------- progress kept in the tab ----------

  _saveDraft() {
    if (!this._config || this._view !== 'booking') {
      return;
    }
    // Once the booking is made, what was typed about the people is no longer kept.
    const data = this._result
      ? { at: Date.now(), choice: this._choice, result: this._result, firstName: this._firstName, cardOutcome: this._cardOutcome }
      : { at: Date.now(), step: this._step, choice: this._choice, people: this._people, accepted: this._accepted, couponText: this._couponText };
    try {
      window.sessionStorage.setItem(DRAFT_KEY + this._config.trip.slug, JSON.stringify(data));
    } catch (error) {
      // Storage switched off in this browser: the form works, it just does not remember.
    }
  }

  _clearDraft() {
    try {
      window.sessionStorage.removeItem(DRAFT_KEY + this._config.trip.slug);
    } catch (error) {
      // Nothing was stored.
    }
  }

  _readDraft(config) {
    try {
      const draft = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY + config.trip.slug));
      if (!draft || !draft.choice) {
        return null;
      }
      const age = Date.now() - draft.at;
      if (!(age >= 0 && age < (draft.result && (!draft.result.payUrl || draft.cardOutcome) ? CONFIRMATION_MAX_MS : DRAFT_MAX_MS)) || (draft.result && !draft.result.display)) {
        return null;
      }
      return draft;
    } catch (error) {
      return null;
    }
  }

  // Puts a draft back. What no longer exists (an option, an insurance, a payment method, places) takes its default value.
  _useDraft(draft) {
    const config = this._config;
    const saved = draft.choice;
    const choice = this._choice;
    const optionKept = config.options.some((item) => item._id === saved.optionId);
    if (optionKept) choice.optionId = saved.optionId;
    const wanted = Math.floor(Number(saved.participants)) || 1;
    choice.participants = Math.min(Math.max(1, wanted), config.maxParticipants);
    const insuranceKept = !saved.insuranceId || config.insurances.some((item) => item._id === saved.insuranceId);
    if (insuranceKept) choice.insuranceId = saved.insuranceId || '';
    if (saved.paymentMode === 'full' || saved.paymentMode === 'deposit') choice.paymentMode = saved.paymentMode;
    if (config.methods.some((item) => item.value === saved.method)) choice.method = saved.method;
    choice.couponCode = typeof saved.couponCode === 'string' ? saved.couponCode : '';
    this._couponText = typeof draft.couponText === 'string' ? draft.couponText : '';
    this._people = (Array.isArray(draft.people) ? draft.people : []).slice(0, config.maxParticipants).map((person) => {
      const clean = this._blankPerson();
      Object.keys(clean).forEach((key) => {
        if (person && typeof person[key] === 'string') clean[key] = person[key];
      });
      return clean;
    });
    this._accepted = draft.accepted === true;
    const sameTrip = optionKept && insuranceKept && choice.participants === wanted;
    this._resumeStep = sameTrip && (draft.step === 3 || draft.step === 4) ? draft.step : 0;
    debug('progress found in this tab, back to step', this._resumeStep || 2);
  }

  // ---------- views ----------

  _setLayout({ stepper, summary, full }) {
    this._stepper.hidden = !stepper;
    this._summary.hidden = !summary;
    this._layout.classList.toggle('full', Boolean(full));
    if (stepper) {
      this._stepper.innerHTML = STEP_LABELS.map((label, index) => {
        const number = index + 1;
        const state = number < this._step ? 'done' : number === this._step ? 'current' : '';
        return `<li class="${state}"${state === 'current' ? ' aria-current="step"' : ''}><span class="num">${
          state === 'done' ? icon('check', 16) : number
        }</span><span class="label-text">${label}</span></li>`;
      }).join('');
    }
  }

  _renderLoading() {
    this._view = 'loading';
    this._setLayout({ stepper: false, summary: true });
    this._main.innerHTML = `<div aria-busy="true" aria-label="Chargement"><div class="sk h1"></div><div class="sk line"></div>
      <div class="sk tile-sk"></div><div class="sk tile-sk"></div><div class="sk tile-sk"></div></div>`;
    this._summary.innerHTML = `<div class="card"><div class="sk art"></div><div class="sum-body"><div class="sk line" style="width:70%;margin-bottom:12px"></div><div class="sk line" style="width:50%;margin-bottom:0"></div></div></div>`;
  }

  _showMessage(title, text) {
    this._view = 'message';
    this._setLayout({ stepper: false, summary: false, full: true });
    this._main.innerHTML = `<div class="message"><h2 tabindex="-1" data-focus>${esc(title)}</h2><p>${esc(text)}</p>
      <button type="button" class="btn" data-action="home">Voir les séjours</button></div>`;
  }

  _goTo(step, silent) {
    this._step = step;
    const stepper = true;
    this._setLayout({ stepper, summary: step !== 5, full: step === 5 });
    this._modeShape = '';
    this._removeCard();
    if (step === 2) this._renderStep2();
    if (step === 3) this._renderStep3();
    if (step === 4) this._renderStep4();
    if (step === 5) this._renderStep5();
    if (step !== 5) this._renderSummary();
    this._saveDraft();
    if (!silent) {
      this._focusHeading();
    }
  }

  _focusHeading() {
    const heading = this._root.querySelector('[data-focus]');
    if (heading) {
      heading.focus({ preventScroll: true });
    }
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  }

  _announce(text) {
    this._root.getElementById('live').textContent = text;
  }

  // ---------- summary (trip card + amounts) ----------

  _badgeText(trip) {
    if (trip.placesLeft <= 0) return 'Complet';
    if (trip.placesLeft <= LOW_PLACES) return `Plus que ${plural(trip.placesLeft, 'place', 'places')}`;
    return `${trip.placesLeft} places`;
  }

  _renderSummary() {
    const config = this._config;
    if (!config) {
      return;
    }
    const trip = config.trip;
    const quote = this._quote;
    const choice = this._choice;
    const option = config.options.find((item) => item._id === choice.optionId);
    const insurance = config.insurances.find((item) => item._id === choice.insuranceId);

    let rows = '';
    if (this._view === 'booking' && quote && option) {
      const d = quote.display;
      rows = `<div class="sum-rows${this._quoteLoading ? ' loading' : ''}">
        <div class="sum-row"><span>${esc(option.label)} × ${choice.participants}</span><span class="amt">${esc(d.tripTotal)}</span></div>
        ${quote.discountAmount > 0 ? `<div class="sum-row discount"><span>Remise ${esc(quote.couponCode)}</span><span class="amt">${esc(d.discountAmount)}</span></div>` : ''}
        ${insurance ? `<div class="sum-row"><span>${esc(insurance.name)}</span><span class="amt">${esc(d.insuranceAmount)}</span></div>` : ''}
        <div class="sum-row total"><span>Total</span><span class="amt">${esc(d.total)}</span></div>
        <div class="sum-row due"><span>À régler maintenant</span><span class="amt">${esc(d.dueNow)}</span></div>
        ${quote.balanceDue > 0 ? `<div class="sum-row muted"><span>Solde avant le ${esc(d.balanceDate)}</span><span class="amt">${esc(d.balanceDue)}</span></div>` : ''}
      </div>
      <ul class="perks"><li>${icon('check', 16)}Place réservée dès la validation</li>
        ${insurance && quote.paymentMode === 'deposit' ? `<li>${icon('shield', 16)}L'assurance est réglée en totalité à l'inscription</li>` : ''}
      </ul>`;
    } else if (this._view === 'booking') {
      rows = `<div class="sum-rows"><div class="sk line" style="width:100%;margin:0"></div><div class="sk line" style="width:70%;margin:0"></div></div>`;
    }

    this._summary.innerHTML = `<div class="card">
      <div class="sum-art">${trip.image ? `<img src="${esc(trip.image)}" alt="">` : ''}<svg class="fallback" viewBox="0 0 320 140" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path fill="currentColor" d="M0 140V96l58-46 40 30 52-62 70 80 36-26 64 52v16Z"/></svg>
        <span class="badge">${esc(this._badgeText(trip))}</span></div>
      <div class="sum-body"><h3>${esc(trip.title)}</h3>
        <div class="meta"><div>${icon('calendar', 18)}<span>${esc(trip.dates)}</span></div>
          ${trip.place ? `<div>${icon('pin', 18)}<span>${esc(trip.place)}</span></div>` : ''}
          ${trip.level ? `<div>${icon('mountain', 18)}<span>${esc(trip.level)}</span></div>` : ''}</div>
        ${safeHref(trip.infoUrl) ? `<a class="sum-link" href="${esc(safeHref(trip.infoUrl))}" target="_blank" rel="noopener">Voir la page du séjour</a>` : ''}
        ${rows}</div></div>`;
    const image = this._summary.querySelector('.sum-art img');
    if (image) {
      image.addEventListener('error', () => image.remove());
    }
  }

  // ---------- step 2: reservation ----------

  _tile(name, value, title, desc, price, selected, priceAttr = '') {
    return `<label class="tile${selected ? ' selected' : ''}"><input type="radio" name="${name}" value="${esc(value)}"${selected ? ' checked' : ''}>
      <span class="dot"></span><span class="main"><span class="t-title">${esc(title)}</span>${desc ? `<span class="t-desc">${esc(desc)}</span>` : ''}</span>
      ${price === null ? '' : `<span class="t-price"${priceAttr}>${esc(price)}</span>`}</label>`;
  }

  _renderStep2() {
    const { trip, options, insurances, maxParticipants } = this._config;
    const choice = this._choice;
    let html = `<h2 tabindex="-1" data-focus>${esc(trip.title)}</h2>
      <p class="sub">${esc(trip.dates)}${trip.place ? ` · ${esc(trip.place)}` : ''}</p>`;

    if (options.length > 1) {
      html += `<div class="label">Formule</div><div class="tiles" role="radiogroup" aria-label="Formule">${options
        .map((option) => this._tile('option', option._id, option.label, '', option.priceText, option._id === choice.optionId))
        .join('')}</div>`;
    } else {
      html += `<p class="hint" style="margin:0 0 4px">Prix par personne : <strong>${esc(options[0].priceText)}</strong></p>`;
    }

    html += `<div class="label">Nombre de participants</div>
      <div class="counter"><button type="button" class="round" data-action="minus" aria-label="Retirer un participant">−</button>
        <output id="count" aria-live="polite">${choice.participants}</output>
        <button type="button" class="round" data-action="plus" aria-label="Ajouter un participant">+</button></div>
      <p class="hint">${plural(trip.placesLeft, 'place disponible', 'places disponibles')} sur ce séjour.</p>`;

    if (insurances.length) {
      html += `<div class="label">Assurance</div><div class="tiles" role="radiogroup" aria-label="Assurance">
        ${this._tile('insurance', '', 'Sans assurance', "Je ne souhaite pas souscrire d'assurance.", '0 €', !choice.insuranceId)}
        ${insurances
          .map((item) =>
            this._tile('insurance', item._id, item.name, '', this._insurancePrice(item._id), item._id === choice.insuranceId, ` data-ins-price="${esc(item._id)}"`)
          )
          .join('')}</div><div class="detail" id="insuranceDetail"></div>`;
    }

    html += `<div id="modeBox"></div><p class="notice error" id="stepError" role="alert" hidden></p>
      <div class="nav"><button type="button" class="btn ghost" data-action="home">← Changer de séjour</button>
        <button type="button" class="btn" data-action="to-registration" id="continue2" disabled>Continuer vers l'inscription</button></div>`;
    this._main.innerHTML = html;
    this._updateCounter(maxParticipants);
    this._renderInsuranceDetail();
    this._renderModeBox();
    this._refreshContinue();
  }

  _insurancePrice(id) {
    const offer = this._quote && this._quote.insuranceOffers && this._quote.insuranceOffers.find((item) => item._id === id);
    return offer ? offer.display : '…';
  }

  _updateCounter() {
    const max = this._config.maxParticipants;
    const count = this._root.getElementById('count');
    if (!count) {
      return;
    }
    count.textContent = this._choice.participants;
    this._root.querySelector('[data-action="minus"]').disabled = this._choice.participants <= 1;
    this._root.querySelector('[data-action="plus"]').disabled = this._choice.participants >= max;
  }

  _renderInsuranceDetail() {
    const box = this._root.getElementById('insuranceDetail');
    if (!box) {
      return;
    }
    const insurance = this._config.insurances.find((item) => item._id === this._choice.insuranceId);
    if (!insurance) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `${insurance.description ? `<p>${esc(insurance.description)}</p>` : ''}
      ${insurance.infoPdfUrl ? `<p><a href="${esc(insurance.infoPdfUrl)}" target="_blank" rel="noopener">Voir les garanties (PDF)</a></p>` : ''}
      <p class="notice">L'assureur demande quelques informations en plus pour chaque participant : date et lieu de naissance, adresse. Elles vous seront demandées à l'étape suivante.</p>`;
  }

  // The deposit / full payment choice. Rebuilt only when its shape changes, so keyboard focus stays.
  _renderModeBox() {
    const box = this._root.getElementById('modeBox');
    if (!box) {
      return;
    }
    const quote = this._quote;
    const days = this._config.balanceDaysBefore;
    const shape = !quote ? 'wait' : quote.forcedFull ? 'forced' : 'choice';

    if (this._modeShape !== shape) {
      this._modeShape = shape;
      if (shape === 'wait') {
        box.innerHTML = `<div class="label">Règlement du séjour</div><div class="sk tile-sk"></div>`;
      } else if (shape === 'forced') {
        box.innerHTML = `<div class="label">Règlement du séjour</div>
          <p class="notice" style="margin-top:0">Départ dans moins de ${days} jours : la totalité du séjour est à régler à l'inscription.</p>`;
      } else {
        const mode = this._choice.paymentMode;
        box.innerHTML = `<div class="label">Règlement du séjour</div><div class="tiles" role="radiogroup" aria-label="Règlement du séjour">
          ${this._tile('paymode', 'deposit', 'Acompte', '', '', mode === 'deposit', ' data-mode-price="deposit"')}
          ${this._tile('paymode', 'full', 'Totalité maintenant', 'Tout est réglé, plus rien à faire avant le départ.', '', mode === 'full', ' data-mode-price="full"')}</div>`;
        const first = box.querySelector('.tile .main');
        const desc = document.createElement('span');
        desc.className = 't-desc';
        desc.setAttribute('data-mode-desc', 'deposit');
        first.appendChild(desc);
      }
    }
    if (shape === 'choice') {
      const display = quote.display;
      box.querySelector('[data-mode-price="deposit"]').textContent = display.deposit;
      box.querySelector('[data-mode-price="full"]').textContent = display.tripNet;
      box.querySelector('[data-mode-desc="deposit"]').textContent = `Solde de ${display.depositBalance} à régler avant le ${display.depositBalanceDate}.`;
    }
  }

  _refreshContinue() {
    const button = this._root.getElementById('continue2');
    if (button) {
      button.disabled = !this._quote || this._quoteLoading;
    }
  }

  // ---------- price ----------

  _requestQuote() {
    this._quoteSeq += 1;
    const seq = this._quoteSeq;
    this._quoteLoading = true;
    this._quoteError = '';
    this._dropQueued('getQuote');
    this._applyQuote();
    const { trip } = this._config;
    const choice = this._choice;
    this._rpc('getQuote', {
      tripId: trip._id,
      optionId: choice.optionId,
      participants: choice.participants,
      insuranceId: choice.insuranceId || null,
      paymentMode: choice.paymentMode,
      couponCode: choice.couponCode || ''
    }).then(
      (quote) => {
        if (seq !== this._quoteSeq) return;
        if (choice.couponCode) {
          // A refused code is taken off: the price shown is the price that will be booked.
          this._couponError = quote.couponError || '';
          choice.couponCode = quote.couponCode || '';
        }
        this._quote = quote;
        this._quoteLoading = false;
        this._resume();
        this._saveDraft();
        this._applyQuote();
      },
      (error) => {
        if ((error && error.superseded) || seq !== this._quoteSeq) return;
        this._quote = null;
        this._quoteLoading = false;
        this._quoteError = this._errorText(error);
        // Without a price the later steps cannot be shown: back to step 2, where the message is.
        if (this._resumeStep) this._resumeStep = 2;
        this._resume();
        this._applyQuote();
      }
    );
  }

  // After a refresh: opens the step the customer was on, once its price is there.
  _resume() {
    const step = this._resumeStep;
    if (step) {
      this._resumeStep = 0;
      this._view = 'booking';
      this._goTo(step, true);
    }
  }

  // Shows the latest price wherever it is on screen, without rebuilding the form.
  _applyQuote() {
    if (this._view !== 'booking') {
      return;
    }
    if (this._step !== 5) {
      this._renderSummary();
    }
    const quote = this._quote;
    if (this._step === 2) {
      this._root.querySelectorAll('[data-ins-price]').forEach((node) => {
        node.textContent = this._insurancePrice(node.getAttribute('data-ins-price'));
      });
      this._renderModeBox();
      this._refreshContinue();
      this._showStepError(this._quoteError);
    }
    if (this._step === 4 && quote) {
      const amount = this._root.getElementById('payAmount');
      if (amount) {
        amount.textContent = quote.display.dueNow;
      }
      this._renderCoupon();
      this._renderInstructions();
    }
    if (this._quote && !this._quoteLoading) {
      this._announce(`À régler maintenant : ${this._quote.display.dueNow}`);
    }
  }

  _showStepError(text) {
    const box = this._root.getElementById('stepError');
    if (box) {
      box.textContent = text || '';
      box.hidden = !text;
    }
  }

  // ---------- step 3: registration ----------

  _blankPerson() {
    return { firstName: '', lastName: '', email: '', phone: '', emergencyName: '', emergencyPhone: '', notes: '', birthDate: '', birthPlace: '', address: '', postalCode: '', city: '' };
  }

  _isInsured() {
    return Boolean(this._choice.insuranceId);
  }

  _field(index, key, label, options = {}) {
    const id = `p${index}-${key}`;
    const value = this._people[index][key];
    const lead = index === 0;
    const auto = lead && options.auto ? options.auto : 'off';
    let control;
    if (options.textarea) {
      control = `<textarea id="${id}" data-p="${index}" data-f="${key}" placeholder="${esc(options.placeholder || '')}" autocomplete="off">${esc(value)}</textarea>`;
    } else {
      const today = new Date().toISOString().slice(0, 10);
      control = `<input id="${id}" data-p="${index}" data-f="${key}" type="${options.type || 'text'}" value="${esc(value)}" autocomplete="${auto}"
        ${options.placeholder ? `placeholder="${esc(options.placeholder)}"` : ''}${options.type === 'date' ? ` min="1900-01-01" max="${today}"` : ''}${options.type === 'email' ? ' inputmode="email"' : ''}${options.type === 'tel' ? ' inputmode="tel"' : ''}>`;
    }
    return `<div class="field${options.wide ? ' wide' : ''}" data-wrap="${id}"><label for="${id}">${label}${options.optional ? ' <span class="opt">(facultatif)</span>' : ''}</label>
      ${control}<span class="err">${esc(options.error || 'Champ obligatoire.')}</span></div>`;
  }

  _renderStep3() {
    while (this._people.length < this._choice.participants) this._people.push(this._blankPerson());
    this._people.length = this._choice.participants;
    const insured = this._isInsured();
    const cgv = this.getAttribute('cgv-url');
    const terms = cgv
      ? `<a href="${esc(cgv)}" target="_blank" rel="noopener">conditions générales de vente</a>`
      : 'conditions générales de vente';

    let html = `<h2 tabindex="-1" data-focus>Inscription</h2>
      <p class="sub">Vos informations pour le séjour${insured ? ", et celles demandées par l'assureur" : ''}.</p>
      <form novalidate data-submit="to-payment">`;
    this._people.forEach((person, index) => {
      const lead = index === 0;
      html += `<div class="participant"><div class="participant-head"><h3>Participant ${index + 1}</h3>${lead ? '<span class="role">Contact principal</span>' : ''}</div><div class="grid2">
        ${this._field(index, 'firstName', 'Prénom', { auto: 'given-name' })}
        ${this._field(index, 'lastName', 'Nom', { auto: 'family-name' })}
        ${this._field(index, 'email', 'E-mail', { type: 'email', auto: 'email', optional: !lead, error: "Merci d'indiquer un e-mail valide." })}
        ${this._field(index, 'phone', 'Téléphone', { type: 'tel', auto: 'tel', optional: !lead, error: "Merci d'indiquer un numéro valide." })}
        ${lead ? this._field(index, 'emergencyName', "Personne à prévenir en cas d'urgence") + this._field(index, 'emergencyPhone', 'Son téléphone', { type: 'tel', error: "Merci d'indiquer un numéro valide." }) : ''}
        ${insured ? `<div class="sub-block"><div class="sub-title">${icon('shield', 18)}Informations pour l'assurance</div><div class="grid2">
            ${this._field(index, 'birthDate', 'Date de naissance', { type: 'date', auto: 'bday', error: "Obligatoire pour l'assurance." })}
            ${this._field(index, 'birthPlace', 'Lieu de naissance', { placeholder: 'Ville, pays', error: "Obligatoire pour l'assurance." })}
            ${this._field(index, 'address', 'Adresse', { wide: true, auto: 'street-address', placeholder: 'N° et rue', error: "Obligatoire pour l'assurance." })}
            ${this._field(index, 'postalCode', 'Code postal', { auto: 'postal-code' })}
            ${this._field(index, 'city', 'Ville', { auto: 'address-level2' })}</div></div>` : ''}
        ${this._field(index, 'notes', 'Une question, une remarque ?', { textarea: true, optional: true, wide: true, placeholder: 'Allergies, covoiturage, partage de chambre…' })}
      </div></div>`;
    });
    html += `<div class="check-wrap" data-wrap="accepted"><label class="check"><input type="checkbox" data-f="accepted"${this._accepted ? ' checked' : ''}>
        <span>J'ai lu et j'accepte les ${terms} de Lilika${insured ? " et les conditions de l'assurance choisie" : ''}.</span></label>
        <span class="err">Merci d'accepter les conditions générales de vente.</span></div>
      <p class="notice error" id="stepError" role="alert" hidden></p>
      <div class="nav"><button type="button" class="btn ghost" data-action="to-booking">← Retour</button>
        <button type="submit" class="btn">Continuer vers le paiement</button></div></form>`;
    this._main.innerHTML = html;
  }

  _validatePeople() {
    const insured = this._isInsured();
    let first = null;
    const mark = (id, ok) => {
      const wrap = this._root.querySelector(`[data-wrap="${id}"]`);
      if (!wrap) return;
      wrap.classList.toggle('invalid', !ok);
      if (!ok && !first) first = wrap;
    };
    const filled = (value) => String(value).trim() !== '';
    this._people.forEach((person, index) => {
      const lead = index === 0;
      const key = `p${index}-`;
      mark(`${key}firstName`, filled(person.firstName));
      mark(`${key}lastName`, filled(person.lastName));
      mark(`${key}email`, lead ? EMAIL_PATTERN.test(person.email.trim()) : !filled(person.email) || EMAIL_PATTERN.test(person.email.trim()));
      mark(`${key}phone`, lead ? PHONE_PATTERN.test(person.phone.trim()) : !filled(person.phone) || PHONE_PATTERN.test(person.phone.trim()));
      if (lead) {
        mark(`${key}emergencyName`, filled(person.emergencyName));
        mark(`${key}emergencyPhone`, PHONE_PATTERN.test(person.emergencyPhone.trim()));
      }
      if (insured) {
        ['birthDate', 'birthPlace', 'address', 'postalCode', 'city'].forEach((field) => mark(`${key}${field}`, filled(person[field])));
      }
    });
    mark('accepted', this._accepted);
    if (first) {
      const target = first.querySelector('input, textarea, select');
      if (target) target.focus({ preventScroll: true });
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      this._showStepError('Merci de compléter les champs indiqués.');
      return false;
    }
    this._showStepError('');
    return true;
  }

  // ---------- step 4: payment ----------

  _renderStep4() {
    if (this._awaitsCard()) {
      this._renderCard();
      return;
    }
    const { methods } = this._config;
    const quote = this._quote;
    const deposit = quote.paymentMode === 'deposit';
    const amountLabel = deposit ? (this._isInsured() ? 'Acompte et assurance à régler' : 'Acompte à régler') : 'Montant à régler';

    let html = `<h2 tabindex="-1" data-focus>Paiement</h2><p class="sub">Choisissez comment vous souhaitez régler.</p>
      <div class="pay-amount"><span>${amountLabel}</span><strong id="payAmount">${esc(quote.display.dueNow)}</strong></div><div class="coupon" id="coupon"></div>`;
    if (!methods.length) {
      html += `<p class="notice error">Aucun moyen de paiement n'est disponible pour le moment. Merci de nous contacter.</p>`;
    } else {
      html += `<div class="label">Moyen de règlement</div><div class="tiles" role="radiogroup" aria-label="Moyen de règlement">${methods
        .map((method) => this._tile('method', method.value, method.label, '', null, method.value === this._choice.method))
        .join('')}</div><div id="instructions"></div>`;
    }
    html += `<p class="notice error" id="stepError" role="alert" hidden></p>
      <div class="nav"><button type="button" class="btn ghost" data-action="to-registration">← Retour</button>
        <button type="button" class="btn" data-action="submit" id="submitButton"${methods.length ? '' : ' disabled'}>${this._submitLabel()}</button></div>`;
    this._main.innerHTML = html;
    this._renderCoupon();
    this._renderInstructions();
  }

  // The booking is made and the card payment is still to do.
  _awaitsCard() {
    return Boolean(this._result && this._result.payUrl && !this._cardOutcome);
  }

  // The card form, on this same page. It is the element lilika-pay (copied at the end of this file), a child of this
  // element shown through a slot: the Systempay form only works outside of a shadow root.
  _renderCard() {
    const result = this._result;
    const d = result.display;
    // The amounts of the booking that was saved: no new price is asked.
    this._quote = { display: d, discountAmount: d.discountAmount ? 1 : 0, couponCode: this._choice.couponCode || '', balanceDue: d.balanceDate ? 1 : 0, paymentMode: d.balanceDate ? 'deposit' : 'full' };
    this._quoteLoading = false;
    this._main.innerHTML = `<h2 tabindex="-1" data-focus>Paiement par carte</h2>
      <p class="sub">${this._firstName ? `${esc(this._firstName)}, il` : 'Il'} ne reste plus que le paiement pour confirmer votre place.</p>
      <div class="pay-amount"><span>${d.balanceDate ? 'Acompte à régler' : 'Montant à régler'}</span><strong id="payAmount">${esc(d.dueNow)}</strong></div>
      <div class="card-slot"><slot name="card"></slot></div>
      <p class="hint">Réservation ${esc(result.reference)}. Votre place est gardée jusqu'au ${esc(result.holdUntilText)} : vous pouvez aussi payer plus tard avec le lien reçu par e-mail.</p>
      <div class="nav"><button type="button" class="btn ghost" data-action="pay">Le formulaire ne s'affiche pas ?</button>${
        this._resumed ? '<button type="button" class="btn ghost" data-action="restart">Faire une autre réservation</button>' : ''
      }</div>`;
    const link = this._cardLink();
    const card = document.createElement('lilika-pay');
    card.slot = 'card';
    card.setAttribute('embedded', '');
    // Its requests go to the page code through this element. They stop here, so the page never gets them twice.
    card.addEventListener('rpc', (event) => {
      event.stopPropagation();
      this._relayCard(card, event.detail, link);
    });
    card.addEventListener('contentResize', (event) => event.stopPropagation());
    card.addEventListener('cardAccepted', () => {
      // Kept in the tab as "accepted, not confirmed yet", while the screen goes on with the check.
      this._cardOutcome = 'pending';
      this._saveDraft();
      this._cardOutcome = '';
    });
    card.addEventListener('cardDone', (event) => this._cardDone(event.detail.outcome, link));
    card.setAttribute('link-ref', link.reference);
    card.setAttribute('link-key', link.key);
    this._card = card;
    this._cardRequests = new Set();
    this.appendChild(card);
  }

  _removeCard() {
    if (this._card) {
      if (typeof this._card._removeForms === 'function') this._card._removeForms();
      this._card.remove();
      this._card = null;
    }
  }

  _cardLink() {
    const query = new URLSearchParams(String(this._result.payUrl).split('?')[1] || '');
    return { reference: query.get('ref') || '', key: query.get('key') || '' };
  }

  async _relayCard(card, { id, action, payload }, link) {
    card.setAttribute('rpc-ack', String(id));
    if (this._cardRequests.has(id)) {
      return;
    }
    this._cardRequests.add(id);
    let reply;
    try {
      reply = { id, ok: true, data: await this._rpc(action, { ...payload, ...link }) };
    } catch (error) {
      reply = { id, ok: false, error: this._errorText(error) };
    }
    card.setAttribute('rpc-reply', JSON.stringify(reply));
  }

  // Back on the page while the bank had not confirmed yet: is it confirmed now?
  async _checkPending() {
    const result = this._result;
    const view = await this._rpc('getBalance', this._cardLink()).catch(() => null);
    if (view && (view.state === 'balance' || view.state === 'paid') && this._result === result && this._step === 5) {
      this._cardOutcome = 'paid';
      this._goTo(5, true);
    }
  }

  async _cardDone(outcome, link) {
    let result = outcome;
    if (outcome === 'nothing_due') {
      // Paid already (for example in another tab), or no longer open.
      const view = await this._rpc('getBalance', link).catch(() => null);
      if (!view) {
        this._removeCard();
        this._showMessage('Vérification impossible', "Nous n'avons pas pu vérifier votre réservation. Rechargez la page dans un instant.");
        return;
      }
      if (view.state === 'closed') {
        this._clearDraft();
        this._removeCard();
        this._showMessage('Réservation fermée', "Cette réservation n'est plus ouverte. Contactez Lilika pour toute question.");
        return;
      }
      result = 'paid';
    }
    this._cardOutcome = result;
    this._goTo(5);
  }

  // The discount code: a field, or the accepted code with a button to take it off.
  _renderCoupon() {
    const box = this._root.getElementById('coupon');
    if (!box || !this._quote) {
      return;
    }
    const quote = this._quote;
    const checking = this._quoteLoading && Boolean(this._choice.couponCode);
    if (!checking && quote.couponCode) {
      box.innerHTML = `<div class="coupon-ok" role="status"><span>Code <strong>${esc(quote.couponCode)}</strong> appliqué : ${esc(quote.display.discountAmount)}</span>
        <button type="button" class="btn ghost small" data-action="coupon-remove">Retirer</button></div>`;
      return;
    }
    box.innerHTML = `<form class="field" data-submit="coupon-apply" novalidate><label for="couponInput">Code de réduction (facultatif)</label>
      <div class="coupon-row"><input id="couponInput" type="text" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(this._couponText)}"${this._couponError ? ' aria-invalid="true" aria-describedby="couponError"' : ''}>
        <button type="submit" class="btn secondary small" id="couponButton"${checking ? ' disabled' : ''}>${checking ? 'Vérification...' : 'Appliquer'}</button></div>
      <p class="coupon-error" id="couponError" role="alert"${this._couponError ? '' : ' hidden'}>${esc(this._couponError)}</p></form>`;
  }

  _submitLabel() {
    return this._choice.method === 'card' ? 'Réserver et payer par carte' : 'Réserver ma place';
  }

  _renderInstructions() {
    const submit = this._root.getElementById('submitButton');
    if (submit && !this._busy) {
      submit.textContent = this._submitLabel();
    }
    const box = this._root.getElementById('instructions');
    if (!box || !this._quote) {
      return;
    }
    const method = this._config.methods.find((item) => item.value === this._choice.method);
    if (!method) {
      box.innerHTML = '';
      return;
    }
    if (method.value === 'card') {
      box.innerHTML = `<div class="offline-box"><h4>${esc(method.label)} : ${esc(this._quote.display.dueNow)}</h4>
        <p>${esc(method.instructions)}</p><p>Votre place est confirmée dès que le paiement est accepté.</p></div>`;
      return;
    }
    box.innerHTML = `<div class="offline-box"><h4>${esc(method.label)} : ${esc(this._quote.display.dueNow)}</h4>
      ${method.instructions ? `<p class="pre">${esc(method.instructions)}</p>` : ''}
      ${method.document ? `<p>${linkButton(method.document.url, method.document.label, 'secondary')}</p>` : ''}
      <p>Votre place est réservée pendant <strong>${plural(this._config.holdDays, 'jour', 'jours')}</strong> en attendant votre règlement. Caroline confirme dès réception.</p></div>`;
  }

  async _submit() {
    if (this._busy || !this._quote || this._quoteLoading) {
      return;
    }
    if (this._couponText.trim() && !this._quote.couponCode && !this._couponError) {
      // A code was typed but not applied: apply it, so nobody pays the full price by mistake.
      this._applyCoupon();
      this._showStepError('Nous vérifions votre code. Regardez le montant, puis validez à nouveau.');
      return;
    }
    const { trip } = this._config;
    const choice = this._choice;
    const button = this._root.getElementById('submitButton');
    this._busy = true;
    this._showStepError('');
    button.disabled = true;
    button.innerHTML = '<span class="spinner"></span> Enregistrement…';
    try {
      const result = await this._rpc(
        'createBooking',
        {
          tripId: trip._id,
          optionId: choice.optionId,
          participants: this._people.map((person) => ({ ...person })),
          insuranceId: choice.insuranceId || null,
          paymentMode: this._quote.paymentMode,
          paymentMethod: choice.method,
          acceptedTerms: this._accepted,
          couponCode: choice.couponCode || '',
          expectedTotal: this._quote.total
        },
        BOOKING_TIMEOUT_MS
      );
      this._result = result;
      this._firstName = (this._people[0] && this._people[0].firstName) || '';
      this._people = [];
      this._busy = false;
      // By card: the form comes here, on the same step. The confirmation comes after the payment.
      this._goTo(this._awaitsCard() ? 4 : 5);
    } catch (error) {
      this._busy = false;
      button.disabled = false;
      button.textContent = this._submitLabel();
      this._showStepError(this._errorText(error));
      if (this._errorText(error).startsWith('Le prix vient de changer')) {
        this._requestQuote();
      }
    }
  }

  // ---------- step 5: confirmation ----------

  _renderStep5() {
    const result = this._result;
    const config = this._config;
    const choice = this._choice;
    const option = config.options.find((item) => item._id === choice.optionId);
    const insurance = config.insurances.find((item) => item._id === choice.insuranceId);
    const first = this._firstName;
    const d = result.display;
    const hasBalance = Boolean(d.balanceDate);
    const paid = this._cardOutcome === 'paid';
    const pending = this._cardOutcome === 'pending';
    const name = first ? `, ${esc(first)}` : '';
    const intro = paid
      ? `<h2 tabindex="-1" data-focus>Paiement reçu, merci${first ? ` ${esc(first)}` : ''} !</h2>
        <p class="sub" style="margin-bottom:0">Votre place pour <strong>${esc(result.tripTitle)}</strong> est confirmée. Un e-mail de confirmation vous est envoyé.</p>
        <span class="ref">Réservation ${esc(result.reference)}</span>`
      : pending
        ? `<h2 tabindex="-1" data-focus>Paiement en cours de confirmation</h2>
        <p class="sub" style="margin-bottom:0">Votre paiement a été accepté, mais la banque ne nous l'a pas encore confirmé. Vous recevrez un e-mail dès que ce sera fait. <strong>Ne payez pas une deuxième fois.</strong></p>
        <span class="ref">Réservation ${esc(result.reference)}</span>`
        : `<h2 tabindex="-1" data-focus>Place réservée${name} !</h2>
        <p class="sub" style="margin-bottom:0">Votre place pour <strong>${esc(result.tripTitle)}</strong> est bloquée jusqu'au ${esc(result.holdUntilText)}, en attente de votre règlement.</p>
        <span class="ref">Réservation ${esc(result.reference)}</span>
        <p class="hint">Indiquez cette référence lors de votre règlement.</p>`;
    const docLinks =
      linkButton(result.document && result.document.url, result.document && result.document.label) +
      linkButton(result.infoUrl, 'Fiche technique, CGV et assurances', 'secondary');

    this._main.innerHTML = `<div class="confirm"><div class="confirm-icon">${icon(paid ? 'check' : 'clock', 34)}</div>
        ${intro}</div>
      <div class="boxes"><div class="box"><h4>Récapitulatif</h4><div class="sum-rows">
          <div class="sum-row"><span>Dates</span><span>${esc(result.dates)}</span></div>
          ${option ? `<div class="sum-row"><span>Formule</span><span>${esc(option.label)}</span></div>` : ''}
          <div class="sum-row"><span>Participants</span><span>${result.participantsCount}</span></div>
          ${insurance ? `<div class="sum-row"><span>${esc(insurance.name)}</span><span>${esc(d.insuranceAmount)}</span></div>` : ''}
          ${d.discountAmount ? `<div class="sum-row discount"><span>Remise</span><span>${esc(d.discountAmount)}</span></div>` : ''}
          <div class="sum-row total"><span>Total</span><span>${esc(d.total)}</span></div>
          <div class="sum-row due"><span>${paid ? "Payé aujourd'hui" : pending ? 'Paiement en cours' : 'À régler maintenant'}</span><span>${esc(d.dueNow)}</span></div>
          ${hasBalance ? `<div class="sum-row muted"><span>Solde restant</span><span>${esc(d.balanceDue)}</span></div>` : ''}</div></div>
        <div class="box"><h4>Et ensuite ?</h4><ul class="timeline">
          <li><span class="tl-dot ok"></span><div>${paid ? 'Place confirmée' : 'Place réservée'}<small>Aujourd'hui</small></div></li>
          ${
            paid || pending
              ? `<li><span class="tl-dot${paid ? ' ok' : ''}"></span><div>Paiement par carte de ${esc(d.dueNow)}<small>${paid ? 'Reçu' : 'En attente de la banque'}</small></div></li>`
              : `<li><span class="tl-dot"></span><div>Votre règlement (${esc(result.methodLabel)})<small>Avant le ${esc(result.holdUntilText)}${result.instructions ? `, ${esc(result.instructions)}` : ''}</small></div></li>`
          }
          ${hasBalance ? `<li><span class="tl-dot"></span><div>Solde de ${esc(d.balanceDue)}<small>À régler avant le ${esc(d.balanceDate)}</small></div></li>` : ''}
          <li><span class="tl-dot"></span><div>Votre séjour<small>${esc(result.dates)}</small></div></li></ul></div></div>
      ${docLinks ? `<div class="doc-links">${docLinks}</div>` : ''}
      <div class="nav" style="justify-content:center"><button type="button" class="btn secondary" data-action="home">Retour aux séjours</button>${this._resumed ? '<button type="button" class="btn ghost" data-action="restart">Faire une autre réservation</button>' : ''}</div>`;
    this._announce(paid ? 'Votre paiement est reçu, votre place est confirmée.' : pending ? 'Votre paiement est en cours de confirmation.' : 'Votre place est réservée.');
  }

  // ---------- full trip: waitlist ----------

  _renderFull() {
    this._setLayout({ stepper: false, summary: true });
    this._main.innerHTML = `<h2 tabindex="-1" data-focus>Ce séjour est complet</h2>
      <p class="sub">Laissez-nous vos coordonnées : nous vous prévenons si une place se libère.</p>
      <form novalidate data-submit="join-waitlist"><div class="grid2">
        <div class="field wide" data-wrap="w-name"><label for="w-name">Nom et prénom</label><input id="w-name" data-w="name" autocomplete="name"><span class="err">Merci d'indiquer votre nom.</span></div>
        <div class="field" data-wrap="w-email"><label for="w-email">E-mail</label><input id="w-email" data-w="email" type="email" inputmode="email" autocomplete="email"><span class="err">Merci d'indiquer un e-mail valide.</span></div>
        <div class="field" data-wrap="w-phone"><label for="w-phone">Téléphone <span class="opt">(facultatif)</span></label><input id="w-phone" data-w="phone" type="tel" inputmode="tel" autocomplete="tel"><span class="err"></span></div></div>
      <p class="notice error" id="stepError" role="alert" hidden></p>
      <div class="nav"><button type="button" class="btn ghost" data-action="home">← Voir les autres séjours</button>
        <button type="submit" class="btn" id="waitButton">Me mettre sur la liste d'attente</button></div></form>`;
    this._renderSummary();
  }

  async _joinWaitlist() {
    if (this._busy) {
      return;
    }
    const value = (key) => this._root.querySelector(`[data-w="${key}"]`).value.trim();
    const name = value('name');
    const email = value('email');
    const phone = value('phone');
    const nameOk = name !== '';
    const emailOk = EMAIL_PATTERN.test(email);
    this._root.querySelector('[data-wrap="w-name"]').classList.toggle('invalid', !nameOk);
    this._root.querySelector('[data-wrap="w-email"]').classList.toggle('invalid', !emailOk);
    if (!nameOk || !emailOk) {
      this._showStepError('Merci de compléter les champs indiqués.');
      return;
    }
    const button = this._root.getElementById('waitButton');
    this._busy = true;
    this._showStepError('');
    button.disabled = true;
    button.innerHTML = '<span class="spinner"></span> Envoi…';
    try {
      const outcome = await this._rpc('joinWaitlist', { tripId: this._config.trip._id, name, email, phone });
      this._busy = false;
      this._main.innerHTML = `<div class="message"><div class="confirm-icon">${icon('check', 34)}</div>
        <h2 tabindex="-1" data-focus>${outcome && outcome.alreadyOnList ? 'Vous êtes déjà sur la liste' : "C'est noté !"}</h2>
        <p>${outcome && outcome.alreadyOnList ? "Votre e-mail figure déjà sur la liste d'attente de ce séjour." : "Vous êtes sur la liste d'attente. Nous vous écrivons si une place se libère."}</p>
        <button type="button" class="btn secondary" data-action="home">Voir les autres séjours</button></div>`;
      this._focusHeading();
    } catch (error) {
      this._busy = false;
      button.disabled = false;
      button.textContent = "Me mettre sur la liste d'attente";
      this._showStepError(this._errorText(error));
    }
  }

  // ---------- user actions ----------

  _act(action) {
    if (action === 'restart') {
      this._clearDraft();
      this._removeCard();
      this._startedFor = null;
      this._start(this.getAttribute('slug'));
    } else if (action === 'home') {
      if (this._config && this._step === 5) this._clearDraft();
      this._navigate(this.getAttribute('home-url') || '/');
    } else if (action === 'minus' || action === 'plus') {
      const next = this._choice.participants + (action === 'plus' ? 1 : -1);
      if (next >= 1 && next <= this._config.maxParticipants) {
        this._choice.participants = next;
        this._updateCounter();
        this._requestQuote();
      }
    } else if (action === 'to-registration') {
      if (this._step === 2 && (!this._quote || this._quoteLoading)) return;
      this._goTo(3);
    } else if (action === 'to-booking') {
      this._goTo(2);
    } else if (action === 'to-payment') {
      if (this._validatePeople() && this._quote && !this._quoteLoading) this._goTo(4);
    } else if (action === 'submit') {
      this._submit();
    } else if (action === 'coupon-apply') {
      this._applyCoupon();
    } else if (action === 'coupon-remove') {
      if (this._busy) return;
      this._choice.couponCode = '';
      this._couponText = '';
      this._couponError = '';
      this._showStepError('');
      this._requestQuote();
    } else if (action === 'pay') {
      if (this._result && this._result.payUrl) this._navigate(this._result.payUrl);
    } else if (action === 'join-waitlist') {
      this._joinWaitlist();
    }
  }

  _onChange(target) {
    this._changeValue(target);
    this._saveDraft();
  }

  _changeValue(target) {
    if (target.type === 'radio') {
      this._root.querySelectorAll(`input[name="${target.name}"]`).forEach((radio) => {
        radio.closest('.tile').classList.toggle('selected', radio.checked);
      });
      if (target.name === 'option') {
        this._choice.optionId = target.value;
        this._requestQuote();
      } else if (target.name === 'insurance') {
        this._choice.insuranceId = target.value;
        this._renderInsuranceDetail();
        this._requestQuote();
      } else if (target.name === 'paymode') {
        this._choice.paymentMode = target.value;
        this._requestQuote();
      } else if (target.name === 'method') {
        this._choice.method = target.value;
        this._renderInstructions();
      }
    } else if (target.dataset.f === 'accepted') {
      this._accepted = target.checked;
      if (target.checked) {
        const wrap = target.closest('[data-wrap]');
        if (wrap) wrap.classList.remove('invalid');
      }
    }
  }

  _applyCoupon() {
    if (this._busy || this._quoteLoading) {
      return;
    }
    const code = this._couponText.trim();
    this._showStepError('');
    this._couponError = code ? '' : 'Merci de saisir votre code.';
    if (!code) {
      this._renderCoupon();
      return;
    }
    this._choice.couponCode = code;
    this._requestQuote();
  }

  _onInput(target) {
    if (target.id === 'couponInput') {
      this._couponText = target.value;
      this._saveDraft();
      return;
    }
    const index = target.dataset.p;
    if (index === undefined) {
      return;
    }
    this._people[Number(index)][target.dataset.f] = target.value;
    this._saveDraft();
    const wrap = target.closest('[data-wrap]');
    if (wrap && wrap.classList.contains('invalid') && target.value.trim() !== '') {
      wrap.classList.remove('invalid');
    }
  }
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, LilikaBooking);
  debug('file loaded, <' + TAG + '> registered');
} else {
  debug('file loaded, but <' + TAG + '> was already registered');
}

// ===== COPY OF lilika-pay.js, DO NOT EDIT HERE =====
// The card form of the Paiement step. Wix does not document imports between custom element files, so this file carries
// its own copy. Change lilika-pay.js first, then replace everything between the two lines of equal signs.
(() => {
// Custom element of the page "Payer par carte" (/payer?ref=<reference>&key=<secret>): the customer pays a deposit or a
// balance by card, in the Systempay form. Editor: tag `lilika-pay`, element ID `lilikaPay`,
// source file public/custom-elements/lilika-pay.js. The page code is public/payPage.js: it reads the link and sets
// the attributes `link-ref` and `link-key`; this element asks it for the form and for the check of the payment.
//
// This element has NO shadow root on purpose: the Systempay form looks for its place in the page itself.
// Every rule of its style starts with `lilika-pay`, and every class starts with `lk-`, so nothing leaks in or out.
// The card number is typed in Systempay's own fields: it never reaches this code, the page code or the server.
//
// With the attribute `embedded` it is the card form inside the booking form (lilika-booking): no title, no trip, no link,
// and the end of the payment is told with the event `cardDone` { outcome: 'paid' | 'pending' | 'nothing_due' }.
// lilika-booking.js carries a copy of this file: after a change here, copy it again (see the end of that file).
//
// All texts are customer facing French, without long dashes.
const TAG = 'lilika-pay';

// Debug logs (temporary): open the browser console (F12) and look for "[debug pay element]".
// The secret key, the reference, the form token and the card answer are never logged. Set DEBUG to false to silence them.
const DEBUG = true;
// Tells which version of the code runs on the test site. Change it when the code changes.
const BUILD = '2026-12-25 same page';
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug pay element]', ...args);
  }
};

const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600&family=Raleway:wght@400;500;600;700&display=swap';
const DEFAULT_ERROR = 'Une erreur est survenue. Merci de réessayer.';
const TIMEOUT_ERROR = 'Le serveur met trop de temps à répondre. Merci de réessayer dans un instant.';
const RPC_TIMEOUT_MS = 30000;
const RESEND_DELAYS_MS = [300, 700, 1200, 2000];
const MAX_RESENDS = 20;
const START_TIMEOUT_MS = 10000;
const KRYPTON_TIMEOUT_MS = 20000;
// The form token lives 15 minutes at Systempay: the form is replaced a little before.
const TOKEN_LIFETIME_MS = 14 * 60 * 1000;
// After an accepted payment the site asks again every few seconds until the bank's confirmation is recorded.
const CONFIRM_DELAY_MS = 4000;
const CONFIRM_TRIES = 8;
const INVALID_PREFIX = "Ce lien n'est pas valide";
const BALANCE_PATH = '/solde';
// On the test site (?rc=test-site) the next page must be opened on the test site too.
const keepTestSite = (path) => (path && /[?&]rc=test-site(&|$)/.test(window.location.search) ? `${path}&rc=test-site` : path);
// Only the Systempay server may give a script to this page.
const TRUSTED_ASSET = /^https:\/\/static\.systempay\.fr\/static\/js\/krypton-client\/V4\.0\/[A-Za-z0-9_./-]+$/;

function esc(value) {
  return String(value == null ? '' : value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function ensureFonts() {
  if (!document.head || document.querySelector('link[data-lilika-fonts]')) {
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS_URL;
  link.setAttribute('data-lilika-fonts', '');
  document.head.appendChild(link);
}

const CSS = `
lilika-pay {
  display: block; width: 100%; scroll-margin-top: 90px;
  --orange: #DB7414; --orange-dark: #924D0D; --orange-soft: #FDF3EA;
  --ink: #111; --text: #404040; --muted: #6B6B6B; --line: #E5E5E5;
  --green: #587D55; --green-soft: #E5EDE5; --danger: #B3261E; --danger-soft: #FCEDEC;
  --radius: 12px; --shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  font-family: 'Raleway', system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--text);
  font-size: 16px; line-height: 1.5; -webkit-font-smoothing: antialiased;
}
lilika-pay *, lilika-pay *::before, lilika-pay *::after { box-sizing: border-box; }
lilika-pay .lk-wrap { max-width: 680px; margin: 0 auto; padding: 24px 16px 40px; }
lilika-pay [hidden] { display: none !important; }
lilika-pay .lk-wrap h2, lilika-pay .lk-wrap h3, lilika-pay .lk-wrap p, lilika-pay .lk-wrap dl, lilika-pay .lk-wrap dd { margin: 0; }
lilika-pay .lk-wrap h2 { font-family: 'Oswald', 'Arial Narrow', Arial, sans-serif; font-weight: 500; font-size: 30px; line-height: 1.2; color: #000; letter-spacing: 0.01em; }
lilika-pay .lk-wrap h2:focus { outline: none; }
lilika-pay .lk-wrap h3 { font-family: 'Oswald', 'Arial Narrow', Arial, sans-serif; font-weight: 500; font-size: 20px; color: #000; margin-bottom: 10px; }
lilika-pay .lk-sub { margin: 6px 0 20px !important; color: var(--muted); }
lilika-pay .lk-panel { background: #fff; border-radius: var(--radius); box-shadow: var(--shadow); padding: 26px; }
lilika-pay .lk-panel + .lk-panel { margin-top: 18px; }
lilika-pay .lk-trip { font-family: 'Oswald', sans-serif; font-weight: 500; font-size: 22px; color: #000; text-transform: uppercase; line-height: 1.25; }
lilika-pay .lk-meta { color: var(--muted); margin-top: 4px !important; }
lilika-pay .lk-due { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; background: var(--orange-soft); padding: 12px; border-radius: 8px; margin-top: 16px; }
lilika-pay .lk-due strong { color: var(--orange-dark); font-family: 'Oswald', sans-serif; font-size: 24px; font-weight: 500; white-space: nowrap; }
lilika-pay .lk-hint { font-size: 14px; color: var(--muted); margin-top: 14px !important; }
lilika-pay .lk-notice { background: var(--orange-soft); border-left: 4px solid var(--orange); padding: 12px 14px; border-radius: 6px; font-size: 15px; color: var(--ink); }
lilika-pay .lk-notice.lk-ok { background: var(--green-soft); border-color: var(--green); }
lilika-pay .lk-notice.lk-error { background: var(--danger-soft); border-color: var(--danger); color: var(--danger); font-weight: 600; }
lilika-pay .lk-notice + .lk-notice, lilika-pay .lk-notice + #lilika-pay-form { margin-top: 14px; }
lilika-pay .lk-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; min-height: 46px; padding: 10px 22px; border: 2px solid var(--orange); border-radius: 4px; background: var(--orange); color: #fff; font-family: inherit; font-size: 16px; font-weight: 700; text-decoration: none; cursor: pointer; margin-top: 14px; }
lilika-pay .lk-btn:hover { background: var(--orange-dark); border-color: var(--orange-dark); }
lilika-pay .lk-btn.lk-secondary { background: #fff; color: var(--orange-dark); }
lilika-pay .lk-btn.lk-secondary:hover { color: #fff; }
lilika-pay .lk-btn:focus-visible, lilika-pay .lk-link:focus-visible { outline: 3px solid rgba(219, 116, 20, 0.45); outline-offset: 2px; }
lilika-pay .lk-link { color: var(--orange-dark); font-weight: 600; }
lilika-pay .kr-smart-form { width: 100% !important; max-width: 100%; }
lilika-pay[embedded] .lk-wrap { max-width: none; padding: 0; }
lilika-pay[embedded] .lk-panel { box-shadow: none; border-radius: 0; padding: 0; background: none; }
lilika-pay[embedded] .lk-wrap h2 { font-size: 22px; }
lilika-pay .lk-loading { text-align: center; color: var(--muted); padding: 40px 0; }
@media (max-width: 520px) {
  lilika-pay .lk-wrap { padding: 16px 12px 32px; }
  lilika-pay .lk-panel { padding: 18px; }
  lilika-pay .lk-wrap h2 { font-size: 26px; }
  lilika-pay .lk-due { flex-direction: column; gap: 2px; }
}
@media (prefers-reduced-motion: reduce) { lilika-pay * { transition: none !important; animation: none !important; } }
`;

function ensureStyle() {
  if (!document.head || document.querySelector('style[data-lilika-pay]')) {
    return;
  }
  const style = document.createElement('style');
  style.setAttribute('data-lilika-pay', '');
  style.textContent = CSS;
  document.head.appendChild(style);
}

class LilikaPay extends HTMLElement {
  static get observedAttributes() {
    return ['link-ref', 'link-key', 'rpc-reply', 'rpc-ack'];
  }

  constructor() {
    super();
    this._built = false;
    this._seq = 0;
    this._session = Math.random().toString(36).slice(2, 10);
    this._queue = [];
    this._inflight = null;
    this._startedFor = null;
    this._view = 'loading';
    this._data = null;
    this._KR = null;
    this._handlersSet = false;
    this._busy = false;
  }

  connectedCallback() {
    debug('connected, build', BUILD);
    ensureFonts();
    ensureStyle();
    if (!this._built) {
      this._build();
    }
    this._resumeJob();
    if (DEBUG) {
      // In the browser console (F12): lilikaPayState() shows what the page is doing (no secret, no names).
      window.lilikaPayState = () => {
        const state = { build: BUILD, view: this._view, mode: this._data ? this._data.mode : null, krypton: Boolean(this._KR), waiting: Boolean(this._inflight) };
        console.log('[debug pay element] state', JSON.stringify(state));
        return state;
      };
    }
    if (!this._maybeStart()) {
      this._watchdog = setTimeout(() => {
        if (this._startedFor === null) {
          debug('no link attributes after', START_TIMEOUT_MS, 'ms: the page code never answered. Is the page code of the card page running and the element ID #lilikaPay?');
          this._showMessage('Page indisponible', 'Impossible de charger votre paiement pour le moment. Merci de réessayer plus tard.');
        }
      }, START_TIMEOUT_MS);
    }
  }

  disconnectedCallback() {
    clearTimeout(this._watchdog);
    clearTimeout(this._expiry);
    this._pauseJob();
    if (this._resizer) {
      this._resizer.disconnect();
    }
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (newValue === null) {
      return;
    }
    debug('attribute', name, name === 'rpc-reply' ? '(an answer of ' + String(newValue).length + ' characters)' : name.startsWith('link-') ? '(' + String(newValue).length + ' characters)' : JSON.stringify(newValue));
    if (name === 'rpc-reply') {
      this._onReply(newValue);
    } else if (name === 'rpc-ack') {
      this._onAck(newValue);
    } else if (this.isConnected && this._built) {
      this._maybeStart();
    }
  }

  // ---------- shell ----------

  _build() {
    this._built = true;
    this.innerHTML = '<div class="lk-wrap" role="region" aria-label="Paiement par carte"><div id="lilika-pay-main"></div></div>';
    this._main = this.querySelector('#lilika-pay-main');
    this._main.addEventListener('click', (event) => {
      const button = event.target.closest ? event.target.closest('[data-action]') : null;
      if (button && button.getAttribute('data-action') === 'retry') {
        debug('retry clicked');
        this._startedFor = null;
        this._maybeStart();
      }
    });
    this._setupResizeReport();
    this._renderLoading();
  }

  // Wix re-measures a custom element only after an attribute is set, so the page code answers
  // this event with a benign attribute. Without it the page grows under the footer.
  _setupResizeReport() {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    let last = 0;
    let frame = 0;
    this._resizer = new ResizeObserver(() => {
      if (frame) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        const height = Math.round(this.querySelector('.lk-wrap').getBoundingClientRect().height);
        if (height > 0 && Math.abs(height - last) >= 1) {
          last = height;
          this.dispatchEvent(new CustomEvent('contentResize', { detail: { height }, bubbles: true, composed: true }));
        }
      });
    });
    this._resizer.observe(this.querySelector('.lk-wrap'));
  }

  // ---------- talking to the page code ----------

  _rpc(action, payload, timeout = RPC_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      this._seq += 1;
      this._queue.push({ id: this._seq, action, payload, timeout, resolve, reject });
      this._pump();
    });
  }

  _pump() {
    if (this._inflight || !this._queue.length) {
      return;
    }
    const job = this._queue.shift();
    this._inflight = job;
    job.attempts = 0;
    job.acked = false;
    this._arm(job);
  }

  _arm(job) {
    clearTimeout(job.timer);
    clearTimeout(job.resend);
    job.timer = setTimeout(() => {
      if (this._inflight === job) {
        debug('request #' + job.id, job.action, 'TIMED OUT after', job.timeout, 'ms', job.acked ? '(the page code had received it)' : '(the page code NEVER confirmed receiving it)');
        clearTimeout(job.resend);
        this._inflight = null;
        job.reject(Object.assign(new Error(TIMEOUT_ERROR), { timeout: true }));
        this._pump();
      }
    }, job.timeout);
    if (!job.acked) {
      this._sendRpc(job);
      this._scheduleResend(job);
    }
  }

  _pauseJob() {
    const job = this._inflight;
    if (job) {
      clearTimeout(job.timer);
      clearTimeout(job.resend);
      job.paused = true;
    }
  }

  _resumeJob() {
    const job = this._inflight;
    if (job && job.paused) {
      job.paused = false;
      job.attempts = 0;
      this._arm(job);
    }
  }

  _sendRpc(job) {
    debug('sending request #' + job.id, job.action, job.attempts ? '(attempt ' + (job.attempts + 1) + ')' : '');
    this.dispatchEvent(
      new CustomEvent('rpc', { detail: { session: this._session, id: job.id, action: job.action, payload: job.payload }, bubbles: true, composed: true })
    );
  }

  _scheduleResend(job) {
    const delay = RESEND_DELAYS_MS[Math.min(job.attempts, RESEND_DELAYS_MS.length - 1)];
    job.resend = setTimeout(() => {
      if (this._inflight !== job || job.acked || job.attempts >= MAX_RESENDS) {
        return;
      }
      job.attempts += 1;
      this._sendRpc(job);
      this._scheduleResend(job);
    }, delay);
  }

  _onAck(value) {
    const job = this._inflight;
    if (job && String(job.id) === String(value) && !job.acked) {
      job.acked = true;
      clearTimeout(job.resend);
      debug('request #' + job.id, job.action, 'confirmed by the page code');
    }
  }

  _onReply(raw) {
    let reply;
    try {
      reply = JSON.parse(raw);
    } catch (error) {
      return;
    }
    const job = this._inflight;
    if (!job || !reply || reply.id !== job.id) {
      return;
    }
    debug('answer for request #' + job.id, job.action, reply.ok ? 'ok' : 'ERROR: ' + reply.error);
    clearTimeout(job.timer);
    clearTimeout(job.resend);
    this._inflight = null;
    if (reply.ok) {
      job.resolve(reply.data);
    } else {
      job.reject(new Error(reply.error || DEFAULT_ERROR));
    }
    this._pump();
  }

  get _embedded() {
    return this.hasAttribute('embedded');
  }

  _tellDone(outcome) {
    debug('told the booking form:', outcome);
    this.dispatchEvent(new CustomEvent('cardDone', { detail: { outcome } }));
  }

  _errorText(error) {
    return error && typeof error.message === 'string' && error.message ? error.message : DEFAULT_ERROR;
  }

  // ---------- start ----------

  // Starts once both attributes of the link are there (the page code sets them together, maybe empty).
  _maybeStart() {
    const reference = this.getAttribute('link-ref');
    const key = this.getAttribute('link-key');
    if (reference === null || key === null) {
      return false;
    }
    clearTimeout(this._watchdog);
    const marker = reference + '\n' + key;
    if (this._startedFor === marker) {
      return true;
    }
    this._startedFor = marker;
    this._start(reference, key);
    return true;
  }

  async _start(reference, key) {
    if (!reference || !key) {
      debug('the link is incomplete', '| reference:', reference ? 'yes' : 'NO', '| key:', key ? 'yes' : 'NO');
      this._showMessage('Lien incomplet', "Ouvrez cette page depuis le bouton de paiement de votre réservation. Il contient votre référence et votre code d'accès.");
      return;
    }
    this._reference = reference;
    this._key = key;
    clearTimeout(this._expiry);
    this._renderLoading();
    try {
      this._data = await this._rpc('getCardForm', {});
      debug('form token received, mode:', this._data.mode, '| kind:', this._data.kind);
      if (this._embedded && this._data.kind === 'balance') {
        // The first payment is already recorded: the booking form must never ask for the balance in its place.
        this._tellDone('nothing_due');
        return;
      }
      this._renderForm(this._data);
      await this._showCardForm(this._data);
    } catch (error) {
      const message = this._errorText(error);
      debug('could not start:', message);
      if (message.startsWith(INVALID_PREFIX)) {
        this._showMessage('Lien non valide', message, true);
      } else if (this._embedded && message.includes("n'attend plus de règlement")) {
        this._tellDone('nothing_due');
      } else if (message.includes("n'attend plus de règlement")) {
        this._showMessage('Rien à régler', message, false, false, true);
      } else {
        this._showMessage('Paiement impossible', message, true, true);
      }
    }
  }

  // ---------- the Systempay form ----------

  _loadKrypton(data) {
    if (this._KR) {
      return Promise.resolve(this._KR);
    }
    const trusted = [data.scriptUrl, data.themeCssUrl, data.themeJsUrl].every((url) => TRUSTED_ASSET.test(String(url || '')));
    if (!trusted || !/^\d{2,8}:(test)?publickey_\S+$/.test(String(data.publicKey || ''))) {
      return Promise.reject(new Error(DEFAULT_ERROR));
    }
    return new Promise((resolve, reject) => {
      const done = () => {
        const KR = window.KR;
        if (KR && typeof KR.setFormConfig === 'function' && typeof KR.renderElements === 'function') {
          this._KR = KR;
          resolve(KR);
          return true;
        }
        return false;
      };
      if (done()) {
        return;
      }
      if (!document.querySelector('link[data-lilika-kr]')) {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = data.themeCssUrl;
        css.setAttribute('data-lilika-kr', '');
        document.head.appendChild(css);
      }
      const startedAt = Date.now();
      const poll = () => {
        if (done()) {
          this._loadTheme(data);
        } else if (Date.now() - startedAt > KRYPTON_TIMEOUT_MS) {
          debug('the Systempay script did not become ready in time');
          reject(new Error('Le formulaire de paiement ne se charge pas. Vérifiez votre connexion et réessayez.'));
        } else {
          setTimeout(poll, 100);
        }
      };
      if (!document.querySelector('script[data-lilika-kr]')) {
        const script = document.createElement('script');
        script.src = data.scriptUrl;
        script.setAttribute('kr-public-key', data.publicKey);
        script.setAttribute('kr-spa-mode', 'true');
        script.setAttribute('data-lilika-kr', '');
        script.onerror = () => {
          debug('the Systempay script could not be loaded');
          reject(new Error('Le formulaire de paiement ne se charge pas. Vérifiez votre connexion et réessayez.'));
        };
        document.head.appendChild(script);
      }
      poll();
    });
  }

  _loadTheme(data) {
    if (document.querySelector('script[data-lilika-kr-theme]')) {
      return;
    }
    const script = document.createElement('script');
    script.src = data.themeJsUrl;
    script.setAttribute('data-lilika-kr-theme', '');
    document.head.appendChild(script);
  }

  async _showCardForm(data) {
    const KR = await this._loadKrypton(data);
    if (!this._handlersSet) {
      this._handlersSet = true;
      if (typeof KR.removeEventCallbacks === 'function') {
        // Another card form was open earlier on this page: its callbacks must not answer for this one.
        await KR.removeEventCallbacks();
      }
      await KR.onSubmit((response) => this._onSubmit(response));
      await KR.onError((error) => debug('form message, code:', error && error.errorCode));
    }
    await KR.setFormConfig({ formToken: data.formToken, 'kr-language': 'fr-FR' });
    await KR.renderElements('#lilika-pay-form');
    debug('card form displayed');
    // The token is valid 15 minutes: after that the customer is asked to start again.
    clearTimeout(this._expiry);
    this._expiry = setTimeout(() => this._expire(), TOKEN_LIFETIME_MS);
  }

  async _expire() {
    if (this._busy || this._view !== 'form') {
      return;
    }
    debug('the form token is about to expire');
    await this._removeForms();
    this._showMessage('Session expirée', 'Pour votre sécurité, le formulaire de paiement a expiré. Cliquez sur « Réessayer » pour en ouvrir un nouveau.', false, true);
  }

  async _removeForms() {
    try {
      if (this._KR && typeof this._KR.removeForms === 'function') {
        await this._KR.removeForms();
      }
    } catch (error) {
      debug('the form could not be removed');
    }
  }

  // The form says the payment is finished (accepted, or refused too many times). Returning false keeps the customer
  // on this page: this element shows the result itself.
  _onSubmit(response) {
    const answer = response && response.clientAnswer;
    debug('the form is finished, status:', answer && answer.orderStatus);
    if (this._busy) {
      return false;
    }
    if (!answer || answer.orderStatus !== 'PAID') {
      this._busy = true;
      this._removeForms().then(() => {
        this._busy = false;
        this._showMessage('Paiement non abouti', "Votre paiement n'a pas abouti et rien n'a été débité. Vous pouvez réessayer avec une autre carte.", true, true);
      });
      return false;
    }
    this._busy = true;
    clearTimeout(this._expiry);
    // Told before the check, so a refresh during the check never shows a second card form.
    this.dispatchEvent(new CustomEvent('cardAccepted'));
    this._confirm({ rawAnswer: response.rawClientAnswer, hash: response.hash, hashAlgorithm: response.hashAlgorithm });
    return false;
  }

  async _confirm(browserAnswer) {
    this._renderChecking();
    let last = null;
    try {
      for (let attempt = 0; attempt < CONFIRM_TRIES; attempt += 1) {
        last = await this._rpc('confirm', browserAnswer);
        debug('check', attempt + 1, 'outcome:', last.outcome);
        if (last.outcome !== 'waiting') {
          break;
        }
        await wait(CONFIRM_DELAY_MS);
      }
    } catch (error) {
      debug('the check failed:', this._errorText(error));
      last = { outcome: 'waiting', view: null };
    }
    this._busy = false;
    await this._removeForms();
    if (this._embedded && (!last || last.outcome === 'paid' || last.outcome === 'waiting')) {
      this._tellDone(last && last.outcome === 'paid' ? 'paid' : 'pending');
    } else if (last && last.outcome === 'paid') {
      this._renderPaid(last.view);
    } else if (last && last.outcome === 'refused') {
      this._showMessage('Paiement non abouti', "Votre paiement n'a pas abouti et rien n'a été débité. Vous pouvez réessayer avec une autre carte.", true, true);
    } else if (last && last.outcome === 'invalid') {
      this._showMessage('Vérification impossible', "Nous n'avons pas pu vérifier ce paiement. Si votre compte a été débité, écrivez-nous avec votre référence de réservation.", true);
    } else {
      this._renderPending();
    }
  }

  // ---------- rendering ----------

  // Puts the keyboard focus on the title of the new screen, so a screen reader announces it.
  _focusTitle() {
    const heading = this._main.querySelector('h2');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }

  _setMain(html) {
    this._view = 'message';
    this._main.innerHTML = html;
    this._focusTitle();
  }

  _renderLoading() {
    this._view = 'loading';
    this._main.innerHTML = '<p class="lk-loading" role="status">Préparation du paiement sécurisé...</p>';
  }

  _backLink() {
    const href = `${BALANCE_PATH}?ref=${encodeURIComponent(this._reference || '')}&key=${encodeURIComponent(this._key || '')}`;
    return `<a class="lk-btn lk-secondary" href="${esc(keepTestSite(href))}">Retour à ma réservation</a>`;
  }

  _showMessage(title, text, isError = false, retry = false, back = false) {
    this._setMain(
      `<h2>${esc(title)}</h2><div class="lk-panel" style="margin-top:20px"><p class="lk-notice${isError ? ' lk-error' : ''}" role="${isError ? 'alert' : 'status'}">${esc(text)}</p>${retry ? '<button class="lk-btn" type="button" data-action="retry">Réessayer</button>' : ''}${back ? this._backLink() : ''}</div>`
    );
  }

  _renderForm(data) {
    this._view = 'form';
    const hello = data.firstName ? `Bonjour ${esc(data.firstName)}, voici` : 'Voici';
    const test =
      data.mode === 'TEST'
        ? '<p class="lk-notice" role="status"><strong>Mode test.</strong> Aucun montant ne sera débité : utilisez une carte de test.</p>'
        : '';
    const card = `${test}
        <div id="lilika-pay-form"><div class="kr-smart-form" kr-card-form-expanded></div></div>
        <p class="lk-hint">Le paiement est traité par Systempay. Vos coordonnées bancaires sont saisies chez eux et ne passent jamais par ce site.</p>`;
    if (this._embedded) {
      this._main.innerHTML = `<div class="lk-panel">${card}</div>`;
      return;
    }
    this._main.innerHTML = `<h2>Payer par carte</h2>
      <p class="lk-sub">${hello} le règlement de la réservation <strong>${esc(data.reference)}</strong>.</p>
      <div class="lk-panel">
        <p class="lk-trip">${esc(data.tripTitle)}</p>
        <p class="lk-meta">${esc(data.datesText)}</p>
        <div class="lk-due"><span>${data.kind === 'balance' ? 'Solde à régler' : 'Acompte à régler'}</span><strong>${esc(data.amountText)}</strong></div>
      </div>
      <div class="lk-panel">
        <h3>Paiement sécurisé</h3>
        ${card}
      </div>`;
    this._focusTitle();
  }

  _renderChecking() {
    this._view = 'checking';
    this._main.innerHTML = '<h2>Vérification du paiement</h2><div class="lk-panel" style="margin-top:20px"><p class="lk-notice" role="status">Votre paiement est accepté. Nous le vérifions auprès de la banque, merci de patienter quelques secondes. Ne fermez pas cette page.</p></div>';
    this._focusTitle();
  }

  _renderPaid(view) {
    this._view = 'paid';
    const amount = this._data ? this._data.amountText : '';
    let more = '';
    if (view && view.state === 'balance') {
      more = `<p class="lk-hint">Il vous reste ${esc(view.toPayText)} à régler${view.dueText ? ` avant le ${esc(view.dueText)}` : ''}.</p>`;
    } else if (view && view.state === 'paid') {
      more = '<p class="lk-hint">Votre séjour est entièrement réglé. À bientôt en montagne.</p>';
    }
    this._setMain(`<h2>Merci, paiement reçu</h2><div class="lk-panel" style="margin-top:20px"><p class="lk-notice lk-ok" role="status">Nous avons bien reçu votre paiement${amount ? ` de ${esc(amount)}` : ''}. Un e-mail de confirmation vous est envoyé.</p>${more}${this._backLink()}</div>`);
    this._view = 'paid';
  }

  _renderPending() {
    this._setMain(`<h2>Paiement en cours de confirmation</h2><div class="lk-panel" style="margin-top:20px"><p class="lk-notice" role="status">Votre paiement a été accepté, mais la banque ne nous l'a pas encore confirmé. Vous recevrez un e-mail dès que ce sera fait. Ne payez pas une deuxième fois.</p>${this._backLink()}</div>`);
    this._view = 'pending';
  }
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, LilikaPay);
  debug('file loaded, <' + TAG + '> registered, build', BUILD);
}
})();
// ===== END OF THE COPY =====
