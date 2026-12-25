import wixLocation from 'wix-location-frontend';
import { getBookingConfig, createBooking } from 'backend/bookings/bookings.web';
import { getQuote } from 'backend/bookings/pricing.web';
import { joinWaitlist } from 'backend/bookings/waitlist.web';
import { getCardForm, confirmCardPayment } from 'backend/payments/systempay.web';
import { getBalance } from 'backend/payments/balance.web';

// Bridge between the page "Réservation" (/reservation?trip=<slug>) and the custom element
// <lilika-booking> (public/custom-elements/lilika-booking.js). The element draws every step;
// this file only runs its requests on the backend and sends the answers back.
//
// Editor: one custom element on the page, tag `lilika-booking`, element ID `lilikaBooking`.
// Optional attributes can be set in the editor: cgv-url (link to the CGV page), home-url.

const ELEMENT_ID = '#lilikaBooking';

// Debug logs (temporary): open the browser console (F12) and look for "[debug booking]".
// Only action names and field names are logged, never what a visitor typed.
// Set DEBUG to false to silence them.
const DEBUG = true;
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug booking]', ...args);
  }
};
const safe = (read, fallback = 'unknown') => {
  try {
    const value = read();
    return value === undefined ? fallback : value;
  } catch (error) {
    return fallback;
  }
};

const ACTIONS = {
  getConfig: ({ slug }) => getBookingConfig(slug),
  getQuote: (payload) => getQuote(payload),
  createBooking: (payload) => createBooking(payload),
  joinWaitlist: (payload) => joinWaitlist(payload),
  // Card payment inside the booking form: the same calls as the card page (public/payPage.js).
  getCardForm: ({ reference, key }) => getCardForm({ reference, key }),
  confirm: ({ reference, key, rawAnswer, hash, hashAlgorithm }) => confirmCardPayment({ reference, key, rawAnswer, hash, hashAlgorithm }),
  getBalance: ({ reference, key }) => getBalance({ reference, key })
};

// On the test site (?rc=test-site) the next page must be opened on the test site too.
function keepTestSite(target) {
  if (!target.startsWith('/') || safe(() => wixLocation.query.rc, '') !== 'test-site') {
    return target;
  }
  return target + (target.includes('?') ? '&' : '?') + 'rc=test-site';
}

export function initBookingPage($w) {
  debug('page ready | address:', safe(() => wixLocation.url), '| trip in the address:', JSON.stringify(safe(() => wixLocation.query.trip, '')));
  const element = $w(ELEMENT_ID);
  if (!element || typeof element.on !== 'function') {
    console.error(
      '[debug booking] ERROR: no custom element has the ID', ELEMENT_ID, 'on this page.',
      'Custom elements found:', safe(() => listIds($w('CustomElement')), 'cannot be listed')
    );
    return;
  }
  debug(ELEMENT_ID, 'found');

  // The listeners come first, so the element's first request is never missed.
  // The element sends a request again until it is confirmed, so the same request can arrive more
  // than once. Each one runs only once; a repeat just gets the same answer again.
  const handled = new Map(); // "session:id" -> the answer once there is one, null while it runs

  element.on('rpc', async (event) => {
    const { id, action, payload, session } = event.detail || {};
    const key = (session || '') + ':' + id;
    // Confirms the request arrived, so the element stops sending it again.
    element.setAttribute('rpc-ack', String(id));
    if (handled.has(key)) {
      const earlier = handled.get(key);
      debug('request #' + id, action, 'arrived again:', earlier ? 'sending the same answer again' : 'still running, nothing to do');
      if (earlier) {
        element.setAttribute('rpc-reply', earlier);
      }
      return;
    }
    handled.set(key, null);
    const run = ACTIONS[action];
    const startedAt = Date.now();
    debug('request #' + id, 'from the element:', action, '| fields:', Object.keys(payload || {}).join(', ') || 'none');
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
      console.warn('[debug booking] request failed:', action, '| message:', error && error.message, '| stack:', error && error.stack);
    }
    debug('answer to #' + id, action, reply.ok ? 'ok' : 'ERROR: ' + reply.error, '|', Date.now() - startedAt, 'ms');
    const answer = JSON.stringify(reply);
    handled.set(key, answer);
    element.setAttribute('rpc-reply', answer);
  });

  element.on('navigate', (event) => {
    const target = event.detail && event.detail.to;
    // The part after "?" can hold the customer's secret key: it is never logged.
    debug('the element asks to go to', String(target || '').split('?')[0]);
    if (target) {
      wixLocation.to(keepTestSite(String(target)));
    }
  });

  // Wix re-measures a custom element after an attribute is set, so the page follows its height.
  let resizes = 0;
  element.on('contentResize', (event) => {
    resizes += 1;
    if (resizes <= 3) {
      debug('the element reported its height:', safe(() => event.detail.height), '(only the first 3 are logged)');
    }
    element.setAttribute('ping', String(Date.now()));
  });

  // An empty slug makes the element show "Aucun séjour sélectionné".
  const slug = String(wixLocation.query.trip || '');
  debug('slug sent to the element:', JSON.stringify(slug), slug ? '' : '(empty: the element will say no trip is selected)');
  element.setAttribute('slug', slug);
}

function listIds(elements) {
  const ids = [];
  elements.forEach((one) => ids.push('#' + one.id));
  return ids.join(', ') || 'none';
}
