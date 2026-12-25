// Tells the people on a full trip's waitlist when places are free again.
import wixData from 'wix-data';
import { getPlacesLeft, withLivePlaces } from 'backend/bookings/places';
import { isFromToday } from 'backend/shared/format';
import { sendWaitlistSpotEmail } from 'backend/emails/emails';
import { DAY_MS, TRIPS, WAITLIST, getRow } from 'backend/bookings/bookingData';

// Someone who was told about a free place keeps it in mind for this many days before the next
// person in line is told. Without it, one free place would be offered to the whole list.
export const OFFER_DAYS = 3;

const firstWord = (text) => String(text || '').trim().split(/\s+/)[0] || '';

/**
 * For every trip with people waiting: if more places are free than places already offered,
 * the people who waited longest are told. Returns how many e-mails Wix took.
 */
export async function notifyWaitlists(now = new Date()) {
  const { items } = await wixData.query(WAITLIST).ascending('_createdDate').limit(1000).find({ suppressAuth: true });
  const byTrip = new Map();
  items.forEach((row) => {
    const tripId = row.trip && typeof row.trip === 'object' ? row.trip._id : row.trip;
    if (!byTrip.has(tripId)) {
      byTrip.set(tripId, []);
    }
    byTrip.get(tripId).push(row);
  });

  let told = 0;
  for (const [tripId, rows] of byTrip) {
    const waiting = rows.filter((row) => !row.notifiedAt);
    if (!waiting.length) {
      continue;
    }
    const tripRow = await getRow(TRIPS, tripId);
    if (!tripRow || !tripRow.published || !isFromToday(tripRow.startDate)) {
      continue;
    }
    const [trip] = await withLivePlaces([tripRow]);
    const offersOpen = rows.filter(
      (row) => row.notifiedAt && now.getTime() - new Date(row.notifiedAt).getTime() < OFFER_DAYS * DAY_MS
    ).length;
    const available = getPlacesLeft(trip) - offersOpen;

    for (const row of waiting.slice(0, Math.max(0, available))) {
      const sent = await sendWaitlistSpotEmail({
        trip,
        person: { email: row.email, firstName: firstWord(row.name), lastName: String(row.name || '').trim().split(/\s+/).slice(1).join(' '), phone: row.phone }
      });
      if (sent) {
        await wixData.update(WAITLIST, { ...row, notifiedAt: now }, { suppressAuth: true });
        told += 1;
      }
    }
  }
  return told;
}
