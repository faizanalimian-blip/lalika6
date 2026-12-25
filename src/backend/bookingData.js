// Small readers shared by the payment confirmation, the daily jobs and the dashboard.
// Bookings, Participants and Payments are restricted collections: always read with suppressAuth.
import wixData from 'wix-data';

export const BOOKINGS = 'Bookings';
export const PARTICIPANTS = 'Participants';
export const PAYMENTS = 'Payments';
export const TRIPS = 'Trips';
export const WAITLIST = 'Waitlist';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Every row of a query, 1000 at a time. */
export async function fetchAll(makeQuery) {
  const rows = [];
  for (let skip = 0; ; skip += 1000) {
    const { items } = await makeQuery().skip(skip).limit(1000).find({ suppressAuth: true });
    rows.push(...items);
    if (items.length < 1000) {
      return rows;
    }
  }
}

/** One row by id, or null. */
export async function getRow(collection, id) {
  if (!id) {
    return null;
  }
  return wixData.get(collection, id, { suppressAuth: true }).catch(() => null);
}

/** The person to write to for a booking: the lead participant, or the details kept on the booking. */
export async function getLead(booking) {
  let participant = null;
  try {
    const { items } = await wixData
      .query(PARTICIPANTS)
      .eq('booking', booking._id)
      .eq('isLead', true)
      .limit(1)
      .find({ suppressAuth: true });
    participant = items[0] || null;
  } catch (error) {
    console.warn('[bookingData] could not read the lead participant', (error && error.message) || error);
  }
  const words = String(booking.leadName || '').trim().split(/\s+/).filter(Boolean);
  return {
    email: (participant && participant.email) || booking.leadEmail || '',
    firstName: (participant && participant.firstName) || words[0] || '',
    lastName: (participant && participant.lastName) || words.slice(1).join(' '),
    phone: (participant && participant.phone) || booking.leadPhone || ''
  };
}

/**
 * Writes only the given fields onto a booking row. A save replaces the whole row, so a copy read before a balance
 * link was made would erase the secret key of a link already sent: the saved key is kept.
 */
export async function updateBooking(booking, changes) {
  let row = { ...booking, ...changes };
  if (!row.balanceKey && booking._id) {
    const saved = await getRow(BOOKINGS, booking._id);
    if (saved && saved.balanceKey) {
      row = { ...row, balanceKey: saved.balanceKey };
    }
  }
  return wixData.update(BOOKINGS, row, { suppressAuth: true });
}
