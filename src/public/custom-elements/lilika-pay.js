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
