// Card payment with Systempay (REST API V4, embedded form).
//
//  1. startCardPayment: the customer's link (reference + secret key) is checked, the amount is worked out HERE from
//     the booking (never taken from the browser), and Systempay is asked for a form token (Charge/CreatePayment).
//  2. The customer types the card in Systempay's own form (the card number never touches this site).
//  3. A payment is recorded as received only from an answer that Systempay itself confirms:
//       - processIpn: the server notification (IPN), signed with the REST password (kr-hash), or
//       - confirmCardReturn: when the card form is finished, its answer is signed by Systempay with the HMAC key (only
//         Systempay and this server know it). Signature checked, the payment is recorded at once. If that answer holds no
//         usable payment, Systempay is asked about the order (Order/Get, at most once a minute as its documentation says).
//     Both end in recordOnlinePayment, which records a transaction only once.
// Secrets and card data are never logged.
import { fetch } from 'wix-fetch';
import { TRIPS, getLead, getRow } from 'backend/bookings/bookingData';
import { findBookingByLink, amountDue, stateOf, loadBalanceView, sameText } from 'backend/payments/balance';
import { recordOnlinePayment } from 'backend/payments/payments';
import { getConfig, API_BASE, STATIC_BASE } from 'backend/payments/systempayConfig';
import { hmacSha256Hex } from 'backend/payments/sha256';
import { formatDateRange, formatMoney } from 'backend/shared/format';
import { debugLog } from 'backend/shared/debugLog';

export const CARD_UNAVAILABLE = "Le paiement par carte n'est pas disponible pour le moment. Merci de régler par un autre moyen ou de contacter Lilika.";
export const CARD_FAILED = 'Impossible de lancer le paiement par carte pour le moment. Merci de réessayer dans quelques instants.';
export const NOTHING_DUE = "Cette réservation n'attend plus de règlement.";

const REFERENCE_PATTERN = /^LLK-\d{2}-\d{4,}$/;
const ORDER_ID_PATTERN = /^(LLK-\d{2}-\d{4,})-[a-z0-9]{6,12}$/;

/** "LLK-27-0001-m5k3x9ab": the booking reference and a part that makes each attempt different (letters, digits, - and _ only). */
export function newOrderId(reference) {
  return `${reference}-${Date.now().toString(36)}`;
}

/** The booking reference inside an order number made by newOrderId, or '' for anything else. */
export function referenceOfOrderId(orderId) {
  const match = ORDER_ID_PATTERN.exec(String(orderId || ''));
  return match ? match[1] : '';
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Base64 of plain ASCII text (the shop number and the password). */
function base64(text) {
  let out = '';
  for (let index = 0; index < text.length; index += 3) {
    const a = text.charCodeAt(index);
    const b = index + 1 < text.length ? text.charCodeAt(index + 1) : NaN;
    const c = index + 2 < text.length ? text.charCodeAt(index + 2) : NaN;
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((Number.isNaN(b) ? 0 : b) >> 4)];
    out += Number.isNaN(b) ? '=' : B64[((b & 15) << 2) | ((Number.isNaN(c) ? 0 : c) >> 6)];
    out += Number.isNaN(c) ? '=' : B64[c & 63];
  }
  return out;
}

/** One call to the Systempay REST API from the server. Returns { ok, answer, code, message }; never throws for a refusal. */
async function callApi(config, service, body) {
  let response;
  try {
    response = await fetch(`${API_BASE}/${service}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${base64(`${config.shopId}:${config.password}`)}` },
      body: JSON.stringify(body)
    });
  } catch (error) {
    debugLog('systempay', `${service}: no answer`, { reason: String((error && error.message) || error).slice(0, 120) });
    return { ok: false, answer: null, code: 'NETWORK', message: '' };
  }
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (data && data.status === 'SUCCESS' && data.answer) {
    return { ok: true, answer: data.answer, code: '', message: '' };
  }
  const answer = (data && data.answer) || {};
  const code = String(answer.errorCode || answer.code || response.status || 'UNKNOWN').slice(0, 40);
  const message = String(answer.errorMessage || answer.message || '').slice(0, 120);
  debugLog('systempay', `${service}: refused`, { httpStatus: response.status, code, message });
  return { ok: false, answer, code, message };
}

/** Asks Systempay to answer with the same word: proves that the shop number and the password are right. No payment. */
export async function testConnection() {
  const config = await getConfig();
  if (!config.ready) {
    return { ok: false, code: 'OFF', message: config.reason || '' };
  }
  const { ok, code, message } = await callApi(config, 'Charge/SDKTest', { value: 'lilika' });
  return { ok, code, message };
}

/**
 * Step 1: everything the page needs to show the card form for the booking of a link.
 * The amount comes from the booking: a deposit still missing, or the balance.
 */
export async function startCardPayment(request = {}) {
  const booking = await findBookingByLink(request);
  const config = await getConfig();
  if (!config.ready) {
    throw new Error(CARD_UNAVAILABLE);
  }
  const state = stateOf(booking);
  const amount = amountDue(booking, state);
  if ((state !== 'balance' && state !== 'deposit') || !(amount > 0)) {
    throw new Error(NOTHING_DUE);
  }
  if (!REFERENCE_PATTERN.test(String(booking.reference))) {
    throw new Error(CARD_FAILED);
  }
  const lead = await getLead(booking);
  const trip = await getRow(TRIPS, booking.trip && typeof booking.trip === 'object' ? booking.trip._id : booking.trip);
  const orderId = newOrderId(booking.reference);
  const body = {
    amount: Math.round(amount * 100),
    currency: 'EUR',
    orderId,
    customer: { email: lead.email, reference: booking.reference },
    metadata: { orderInfo: state === 'balance' ? 'solde' : 'acompte' }
  };
  if (config.ipnUrl) {
    body.ipnTargetUrl = config.ipnUrl;
  }
  const result = await callApi(config, 'Charge/CreatePayment', body);
  const formToken = result.ok && result.answer && typeof result.answer.formToken === 'string' ? result.answer.formToken : '';
  if (!formToken) {
    throw new Error(CARD_FAILED);
  }
  debugLog('systempay', 'form token created', { bookingId: booking._id, state, mode: config.mode, cents: body.amount });
  return {
    formToken,
    publicKey: config.publicKey,
    scriptUrl: `${STATIC_BASE}/static/js/krypton-client/V4.0/stable/kr-payment-form.min.js`,
    themeCssUrl: `${STATIC_BASE}/static/js/krypton-client/V4.0/ext/classic-reset.min.css`,
    themeJsUrl: `${STATIC_BASE}/static/js/krypton-client/V4.0/ext/classic.js`,
    mode: config.mode,
    kind: state === 'balance' ? 'balance' : 'deposit',
    reference: booking.reference,
    firstName: lead.firstName || '',
    tripTitle: trip ? trip.title || '' : '',
    datesText: trip ? formatDateRange(trip.startDate, trip.endDate || trip.startDate) : '',
    amountText: formatMoney(amount)
  };
}

// ---------- reading what Systempay sends ----------

/** True when `hash` is the HMAC-SHA-256 of the answer text with `secret`. The slashes of a JSON text may be escaped or not. */
export function verifyAnswerHash(rawAnswer, hash, secret) {
  const text = String(rawAnswer || '');
  const wanted = String(hash || '').trim().toLowerCase();
  if (!text || !/^[0-9a-f]{64}$/.test(wanted) || !secret) {
    return false;
  }
  // Systempay signs the text with its slashes written plainly; a text with escaped slashes (\/) is checked both ways.
  const plain = hmacSha256Hex(secret, text.replace(/\\\//g, '/'));
  const asReceived = hmacSha256Hex(secret, text);
  return sameText(plain, wanted) || sameText(asReceived, wanted);
}

const operationOf = (transaction) =>
  String(
    transaction.operationType ||
      (transaction.transactionDetails && transaction.transactionDetails.operationType) ||
      (transaction.orderDetails && transaction.orderDetails.operationType) ||
      'DEBIT'
  ).toUpperCase();

/**
 * The accepted card payments of a Systempay answer: each { uuid, amountCents, orderId, mode }. A refund, a card check, a
 * refused payment or a payment in another currency is left out.
 */
export function acceptedTransactions(answer) {
  const list = answer && Array.isArray(answer.transactions) ? answer.transactions : [];
  const topOrder = (answer && answer.orderDetails) || {};
  const accepted = [];
  list.forEach((transaction) => {
    if (!transaction || transaction.status !== 'PAID' || operationOf(transaction) !== 'DEBIT') {
      return;
    }
    const own = transaction.orderDetails || {};
    const currency = String(transaction.currency || own.orderCurrency || topOrder.orderCurrency || 'EUR').toUpperCase();
    if (currency !== 'EUR') {
      return;
    }
    accepted.push({
      uuid: String(transaction.uuid || ''),
      amountCents: Number(transaction.amount),
      orderId: String(own.orderId || topOrder.orderId || (answer && answer.orderId) || ''),
      mode: String(own.mode || topOrder.mode || '').toUpperCase()
    });
  });
  return accepted;
}

/**
 * Records every accepted payment of an answer that Systempay confirmed. `onlyReference` limits it to one booking.
 * Returns what happened for each: 'recorded', 'already_recorded', 'unknown_booking' or 'skipped'.
 */
export async function settleAnswer(config, answer, onlyReference = '', { sendEmails = true } = {}) {
  const results = [];
  if (answer && answer.shopId && String(answer.shopId) !== config.shopId) {
    debugLog('systempay', 'answer ignored: it is for another shop');
    return results;
  }
  for (const payment of acceptedTransactions(answer)) {
    const reference = referenceOfOrderId(payment.orderId);
    if (!reference || (onlyReference && reference !== onlyReference)) {
      debugLog('systempay', 'accepted payment skipped: its order number is not one of ours');
      results.push('skipped');
    } else if (payment.mode && payment.mode !== config.mode) {
      // A test payment is never recorded in production, nor a real one in test.
      debugLog('systempay', 'accepted payment skipped: wrong mode', { answerMode: payment.mode, siteMode: config.mode });
      results.push('skipped');
    } else {
      const done = await recordOnlinePayment({ reference, transactionUuid: payment.uuid, amountCents: payment.amountCents, mode: config.mode, sendEmails });
      debugLog('systempay', 'accepted payment handled', { outcome: done.outcome, mode: config.mode });
      results.push(done.outcome);
    }
  }
  return results;
}

// ---------- the server notification (IPN) ----------

/** The fields of a form sent in the body of a request (application/x-www-form-urlencoded). */
export function parseForm(text) {
  const fields = {};
  String(text || '')
    .split('&')
    .forEach((pair) => {
      if (!pair) {
        return;
      }
      const at = pair.indexOf('=');
      const decode = (value) => {
        try {
          return decodeURIComponent(value.replace(/\+/g, ' '));
        } catch (error) {
          return '';
        }
      };
      fields[decode(at < 0 ? pair : pair.slice(0, at))] = at < 0 ? '' : decode(pair.slice(at + 1));
    });
  return fields;
}

/**
 * The server notification of Systempay at the end of a payment. Returns { status, text } for the HTTP answer:
 * 200 when it was handled or is of no interest (Systempay stops there), 4xx for something wrong in the request and
 * 500 or 503 when it could not be handled now (Systempay sends it again).
 */
export async function processIpn(fields = {}) {
  const config = await getConfig();
  if (!config.ready) {
    debugLog('systempay', 'notification refused: card payment is not set up');
    return { status: 503, text: 'Not configured' };
  }
  const answerText = String(fields['kr-answer'] || '');
  if (fields['kr-hash-algorithm'] !== 'sha256_hmac' || !answerText) {
    debugLog('systempay', 'notification refused: not a Systempay answer');
    return { status: 400, text: 'Bad request' };
  }
  if (!verifyAnswerHash(answerText, fields['kr-hash'], config.password)) {
    debugLog('systempay', 'notification REFUSED: the signature is wrong');
    return { status: 403, text: 'Invalid signature' };
  }
  let answer;
  try {
    answer = JSON.parse(answerText);
  } catch (error) {
    return { status: 400, text: 'Bad request' };
  }
  if (!answer || answer._type !== 'V4/Payment' || answer.orderStatus !== 'PAID') {
    debugLog('systempay', 'notification ignored', { type: answer && answer._type, orderStatus: answer && answer.orderStatus });
    return { status: 200, text: 'Ignored' };
  }
  try {
    const results = await settleAnswer(config, answer);
    debugLog('systempay', 'notification handled', { results });
    return { status: 200, text: 'OK' };
  } catch (error) {
    // Systempay tries again later (the payment was not recorded, or only in part).
    console.error('[systempay] a notification could not be recorded', (error && error.message) || error);
    return { status: 500, text: 'Error' };
  }
}

// ---------- the customer comes back to the site ----------

/**
 * Asks Systempay itself about an order and records its accepted payments. Returns
 * { asked: false } when Systempay did not answer, else { asked: true, paid } (paid: an accepted payment exists).
 */
const ORDER_GET_EVERY_MS = 60 * 1000;
const askedAt = new Map(); // order number -> last time Systempay was asked about it

async function reconcileOrder(config, orderId, reference) {
  if (Date.now() - (askedAt.get(orderId) || 0) < ORDER_GET_EVERY_MS) {
    return { asked: false, paid: false };
  }
  askedAt.set(orderId, Date.now());
  const result = await callApi(config, 'Order/Get', { orderId });
  if (!result.ok) {
    return { asked: false, paid: false };
  }
  // Only the payments of this booking are recorded (an order number is the shop's own, Systempay does not make it unique).
  const results = await settleAnswer(config, result.answer, reference);
  const paid = results.some((outcome) => outcome === 'recorded' || outcome === 'already_recorded');
  return { asked: true, paid };
}

/**
 * Called by the card page once the form says the payment is finished. The answer comes through
 * the browser but is signed by Systempay: once the signature is checked, its payment is recorded. Returns { outcome, view }:
 *   'paid' (recorded), 'waiting' (accepted but not yet confirmed to us: ask again in a few seconds),
 *   'refused' (the card was refused) or 'invalid' (the answer cannot be trusted).
 */
export async function confirmCardReturn(request = {}, { sendEmails = true } = {}) {
  const booking = await findBookingByLink(request);
  const config = await getConfig();
  if (!config.ready) {
    throw new Error(CARD_UNAVAILABLE);
  }
  const rawAnswer = String(request.rawAnswer || '');
  let answer = null;
  if (String(request.hashAlgorithm || 'sha256_hmac') === 'sha256_hmac' && verifyAnswerHash(rawAnswer, request.hash, config.hmacKey)) {
    try {
      answer = JSON.parse(rawAnswer);
    } catch (error) {
      answer = null;
    }
  }
  if (!answer) {
    debugLog('systempay', 'card return refused: the signature of the browser answer is wrong or missing', { bookingId: booking._id });
    return { outcome: 'invalid', view: null };
  }
  const reference = booking.reference;
  const orderId = String((answer.orderDetails && answer.orderDetails.orderId) || '');
  if (referenceOfOrderId(orderId) !== reference) {
    debugLog('systempay', 'card return refused: the order is not the one of this link', { bookingId: booking._id });
    return { outcome: 'invalid', view: null };
  }
  if (answer.orderStatus !== 'PAID') {
    return { outcome: 'refused', view: await loadBalanceView(request) };
  }

  // Records the payment, or finds it already recorded by the server notification.
  let paid = false;
  let results = [];
  try {
    results = await settleAnswer(config, answer, reference, { sendEmails });
    paid = results.some((outcome) => outcome === 'recorded' || outcome === 'already_recorded');
  } catch (error) {
    // The page asks again in a few seconds.
    console.error('[systempay] an accepted payment could not be recorded', (error && error.message) || error);
    results = ['error'];
  }
  if (!paid && !results.includes('error')) {
    debugLog('systempay', 'the signed answer holds no payment to record', {
      results,
      transactions: (Array.isArray(answer.transactions) ? answer.transactions : []).map((one) => `${one && one.status}/${one && one.operationType}`)
    });
    const reconciled = await reconcileOrder(config, orderId, reference);
    paid = reconciled.paid;
  }
  debugLog('systempay', 'card return handled', { bookingId: booking._id, paid, results });
  return { outcome: paid ? 'paid' : 'waiting', view: await loadBalanceView(request) };
}
