// The customer's balance page (/solde?ref=<reference>&key=<secret>).
// Each booking gets a long random secret (Bookings.balanceKey, restricted collection) the first time a link is
// needed, for example in the balance reminder e-mail. The page shows a booking only when reference AND secret
// match, and it shows the customer's own booking only (first name, amounts, instructions): never an e-mail,
// a phone number or another participant.
import crypto from 'crypto';
import wixData from 'wix-data';
import { BOOKINGS, TRIPS, getLead, getRow, updateBooking } from 'backend/bookings/bookingData';
import { formatDateRange, formatLongDate, formatMoney, toWebUrl } from 'backend/shared/format';
import { METHOD_LABELS, documentFor, instructionsFor } from 'backend/payments/paymentMethods';
import { getSettings } from 'backend/shared/settings';
import { isCardReady } from 'backend/payments/systempayConfig';
import { debugLog } from 'backend/shared/debugLog';

export const BALANCE_PATH = '/solde';
// The page where a customer pays by card (a page "Payer par carte" with the element lilika-pay).
export const PAY_PATH = '/payer';

// 32 characters of 6 bits each = 192 bits. 256 is a multiple of 64, so `byte & 63` is not biased.
const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const KEY_LENGTH = 32;
export const KEY_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;

export const INVALID_LINK = "Ce lien n'est pas valide. Utilisez le lien du dernier message reçu de Lilika.";

// Node's own secure generator. The browser-style globalThis.crypto may be missing on the Wix servers.
const SERVER_RANDOM = {
  getRandomValues: (bytes) => {
    bytes.set(crypto.randomBytes(bytes.length));
    return bytes;
  }
};

/** A secret from the server's secure random generator. It never falls back to a weak generator: it fails instead. */
export function secureToken(length = KEY_LENGTH, random = SERVER_RANDOM) {
  if (!random || typeof random.getRandomValues !== 'function') {
    throw new Error("Pas de générateur aléatoire sûr sur ce serveur : le lien de solde n'a pas été créé.");
  }
  const bytes = new Uint8Array(length);
  random.getRandomValues(bytes);
  let token = '';
  for (let index = 0; index < length; index += 1) {
    token += KEY_ALPHABET[bytes[index] & 63];
  }
  return token;
}

/** Whether this server can make a secret key: without it a booking has no card page. */
export function canMakeKeys() {
  try {
    return KEY_PATTERN.test(secureToken());
  } catch (error) {
    console.error('[balance] this server cannot make secret keys, card payment is not offered:', (error && error.message) || error);
    return false;
  }
}

/** Compares two texts in the same time whatever they have in common, so a wrong key cannot be guessed letter by letter. */
export function sameText(first, second) {
  const a = String(first);
  const b = String(second);
  let difference = a.length ^ b.length;
  const longest = Math.max(a.length, b.length);
  for (let index = 0; index < longest; index += 1) {
    difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  }
  return difference === 0;
}

/** "/solde?ref=...&key=..." (the e-mail puts the site address in front). */
export const balancePath = (reference, key) => `${BALANCE_PATH}?ref=${encodeURIComponent(reference)}&key=${encodeURIComponent(key)}`;
/** The same link for the card payment page. */
export const payPath = (reference, key) => `${PAY_PATH}?ref=${encodeURIComponent(reference)}&key=${encodeURIComponent(key)}`;

/** The secret of a booking; created and saved the first time it is needed, then always the same. */
export async function ensureBalanceKey(booking) {
  if (KEY_PATTERN.test(String(booking.balanceKey || ''))) {
    return booking.balanceKey;
  }
  // Another call may have just created it: read the row again, so two links never differ.
  const fresh = await getRow(BOOKINGS, booking._id);
  if (fresh && KEY_PATTERN.test(String(fresh.balanceKey || ''))) {
    booking.balanceKey = fresh.balanceKey;
    return fresh.balanceKey;
  }
  const key = secureToken();
  await updateBooking(fresh || booking, { balanceKey: key });
  // The caller's copy of the row now carries the key, so saving that copy later does not erase it.
  booking.balanceKey = key;
  debugLog('balance', 'secret key created for a booking', { bookingId: booking._id });
  return key;
}

const idOf = (value) => (value && typeof value === 'object' ? value._id : value);

export function stateOf(booking) {
  if (booking.status === 'cancelled' || booking.status === 'expired') {
    return 'closed';
  }
  if (booking.status === 'paid') {
    return 'paid';
  }
  if (booking.status === 'deposit_paid') {
    return Number(booking.balanceDue) > 0 ? 'balance' : 'paid';
  }
  return 'deposit';
}

/** What a customer is asked to pay now: the deposit still missing, or the balance. 0 when nothing is due. */
export function amountDue(booking, state = stateOf(booking)) {
  if (state === 'balance') {
    return Math.max(0, Math.round((Number(booking.balanceDue) || 0) * 100) / 100);
  }
  if (state === 'deposit') {
    return Math.max(0, Math.round(((Number(booking.dueNow) || 0) - (Number(booking.amountPaid) || 0)) * 100) / 100);
  }
  return 0;
}

/** The booking a link points to, or the same INVALID_LINK error whether the reference exists or not. */
export async function findBookingByLink(request = {}) {
  const reference = String(request.reference || '').trim();
  const key = String(request.key || '').trim();
  if (!reference || reference.length > 40 || !KEY_PATTERN.test(key)) {
    debugLog('balance', 'link refused: incomplete', { referenceLength: reference.length, keyLength: key.length });
    throw new Error(INVALID_LINK);
  }
  const { items } = await wixData.query(BOOKINGS).eq('reference', reference).limit(2).find({ suppressAuth: true });
  const booking = items.length === 1 ? items[0] : null;
  if (!booking || !KEY_PATTERN.test(String(booking.balanceKey || '')) || !sameText(booking.balanceKey, key)) {
    // The same answer whether the reference exists or not, so nobody can find out which references exist.
    debugLog('balance', 'link refused: no booking matches', { matches: items.length });
    throw new Error(INVALID_LINK);
  }
  return booking;
}

/**
 * What the balance page shows. state: "balance" (deposit paid, the rest is due), "deposit" (the first payment is
 * still awaited), "paid" (everything is paid) or "closed" (cancelled or expired).
 */
export async function loadBalanceView(request = {}) {
  const booking = await findBookingByLink(request);
  const key = String(request.key || '').trim();

  const state = stateOf(booking);
  const [trip, lead, settings] = await Promise.all([getRow(TRIPS, idOf(booking.trip)), getLead(booking), getSettings()]);
  // The card has its own button on the page: a booking made by card shows the transfer as the other way to pay.
  const method = booking.paymentMethod === 'card' ? 'transfer' : booking.paymentMethod;
  const owes = state === 'balance' || state === 'deposit';
  const view = {
    state,
    closedKind: state === 'closed' ? booking.status : '',
    reference: booking.reference,
    firstName: lead.firstName || '',
    tripTitle: trip ? trip.title || '' : '',
    datesText: trip ? formatDateRange(trip.startDate, trip.endDate || trip.startDate) : '',
    participantsCount: Number(booking.participantsCount) || 0,
    totalText: formatMoney(Number(booking.total) || 0),
    paidText: formatMoney(Number(booking.amountPaid) || 0),
    toPayText: formatMoney(amountDue(booking, state)),
    // The date the balance is due, or the date the place is held until while the first payment is awaited.
    dueText: state === 'balance' && booking.balanceDueDate ? formatLongDate(booking.balanceDueDate) : state === 'deposit' && booking.holdUntil ? formatLongDate(booking.holdUntil) : '',
    methodLabel: METHOD_LABELS[method] || '',
    instructions: owes ? instructionsFor(settings, METHOD_LABELS[method] ? method : 'transfer') : '',
    document: owes ? documentFor(settings, method) : null,
    infoUrl: trip ? toWebUrl(trip.detailPageUrl) : '',
    // The card button: only when something is due and the Systempay secrets are set (see systempayConfig.js).
    canPayByCard: false,
    payUrl: ''
  };
  if (owes && (await isCardReady())) {
    view.canPayByCard = true;
    view.payUrl = payPath(booking.reference, key);
  }
  debugLog('balance', 'link accepted', { bookingId: booking._id, state });
  return view;
}
