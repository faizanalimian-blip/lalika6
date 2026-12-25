// Reads and writes the trips (with their price lines) and the insurances for Caroline's dashboard.
// The values are checked by backend/trips/catalog.js first. Trips, TripOptions and Insurances can only be written
// by an admin, so every call here says suppressAuth (the dashboard methods in admin.web.js are the gate).
//
// The rules that protect the bookings:
//  - the number of places can never go under the places already taken;
//  - a price line that was booked cannot be removed (its name and price can be changed: a booking keeps its own
//    copy of both, so what customers already paid does not move);
//  - a trip with a booking (any status) or somebody on its waiting list cannot be deleted, only hidden;
//  - a new trip stays hidden until its price lines are saved.
import wixData from 'wix-data';
import {
  DEFAULT_ACTIVITIES,
  FILTER_KEYS,
  cleanInsuranceInput,
  cleanTripInput,
  toDocumentValue,
  toImageValue
} from 'backend/trips/catalog';
import { toDateOnly, toStaticFileUrl, toStaticImageUrl } from 'backend/shared/format';
import { BOOKINGS, TRIPS, WAITLIST, fetchAll, getRow } from 'backend/bookings/bookingData';
import { getPlacesLeft, withLivePlaces } from 'backend/bookings/places';
import { debugLog } from 'backend/shared/debugLog';

const TRIP_OPTIONS = 'TripOptions';
const INSURANCES = 'Insurances';
const ADMIN = { suppressAuth: true };

const idOf = (value) => (value && typeof value === 'object' ? value._id : value);
const list = (value) => (Array.isArray(value) ? value.filter(Boolean).map(String) : []);

// ---------- trips ----------

function blankTrip() {
  return {
    _id: '',
    title: '',
    slug: '',
    activity: '',
    level: '',
    format: '',
    startDate: '',
    endDate: '',
    location: '',
    lodging: '',
    guideName: '',
    description: '',
    image: '',
    imageUrl: '',
    totalPlaces: '',
    manualPlacesTaken: 0,
    bookedPlaces: 0,
    placesLeft: 0,
    published: false,
    detailPageUrl: '',
    filterLevel: [],
    filterWhen: [],
    filterDuration: [],
    filterActivity: [],
    options: [{ _id: '', label: 'Standard', price: '', depositAmount: '', booked: 0 }],
    bookingsCount: 0,
    waitlistCount: 0
  };
}

// The values already used on other trips, most used first: the form proposes them so that the same word is
// always spelled the same way (the home page dropdowns compare the exact text).
async function loadChoices() {
  const trips = await fetchAll(() => wixData.query(TRIPS));
  const count = (pick) => {
    const tally = new Map();
    trips.forEach((trip) => {
      [].concat(pick(trip)).forEach((value) => {
        const entry = String(value || '').trim();
        if (entry) {
          tally.set(entry, (tally.get(entry) || 0) + 1);
        }
      });
    });
    return [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr')).map(([entry]) => entry);
  };
  const choices = {
    activity: count((trip) => trip.activity),
    level: count((trip) => trip.level),
    format: count((trip) => trip.format)
  };
  FILTER_KEYS.forEach((key) => {
    choices[key] = count((trip) => list(trip[key]));
  });
  DEFAULT_ACTIVITIES.forEach((activity) => {
    if (!choices.activity.includes(activity)) {
      choices.activity.push(activity);
    }
  });
  return choices;
}

/** One trip as the form needs it, with its price lines and how many bookings use each. A blank trip when no id. */
export async function loadTripForEdit(tripId) {
  const choices = await loadChoices();
  if (!tripId) {
    return { trip: blankTrip(), choices };
  }
  const row = await getRow(TRIPS, String(tripId));
  if (!row) {
    throw new Error('Séjour introuvable.');
  }
  const [options, bookings, waiting, [live]] = await Promise.all([
    fetchAll(() => wixData.query(TRIP_OPTIONS).eq('trip', row._id).ascending('sortOrder')),
    fetchAll(() => wixData.query(BOOKINGS).eq('trip', row._id)),
    fetchAll(() => wixData.query(WAITLIST).eq('trip', row._id)).catch(() => []),
    withLivePlaces([row])
  ]);
  const used = new Map();
  bookings.forEach((booking) => {
    const optionId = idOf(booking.option);
    used.set(optionId, (used.get(optionId) || 0) + 1);
  });
  return {
    trip: {
      _id: row._id,
      title: row.title || '',
      slug: row.slug || '',
      activity: row.activity || '',
      level: row.level || '',
      format: row.format || '',
      startDate: row.startDate ? toDateOnly(row.startDate) : '',
      endDate: row.endDate ? toDateOnly(row.endDate) : '',
      location: row.location || '',
      lodging: row.lodging || '',
      guideName: row.guideName || '',
      description: row.description || '',
      image: row.image || '',
      imageUrl: toStaticImageUrl(row.image),
      totalPlaces: Number(row.totalPlaces) || 0,
      manualPlacesTaken: Number(row.manualPlacesTaken) || 0,
      bookedPlaces: Number(live.placesBooked) || 0,
      placesLeft: getPlacesLeft(live),
      published: Boolean(row.published),
      detailPageUrl: row.detailPageUrl || '',
      filterLevel: list(row.filterLevel),
      filterWhen: list(row.filterWhen),
      filterDuration: list(row.filterDuration),
      filterActivity: list(row.filterActivity),
      options: options.map((option) => ({
        _id: option._id,
        label: option.label || '',
        price: Number(option.price) || 0,
        depositAmount: option.depositAmount ? Number(option.depositAmount) : '',
        booked: used.get(option._id) || 0
      })),
      bookingsCount: bookings.length,
      waitlistCount: waiting.length
    },
    choices
  };
}

// The price lines of a trip are made to look like the list typed in the form, in that order.
async function writeOptions(tripId, wanted, rowsById, removed) {
  const counts = { added: 0, updated: 0, unchanged: 0, removed: removed.length };
  for (const row of removed) {
    await wixData.remove(TRIP_OPTIONS, row._id, ADMIN);
  }
  for (let index = 0; index < wanted.length; index += 1) {
    const option = wanted[index];
    const sortOrder = index + 1;
    const deposit = option.depositAmount ? { depositAmount: option.depositAmount } : {};
    const row = option._id ? rowsById.get(option._id) : null;
    if (!row) {
      await wixData.insert(TRIP_OPTIONS, { trip: tripId, label: option.label, price: option.price, sortOrder, ...deposit }, ADMIN);
      counts.added += 1;
    } else if (
      row.label !== option.label ||
      Number(row.price) !== option.price ||
      Number(row.sortOrder) !== sortOrder ||
      (Number(row.depositAmount) || 0) !== (option.depositAmount || 0)
    ) {
      // The whole row is written again, so a deposit that was cleared really goes.
      const { depositAmount, ...rest } = row;
      await wixData.update(TRIP_OPTIONS, { ...rest, label: option.label, price: option.price, sortOrder, ...deposit }, ADMIN);
      counts.updated += 1;
    } else {
      counts.unchanged += 1;
    }
  }
  debugLog('catalog', 'price lines written', { tripId, ...counts });
}

/** Creates the trip (no _id) or changes it. Returns the trip as saved, like loadTripForEdit. */
export async function saveTrip(input) {
  const clean = cleanTripInput(input);
  const existing = clean.id ? await getRow(TRIPS, clean.id) : null;
  if (clean.id && !existing) {
    throw new Error('Séjour introuvable.');
  }
  debugLog('catalog', existing ? 'saving a trip' : 'creating a trip', { tripId: clean.id || 'new', slug: clean.fields.slug, published: clean.fields.published, options: clean.options.length, photoAddress: clean.image ? 'given' : 'none' });
  const fields = { ...clean.fields, image: toImageValue(clean.image, existing ? existing.image || '' : '') };

  if (!existing) {
    const same = await wixData.query(TRIPS).eq('slug', fields.slug).limit(1).find(ADMIN);
    if (same.items.length) {
      throw new Error('Cette adresse est déjà utilisée par un autre séjour.');
    }
  }

  // Never fewer places than the ones already taken (by hand and by online bookings that hold a place).
  const booked = existing ? Number((await withLivePlaces([existing]))[0].placesBooked) || 0 : 0;
  const taken = fields.manualPlacesTaken + booked;
  if (fields.totalPlaces < taken) {
    debugLog('catalog', 'refused: places under the places taken', { total: fields.totalPlaces, manual: fields.manualPlacesTaken, online: booked });
    throw new Error(`Le nombre de places ne peut pas être inférieur aux places déjà prises (${taken}).`);
  }

  const rows = existing ? await fetchAll(() => wixData.query(TRIP_OPTIONS).eq('trip', existing._id)) : [];
  const rowsById = new Map(rows.map((row) => [row._id, row]));
  clean.options.forEach((option) => {
    if (option._id && !rowsById.has(option._id)) {
      throw new Error('Formule introuvable : rechargez la page et recommencez.');
    }
  });
  const keep = new Set(clean.options.map((option) => option._id).filter(Boolean));
  const removed = rows.filter((row) => !keep.has(row._id));
  if (removed.length) {
    const bookings = await fetchAll(() => wixData.query(BOOKINGS).eq('trip', existing._id));
    const used = new Set(bookings.map((booking) => idOf(booking.option)));
    const blocked = removed.find((row) => used.has(row._id));
    if (blocked) {
      debugLog('catalog', 'refused: a booked price line cannot be removed', { optionId: blocked._id });
      throw new Error(`Une formule déjà réservée ne peut pas être retirée : « ${blocked.label} ».`);
    }
  }

  let saved;
  if (existing) {
    await writeOptions(existing._id, clean.options, rowsById, removed);
    saved = await wixData.update(TRIPS, { ...existing, ...fields }, ADMIN);
    debugLog('catalog', 'trip updated', { tripId: saved._id, published: Boolean(saved.published) });
  } else {
    // Hidden first: a trip without its prices must never be offered to customers.
    saved = await wixData.insert(TRIPS, { ...fields, published: false, placesBooked: 0 }, ADMIN);
    debugLog('catalog', 'trip inserted (hidden for now)', { tripId: saved._id });
    try {
      await writeOptions(saved._id, clean.options, new Map(), []);
      if (fields.published) {
        saved = await wixData.update(TRIPS, { ...saved, published: true }, ADMIN);
        debugLog('catalog', 'new trip made visible', { tripId: saved._id });
      }
    } catch (error) {
      console.error('[catalog] the price lines of a new trip could not be saved', (error && error.message) || error);
      throw new Error("Le séjour est créé, mais ses formules n'ont pas pu être enregistrées. Il reste masqué : ouvrez-le pour terminer.");
    }
  }
  return loadTripForEdit(saved._id);
}

/** Deletes a trip and its price lines, only when nobody ever booked it or waits for it. */
export async function deleteTrip(tripId) {
  const row = await getRow(TRIPS, String(tripId || ''));
  if (!row) {
    throw new Error('Séjour introuvable.');
  }
  const [bookings, waiting] = await Promise.all([
    wixData.query(BOOKINGS).eq('trip', row._id).count(ADMIN),
    wixData.query(WAITLIST).eq('trip', row._id).count(ADMIN).catch(() => 0)
  ]);
  debugLog('catalog', 'delete asked', { tripId: row._id, bookings, waiting });
  if (bookings > 0 || waiting > 0) {
    throw new Error("Ce séjour a des inscriptions ou une liste d'attente : il ne peut pas être supprimé. Masquez-le plutôt.");
  }
  const options = await fetchAll(() => wixData.query(TRIP_OPTIONS).eq('trip', row._id));
  for (const option of options) {
    await wixData.remove(TRIP_OPTIONS, option._id, ADMIN);
  }
  await wixData.remove(TRIPS, row._id, ADMIN);
  debugLog('catalog', 'trip deleted', { tripId: row._id, priceLinesRemoved: options.length });
  return { deleted: true, title: row.title || '' };
}

// ---------- insurances ----------

function insuranceView(row) {
  return {
    _id: row._id,
    name: row.name || '',
    description: row.description || '',
    type: row.type === 'fixed' ? 'fixed' : 'percent',
    value: Number(row.value) || 0,
    active: Boolean(row.active),
    sortOrder: Number(row.sortOrder) || 0,
    infoPdfUrl: toStaticFileUrl(row.infoPdf)
  };
}

/** Every insurance, offered or not, in display order. */
export async function listInsurances() {
  const rows = await fetchAll(() => wixData.query(INSURANCES));
  return rows
    .map(insuranceView)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fr'));
}

/** Creates the insurance (no _id) or changes it. Returns it as saved. */
export async function saveInsurance(input) {
  const clean = cleanInsuranceInput(input);
  const [existing, all] = await Promise.all([
    clean.id ? getRow(INSURANCES, clean.id) : null,
    fetchAll(() => wixData.query(INSURANCES))
  ]);
  if (clean.id && !existing) {
    throw new Error('Assurance introuvable.');
  }
  // Bookings keep the name of their insurance, so two insurances must not share one.
  const sameName = all.find((row) => row._id !== clean.id && String(row.name || '').trim().toLowerCase() === clean.fields.name.toLowerCase());
  if (sameName) {
    throw new Error('Une autre assurance porte déjà ce nom.');
  }
  debugLog('catalog', existing ? 'saving an insurance' : 'creating an insurance', { insuranceId: clean.id || 'new', type: clean.fields.type, active: clean.fields.active, pdfAddress: clean.infoPdf ? 'given' : 'none' });
  const infoPdf = toDocumentValue(clean.infoPdf, existing ? existing.infoPdf || '' : '');
  const next = Math.max(0, ...all.map((row) => Number(row.sortOrder) || 0)) + 1;
  const sortOrder = clean.sortOrder === null ? (existing ? Number(existing.sortOrder) || next : next) : clean.sortOrder;

  const data = { ...(existing || {}), ...clean.fields, sortOrder };
  if (infoPdf) {
    data.infoPdf = infoPdf;
  } else {
    delete data.infoPdf;
  }
  const saved = existing ? await wixData.update(INSURANCES, data, ADMIN) : await wixData.insert(INSURANCES, data, ADMIN);
  debugLog('catalog', 'insurance saved', { insuranceId: saved._id, sortOrder, hasPdf: Boolean(infoPdf) });
  return insuranceView(saved);
}

/** Removes an insurance. Past bookings keep its name and amount (they hold their own copy). */
export async function deleteInsurance(insuranceId) {
  const row = await getRow(INSURANCES, String(insuranceId || ''));
  if (!row) {
    throw new Error('Assurance introuvable.');
  }
  await wixData.remove(INSURANCES, row._id, ADMIN);
  debugLog('catalog', 'insurance deleted', { insuranceId: row._id });
  return { deleted: true, name: row.name || '' };
}
