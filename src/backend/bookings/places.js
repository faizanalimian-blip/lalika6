import wixData from 'wix-data';

const BOOKINGS = 'Bookings';
const TRIPS = 'Trips';

// Bookings in these statuses hold places on a trip.
export const ACTIVE_STATUSES = ['pending_payment', 'deposit_paid', 'paid'];

// Places taken outside the booking system (old Wix Events registrations, a seat kept for
// the guide...). Caroline sets this by hand on the trip.
export function getManualPlaces(trip) {
  return Number(trip.manualPlacesTaken) || 0;
}

// A trip's places left = totalPlaces - manualPlacesTaken - placesBooked.
// placesBooked is kept up to date by syncPlacesBooked, never edited by hand.
export function getPlacesLeft(trip) {
  const taken = getManualPlaces(trip) + (Number(trip.placesBooked) || 0);
  return Math.max(0, (Number(trip.totalPlaces) || 0) - taken);
}

// Active bookings of a trip, oldest first. The oldest bookings win when places run out.
export async function getActiveBookings(tripId) {
  const { items } = await wixData
    .query(BOOKINGS)
    .eq('trip', tripId)
    .hasSome('status', ACTIVE_STATUSES)
    .limit(1000)
    .find({ suppressAuth: true });
  return items.sort(
    (a, b) =>
      new Date(a._createdDate) - new Date(b._createdDate) || String(a._id).localeCompare(String(b._id))
  );
}

// Trips.placesBooked is only a copy and goes stale when a booking is deleted or changed by hand in the
// CMS. The pages read the places through this function instead: the number is counted again from the
// active bookings (one query for all the trips given).
export async function withLivePlaces(trips) {
  try {
    const { items } = await wixData
      .query(BOOKINGS)
      .hasSome('status', ACTIVE_STATUSES)
      .limit(1000)
      .find({ suppressAuth: true });
    const byTrip = new Map();
    items.forEach((booking) => {
      const tripId = booking.trip && typeof booking.trip === 'object' ? booking.trip._id : booking.trip;
      byTrip.set(tripId, (byTrip.get(tripId) || 0) + (Number(booking.participantsCount) || 0));
    });
    return trips.map((trip) => ({ ...trip, placesBooked: byTrip.get(trip._id) || 0 }));
  } catch (error) {
    // Better the stored copy than no page at all.
    console.error('Could not count the booked places, using the stored number', error);
    return trips;
  }
}

export function countParticipants(bookings) {
  return bookings.reduce((sum, booking) => sum + (Number(booking.participantsCount) || 0), 0);
}

// Trips.placesBooked is a copy of what the active bookings add up to. Call this after any
// booking is created, cancelled, expired or confirmed.
export async function syncPlacesBooked(tripId) {
  const placesBooked = countParticipants(await getActiveBookings(tripId));
  const trip = await wixData.get(TRIPS, tripId, { suppressAuth: true });
  if (trip && trip.placesBooked !== placesBooked) {
    await wixData.update(TRIPS, { ...trip, placesBooked }, { suppressAuth: true });
  }
  return placesBooked;
}
