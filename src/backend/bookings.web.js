import { Permissions, webMethod } from 'wix-web-module';
import wixData from 'wix-data';
import { mediaManager } from 'wix-media-backend';
import { formatDateRange, formatLongDate, formatMoney, isFromToday, toDate, toDateOnly, toStaticImageUrl, toWebUrl } from 'backend/format';
import { couponTakenBefore } from 'backend/coupons';
import { calculateQuote, loadBookingContext } from 'backend/pricing';
import {
  countParticipants,
  getActiveBookings,
  getManualPlaces,
  getPlacesLeft,
  withLivePlaces,
  syncPlacesBooked
} from 'backend/places';
import { getSettings } from 'backend/settings';
import { isCardReady } from 'backend/systempayConfig';
import { payPath, secureToken } from 'backend/balance';
import { METHOD_LABELS, OFFLINE_METHODS, documentFor, instructionsFor, instructionsWithDocument } from 'backend/paymentMethods';
import { SITE_URL, sendBookingCreatedEmails } from 'backend/emails';

// Collections (see CMS_SCHEMA.md): Trips, TripOptions, Insurances, Bookings, Participants.
const TRIPS = 'Trips';
const TRIP_OPTIONS = 'TripOptions';
const INSURANCES = 'Insurances';
const BOOKINGS = 'Bookings';
const PARTICIPANTS = 'Participants';

const DAY_MS = 24 * 60 * 60 * 1000;
// The booking element recognises the first words and loads the new price.
const PRICE_CHANGED = 'Le prix vient de changer. Vérifiez le nouveau montant, puis validez à nouveau.';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Card first, and only when Systempay is ready; then the offline methods Caroline switched on.
async function allowedMethods(settings) {
  const offline = OFFLINE_METHODS.filter((method) => settings.enabledMethods.includes(method));
  return (await isCardReady()) ? ['card', ...offline] : offline;
}

async function toDownloadUrl(file) {
  if (!file) {
    return '';
  }
  if (/^https?:\/\//.test(file)) {
    return file;
  }
  try {
    return await mediaManager.getDownloadUrl(file);
  } catch (error) {
    console.error('Could not build the insurance PDF link', error);
    return '';
  }
}

/**
 * Everything the booking page needs to show steps 2 to 4 for one trip (found by its slug):
 * the trip, its price options, the active insurances and the offline payment methods.
 */
export const getBookingConfig = webMethod(Permissions.Anyone, async (slug) => {
  const { items: trips } = await wixData.query(TRIPS).eq('slug', slug).eq('published', true).limit(1).find();
  const trip = trips[0];
  if (!trip || !isFromToday(trip.startDate)) {
    throw new Error("Ce séjour n'est plus disponible.");
  }

  const [optionsResult, insurancesResult, settings] = await Promise.all([
    wixData.query(TRIP_OPTIONS).eq('trip', trip._id).ascending('sortOrder').limit(20).find(),
    wixData.query(INSURANCES).eq('active', true).ascending('sortOrder').limit(20).find(),
    getSettings()
  ]);
  const [liveTrip] = await withLivePlaces([trip]);
  const placesLeft = getPlacesLeft(liveTrip);
  const methods = await allowedMethods(settings);

  const insurances = await Promise.all(
    insurancesResult.items.map(async (insurance) => ({
      _id: insurance._id,
      name: insurance.name,
      description: insurance.description || '',
      infoPdfUrl: await toDownloadUrl(insurance.infoPdf)
    }))
  );

  return {
    trip: {
      _id: trip._id,
      slug: trip.slug,
      title: trip.title,
      dates: formatDateRange(trip.startDate, trip.endDate || trip.startDate),
      place: [trip.location, trip.lodging].filter(Boolean).join(' · '),
      level: trip.level || '',
      image: toStaticImageUrl(trip.image),
      // The page of the trip (technical sheet, terms, insurance) that already exists on the site.
      infoUrl: toWebUrl(trip.detailPageUrl),
      placesLeft,
      isFull: placesLeft <= 0
    },
    options: optionsResult.items.map((option) => ({
      _id: option._id,
      label: option.label,
      price: option.price,
      priceText: formatMoney(Number(option.price) || 0)
    })),
    insurances,
    maxParticipants: Math.min(Number(settings.maxParticipantsPerBooking), placesLeft),
    methods: methods.map((value) => ({
      value,
      label: METHOD_LABELS[value],
      instructions: instructionsFor(settings, value),
      document: documentFor(settings, value)
    })),
    holdDays: Number(settings.holdDays),
    balanceDaysBefore: Number(settings.balanceDaysBefore)
  };
});

// Text from a visitor is trimmed and cut to a sensible length.
// An undefined value is left out of what is written to the CMS.
function withoutEmpty(object) {
  Object.keys(object).forEach((key) => {
    if (object[key] === undefined) {
      delete object[key];
    }
  });
  return object;
}

function clean(value, max = 300) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function cleanPerson(person = {}, index) {
  const isLead = index === 0;
  return {
    firstName: clean(person.firstName),
    lastName: clean(person.lastName),
    email: clean(person.email).toLowerCase(),
    phone: clean(person.phone),
    emergencyName: isLead ? clean(person.emergencyName) : '',
    emergencyPhone: isLead ? clean(person.emergencyPhone) : '',
    notes: clean(person.notes, 1000),
    birthDate: clean(person.birthDate),
    birthPlace: clean(person.birthPlace),
    address: clean(person.address),
    postalCode: clean(person.postalCode),
    city: clean(person.city)
  };
}

function validateBooking({ people, insured, acceptedTerms, paymentMethod, methods }) {
  people.forEach((person) => {
    if (!person.firstName || !person.lastName) {
      throw new Error("Merci d'indiquer le prénom et le nom de chaque participant.");
    }
    if (insured) {
      const birthDate = new Date(person.birthDate);
      if (
        Number.isNaN(birthDate.getTime()) ||
        birthDate.getUTCFullYear() < 1900 ||
        birthDate > new Date() ||
        !person.birthPlace ||
        !person.address ||
        !person.postalCode ||
        !person.city
      ) {
        throw new Error(
          "L'assurance choisie demande la date et le lieu de naissance ainsi que l'adresse de chaque participant."
        );
      }
    }
  });

  const lead = people[0];
  if (!EMAIL_PATTERN.test(lead.email) || !lead.phone) {
    throw new Error("Merci d'indiquer un e-mail valide et un numéro de téléphone pour le participant principal.");
  }
  if (!lead.emergencyName || !lead.emergencyPhone) {
    throw new Error("Merci d'indiquer une personne à contacter en cas d'urgence.");
  }
  if (!acceptedTerms) {
    throw new Error("Merci d'accepter les conditions générales de vente.");
  }
  if (!paymentMethod) {
    throw new Error('Merci de choisir un mode de paiement.');
  }
  if (!methods.includes(paymentMethod)) {
    throw new Error("Ce mode de paiement n'est pas disponible.");
  }
}

// "LLK-27-0001": trip year and a running number. Checked against existing references.
async function generateReference(trip) {
  const prefix = `LLK-${String(toDate(trip.startDate).getUTCFullYear()).slice(-2)}-`;
  const { totalCount } = await wixData
    .query(BOOKINGS)
    .startsWith('reference', prefix)
    .limit(1)
    .find({ suppressAuth: true });

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const reference = `${prefix}${String(totalCount + attempt).padStart(4, '0')}`;
    const existing = await wixData
      .query(BOOKINGS)
      .eq('reference', reference)
      .limit(1)
      .find({ suppressAuth: true });
    if (existing.items.length === 0) {
      return reference;
    }
  }
  throw new Error('Impossible de créer la réservation pour le moment. Merci de réessayer.');
}

async function cancelBooking(booking, reason) {
  await wixData.update(BOOKINGS, { ...booking, status: 'cancelled', cancelReason: reason }, { suppressAuth: true });
  // The places this booking held go back to the trip right away.
  try {
    await syncPlacesBooked(booking.trip);
  } catch (error) {
    console.error('Could not update the places after cancelling', error);
  }
}

/**
 * Creates a booking: the price is recalculated here and the places are held for holdDays.
 * Offline methods: Caroline confirms the payment from her dashboard.
 * Card: the answer carries payUrl, the customer's own card page, and Systempay confirms the payment.
 *
 * Two people booking the last place at the same moment: both bookings are saved, then every
 * booking checks whether it still fits counting the older ones first. The newest one that
 * does not fit is cancelled, so the trip is never oversold.
 */
export const createBooking = webMethod(Permissions.Anyone, async (payload = {}) => {
  const people = (Array.isArray(payload.participants) ? payload.participants.slice(0, 50) : []).map(cleanPerson);
  const context = await loadBookingContext(payload, { email: people.length ? people[0].email : '' });
  const { trip, option, insurance, settings } = context;
  const methods = await allowedMethods(settings);

  const quote = calculateQuote({
    ...context,
    participants: people.length,
    paymentMode: payload.paymentMode,
    today: new Date()
  });
  validateBooking({
    people,
    insured: Boolean(insurance),
    acceptedTerms: payload.acceptedTerms === true,
    paymentMethod: payload.paymentMethod,
    methods
  });

  // The customer agreed to the price on the screen: if it moved since (a code that just changed), show it first.
  if (quote.couponError) {
    throw new Error(quote.couponError);
  }
  if (typeof payload.expectedTotal === 'number' && Math.abs(payload.expectedTotal - quote.total) >= 0.01) {
    throw new Error(PRICE_CHANGED);
  }

  const reference = await generateReference(trip);
  const holdUntil = new Date(Date.now() + Number(settings.holdDays) * DAY_MS);
  const lead = people[0];

  const bookingData = {
    reference,
    trip: trip._id,
    option: option._id,
    optionLabel: option.label,
    participantsCount: people.length,
    insuranceName: insurance ? insurance.name : '',
    insuranceAmount: quote.insuranceAmount,
    tripTotal: quote.tripTotal,
    discountAmount: quote.discountAmount,
    giftCardAmount: 0,
    total: quote.total,
    dueNow: quote.dueNow,
    amountPaid: 0,
    balanceDue: quote.balanceDue,
    paymentMode: quote.paymentMode,
    paymentMethod: payload.paymentMethod,
    status: 'pending_payment',
    holdUntil,
    leadName: `${lead.firstName} ${lead.lastName}`,
    leadEmail: lead.email,
    leadPhone: lead.phone,
    cgvAcceptedAt: new Date(),
    notes: lead.notes
  };
  if (quote.balanceDueDate) {
    // A "Date" field takes text: 2027-01-05
    bookingData.balanceDueDate = toDateOnly(quote.balanceDueDate);
  }
  if (insurance) {
    bookingData.insurance = insurance._id;
  }
  if (quote.couponCode) {
    bookingData.discountCode = quote.couponCode;
  }
  if (payload.paymentMethod === 'card') {
    // The card page opens with the booking's secret key. It is made before anything is saved: no key, no booking.
    bookingData.balanceKey = secureToken();
  }
  const booking = await wixData.insert(BOOKINGS, bookingData, { suppressAuth: true });

  // Does it still fit, counting the manual places and the older bookings first?
  const active = await getActiveBookings(trip._id);
  const upToThis = active.slice(0, active.findIndex((other) => other._id === booking._id) + 1);
  if (getManualPlaces(trip) + countParticipants(upToThis) > (Number(trip.totalPlaces) || 0)) {
    await cancelBooking(booking, 'no_places');
    throw new Error('Il ne reste plus assez de places pour ce séjour.');
  }

  // Was the code used up by someone else at the same moment?
  const couponProblem = quote.couponCode ? await couponTakenBefore(context.coupon, booking).catch(() => '') : '';
  if (couponProblem) {
    await cancelBooking(booking, 'coupon_used');
    throw new Error(couponProblem);
  }

  try {
    await wixData.bulkInsert(
      PARTICIPANTS,
      people.map((person, index) => withoutEmpty({
        booking: booking._id,
        isLead: index === 0,
        firstName: person.firstName,
        lastName: person.lastName,
        email: person.email,
        phone: person.phone,
        emergencyName: person.emergencyName,
        emergencyPhone: person.emergencyPhone,
        notes: person.notes,
        birthDate: insurance ? toDateOnly(person.birthDate) : undefined,
        birthPlace: person.birthPlace,
        address: person.address,
        postalCode: person.postalCode,
        city: person.city
      })),
      { suppressAuth: true }
    );
  } catch (error) {
    await cancelBooking(booking, 'participants_failed');
    throw error;
  }

  await syncPlacesBooked(trip._id);

  const method = payload.paymentMethod;
  const payUrl = method === 'card' ? payPath(reference, bookingData.balanceKey) : '';
  await sendBookingCreatedEmails({
    reference,
    trip,
    option,
    insurance,
    quote,
    people,
    methodLabel: METHOD_LABELS[method],
    // A customer who closes the card page can come back to it from the e-mail.
    instructions: payUrl ? `Payez en ligne par carte : ${SITE_URL}${payUrl}` : instructionsWithDocument(settings, method),
    holdUntil,
    holdDays: Number(settings.holdDays)
  });

  return {
    reference,
    status: booking.status,
    tripTitle: trip.title,
    dates: formatDateRange(trip.startDate, trip.endDate || trip.startDate),
    participantsCount: people.length,
    paymentMethod: method,
    methodLabel: METHOD_LABELS[method],
    instructions: instructionsFor(settings, method),
    document: documentFor(settings, method),
    payUrl,
    infoUrl: toWebUrl(trip.detailPageUrl),
    holdDays: Number(settings.holdDays),
    holdUntilText: formatLongDate(holdUntil),
    display: quote.display
  };
});
