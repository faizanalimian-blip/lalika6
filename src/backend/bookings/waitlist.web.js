import { Permissions, webMethod } from 'wix-web-module';
import { answer } from 'backend/shared/answer';
import wixData from 'wix-data';

// Collections (see CMS_SCHEMA.md): Trips, Waitlist
const TRIPS = 'Trips';
const WAITLIST = 'Waitlist';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** Adds someone to the waitlist of a full trip. Phone is optional. */
export const joinWaitlist = webMethod(Permissions.Anyone, async (request = {}) => answer(async () => {
  const name = clean(request.name);
  const email = clean(request.email).toLowerCase();
  const phone = clean(request.phone);

  if (!name) {
    throw new Error('Merci d\'indiquer votre nom.');
  }
  if (!EMAIL_PATTERN.test(email)) {
    throw new Error('Merci d\'indiquer un e-mail valide.');
  }

  const trip = request.tripId
    ? await wixData.get(TRIPS, request.tripId, { suppressAuth: true }).catch(() => null)
    : null;
  if (!trip || !trip.published) {
    throw new Error("Ce séjour n'est plus disponible.");
  }

  const existing = await wixData
    .query(WAITLIST)
    .eq('trip', trip._id)
    .eq('email', email)
    .limit(1)
    .find({ suppressAuth: true });
  if (existing.items.length > 0) {
    return { alreadyOnList: true };
  }

  await wixData.insert(WAITLIST, { trip: trip._id, name, email, phone }, { suppressAuth: true });
  return { alreadyOnList: false };
}));
