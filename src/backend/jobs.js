// Scheduled jobs (schedule in jobs.config). Everything here runs without a visitor, in the backend.
// Each step is separate and never stops the next one: a failure is logged and the day goes on.
import wixData from 'wix-data';
import { getSettings } from 'backend/shared/settings';
import { syncPlacesBooked } from 'backend/bookings/places';
import { isFromToday, toDate } from 'backend/shared/format';
import { notifyWaitlists } from 'backend/bookings/waitlistNotify';
import { sendBalanceReminderEmail, sendHoldExpiredEmail, sendHoldExpiringEmail } from 'backend/emails/emails';
import { BOOKINGS, DAY_MS, TRIPS, getLead, getRow, updateBooking } from 'backend/bookings/bookingData';

// A customer is warned this many days before the held place ends.
export const HOLD_WARNING_DAYS = 2;
// The balance reminder goes out this many days before the balance due date (or at once when it is past).
export const BALANCE_REMINDER_DAYS = 7;

/**
 * Bookings whose 7 days ran out without any money: the booking is closed ("expired"), the places go
 * back to the trip and the customer is told. A booking with a partial payment is left for Caroline.
 */
export async function releaseExpiredHolds(now = new Date()) {
  const { items } = await wixData
    .query(BOOKINGS)
    .eq('status', 'pending_payment')
    .lt('holdUntil', now)
    .limit(200)
    .find({ suppressAuth: true });

  let released = 0;
  for (const booking of items) {
    if (Number(booking.amountPaid) > 0) {
      console.warn(`[jobs] ${booking.reference}: hold over but a payment was received, left for Caroline`);
      continue;
    }
    try {
      await updateBooking(booking, { status: 'expired', cancelReason: 'hold_expired' });
      await syncPlacesBooked(booking.trip);
      released += 1;
      const trip = await getRow(TRIPS, booking.trip);
      if (trip) {
        await sendHoldExpiredEmail({ booking, trip, lead: await getLead(booking) });
      }
    } catch (error) {
      console.error(`[jobs] could not release ${booking.reference}`, (error && error.message) || error);
    }
  }
  return released;
}

/** One warning, a couple of days before the held place ends. The booking remembers it was warned. */
export async function warnExpiringHolds(now = new Date()) {
  const settings = await getSettings();
  const { items } = await wixData
    .query(BOOKINGS)
    .eq('status', 'pending_payment')
    .gt('holdUntil', now)
    .lt('holdUntil', new Date(now.getTime() + HOLD_WARNING_DAYS * DAY_MS))
    .isEmpty('holdWarnedAt')
    .limit(200)
    .find({ suppressAuth: true });

  let warned = 0;
  for (const booking of items) {
    if (Number(booking.amountPaid) > 0) {
      continue;
    }
    try {
      const trip = await getRow(TRIPS, booking.trip);
      if (!trip) {
        continue;
      }
      const sent = await sendHoldExpiringEmail({ booking, trip, lead: await getLead(booking), settings });
      if (sent) {
        await updateBooking(booking, { holdWarnedAt: now });
        warned += 1;
      }
    } catch (error) {
      console.error(`[jobs] could not warn ${booking.reference}`, (error && error.message) || error);
    }
  }
  return warned;
}

/** One reminder for each deposit-paid booking whose balance is due within a week (or already late). */
export async function sendBalanceReminders(now = new Date()) {
  const { items } = await wixData
    .query(BOOKINGS)
    .eq('status', 'deposit_paid')
    .isEmpty('balanceRemindedAt')
    .limit(500)
    .find({ suppressAuth: true });

  const limit = now.getTime() + BALANCE_REMINDER_DAYS * DAY_MS;
  let reminded = 0;
  for (const booking of items) {
    const due = toDate(booking.balanceDueDate).getTime();
    if (!(Number(booking.balanceDue) > 0) || Number.isNaN(due) || due > limit) {
      continue;
    }
    try {
      const trip = await getRow(TRIPS, booking.trip);
      if (!trip || !isFromToday(trip.startDate)) {
        continue;
      }
      const sent = await sendBalanceReminderEmail({ booking, trip, lead: await getLead(booking) });
      if (sent) {
        await updateBooking(booking, { balanceRemindedAt: now });
        reminded += 1;
      }
    } catch (error) {
      console.error(`[jobs] could not remind ${booking.reference}`, (error && error.message) || error);
    }
  }
  return reminded;
}

async function step(name, work) {
  try {
    return await work();
  } catch (error) {
    console.error(`[jobs] step "${name}" failed`, (error && error.message) || error);
    return -1;
  }
}

/** The job scheduled in jobs.config: once a day. */
export async function runDailyBookingJobs() {
  const now = new Date();
  const summary = {
    holdsReleased: await step('releaseExpiredHolds', () => releaseExpiredHolds(now)),
    holdsWarned: await step('warnExpiringHolds', () => warnExpiringHolds(now)),
    balanceReminders: await step('sendBalanceReminders', () => sendBalanceReminders(now)),
    waitlistTold: await step('notifyWaitlists', () => notifyWaitlists(now))
  };
  console.log('[jobs] daily booking jobs done', JSON.stringify(summary));
  return summary;
}
