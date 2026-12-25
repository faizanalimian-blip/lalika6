import wixLocation from 'wix-location-frontend';
import { getCardForm, confirmCardPayment } from 'backend/payments/systempay.web';

// Bridge between the page "Payer par carte" (/payer?ref=<reference>&key=<secret>) and the custom element
// <lilika-pay> (public/custom-elements/lilika-pay.js). The element draws the screen and the Systempay card form;
// this file reads the link, runs the element's requests on the backend and sends the answers back.
//
// Editor: one custom element on the page, tag `lilika-pay`, element ID `lilikaPay`.
// Page code of the page (paste it in the code panel of the page):
//   import { initPayPage } from 'public/payPage.js';
//   $w.onReady(function () { initPayPage($w); });

const ELEMENT_ID = '#lilikaPay';

// Debug logs (temporary): open the browser console (F12) and look for "[debug pay]".
// The secret key, the reference, the form token and the card answer are NEVER logged.
// Set DEBUG to false to silence them.
const DEBUG = true;
// Tells which version of the code runs on the test site. Change it when the code changes.
const BUILD = '2026-12-25 card payment';
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug pay]', ...args);
  }
};
const safe = (read, fallback = '') => {
  try {
    const value = read();
    return value === undefined || value === null ? fallback : value;
  } catch (error) {
    return fallback;
  }
};

const ACTIONS = {
  getCardForm: ({ reference, key }) => getCardForm({ reference, key }),
  confirm: ({ reference, key, rawAnswer, hash, hashAlgorithm }) => confirmCardPayment({ reference, key, rawAnswer, hash, hashAlgorithm })
};

export function initPayPage($w) {
  const reference = String(safe(() => wixLocation.query.ref));
  const key = String(safe(() => wixLocation.query.key));
  debug('page ready, build', BUILD, '| reference in the link:', reference ? 'yes (' + reference.length + ' characters)' : 'NO', '| key in the link:', key ? 'yes (' + key.length + ' characters)' : 'NO');
  const element = $w(ELEMENT_ID);
  if (!element || typeof element.on !== 'function') {
    console.error('[debug pay] ERROR: no custom element has the ID', ELEMENT_ID, 'on this page.');
    return;
  }
  debug(ELEMENT_ID, 'found');

  // The listeners come first, so the element's first request is never missed. The element sends a request
  // again until it is confirmed, so each one runs only once; a repeat just gets the same answer again.
  const handled = new Map(); // "session:id" -> the answer once there is one, null while it runs

  element.on('rpc', async (event) => {
    const { id, action, payload, session } = event.detail || {};
    const handledKey = (session || '') + ':' + id;
    element.setAttribute('rpc-ack', String(id));
    if (handled.has(handledKey)) {
      const earlier = handled.get(handledKey);
      if (earlier) {
        element.setAttribute('rpc-reply', earlier);
      }
      return;
    }
    handled.set(handledKey, null);
    const run = ACTIONS[action];
    const startedAt = Date.now();
    debug('request #' + id, action);
    let reply;
    try {
      if (!run) {
        throw new Error('Action inconnue.');
      }
      const data = await run({ ...(payload || {}), reference, key });
      // Wix hides the message of a thrown error, so the backend sends its refusals this way (backend/shared/answer.js).
      if (data && data.failed === true) {
        throw new Error(data.message);
      }
      reply = { id, ok: true, data };
    } catch (error) {
      reply = { id, ok: false, error: (error && error.message) || '' };
      console.warn('[debug pay] request failed:', action, '| message:', error && error.message);
    }
    debug('answer to #' + id, action, reply.ok ? 'ok' + (action === 'confirm' ? ' (outcome: ' + safe(() => reply.data.outcome, '?') + ')' : '') : 'ERROR: ' + reply.error, '|', Date.now() - startedAt, 'ms');
    const answer = JSON.stringify(reply);
    handled.set(handledKey, answer);
    element.setAttribute('rpc-reply', answer);
  });

  // Wix re-measures a custom element after an attribute is set, so the page follows its height.
  element.on('contentResize', () => {
    element.setAttribute('ping', String(Date.now()));
  });

  // Both attributes are always set (maybe empty): an empty one makes the element say the link is incomplete.
  element.setAttribute('link-ref', reference);
  element.setAttribute('link-key', key);
}
