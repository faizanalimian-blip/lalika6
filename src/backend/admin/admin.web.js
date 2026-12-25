// What Caroline's dashboard calls (public/adminPage.js, element public/custom-elements/lilika-admin.js).
// The restricted collections are read on the server with suppressAuth, never from the browser.
//
// TEST MODE: every method below says Permissions.Anyone, so the dashboard can be tried on the test site
// while the site cannot be published yet (the test site works on sandbox data).
// BEFORE PUBLISHING THE SITE: replace Permissions.Anyone by Permissions.Admin in this file (16 places).
// Left open on a published site, anybody could read the bookings and record payments.
// Wix needs the permission written out in each webMethod(...) call: a variable or an imported constant
// is not recognised and the method then does not exist for the page ("is not a function").
// Same for the function: it must be written directly inside webMethod(...), as `async (x) => run...(x)`. Wix lists
// the methods by reading this file, so webMethod(Permissions.Anyone, traced(...)) is skipped.
import { Permissions, webMethod } from 'wix-web-module';
import { answer } from 'backend/shared/answer';
import wixData from 'wix-data';
import { toCsv } from 'backend/admin/csv';
import { formatDateRange, formatLongDate, formatMoney, isFromToday, toDate, toDateOnly } from 'backend/shared/format';
import { INSTRUCTION_KEYS, METHOD_LABELS, OFFLINE_METHODS } from 'backend/payments/paymentMethods';
import { balancePath, ensureBalanceKey } from 'backend/payments/balance';
import { SITE_URL } from 'backend/emails/emails';
import { cancelBookingByAdmin, recordPayment } from 'backend/payments/payments';
import { ACTIVE_STATUSES, getPlacesLeft, withLivePlaces } from 'backend/bookings/places';
import { getSettings, saveSettings } from 'backend/shared/settings';
import { notifyWaitlists } from 'backend/bookings/waitlistNotify';
import { BUILD, traced } from 'backend/shared/debugLog';
import { BOOKINGS, PARTICIPANTS, PAYMENTS, TRIPS, WAITLIST, fetchAll, getRow } from 'backend/bookings/bookingData';
import { deleteInsurance, deleteTrip, listInsurances, loadTripForEdit, saveInsurance, saveTrip } from 'backend/trips/catalogStore';

console.warn('[debug admin api] build', BUILD);
console.warn(
  '[admin] the dashboard methods are open to anyone (test mode). Before publishing, replace Permissions.Anyone by Permissions.Admin in backend/admin/admin.web.js.'
);

const STATUS_LABELS = {
  pending_payment: 'En attente de règlement',
  deposit_paid: 'Acompte reçu',
  paid: 'Réglée',
  cancelled: 'Annulée',
  expired: 'Expirée'
};
// A booking in one of these statuses can still receive a payment.
const PAYABLE_STATUSES = ['pending_payment', 'deposit_paid', 'expired'];
// The insurer is sent the people whose booking is confirmed by a payment.
const INSURED_STATUSES = ['deposit_paid', 'paid'];

const idOf = (value) => (value && typeof value === 'object' ? value._id : value);
const round2 = (number) => Math.round(number * 100) / 100;
const money = (amount) => formatMoney(Number(amount) || 0);
const longDate = (value) => (value ? formatLongDate(value) : '');
// The dashboard can show English as well as French, so it also gets the plain values (a day as
// "2027-03-07", a moment as an ISO text) and writes the dates itself. The *Text fields stay French.
const dayOf = (value) => (value ? toDateOnly(value) : '');
const momentOf = (value) => {
  const date = value ? toDate(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : '';
};

// 2027-03-07 or a Date -> "07/03/2027" (what a spreadsheet and a French reader expect).
function shortDate(value) {
  if (!value) {
    return '';
  }
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (number) => String(number).padStart(2, '0');
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
}

// What the customer still has to pay to get to the next stage (the amount the form proposes).
function amountToReceive(booking) {
  if (booking.status === 'deposit_paid') {
    return round2(Math.max(0, Number(booking.balanceDue) || 0));
  }
  if (booking.status === 'pending_payment' || booking.status === 'expired') {
    return round2(Math.max(0, (Number(booking.dueNow) || 0) - (Number(booking.amountPaid) || 0)));
  }
  return 0;
}

function summary(booking, trip) {
  const toReceive = amountToReceive(booking);
  return {
    _id: booking._id,
    reference: booking.reference,
    status: booking.status,
    statusLabel: STATUS_LABELS[booking.status] || booking.status,
    canReceivePayment: PAYABLE_STATUSES.includes(booking.status),
    tripId: idOf(booking.trip),
    tripTitle: trip ? trip.title : '',
    tripDates: trip ? formatDateRange(trip.startDate, trip.endDate || trip.startDate) : '',
    tripStart: trip ? dayOf(trip.startDate) : '',
    tripEnd: trip ? dayOf(trip.endDate || trip.startDate) : '',
    optionLabel: booking.optionLabel || '',
    participantsCount: Number(booking.participantsCount) || 0,
    leadName: booking.leadName || '',
    leadEmail: booking.leadEmail || '',
    leadPhone: booking.leadPhone || '',
    paymentMethod: booking.paymentMethod,
    methodLabel: METHOD_LABELS[booking.paymentMethod] || booking.paymentMethod || '',
    total: Number(booking.total) || 0,
    totalText: money(booking.total),
    dueNow: Number(booking.dueNow) || 0,
    amountPaid: Number(booking.amountPaid) || 0,
    amountPaidText: money(booking.amountPaid),
    balanceDue: Number(booking.balanceDue) || 0,
    balanceDueText: Number(booking.balanceDue) > 0 ? money(booking.balanceDue) : '',
    balanceDueDateText: longDate(booking.balanceDueDate),
    balanceDueDate: dayOf(booking.balanceDueDate),
    holdUntilText: longDate(booking.holdUntil),
    holdUntil: momentOf(booking.holdUntil),
    amountToReceive: toReceive,
    amountToReceiveText: toReceive > 0 ? money(toReceive) : '',
    createdText: longDate(booking._createdDate),
    createdAt: booking._createdDate ? new Date(booking._createdDate).toISOString() : ''
  };
}

async function tripsById() {
  const trips = await fetchAll(() => wixData.query(TRIPS));
  return new Map(trips.map((trip) => [trip._id, trip]));
}

// ---------------------------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------------------------

/** The bookings table: newest first, optionally filtered by status, trip or a search text. */
const runAdminListBookings = traced('adminListBookings', async (filters = {}) => {
  const [bookings, trips] = await Promise.all([
    fetchAll(() => {
      let query = wixData.query(BOOKINGS).descending('_createdDate');
      if (filters.status) {
        query = query.eq('status', String(filters.status));
      }
      if (filters.tripId) {
        query = query.eq('trip', String(filters.tripId));
      }
      return query;
    }),
    tripsById()
  ]);
  const search = String(filters.search || '').trim().toLowerCase();
  return bookings
    .filter(
      (booking) =>
        !search ||
        [booking.reference, booking.leadName, booking.leadEmail, booking.leadPhone].some((text) =>
          String(text || '').toLowerCase().includes(search)
        )
    )
    .map((booking) => summary(booking, trips.get(idOf(booking.trip))));
});
export const adminListBookings = webMethod(Permissions.Anyone, async (filters) => answer(() => runAdminListBookings(filters)));

/** One booking with all its participants (every detail) and the payments recorded so far. */
const runAdminGetBooking = traced('adminGetBooking', async (bookingId) => {
  const booking = await getRow(BOOKINGS, bookingId);
  if (!booking) {
    throw new Error('Réservation introuvable.');
  }
  const [trip, participants, payments] = await Promise.all([
    getRow(TRIPS, idOf(booking.trip)),
    wixData.query(PARTICIPANTS).eq('booking', booking._id).limit(50).find({ suppressAuth: true }),
    wixData
      .query(PAYMENTS)
      .eq('booking', booking._id)
      .ascending('paidAt')
      .limit(100)
      .find({ suppressAuth: true })
      // The collection does not exist until it is created in the CMS: show no payments, not an error.
      .catch(() => ({ items: [] }))
  ]);
  return {
    booking: {
      ...summary(booking, trip),
      notes: booking.notes || '',
      insuranceName: booking.insuranceName || '',
      insuranceAmountText: Number(booking.insuranceAmount) > 0 ? money(booking.insuranceAmount) : '',
      tripTotalText: money(booking.tripTotal),
      tripTotal: Number(booking.tripTotal) || 0,
      discountAmount: Number(booking.discountAmount) || 0,
      discountCode: booking.discountCode || '',
      insuranceAmount: Number(booking.insuranceAmount) || 0,
      cancelReason: booking.cancelReason || '',
      paymentModeLabel: booking.paymentMode === 'full' ? 'Paiement intégral' : 'Acompte puis solde',
      paymentMode: booking.paymentMode === 'full' ? 'full' : 'deposit',
      termsAcceptedText: longDate(booking.cgvAcceptedAt),
      termsAcceptedAt: momentOf(booking.cgvAcceptedAt)
    },
    participants: participants.items
      .sort((a, b) => Number(Boolean(b.isLead)) - Number(Boolean(a.isLead)))
      .map((person) => ({
        _id: person._id,
        isLead: Boolean(person.isLead),
        firstName: person.firstName || '',
        lastName: person.lastName || '',
        email: person.email || '',
        phone: person.phone || '',
        birthDateText: shortDate(person.birthDate),
        birthPlace: person.birthPlace || '',
        address: [person.address, [person.postalCode, person.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        emergencyName: person.emergencyName || '',
        emergencyPhone: person.emergencyPhone || '',
        notes: person.notes || ''
      })),
    payments: payments.items.map((payment) => ({
      _id: payment._id,
      type: payment.type,
      method: payment.method,
      methodLabel: METHOD_LABELS[payment.method] || payment.method,
      amountText: money(payment.amount),
      amount: Number(payment.amount) || 0,
      paidText: longDate(payment.paidAt),
      paidAt: momentOf(payment.paidAt),
      note: payment.note || ''
    })),
    methods: OFFLINE_METHODS.map((value) => ({ value, label: METHOD_LABELS[value] }))
  };
});
export const adminGetBooking = webMethod(Permissions.Anyone, async (bookingId) => answer(() => runAdminGetBooking(bookingId)));

/** "Règlement reçu": Caroline saw the money arrive. */
const runAdminRecordPayment = traced('adminRecordPayment', async (request = {}) =>
  recordPayment({ bookingId: request.bookingId, amount: request.amount, method: request.method, note: request.note })
);
export const adminRecordPayment = webMethod(Permissions.Anyone, async (request) => answer(() => runAdminRecordPayment(request)));

/** Cancels a booking and gives its places back. */
const runAdminCancelBooking = traced('adminCancelBooking', async (request = {}) => {
  const result = await cancelBookingByAdmin({ bookingId: request.bookingId, reason: request.reason });
  // People waiting for this trip may now be told.
  await notifyWaitlists().catch((error) => console.error('[admin] waitlist notice failed', (error && error.message) || error));
  return result;
});
export const adminCancelBooking = webMethod(Permissions.Anyone, async (request) => answer(() => runAdminCancelBooking(request)));

/**
 * The personal balance page link of a booking (the secret key is made the first time, then it stays the same).
 * The link is the customer's access: it goes back only to this call and is never written to a log.
 */
const runAdminGetBalanceLink = traced('adminGetBalanceLink', async (bookingId) => {
  const booking = await getRow(BOOKINGS, bookingId);
  if (!booking) {
    throw new Error('Réservation introuvable.');
  }
  if (booking.status === 'cancelled') {
    throw new Error("Cette réservation est annulée : il n'y a plus de solde à régler.");
  }
  return { url: `${SITE_URL}${balancePath(booking.reference, await ensureBalanceKey(booking))}` };
});
export const adminGetBalanceLink = webMethod(Permissions.Anyone, async (bookingId) => answer(() => runAdminGetBalanceLink(bookingId)));

// ---------------------------------------------------------------------------------------------
// Trips and waiting list
// ---------------------------------------------------------------------------------------------

/** Every trip with its places, how many bookings wait / paid a deposit / paid, and its waiting list. */
const runAdminListTrips = traced('adminListTrips', async () => {
  const [trips, bookings, waiting] = await Promise.all([
    fetchAll(() => wixData.query(TRIPS).ascending('startDate')),
    fetchAll(() => wixData.query(BOOKINGS).hasSome('status', ACTIVE_STATUSES)),
    fetchAll(() => wixData.query(WAITLIST)).catch(() => [])
  ]);
  const counted = await withLivePlaces(trips);
  const count = (tripId, status) => bookings.filter((b) => idOf(b.trip) === tripId && b.status === status).length;
  return counted.map((trip) => {
    const waitingRows = waiting.filter((row) => idOf(row.trip) === trip._id);
    return {
      _id: trip._id,
      title: trip.title,
      slug: trip.slug,
      dates: formatDateRange(trip.startDate, trip.endDate || trip.startDate),
      startDate: dayOf(trip.startDate),
      endDate: dayOf(trip.endDate || trip.startDate),
      isPast: !isFromToday(trip.startDate),
      published: Boolean(trip.published),
      totalPlaces: Number(trip.totalPlaces) || 0,
      manualPlaces: Number(trip.manualPlacesTaken) || 0,
      bookedPlaces: Number(trip.placesBooked) || 0,
      placesLeft: getPlacesLeft(trip),
      pending: count(trip._id, 'pending_payment'),
      depositPaid: count(trip._id, 'deposit_paid'),
      paid: count(trip._id, 'paid'),
      waitlist: waitingRows.length,
      waitlistNotified: waitingRows.filter((row) => row.notifiedAt).length
    };
  });
});
export const adminListTrips = webMethod(Permissions.Anyone, async () => answer(() => runAdminListTrips()));

/** The people waiting for a place, oldest first (all trips, or one). */
const runAdminListWaitlist = traced('adminListWaitlist', async (tripId) => {
  const [rows, trips] = await Promise.all([
    fetchAll(() => {
      const query = wixData.query(WAITLIST).ascending('_createdDate');
      return tripId ? query.eq('trip', String(tripId)) : query;
    }).catch(() => []),
    tripsById()
  ]);
  return rows.map((row) => {
    const trip = trips.get(idOf(row.trip));
    return {
      _id: row._id,
      name: row.name || '',
      email: row.email || '',
      phone: row.phone || '',
      tripTitle: trip ? trip.title : '',
      sinceText: longDate(row._createdDate),
      since: momentOf(row._createdDate),
      notifiedText: row.notifiedAt ? longDate(row.notifiedAt) : '',
      notifiedAt: momentOf(row.notifiedAt)
    };
  });
});
export const adminListWaitlist = webMethod(Permissions.Anyone, async (tripId) => answer(() => runAdminListWaitlist(tripId)));

// ---------------------------------------------------------------------------------------------
// Trips and insurances: add, change, hide, delete (rules in backend/trips/catalogStore.js)
// ---------------------------------------------------------------------------------------------

/** One trip for the edit form (a blank one without an id), with its price lines and the usual choices. */
const runAdminGetTrip = traced('adminGetTrip', async (tripId) => loadTripForEdit(tripId));
export const adminGetTrip = webMethod(Permissions.Anyone, async (tripId) => answer(() => runAdminGetTrip(tripId)));

/** Creates a trip (no _id) or changes it. Answers with the trip as saved. */
const runAdminSaveTrip = traced('adminSaveTrip', async (trip) => saveTrip(trip));
export const adminSaveTrip = webMethod(Permissions.Anyone, async (trip) => answer(() => runAdminSaveTrip(trip)));

/** Deletes a trip that nobody booked and nobody waits for. */
const runAdminDeleteTrip = traced('adminDeleteTrip', async (tripId) => deleteTrip(tripId));
export const adminDeleteTrip = webMethod(Permissions.Anyone, async (tripId) => answer(() => runAdminDeleteTrip(tripId)));

/** Every insurance, offered or not. */
const runAdminListInsurances = traced('adminListInsurances', async () => listInsurances());
export const adminListInsurances = webMethod(Permissions.Anyone, async () => answer(() => runAdminListInsurances()));

/** Creates an insurance (no _id) or changes it. */
const runAdminSaveInsurance = traced('adminSaveInsurance', async (insurance) => saveInsurance(insurance));
export const adminSaveInsurance = webMethod(Permissions.Anyone, async (insurance) => answer(() => runAdminSaveInsurance(insurance)));

/** Removes an insurance (past bookings keep their own copy of its name and amount). */
const runAdminDeleteInsurance = traced('adminDeleteInsurance', async (insuranceId) => deleteInsurance(insuranceId));
export const adminDeleteInsurance = webMethod(Permissions.Anyone, async (insuranceId) => answer(() => runAdminDeleteInsurance(insuranceId)));

// ---------------------------------------------------------------------------------------------
// CSV exports
// ---------------------------------------------------------------------------------------------

const BOOKING_COLUMNS = [
  'Référence', 'Date', 'Statut', 'Séjour', 'Dates du séjour', 'Formule', 'Participants', 'Nom', 'E-mail', 'Téléphone',
  'Assurance', 'Total', 'Réglé', 'Reste à régler', 'Solde avant le', 'Mode de règlement', 'Place gardée jusqu\'au', 'Notes'
];
const PARTICIPANT_COLUMNS = [
  'Référence', 'Statut', 'Séjour', 'Dates du séjour', 'Contact principal', 'Prénom', 'Nom', 'E-mail', 'Téléphone',
  'Date de naissance', 'Lieu de naissance', 'Adresse', 'Code postal', 'Ville', 'Personne à prévenir', 'Téléphone urgence', 'Notes'
];
const INSURED_COLUMNS = [...PARTICIPANT_COLUMNS.slice(0, 4), 'Assurance', 'Montant assurance', ...PARTICIPANT_COLUMNS.slice(5, 14)];

/**
 * A CSV file the dashboard downloads. kind: "bookings" (every booking), "participants" (the people of the
 * bookings that hold places) or "insured" (the people of the confirmed bookings that took an insurance,
 * the list sent to the insurer). tripId limits it to one trip.
 */
const runAdminExportCsv = traced('adminExportCsv', async (request = {}) => {
  const kind = String(request.kind || '');
  if (!['bookings', 'participants', 'insured'].includes(kind)) {
    throw new Error('Export inconnu.');
  }
  const tripId = request.tripId ? String(request.tripId) : '';
  const trips = await tripsById();
  const tripName = tripId && trips.get(tripId) ? trips.get(tripId).slug || 'sejour' : 'tous-les-sejours';
  const day = new Date().toISOString().slice(0, 10);

  const bookings = await fetchAll(() => {
    let query = wixData.query(BOOKINGS).ascending('_createdDate');
    if (tripId) {
      query = query.eq('trip', tripId);
    }
    if (kind === 'participants') {
      query = query.hasSome('status', ACTIVE_STATUSES);
    } else if (kind === 'insured') {
      query = query.hasSome('status', INSURED_STATUSES);
    }
    return query;
  });
  const tripOf = (booking) => trips.get(idOf(booking.trip)) || {};
  const datesOf = (trip) => (trip.startDate ? formatDateRange(trip.startDate, trip.endDate || trip.startDate) : '');

  if (kind === 'bookings') {
    const rows = bookings.map((booking) => {
      const trip = tripOf(booking);
      return [
        booking.reference, shortDate(booking._createdDate), STATUS_LABELS[booking.status] || booking.status, trip.title || '',
        datesOf(trip), booking.optionLabel || '', Number(booking.participantsCount) || 0, booking.leadName || '',
        booking.leadEmail || '', booking.leadPhone || '', booking.insuranceName || '', round2(Number(booking.total) || 0),
        round2(Number(booking.amountPaid) || 0), round2(Number(booking.balanceDue) || 0), shortDate(booking.balanceDueDate),
        METHOD_LABELS[booking.paymentMethod] || booking.paymentMethod || '', shortDate(booking.holdUntil), booking.notes || ''
      ];
    });
    return { filename: `inscriptions-${tripName}-${day}.csv`, csv: toCsv(BOOKING_COLUMNS, rows), count: rows.length };
  }

  const wanted = kind === 'insured' ? bookings.filter((booking) => booking.insuranceName) : bookings;
  const byId = new Map(wanted.map((booking) => [booking._id, booking]));
  const people = (await fetchAll(() => wixData.query(PARTICIPANTS).ascending('_createdDate'))).filter((person) =>
    byId.has(idOf(person.booking))
  );
  const rows = people.map((person) => {
    const booking = byId.get(idOf(person.booking));
    const trip = tripOf(booking);
    const common = [booking.reference, STATUS_LABELS[booking.status] || booking.status, trip.title || '', datesOf(trip)];
    const identity = [
      person.firstName || '', person.lastName || '', person.email || '', person.phone || '', shortDate(person.birthDate),
      person.birthPlace || '', person.address || '', person.postalCode || '', person.city || ''
    ];
    if (kind === 'insured') {
      const perPerson = Number(booking.participantsCount) > 0 ? round2((Number(booking.insuranceAmount) || 0) / Number(booking.participantsCount)) : 0;
      return [...common, booking.insuranceName, perPerson, ...identity];
    }
    return [...common, person.isLead ? 'Oui' : '', ...identity, person.emergencyName || '', person.emergencyPhone || '', person.notes || ''];
  });
  return {
    filename: `${kind === 'insured' ? 'assures' : 'participants'}-${tripName}-${day}.csv`,
    csv: toCsv(kind === 'insured' ? INSURED_COLUMNS : PARTICIPANT_COLUMNS, rows),
    count: rows.length
  };
});
export const adminExportCsv = webMethod(Permissions.Anyone, async (request) => answer(() => runAdminExportCsv(request)));

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

const EDITABLE_SETTINGS = ['depositPercent', 'balanceDaysBefore', 'holdDays', 'maxParticipantsPerBooking', 'enabledMethods', ...Object.values(INSTRUCTION_KEYS)];

function settingsForScreen(settings) {
  const values = {};
  EDITABLE_SETTINGS.forEach((key) => {
    values[key] = settings[key];
  });
  return {
    values,
    methods: OFFLINE_METHODS.map((value) => ({ value, label: METHOD_LABELS[value], instructionsKey: INSTRUCTION_KEYS[value] })),
    ribUrl: settings.ribUrl || ''
  };
}

const runAdminGetSettings = traced('adminGetSettings', async () => settingsForScreen(await getSettings()));
export const adminGetSettings = webMethod(Permissions.Anyone, async () => answer(() => runAdminGetSettings()));

function wholeNumber(value, label, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${label} : un nombre entier entre ${min} et ${max}.`);
  }
  return number;
}

/** Saves what Caroline changed in "Paramètres". Every value is checked here, whatever the screen sent. */
const runAdminSaveSettings = traced('adminSaveSettings', async (values = {}) => {
  const changes = {};
  const deposit = Number(values.depositPercent);
  if (!(deposit >= 1 && deposit <= 100)) {
    throw new Error("Acompte : un pourcentage entre 1 et 100.");
  }
  changes.depositPercent = Math.round(deposit * 100) / 100;
  changes.balanceDaysBefore = wholeNumber(values.balanceDaysBefore, 'Solde (jours avant le départ)', 0, 365);
  changes.holdDays = wholeNumber(values.holdDays, 'Place gardée (jours)', 1, 60);
  changes.maxParticipantsPerBooking = wholeNumber(values.maxParticipantsPerBooking, 'Participants par réservation', 1, 50);

  const methods = Array.isArray(values.enabledMethods) ? values.enabledMethods : [];
  if (methods.some((method) => !OFFLINE_METHODS.includes(method))) {
    throw new Error('Moyen de règlement inconnu.');
  }
  if (!methods.length) {
    throw new Error('Gardez au moins un moyen de règlement.');
  }
  changes.enabledMethods = OFFLINE_METHODS.filter((method) => methods.includes(method));

  Object.values(INSTRUCTION_KEYS).forEach((key) => {
    const text = String(values[key] === undefined || values[key] === null ? '' : values[key]).trim();
    if (text.length > 1000) {
      throw new Error('Les informations de règlement sont limitées à 1000 caractères.');
    }
    changes[key] = text;
  });
  return settingsForScreen(await saveSettings(changes));
});
export const adminSaveSettings = webMethod(Permissions.Anyone, async (values) => answer(() => runAdminSaveSettings(values)));
