// French e-mails through Wix Triggered Emails (HTML in email-templates/, next to the repo).
// A missing template, a missing address or a failed send is logged and never breaks the action:
// the booking is already saved in the CMS before any e-mail is tried.
import { contacts, triggeredEmails } from 'wix-crm-backend';
import { formatDateRange, formatLongDate, formatMoney, toWebUrl } from 'backend/shared/format';
import { balancePath, payPath, ensureBalanceKey } from 'backend/payments/balance';
import { METHOD_IN_SENTENCE, METHOD_LABELS, instructionsWithDocument } from 'backend/payments/paymentMethods';

// The ID given to each triggered email in Wix must match this table (email-templates/README.md).
export const EMAIL_TEMPLATES = {
  bookingPending: 'lilika_booking_pending',
  paymentReceived: 'lilika_payment_received',
  balanceReminder: 'lilika_balance_reminder',
  holdExpiring: 'lilika_hold_expiring',
  holdExpired: 'lilika_hold_expired',
  waitlistSpot: 'lilika_waitlist_spot',
  invoice: 'lilika_invoice',
  practicalInfo: 'lilika_practical_info',
  adminNewBooking: 'lilika_admin_new_booking'
};

export const SITE_URL = 'https://www.lilika.fr';
export const BOOKING_PATH = '/reservation';

// Who is told about every new booking. Empty means nobody (no e-mail is sent) until it is filled in.
export const ADMIN_NOTIFY_EMAIL = '';

// Wix variables are plain text only and every value must be a string.
function asStrings(variables) {
  const out = {};
  Object.keys(variables || {}).forEach((key) => {
    const value = variables[key];
    out[key] = value === undefined || value === null ? '' : String(value);
  });
  return out;
}

const participantsText = (count) => `${count} ${count > 1 ? 'participants' : 'participant'}`;

// Line breaks do not survive in an e-mail paragraph, so the instructions become one line.
const oneLine = (text) =>
  String(text || '')
    .split(/\s*\n+\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' · ');

// "Du 5 au 7 février 2027" in a table, "du 5 au 7 février 2027" inside a sentence.
export const datesForTable = (trip) => formatDateRange(trip.startDate, trip.endDate || trip.startDate);
export const datesInSentence = (trip) => {
  const dates = datesForTable(trip);
  return dates.charAt(0).toLowerCase() + dates.slice(1);
};

// The page of the trip (technical sheet, terms, insurance). The home page when a trip has none.
export const tripInfoUrl = (trip) => toWebUrl(trip.detailPageUrl) || SITE_URL;

export const bookingUrl = (slug) => `${SITE_URL}${BOOKING_PATH}?trip=${encodeURIComponent(slug)}`;

async function findOrCreateContact({ email, firstName, lastName, phone }) {
  const identifiers = { name: { first: firstName || '', last: lastName || '' }, emails: [{ email, tag: 'MAIN' }] };
  try {
    const withPhone = phone ? { ...identifiers, phones: [{ phone, tag: 'MOBILE' }] } : identifiers;
    return (await contacts.appendOrCreateContact(withPhone)).contactId;
  } catch (error) {
    if (!phone) {
      throw error;
    }
    // A phone number Wix does not accept must not stop the e-mail.
    return (await contacts.appendOrCreateContact(identifiers)).contactId;
  }
}

/** Sends one triggered email. Returns true when Wix took it, false when it was skipped or failed. */
export async function sendEmail(templateKey, recipient, variables) {
  const id = EMAIL_TEMPLATES[templateKey];
  if (!id) {
    console.warn(`[emails] unknown template key "${templateKey}", e-mail skipped`);
    return false;
  }
  if (!recipient || !recipient.email) {
    console.warn(`[emails] no address for "${templateKey}", e-mail skipped`);
    return false;
  }
  try {
    const contactId = await findOrCreateContact(recipient);
    await triggeredEmails.emailContact(id, contactId, { variables: asStrings({ siteUrl: SITE_URL, ...variables }) });
    console.log(`[emails] handed to Wix: ${templateKey} (${id})`);
    return true;
  } catch (error) {
    console.error(
      `[emails] FAILED: ${templateKey} (template id "${id}"): ${(error && error.message) || error} ` +
        '(usually: the triggered email with this ID does not exist or is not published in Wix)'
    );
    return false;
  }
}

/** Variables of "lilika_booking_pending" (to the customer, offline payment, place held). */
export function bookingPendingVariables({ reference, trip, option, insurance, quote, people, methodLabel, instructions, holdUntil, holdDays }) {
  const { display } = quote;
  return {
    firstName: people[0].firstName,
    reference,
    tripTitle: trip.title,
    tripDates: datesForTable(trip),
    tripDatesInline: datesInSentence(trip),
    participants: participantsText(people.length),
    optionLabel: option.label,
    insuranceLine: insurance ? `${insurance.name} : ${display.insuranceAmount}` : '',
    total: display.total,
    dueNow: display.dueNow,
    balanceLine: quote.balanceDue > 0 ? `Solde de ${display.balanceDue} à régler avant le ${display.balanceDate}.` : '',
    methodLabel,
    instructions: oneLine(instructions),
    tripInfoUrl: tripInfoUrl(trip),
    holdUntil: formatLongDate(holdUntil),
    holdDays
  };
}

/** Variables of "lilika_admin_new_booking" (to Caroline). */
export function adminNewBookingVariables({ reference, trip, insurance, quote, people, methodLabel, holdUntil }) {
  const lead = people[0];
  const { display } = quote;
  return {
    reference,
    tripTitle: trip.title,
    tripDates: datesForTable(trip),
    participants: participantsText(people.length),
    leadName: `${lead.firstName} ${lead.lastName}`,
    leadEmail: lead.email,
    leadPhone: lead.phone,
    total: display.total,
    dueNow: display.dueNow,
    methodLabel,
    holdUntil: formatLongDate(holdUntil),
    insuranceLine: insurance ? `${insurance.name} : ${display.insuranceAmount}` : '',
    notesLine: lead.notes ? `Remarque : ${lead.notes}` : '',
    dashboardUrl: SITE_URL
  };
}

/** The e-mails sent when an offline booking is created. Never throws. */
export async function sendBookingCreatedEmails(booking, { adminEmail = ADMIN_NOTIFY_EMAIL } = {}) {
  try {
    const lead = booking.people[0];
    await Promise.all([
      sendEmail(
        'bookingPending',
        { email: lead.email, firstName: lead.firstName, lastName: lead.lastName, phone: lead.phone },
        bookingPendingVariables(booking)
      ),
      adminEmail
        ? sendEmail('adminNewBooking', { email: adminEmail, firstName: 'Équipe', lastName: 'Lilika' }, adminNewBookingVariables(booking))
        : Promise.resolve(false)
    ]);
  } catch (error) {
    console.error('[emails] booking e-mails failed', (error && error.message) || error);
  }
}

// ---------- e-mails of the payment follow up (confirmation, reminders, waitlist) ----------
// Each sender gets rows read from the CMS and never throws: a failed e-mail is logged and the
// booking work around it goes on. They return true when Wix took the e-mail.

const toRecipient = (lead) => ({ email: lead.email, firstName: lead.firstName, lastName: lead.lastName, phone: lead.phone });

const moneyLeft = (amount) => formatMoney(Math.max(0, Math.round(Number(amount) * 100) / 100));

/** Variables of "lilika_payment_received": Caroline recorded a payment. */
export function paymentReceivedVariables({ booking, trip, lead, amount, method }) {
  let balanceLine = '';
  if (booking.status === 'deposit_paid' && Number(booking.balanceDue) > 0) {
    balanceLine = booking.balanceDueDate
      ? `Solde de ${formatMoney(booking.balanceDue)} à régler avant le ${formatLongDate(booking.balanceDueDate)}.`
      : `Solde de ${formatMoney(booking.balanceDue)} à régler avant le départ.`;
  } else if (booking.status === 'pending_payment') {
    balanceLine = `Il reste ${moneyLeft(booking.dueNow - booking.amountPaid)} à régler pour confirmer votre place.`;
  }
  return {
    headline: booking.status === 'deposit_paid' ? 'Votre acompte est bien reçu' : 'Votre règlement est bien reçu',
    firstName: lead.firstName,
    receivedLine: `nous avons bien reçu votre règlement de ${formatMoney(amount)} ${METHOD_IN_SENTENCE[method] || ''}`.trim() + '.',
    tripTitle: trip.title,
    tripDates: datesForTable(trip),
    reference: booking.reference,
    tripInfoUrl: tripInfoUrl(trip),
    balanceLine
  };
}

export async function sendPaymentReceivedEmail(details) {
  try {
    return await sendEmail('paymentReceived', toRecipient(details.lead), paymentReceivedVariables(details));
  } catch (error) {
    console.error('[emails] payment e-mail failed', (error && error.message) || error);
    return false;
  }
}

/** Variables of "lilika_hold_expiring": the held place ends soon and nothing was received. */
export function holdExpiringVariables({ booking, trip, lead, settings }) {
  return {
    firstName: lead.firstName,
    reference: booking.reference,
    tripTitle: trip.title,
    tripDatesInline: datesInSentence(trip),
    dueNow: moneyLeft(booking.dueNow - booking.amountPaid),
    holdUntil: formatLongDate(booking.holdUntil),
    methodLabel: METHOD_LABELS[booking.paymentMethod] || '',
    instructions:
      booking.paymentMethod === 'card' && booking.balanceKey
        ? `Payez en ligne par carte : ${SITE_URL}${payPath(booking.reference, booking.balanceKey)}`
        : oneLine(instructionsWithDocument(settings, booking.paymentMethod))
  };
}

export async function sendHoldExpiringEmail(details) {
  try {
    return await sendEmail('holdExpiring', toRecipient(details.lead), holdExpiringVariables(details));
  } catch (error) {
    console.error('[emails] hold warning e-mail failed', (error && error.message) || error);
    return false;
  }
}

/** Variables of "lilika_hold_expired": the booking was cancelled for lack of payment. */
export function holdExpiredVariables({ booking, trip, lead }) {
  return {
    firstName: lead.firstName,
    reference: booking.reference,
    tripTitle: trip.title,
    tripDatesInline: datesInSentence(trip),
    reservationUrl: bookingUrl(trip.slug)
  };
}

export async function sendHoldExpiredEmail(details) {
  try {
    return await sendEmail('holdExpired', toRecipient(details.lead), holdExpiredVariables(details));
  } catch (error) {
    console.error('[emails] hold expired e-mail failed', (error && error.message) || error);
    return false;
  }
}

/** Variables of "lilika_balance_reminder": the balance is due soon. */
export function balanceReminderVariables({ booking, trip, lead, balanceUrl }) {
  // The link of the e-mail already offers the card.
  const how = booking.paymentMethod === 'card' ? '' : METHOD_IN_SENTENCE[booking.paymentMethod];
  return {
    firstName: lead.firstName,
    reference: booking.reference,
    tripTitle: trip.title,
    tripDatesInline: datesInSentence(trip),
    balanceAmount: formatMoney(booking.balanceDue),
    balanceDate: booking.balanceDueDate ? formatLongDate(booking.balanceDueDate) : 'la date convenue',
    // The customer's own balance page (/solde, opened with the secret key of the booking).
    paymentUrl: balanceUrl || SITE_URL,
    paymentLine: how ? `Vous pouvez aussi régler ${how} en indiquant la référence ${booking.reference}.` : ''
  };
}

// The link of the balance page. If the secret cannot be created, the e-mail still goes out and points to the site.
async function balanceUrlFor(booking) {
  try {
    return `${SITE_URL}${balancePath(booking.reference, await ensureBalanceKey(booking))}`;
  } catch (error) {
    console.error('[emails] the balance link could not be created, the e-mail points to the site', (error && error.message) || error);
    return '';
  }
}

export async function sendBalanceReminderEmail(details) {
  try {
    return await sendEmail('balanceReminder', toRecipient(details.lead), balanceReminderVariables({ ...details, balanceUrl: await balanceUrlFor(details.booking) }));
  } catch (error) {
    console.error('[emails] balance reminder e-mail failed', (error && error.message) || error);
    return false;
  }
}

/** Variables of "lilika_waitlist_spot": a place is free on a trip someone was waiting for. */
export function waitlistSpotVariables({ trip, person }) {
  return {
    firstName: person.firstName,
    tripTitle: trip.title,
    tripDatesInline: datesInSentence(trip),
    reservationUrl: bookingUrl(trip.slug)
  };
}

export async function sendWaitlistSpotEmail(details) {
  try {
    return await sendEmail('waitlistSpot', toRecipient(details.person), waitlistSpotVariables(details));
  } catch (error) {
    console.error('[emails] waitlist e-mail failed', (error && error.message) || error);
    return false;
  }
}
