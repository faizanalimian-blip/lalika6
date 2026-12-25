// Custom element of the page "Solde" (/solde?ref=<reference>&key=<secret>): a customer sees what is left to pay for
// a trip and how to pay it. Editor: tag `lilika-balance`, element ID `lilikaBalance`,
// source file public/custom-elements/lilika-balance.js. The page code is public/balancePage.js: it reads the link
// and sets the attributes `link-ref` and `link-key`; this element asks it for the booking with a request.
// All texts are customer facing French, without long dashes.
const TAG = 'lilika-balance';

// Debug logs (temporary): open the browser console (F12) and look for "[debug balance element]".
// The secret key and the reference are never logged. Set DEBUG to false to silence them.
const DEBUG = true;
// Tells which version of the code runs on the test site. Change it when the code changes.
const BUILD = '2026-12-25 balance page + card button';
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug balance element]', ...args);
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
// The start of the answer of the server when the link is refused (see backend/payments/balance.js, INVALID_LINK).
const INVALID_PREFIX = "Ce lien n'est pas valide";

function esc(value) {
  return String(value == null ? '' : value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );
}

// Only a web address may become a link (the CMS is edited by people: never trust javascript: or data:).
const safeHref = (url) => (typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim()) ? url.trim() : '');
// The card payment page of the same site: a path like /payer?ref=...&key=..., never another address.
const safePath = (url) => (typeof url === 'string' && /^\/[A-Za-z0-9_-]+\?[A-Za-z0-9_=&%.-]+$/.test(url.trim()) ? url.trim() : '');
// On the test site (?rc=test-site) the next page must be opened on the test site too.
const keepTestSite = (path) => (path && /[?&]rc=test-site(&|$)/.test(window.location.search) ? `${path}&rc=test-site` : path);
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
  --orange: #DB7414; --orange-dark: #924D0D; --orange-mid: #F0A259; --orange-soft: #FDF3EA;
  --ink: #111; --text: #404040; --muted: #6B6B6B; --line: #E5E5E5;
  --green: #587D55; --green-soft: #E5EDE5; --danger: #B3261E; --danger-soft: #FCEDEC;
  --radius: 12px; --shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  font-family: 'Raleway', system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--text);
  font-size: 16px; line-height: 1.5; -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; }
.wrap { max-width: 680px; margin: 0 auto; padding: 24px 16px 40px; }
[hidden] { display: none !important; }
h2, h3, p, dl, dd { margin: 0; }
h2 { font-family: 'Oswald', 'Arial Narrow', Arial, sans-serif; font-weight: 500; font-size: 30px; line-height: 1.2; color: #000; letter-spacing: 0.01em; }
h2:focus { outline: none; }
h3 { font-family: 'Oswald', 'Arial Narrow', Arial, sans-serif; font-weight: 500; font-size: 20px; color: #000; margin-bottom: 10px; }
.sub { margin: 6px 0 20px; color: var(--muted); }
.panel { background: #fff; border-radius: var(--radius); box-shadow: var(--shadow); padding: 26px; }
.panel + .panel { margin-top: 18px; }
.trip-title { font-family: 'Oswald', sans-serif; font-weight: 500; font-size: 22px; color: #000; text-transform: uppercase; line-height: 1.25; }
.meta { color: var(--muted); margin-top: 4px; }
.rows { margin-top: 16px; border-top: 1px solid var(--line); }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--line); }
.row dt { color: var(--text); }
.row dd { font-weight: 700; color: #000; text-align: right; white-space: nowrap; }
.row.due { background: var(--orange-soft); margin: 0 -12px; padding: 12px; border-radius: 8px; border-bottom: 0; margin-top: 6px; }
.row.due dd { color: var(--orange-dark); font-family: 'Oswald', sans-serif; font-size: 24px; font-weight: 500; }
.when { margin-top: 12px; font-weight: 600; color: var(--ink); }
.method { font-weight: 700; color: #000; }
.instructions { white-space: pre-line; margin-top: 6px; overflow-wrap: anywhere; }
.hint { font-size: 14px; color: var(--muted); margin-top: 14px; }
.notice { background: var(--orange-soft); border-left: 4px solid var(--orange); padding: 12px 14px; border-radius: 6px; font-size: 15px; color: var(--ink); }
.notice.ok { background: var(--green-soft); border-color: var(--green); }
.notice.error { background: var(--danger-soft); border-color: var(--danger); color: var(--danger); font-weight: 600; }
.btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; min-height: 46px; padding: 10px 22px; border: 2px solid var(--orange); border-radius: 4px; background: var(--orange); color: #fff; font-weight: 700; text-decoration: none; cursor: pointer; margin-top: 14px; }
.btn:hover { background: var(--orange-dark); border-color: var(--orange-dark); }
.btn.card { margin-top: 6px; }
.btn.secondary { background: #fff; color: var(--orange-dark); }
.btn.secondary:hover { color: #fff; }
.btn:focus-visible, .link:focus-visible { outline: 3px solid rgba(219, 116, 20, 0.45); outline-offset: 2px; }
.link { color: var(--orange-dark); font-weight: 600; }
.loading { text-align: center; color: var(--muted); padding: 40px 0; }
@media (max-width: 520px) {
  .wrap { padding: 16px 12px 32px; }
  .panel { padding: 18px; }
  h2 { font-size: 26px; }
  .row { flex-direction: column; gap: 2px; }
  .row dd { text-align: left; white-space: normal; }
  .row.due { margin: 6px -8px 0; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
`;

class LilikaBalance extends HTMLElement {
  static get observedAttributes() {
    return ['link-ref', 'link-key', 'rpc-reply', 'rpc-ack'];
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
    this._view = 'loading';
    this._data = null;
  }

  connectedCallback() {
    debug('connected, build', BUILD);
    ensureFonts();
    if (!this._built) {
      this._build();
    }
    this._resumeJob();
    if (DEBUG) {
      // In the browser console (F12): lilikaBalanceState() shows what the page is doing (no secret, no names).
      window.lilikaBalanceState = () => {
        const state = { build: BUILD, view: this._view, state: this._data ? this._data.state : null, waiting: Boolean(this._inflight) };
        console.log('[debug balance element] state', JSON.stringify(state));
        return state;
      };
    }
    if (!this._maybeStart()) {
      // The page code sets the link attributes when it is ready. If it never does, do not spin forever.
      this._watchdog = setTimeout(() => {
        if (this._startedFor === null) {
          debug('no link attributes after', START_TIMEOUT_MS, 'ms: the page code never answered. Is the page code of "Solde" running and the element ID #lilikaBalance?');
          this._showMessage('Page indisponible', 'Impossible de charger votre réservation pour le moment. Merci de réessayer plus tard.');
        }
      }, START_TIMEOUT_MS);
    }
  }

  disconnectedCallback() {
    clearTimeout(this._watchdog);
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
    this._root.innerHTML = `<style>${CSS}</style><div class="wrap" role="region" aria-label="Solde de votre séjour"><div id="main"></div></div>`;
    this._main = this._root.getElementById('main');
    this._main.addEventListener('click', (event) => {
      const button = event.target.closest ? event.target.closest('[data-action="retry"]') : null;
      if (button) {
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
    this._load(reference, key);
    return true;
  }

  async _load(reference, key) {
    if (!reference || !key) {
      debug('the link is incomplete', '| reference:', reference ? 'yes' : 'NO', '| key:', key ? 'yes' : 'NO');
      this._showMessage('Lien incomplet', "Ouvrez cette page depuis le lien du dernier message reçu de Lilika. Il contient votre référence et votre code d'accès.");
      return;
    }
    this._renderLoading();
    try {
      this._data = await this._rpc('getBalance', { reference, key });
      debug('loaded, state:', this._data.state);
      this._renderView(this._data);
    } catch (error) {
      const message = this._errorText(error);
      debug('could not load:', message);
      if (message.startsWith(INVALID_PREFIX)) {
        this._showMessage('Lien non valide', message, true);
      } else {
        // A server problem or a timeout: the link may be fine, so the customer can try again.
        this._showMessage('Chargement impossible', message, true, true);
      }
    }
  }

  // ---------- rendering ----------

  _setMain(html) {
    this._main.innerHTML = html;
    const heading = this._main.querySelector('h2');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }

  _renderLoading() {
    this._view = 'loading';
    this._main.innerHTML = '<p class="loading" role="status">Chargement de votre réservation...</p>';
  }

  _showMessage(title, text, isError = false, retry = false) {
    this._view = 'message';
    this._setMain(`<h2>${esc(title)}</h2><div class="panel" style="margin-top:20px"><p class="notice${isError ? ' error' : ''}" role="${isError ? 'alert' : 'status'}">${esc(text)}</p>${retry ? '<button class="btn" type="button" data-action="retry">Réessayer</button>' : ''}</div>`);
  }

  _renderView(data) {
    this._view = data.state;
    const ref = esc(data.reference);
    const titles = {
      balance: 'Régler le solde de votre séjour',
      deposit: 'Votre réservation attend votre règlement',
      paid: 'Votre séjour est entièrement réglé',
      closed: data.closedKind === 'expired' ? 'Cette réservation a expiré' : 'Cette réservation est annulée'
    };
    const hello = data.firstName ? `Bonjour ${esc(data.firstName)}, voici` : 'Voici';
    const owes = data.state === 'balance' || data.state === 'deposit';
    const trip = `<div class="panel">
        <p class="trip-title">${esc(data.tripTitle)}</p>
        <p class="meta">${esc(data.datesText)}${data.participantsCount ? ` · ${esc(plural(data.participantsCount, 'participant', 'participants'))}` : ''}</p>
        ${
          data.state === 'closed'
            ? ''
            : `<dl class="rows">
          <div class="row"><dt>Prix total</dt><dd>${esc(data.totalText)}</dd></div>
          <div class="row"><dt>Déjà réglé</dt><dd>${esc(data.paidText)}</dd></div>
          ${owes ? `<div class="row due"><dt>${data.state === 'balance' ? 'Reste à régler' : 'À régler maintenant'}</dt><dd>${esc(data.toPayText)}</dd></div>` : ''}
        </dl>`
        }
        ${
          data.dueText
            ? `<p class="when">${data.state === 'balance' ? `À régler avant le ${esc(data.dueText)}.` : `Votre place est gardée jusqu'au ${esc(data.dueText)}.`}</p>`
            : ''
        }
      </div>`;

    let body = '';
    if (owes) {
      const cardPanel = data.canPayByCard && safePath(data.payUrl)
        ? `<div class="panel">
        <h3>Payer en ligne</h3>
        <p>Réglez ${esc(data.toPayText)} dès maintenant par carte bancaire, en toute sécurité.</p>
        <a class="btn card" href="${esc(keepTestSite(safePath(data.payUrl)))}">Payer ${esc(data.toPayText)} par carte</a>
        <p class="hint">Nous vous écrivons dès que le paiement est enregistré.</p>
      </div>`
        : '';
      const document = data.document && safeHref(data.document.url) ? `<a class="btn secondary" href="${esc(safeHref(data.document.url))}" target="_blank" rel="noopener">${esc(data.document.label)}</a>` : '';
      body = `${cardPanel}<div class="panel">
        <h3>${cardPanel ? 'Autre moyen de règlement' : 'Comment régler'}</h3>
        ${data.methodLabel ? `<p class="method">${esc(data.methodLabel)}</p>` : ''}
        <p class="instructions">${esc(data.instructions)}</p>
        ${document}
        <p class="hint">Indiquez toujours votre référence <strong>${ref}</strong> avec votre règlement. Nous vous écrivons dès que nous l'avons reçu.</p>
      </div>`;
    } else if (data.state === 'paid') {
      body = `<div class="panel"><p class="notice ok" role="status">Merci, nous avons bien reçu l'ensemble de vos règlements. À bientôt en montagne.</p></div>`;
    } else {
      body = `<div class="panel"><p class="notice" role="status">${
        data.closedKind === 'expired'
          ? 'Le délai de règlement de cette réservation est dépassé. Contactez Lilika si vous souhaitez encore y participer.'
          : 'Cette réservation a été annulée. Contactez Lilika pour toute question.'
      }</p></div>`;
    }
    const info = safeHref(data.infoUrl) ? `<p class="hint"><a class="link" href="${esc(safeHref(data.infoUrl))}" target="_blank" rel="noopener">Informations pratiques sur le séjour</a></p>` : '';
    this._setMain(`<h2>${esc(titles[data.state] || titles.closed)}</h2>
      <p class="sub">${hello} le détail de la réservation <strong>${ref}</strong>.</p>${trip}${body}${info}`);
  }
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, LilikaBalance);
  debug('file loaded, <' + TAG + '> registered, build', BUILD);
}
