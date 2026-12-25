// Discount codes. Caroline creates them in the Wix dashboard (Marketing > Coupons) and the customer types the code at
// the payment step. Wix applies coupons only in its own cart, so the booking form reads them here and does the rest.
//
// Used: "€ discount" (off the whole booking, once) and "% discount" (off the trip, never off the insurance), start
// and end dates, on/off, minimum price, total number of uses, uses per customer (by e-mail).
// Refused: free shipping, sale price, buy X get Y, and a coupon made for one product, service or event.
// Wix does not know about our bookings, so the uses are counted here: Bookings.discountCode, cancelled and expired
// bookings left out, plus the uses Wix counted in its own cart.
import wixData from 'wix-data';
import { debugLog } from 'backend/shared/debugLog';
import { formatMoney } from 'backend/shared/format';

const COUPONS = 'Marketing/Coupons';
const BOOKINGS = 'Bookings';
const PAGE = 100;
const MAX_PAGES = 10;
const NOT_USED = ['cancelled', 'expired'];

export const UNKNOWN_CODE = "Ce code n'est pas valide.";
export const ENDED_CODE = "Ce code n'est plus valable.";
export const NOT_STARTED_CODE = "Ce code n'est pas encore valable.";
export const USED_UP_CODE = "Ce code a déjà été utilisé le nombre de fois autorisé.";
export const USED_BY_YOU_CODE = 'Vous avez déjà utilisé ce code.';
export const WRONG_TYPE_CODE = "Ce code ne s'applique pas aux séjours.";
export const TOO_BIG_CODE = 'Ce code dépasse le prix du séjour. Écrivez-nous pour en profiter.';
export const UNREADABLE_CODE = 'Impossible de vérifier ce code pour le moment. Merci de réessayer.';

const round2 = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;

/** The way a code is compared and stored: no spaces around it, capital letters. */
export const cleanCode = (value) => (typeof value === 'string' ? value.trim().slice(0, 40).toUpperCase() : '');

// A date can come as a Date, a text date, or milliseconds (number or text).
function timeOf(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const time = value instanceof Date ? value.getTime() : /^\d+$/.test(String(value)) ? Number(value) : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

async function findCoupon(code) {
  let page = await wixData.query(COUPONS).limit(PAGE).find({ suppressAuth: true });
  for (let count = 1; ; count += 1) {
    const found = page.items.find((item) => cleanCode(item.code) === code);
    if (found || count >= MAX_PAGES || !(typeof page.hasNext === 'function' && page.hasNext())) {
      return found || null;
    }
    page = await page.next();
  }
}

async function bookingsWithCode(code) {
  const { items } = await wixData.query(BOOKINGS).eq('discountCode', code).limit(1000).find({ suppressAuth: true });
  return items
    .filter((booking) => !NOT_USED.includes(booking.status))
    .sort((a, b) => new Date(a._createdDate) - new Date(b._createdDate) || String(a._id).localeCompare(String(b._id)));
}

const sameEmail = (booking, email) => String(booking.leadEmail || '').trim().toLowerCase() === email;

/**
 * Checks a typed code. Never throws: { coupon } when it can be used, { error } (French text) when it cannot,
 * {} when nothing was typed. `email` is only known when the booking is made: the limit per customer is checked then.
 */
export async function loadCoupon(typed, { email = '', now = Date.now() } = {}) {
  const code = cleanCode(typed);
  if (!code) {
    return {};
  }
  try {
    const item = await findCoupon(code);
    const refuse = (error, reason) => {
      debugLog('coupons', 'code refused', { reason });
      return { error };
    };
    if (!item) {
      return refuse(UNKNOWN_CODE, 'unknown');
    }
    const start = timeOf(item.startTime);
    const end = timeOf(item.expirationTime);
    if (item.active !== true || item.expired === true || (end !== null && end <= now)) {
      return refuse(ENDED_CODE, 'inactive or expired');
    }
    if (start !== null && start > now) {
      return refuse(NOT_STARTED_CODE, 'not started');
    }
    const percent = Number(item.percentOffRate) || 0;
    const money = Number(item.moneyOffAmount) || 0;
    const oneItemOnly = Boolean(item.scope && item.scope.group && (item.scope.group.name || item.scope.group.entityId));
    if (oneItemOnly || (percent > 0) === (money > 0) || percent < 0 || percent > 100) {
      return refuse(WRONG_TYPE_CODE, oneItemOnly ? 'made for one item' : 'type');
    }
    const coupon = {
      code,
      percent,
      money,
      minimum: Number(item.minimumSubtotal) || 0,
      usesLeft: Number(item.usageLimit) > 0 ? Number(item.usageLimit) - (Number(item.numberOfUsages) || 0) : null,
      perCustomer: Number(item.limitPerCustomer) > 0 ? Number(item.limitPerCustomer) : null
    };
    if (coupon.usesLeft !== null || (coupon.perCustomer !== null && email)) {
      const used = await bookingsWithCode(code);
      if (coupon.usesLeft !== null && used.length >= coupon.usesLeft) {
        return refuse(USED_UP_CODE, 'used up');
      }
      if (coupon.perCustomer !== null && email && used.filter((booking) => sameEmail(booking, email)).length >= coupon.perCustomer) {
        return refuse(USED_BY_YOU_CODE, 'used by this customer');
      }
    }
    debugLog('coupons', 'code accepted', { percent, money });
    return { coupon };
  } catch (error) {
    debugLog('coupons', 'the coupons could not be read', { reason: String((error && error.message) || error).slice(0, 160) });
    return { error: UNREADABLE_CODE };
  }
}

/** What a coupon takes off a trip: { amount } or { amount: 0, error }. */
export function couponAmount(coupon, tripTotal) {
  if (!coupon) {
    return { amount: 0 };
  }
  if (tripTotal < coupon.minimum) {
    return { amount: 0, error: `Ce code est valable à partir de ${formatMoney(coupon.minimum)} de séjour.` };
  }
  const amount = round2(coupon.percent ? (tripTotal * coupon.percent) / 100 : coupon.money);
  // A booking at 0 € has no payment to wait for: Caroline handles that case by hand.
  return amount < tripTotal ? { amount } : { amount: 0, error: TOO_BIG_CODE };
}

/**
 * Two people using the last use of a code at the same moment: both bookings are saved, then each one checks its rank.
 * Returns the error text when this booking came too late, '' when it is fine.
 */
export async function couponTakenBefore(coupon, booking) {
  if (!coupon || (coupon.usesLeft === null && coupon.perCustomer === null)) {
    return '';
  }
  const used = await bookingsWithCode(coupon.code);
  const rank = (list) => list.findIndex((item) => item._id === booking._id);
  if (coupon.usesLeft !== null && rank(used) >= coupon.usesLeft) {
    return USED_UP_CODE;
  }
  const mine = used.filter((item) => sameEmail(item, String(booking.leadEmail || '').toLowerCase()));
  return coupon.perCustomer !== null && rank(mine) >= coupon.perCustomer ? USED_BY_YOU_CODE : '';
}
