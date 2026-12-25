// Tests to run from the Wix code editor: open this file and click the Run button next to a function.
// No parameters. Start with testAll. Read "result" first, then "steps": the first step with PROBLEM is the cause.
//
// This is a plain .js file, not a .web.js file: the website and its visitors cannot call it.
// No e-mail is sent and no money moves. test4 makes a real booking row and removes it at the end.
// The Run button works on the sandbox data: when it has no trips at all, test4 makes a temporary one and removes it.
// Never returned: secret values, link keys, form tokens, customer data.
import wixData from 'wix-data';
import { canMakeKeys, loadBalanceView } from 'backend/payments/balance';
import { clearConfigCache, getConfig } from 'backend/payments/systempayConfig';
import { confirmCardReturn, newOrderId, startCardPayment, testConnection } from 'backend/payments/systempay';
import { hmacSha256Hex } from 'backend/payments/sha256';
import { loadCoupon } from 'backend/bookings/coupons';
import { allowedMethods, saveBooking } from 'backend/bookings/bookingCreate';
import { getPlacesLeft, syncPlacesBooked, withLivePlaces } from 'backend/bookings/places';
import { getSettings } from 'backend/shared/settings';
import { isFromToday } from 'backend/shared/format';

const TEST_COUPON = 'TEST10';
// Rows with this address are made by test4 only, and only they are removed.
const TEST_EMAIL = 'lilika-test-run@example.com';
const TEST_TRIP = 'TEST AUTOMATIQUE';
const TEST_SLUG = 'test-automatique-ne-pas-publier';

function newReport(name) {
  const steps = [];
  const step = async (label, work) => {
    try {
      const detail = await work();
      steps.push(`OK: ${label}${detail ? ` (${detail})` : ''}`);
      return true;
    } catch (error) {
      steps.push(`PROBLEM: ${label}: ${String((error && error.name) || 'Error')}: ${String((error && error.message) || error).slice(0, 400)}`);
      console.error(`[test] ${name}, ${label}`, error);
      return false;
    }
  };
  const finish = () => ({ test: name, result: steps.length && steps.every((line) => !line.startsWith('PROBLEM')) ? 'OK' : 'PROBLEM', steps });
  return { step, finish };
}

const need = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

/** Can this server make secret links, and are the Systempay secrets there and well formed? */
export async function test1Setup() {
  const { step, finish } = newReport('1 setup');
  await step('the server can make secret keys', async () => need(canMakeKeys(), 'the crypto module does not work here'));
  await step('Systempay secrets', async () => {
    clearConfigCache();
    const config = await getConfig();
    need(config.ready, config.reason === 'mode' ? 'SYSTEMPAY_MODE is missing or is not TEST or PRODUCTION' : `missing or wrong: ${(config.problems || []).join(', ')}`);
    return `mode ${config.mode}`;
  });
  await step('payment methods offered', async () => {
    const methods = await allowedMethods(await getSettings());
    need(methods.includes('card'), `no card, only: ${methods.join(', ')}`);
    return methods.join(', ');
  });
  return finish();
}

/** Can the coupons be read, and is TEST10 accepted? */
export async function test2Coupon() {
  const { step, finish } = newReport('2 coupon');
  await step('read the Wix coupons', async () => `${(await wixData.query('Marketing/Coupons').limit(100).find({ suppressAuth: true })).items.length} found`);
  await step(`code ${TEST_COUPON}`, async () => {
    const { coupon, error } = await loadCoupon(TEST_COUPON);
    need(coupon, error);
    return coupon.percent ? `${coupon.percent} %` : `${coupon.money} €`;
  });
  return finish();
}

/** Does Systempay accept our shop number and password? No payment is made. */
export async function test3Systempay() {
  const { step, finish } = newReport('3 Systempay');
  await step('Systempay answers and accepts the keys', async () => {
    const answer = await testConnection();
    need(answer.ok, `refused, code ${answer.code} ${answer.message}`);
  });
  return finish();
}

// Only used when the Trips collection has no published trip at all, which is the case of the sandbox and never of the site.
async function makeTestTrip() {
  const start = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const trip = await wixData.insert(
    'Trips',
    { title: TEST_TRIP, slug: TEST_SLUG, startDate: start, endDate: start, totalPlaces: 5, manualPlacesTaken: 0, placesBooked: 0, published: true },
    { suppressAuth: true }
  );
  const option = await wixData.insert('TripOptions', { trip: trip._id, label: 'Test', price: 100, sortOrder: 1 }, { suppressAuth: true });
  return { trip, option };
}

async function removeTestTrips() {
  const { items } = await wixData.query('Trips').eq('slug', TEST_SLUG).limit(20).find({ suppressAuth: true });
  for (const trip of items.filter((item) => item.title === TEST_TRIP)) {
    const options = await wixData.query('TripOptions').eq('trip', trip._id).limit(20).find({ suppressAuth: true });
    for (const option of options.items) {
      await wixData.remove('TripOptions', option._id, { suppressAuth: true });
    }
    await wixData.remove('Trips', trip._id, { suppressAuth: true });
  }
  return items.length;
}

async function removeTestRows() {
  const { items } = await wixData.query('Bookings').eq('leadEmail', TEST_EMAIL).limit(50).find({ suppressAuth: true });
  for (const booking of items) {
    const payments = await wixData.query('Payments').eq('booking', booking._id).limit(50).find({ suppressAuth: true });
    for (const payment of payments.items) {
      await wixData.remove('Payments', payment._id, { suppressAuth: true });
    }
    const people = await wixData.query('Participants').eq('booking', booking._id).limit(50).find({ suppressAuth: true });
    for (const person of people.items) {
      await wixData.remove('Participants', person._id, { suppressAuth: true });
    }
    await wixData.remove('Bookings', booking._id, { suppressAuth: true });
    await syncPlacesBooked(booking.trip);
  }
  return items.length;
}

// What the card form sends after an accepted test card, signed the way Systempay signs it.
async function acceptedAnswer(reference, cents) {
  const config = await getConfig();
  const uuid = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const orderDetails = { orderId: newOrderId(reference), mode: config.mode, orderCurrency: 'EUR', orderTotalAmount: cents };
  const rawAnswer = JSON.stringify({
    _type: 'V4/Payment',
    shopId: config.shopId,
    orderStatus: 'PAID',
    orderDetails,
    transactions: [{ _type: 'V4/PaymentTransaction', uuid, status: 'PAID', operationType: 'DEBIT', amount: cents, currency: 'EUR', orderDetails: null }]
  });
  return { rawAnswer, hash: hmacSha256Hex(config.hmacKey, rawAnswer), hashAlgorithm: 'sha256_hmac' };
}

/** The whole way: booking with TEST10, card page, balance page, accepted payment recorded. The test rows are then removed. */
export async function test4FullCardBooking() {
  const { step, finish } = newReport('4 full card booking');
  let trip;
  let option;
  let link;
  let madeTrip = false;
  const go =
    (await step('test mode', async () => need((await getConfig()).mode === 'TEST', 'only runs when SYSTEMPAY_MODE is TEST'))) &&
    (await step('find an open trip', async () => {
      const { items } = await wixData.query('Trips').eq('published', true).limit(100).find({ suppressAuth: true });
      const open = (await withLivePlaces(items.filter((item) => isFromToday(item.startDate)))).filter((item) => getPlacesLeft(item) > 0);
      for (const item of open) {
        const options = await wixData.query('TripOptions').eq('trip', item._id).ascending('sortOrder').limit(1).find({ suppressAuth: true });
        if (options.items[0]) {
          trip = item;
          [option] = options.items;
          return item.title;
        }
      }
      if (items.length === 0) {
        madeTrip = true;
        ({ trip, option } = await makeTestTrip());
        return 'the sandbox has no trips, a temporary one was made';
      }
      throw new Error(`no published future trip with a price and a free place (${items.length} published trips)`);
    }));
  if (go) {
    try {
      const saved = await step('save the booking', async () => {
        const { coupon } = await loadCoupon(TEST_COUPON);
        const person = { firstName: 'Test', lastName: 'Automatique', email: TEST_EMAIL, phone: '0600000000', emergencyName: 'Test', emergencyPhone: '0600000000' };
        const result = await saveBooking(
          { tripId: trip._id, optionId: option._id, participants: [person], paymentMode: 'deposit', paymentMethod: 'card', acceptedTerms: true, couponCode: coupon ? TEST_COUPON : '' },
          { sendEmails: false }
        );
        const query = result.payUrl.split('?')[1].split('&').map((pair) => decodeURIComponent(pair.split('=')[1]));
        link = { reference: query[0], key: query[1] };
        return `${result.reference}, total ${result.display.total}, to pay now ${result.display.dueNow}${coupon ? `, with ${TEST_COUPON}` : ', without coupon'}`;
      });
      if (saved) {
        await step('Systempay gives a card form', async () => {
          const form = await startCardPayment(link);
          return `${form.amountText}, mode ${form.mode}`;
        });
        await step('balance page', async () => {
          const view = await loadBalanceView(link);
          need(view.canPayByCard, 'no card button on the balance page');
        });
        await step('an accepted payment is recorded, and only once', async () => {
          const find = async () => (await wixData.query('Bookings').eq('reference', link.reference).limit(1).find({ suppressAuth: true })).items[0];
          const before = await find();
          const request = { ...link, ...(await acceptedAnswer(link.reference, Math.round(before.dueNow * 100))) };
          const first = await confirmCardReturn(request, { sendEmails: false });
          need(first.outcome === 'paid', `the payment was not recorded, outcome ${first.outcome}`);
          await confirmCardReturn(request, { sendEmails: false });
          const after = await find();
          need(Math.abs(after.amountPaid - before.dueNow) < 0.005, `amount paid ${after.amountPaid} instead of ${before.dueNow}`);
          return `status ${after.status}`;
        });
      }
    } finally {
      await step('remove the test booking', async () => `${await removeTestRows()} removed`);
    }
  }
  if (madeTrip) {
    await step('remove the temporary trip', async () => `${await removeTestTrips()} removed`);
  }
  return finish();
}

/** Everything, in order. */
export async function testAll() {
  const reports = [await test1Setup(), await test2Coupon(), await test3Systempay(), await test4FullCardBooking()];
  return { result: reports.every((report) => report.result === 'OK') ? 'OK' : 'PROBLEM', reports };
}
