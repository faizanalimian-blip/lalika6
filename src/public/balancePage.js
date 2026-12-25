import wixLocation from 'wix-location-frontend';
import { getBalance } from 'backend/payments/balance.web';

// Bridge between the page "Solde" (/solde?ref=<reference>&key=<secret>) and the custom element
// <lilika-balance> (public/custom-elements/lilika-balance.js). The element draws the screen; this file reads the
// link, runs the element's request on the backend and sends the answer back.
//
// Editor: one custom element on the page, tag `lilika-balance`, element ID `lilikaBalance`.

const ELEMENT_ID = '#lilikaBalance';

// Debug logs (temporary): open the browser console (F12) and look for "[debug balance]".
// The secret key and the reference are NEVER logged, only whether they are there and how long they are.
// Set DEBUG to false to silence them.
const DEBUG = true;
// Tells which version of the code runs on the test site. Change it when the code changes.
const BUILD = '2026-12-21 balance page';
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug balance]', ...args);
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
  getBalance: ({ reference, key }) => getBalance({ reference, key })
};

export function initBalancePage($w) {
  const reference = String(safe(() => wixLocation.query.ref));
  const key = String(safe(() => wixLocation.query.key));
  debug('page ready, build', BUILD, '| reference in the link:', reference ? 'yes (' + reference.length + ' characters)' : 'NO', '| key in the link:', key ? 'yes (' + key.length + ' characters)' : 'NO');
  const element = $w(ELEMENT_ID);
  if (!element || typeof element.on !== 'function') {
    console.error('[debug balance] ERROR: no custom element has the ID', ELEMENT_ID, 'on this page.');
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
      const data = await run(payload || {});
      // Wix hides the message of a thrown error, so the backend sends its refusals this way (backend/shared/answer.js).
      if (data && data.failed === true) {
        throw new Error(data.message);
      }
      reply = { id, ok: true, data };
    } catch (error) {
      reply = { id, ok: false, error: (error && error.message) || '' };
      console.warn('[debug balance] request failed:', action, '| message:', error && error.message);
    }
    debug('answer to #' + id, action, reply.ok ? 'ok (state: ' + safe(() => reply.data.state, '?') + ')' : 'ERROR: ' + reply.error, '|', Date.now() - startedAt, 'ms');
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
