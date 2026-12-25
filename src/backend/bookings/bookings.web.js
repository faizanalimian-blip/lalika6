import { Permissions, webMethod } from 'wix-web-module';
import { answer } from 'backend/shared/answer';
import wixData from 'wix-data';
import { mediaManager } from 'wix-media-backend';
import { formatDateRange, formatMoney, isFromToday, toStaticImageUrl, toWebUrl } from 'backend/shared/format';
import { getPlacesLeft, withLivePlaces } from 'backend/bookings/places';
import { getSettings } from 'backend/shared/settings';
import { METHOD_LABELS, documentFor, instructionsFor } from 'backend/payments/paymentMethods';
import { allowedMethods, saveBooking } from 'backend/bookings/bookingCreate';

// Collections (see CMS_SCHEMA.md): Trips, TripOptions, Insurances.
const TRIPS = 'Trips';
const TRIP_OPTIONS = 'TripOptions';
const INSURANCES = 'Insurances';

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
export const getBookingConfig = webMethod(Permissions.Anyone, async (slug) => answer(async () => {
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
}));

/** Creates the booking of the form (see backend/bookings/bookingCreate.js). */
export const createBooking = webMethod(Permissions.Anyone, async (payload = {}) => answer(() => saveBooking(payload)));
