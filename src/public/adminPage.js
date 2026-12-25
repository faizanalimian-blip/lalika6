import {
  adminCancelBooking,
  adminDeleteInsurance,
  adminDeleteTrip,
  adminExportCsv,
  adminGetBalanceLink,
  adminGetBooking,
  adminGetSettings,
  adminGetTrip,
  adminListBookings,
  adminListInsurances,
  adminListTrips,
  adminListWaitlist,
  adminRecordPayment,
  adminSaveInsurance,
  adminSaveSettings,
  adminSaveTrip
} from 'backend/admin/admin.web';

// Bridge between the dashboard page and the custom element <lilika-admin>
// (public/custom-elements/lilika-admin.js). The element draws the dashboard; this file only runs its
// requests on the backend and sends the answers back. Same protocol as public/bookingPage.js.
//
// Editor: one custom element on the page, tag `lilika-admin`, element ID `lilikaAdmin`.
// Who may call the backend methods is written in each webMethod(...) of backend/admin/admin.web.js (open while testing).

const ELEMENT_ID = '#lilikaAdmin';

// Debug logs (temporary): browser console (F12), look for "[debug admin]".
// Only action names are logged, never what a customer typed. Set DEBUG to false to silence them.
const DEBUG = true;
// Tells which version of the code runs on the test site. Change it when the code changes.
const BUILD = '2026-12-25 dashboard methods fix';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// What was asked or answered, without the content: field names, yes/no, numbers, sizes of lists and texts.
function describe(value) {
  if (Array.isArray(value)) {
    return 'array(' + value.length + ')';
  }
  if (!value || typeof value !== 'object') {
    return typeof value;
  }
  return Object.keys(value)
    .slice(0, 25)
    .map((key) => {
      const item = value[key];
      if (typeof item === 'boolean' || typeof item === 'number') {
        return key + '=' + item;
      }
      if (typeof item === 'string') {
        return UUID.test(item) ? key + '=' + item : key + '=text(' + item.length + ')';
      }
      return Array.isArray(item) ? key + '=array(' + item.length + ')' : key;
    })
    .join(', ');
}
const debug = (...args) => {
  if (DEBUG) {
    console.log('[debug admin]', ...args);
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
  listBookings: (filters) => adminListBookings(filters),
  getBooking: ({ id }) => adminGetBooking(id),
  getBalanceLink: ({ id }) => adminGetBalanceLink(id),
  recordPayment: (payload) => adminRecordPayment(payload),
  cancelBooking: (payload) => adminCancelBooking(payload),
  listTrips: () => adminListTrips(),
  listWaitlist: ({ tripId }) => adminListWaitlist(tripId),
  exportCsv: (payload) => adminExportCsv(payload),
  getSettings: () => adminGetSettings(),
  saveSettings: (values) => adminSaveSettings(values),
  getTrip: ({ id }) => adminGetTrip(id),
  saveTrip: (trip) => adminSaveTrip(trip),
  deleteTrip: ({ id }) => adminDeleteTrip(id),
  listInsurances: () => adminListInsurances(),
  saveInsurance: (insurance) => adminSaveInsurance(insurance),
  deleteInsurance: ({ id }) => adminDeleteInsurance(id)
};

// The element is found by its ID. If the ID is different, the only custom element of the page is used.
function findElement($w) {
  const byId = safe(() => $w(ELEMENT_ID), null);
  if (byId && typeof byId.on === 'function') {
    return byId;
  }
  const all = safe(() => $w('CustomElement'), null);
  if (all && typeof all.on === 'function' && all.length === 1) {
    console.warn('[debug admin] no element has the ID', ELEMENT_ID, '- using the only custom element of the page. Set its ID to', ELEMENT_ID, 'to remove this warning.');
    return all;
  }
  return null;
}

export function initAdminPage($w) {
  debug('page ready, build', BUILD);
  const element = findElement($w);
  if (!element) {
    console.error('[debug admin] ERROR: no custom element with the ID', ELEMENT_ID, 'on this page (and not exactly one custom element to fall back on).');
    return;
  }
  debug('custom element found');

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
      if (earlier) {
        element.setAttribute('rpc-reply', earlier);
      }
      return;
    }
    handled.set(key, null);
    const run = ACTIONS[action];
    const startedAt = Date.now();
    debug('request #' + id, action, '| asked:', describe(payload || {}));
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
      console.warn('[debug admin] request failed:', action, '| message:', error && error.message);
    }
    debug('answer to #' + id, action, reply.ok ? 'ok (' + describe(reply.data) + ')' : 'ERROR: ' + reply.error, '|', Date.now() - startedAt, 'ms');
    const answer = JSON.stringify(reply);
    handled.set(key, answer);
    element.setAttribute('rpc-reply', answer);
  });

  // Wix re-measures a custom element after an attribute is set, so the page follows its height.
  element.on('contentResize', () => {
    element.setAttribute('ping', String(Date.now()));
  });
}
