// Offline payments (recordPayment), recorded by Caroline from her dashboard once the money has arrived, and card
// payments (recordOnlinePayment), recorded only from an answer that Systempay itself confirmed: its server
// notification, or a direct question to its servers when the customer comes back to the site.
import wixData from 'wix-data';
import { round2 } from 'backend/bookings/pricing';
import { OFFLINE_METHODS } from 'backend/payments/paymentMethods';
import { getPlacesLeft, syncPlacesBooked, withLivePlaces } from 'backend/bookings/places';
import { sendPaymentReceivedEmail } from 'backend/emails/emails';
import { BOOKINGS, PAYMENTS, TRIPS, getLead, getRow, updateBooking } from 'backend/bookings/bookingData';

const CENT = 0.005;

// Statuses that still wait for money. An "expired" booking can be reopened if its places are still free.
const OPEN_STATUSES = ['pending_payment', 'deposit_paid'];

/**
 * What a booking looks like once `received` euros are added: the new amount paid, its status, the kind of payment
 * (deposit, balance or full) and what is still due. Shared by the offline and the card payment.
 */
function settlementFor(booking, received) {
  const total = Number(booking.total) || 0;
  const dueNow = Number(booking.dueNow) || 0;
  const paidBefore = Number(booking.amountPaid) || 0;
  const paidAfter = round2(paidBefore + received);
  let status = 'pending_payment';
  if (paidAfter >= total - CENT) {
    status = 'paid';
  } else if (paidAfter >= dueNow - CENT) {
    status = 'deposit_paid';
  }
  let type = 'deposit';
  if (paidBefore >= dueNow - CENT && paidBefore > 0) {
    type = 'balance';
  } else if (status === 'paid' && paidBefore === 0) {
    type = 'full';
  }
  return { paidAfter, status, type, balanceDue: round2(Math.max(0, total - Math.max(paidAfter, dueNow))) };
}

/**
 * Records money received for a booking and moves the booking along:
 *  pending_payment -> deposit_paid (what is due now is covered) -> paid (everything is covered).
 * Returns the new state. Throws a French message for anything Caroline can fix (amount, status).
 */
export async function recordPayment({ bookingId, amount, method, note = '' }) {
  const booking = await getRow(BOOKINGS, bookingId);
  if (!booking) {
    throw new Error('Réservation introuvable.');
  }
  if (!OFFLINE_METHODS.includes(method)) {
    throw new Error('Merci de choisir le mode de règlement.');
  }
  const received = round2(Number(amount));
  if (!(received > 0)) {
    throw new Error('Merci de saisir un montant supérieur à 0.');
  }

  const trip = await getRow(TRIPS, booking.trip);
  if (!trip) {
    throw new Error('Séjour introuvable.');
  }

  const reopening = booking.status === 'expired';
  if (!OPEN_STATUSES.includes(booking.status) && !reopening) {
    throw new Error(
      booking.status === 'paid' ? 'Cette réservation est déjà réglée en totalité.' : "Cette réservation est annulée : elle n'attend plus de règlement."
    );
  }
  if (reopening) {
    const [live] = await withLivePlaces([trip]);
    if (getPlacesLeft(live) < Number(booking.participantsCount)) {
      throw new Error(
        "Le délai de cette réservation est dépassé et il ne reste pas assez de places : le règlement reçu doit être remboursé."
      );
    }
  }

  const total = Number(booking.total) || 0;
  const paidBefore = Number(booking.amountPaid) || 0;
  const stillToPay = round2(total - paidBefore);
  if (received > stillToPay + CENT) {
    throw new Error(`Le montant dépasse ce qu'il reste à régler (${stillToPay.toFixed(2).replace('.', ',')} €).`);
  }

  const { paidAfter, status, type, balanceDue } = settlementFor(booking, received);

  const payment = await wixData.insert(
    PAYMENTS,
    { booking: booking._id, type, method, amount: received, status: 'received', paidAt: new Date(), note: String(note || '').trim().slice(0, 500) },
    { suppressAuth: true }
  );

  const changes = { amountPaid: paidAfter, balanceDue, status };
  if (reopening) {
    changes.cancelReason = '';
  }
  let updated;
  try {
    updated = await updateBooking(booking, changes);
  } catch (error) {
    // Do not leave a payment that the booking does not know about.
    await wixData.remove(PAYMENTS, payment._id, { suppressAuth: true }).catch(() => {});
    throw error;
  }

  await syncPlacesBooked(booking.trip);

  const lead = await getLead(updated);
  await sendPaymentReceivedEmail({ booking: updated, trip, lead, amount: received, method });

  return { status, type, amountPaid: paidAfter, balanceDue: changes.balanceDue, reopened: reopening };
}

const UUID_PATTERN = /^[0-9a-f]{16,64}$/i;
const euros = (value) => `${value.toFixed(2).replace('.', ',')} €`;

/**
 * Records a card payment that Systempay reports as accepted. The caller has already checked that the answer really
 * comes from Systempay (signature) and that the transaction is accepted and in euros.
 *
 * The payment row gets a fixed id made of the transaction number, and a row cannot be inserted twice with the same id.
 * So the same transaction is recorded once, even when the server notification arrives twice, or at the same moment as
 * the check made when the customer comes back to the site.
 *
 * Money that was really taken is never thrown away: when the booking cannot take it (cancelled, already paid, more
 * than what is left) the payment is still written down, with a note for Caroline that says it must be refunded.
 */
export async function recordOnlinePayment({ reference, transactionUuid, amountCents, mode = '', sendEmails = true }) {
  const uuid = String(transactionUuid || '').toLowerCase();
  const cents = Number(amountCents);
  if (!UUID_PATTERN.test(uuid) || !Number.isInteger(cents) || cents <= 0) {
    // A code, not a sentence: only the code that handles a bank answer calls this, nobody reads it.
    throw new Error('invalid_online_payment');
  }
  const paymentId = `sp-${uuid}`;
  if (await getRow(PAYMENTS, paymentId)) {
    return { outcome: 'already_recorded' };
  }

  const { items } = await wixData.query(BOOKINGS).eq('reference', String(reference || '')).limit(2).find({ suppressAuth: true });
  if (items.length !== 1) {
    return { outcome: 'unknown_booking' };
  }
  const booking = items[0];
  const tripId = booking.trip && typeof booking.trip === 'object' ? booking.trip._id : booking.trip;
  const trip = await getRow(TRIPS, tripId);

  const received = round2(cents / 100);
  const paidBefore = Number(booking.amountPaid) || 0;
  const stillToPay = round2((Number(booking.total) || 0) - paidBefore);
  const notes = [`Systempay${mode === 'TEST' ? ' TEST' : ''}, transaction ${uuid}.`];

  let reopening = false;
  const open = OPEN_STATUSES.includes(booking.status);
  if (!open && booking.status === 'expired' && trip) {
    const [live] = await withLivePlaces([trip]);
    reopening = getPlacesLeft(live) >= Number(booking.participantsCount);
    if (!reopening) {
      notes.push('Délai dépassé et plus assez de places : à rembourser.');
    }
  } else if (!open) {
    notes.push(booking.status === 'paid' ? 'Réservation déjà réglée : à rembourser.' : 'Réservation annulée : à rembourser.');
  }
  const applies = open || reopening;

  let changes;
  let type;
  let nextStatus = booking.status;
  if (applies) {
    if (received > stillToPay + CENT) {
      notes.push(`Montant supérieur au solde (${euros(Math.max(0, stillToPay))}) : excédent à rembourser.`);
    }
    const settlement = settlementFor(booking, received);
    ({ type } = settlement);
    nextStatus = settlement.status;
    changes = { amountPaid: settlement.paidAfter, balanceDue: settlement.balanceDue, status: settlement.status };
    if (reopening) {
      changes.cancelReason = '';
    }
  } else {
    // The booking keeps its status: only the money received is added, so the dashboard shows what to refund.
    type = paidBefore > 0 ? 'balance' : 'deposit';
    changes = { amountPaid: round2(paidBefore + received) };
  }

  try {
    await wixData.insert(
      PAYMENTS,
      { _id: paymentId, booking: booking._id, type, method: 'card', amount: received, status: 'received', paidAt: new Date(), note: notes.join(' ').slice(0, 500) },
      { suppressAuth: true }
    );
  } catch (error) {
    // Another call recorded this very transaction a moment ago.
    if (await getRow(PAYMENTS, paymentId)) {
      return { outcome: 'already_recorded' };
    }
    throw error;
  }

  let updated;
  try {
    updated = await updateBooking(booking, changes);
  } catch (error) {
    // Leave no payment that the booking does not know about: the next notification will try again.
    await wixData.remove(PAYMENTS, paymentId, { suppressAuth: true }).catch(() => {});
    throw error;
  }

  try {
    await syncPlacesBooked(tripId);
  } catch (error) {
    // The money is recorded: a place count that cannot be refreshed now is fixed by the next daily job.
    console.error('[payments] could not update the places after a card payment', (error && error.message) || error);
  }
  if (notes.length > 1) {
    console.error('[payments] a card payment needs a look from Caroline (see the note of the payment)', { bookingId: booking._id });
  }

  if (applies && trip && sendEmails) {
    const lead = await getLead(updated);
    await sendPaymentReceivedEmail({ booking: updated, trip, lead, amount: received, method: 'card' });
  }
  return { outcome: 'recorded', status: nextStatus, type, needsRefund: notes.length > 1 };
}

/** Cancels a booking from the dashboard. Refunds and cancellation fees stay manual. */
export async function cancelBookingByAdmin({ bookingId, reason }) {
  const booking = await getRow(BOOKINGS, bookingId);
  if (!booking) {
    throw new Error('Réservation introuvable.');
  }
  if (booking.status === 'cancelled' || booking.status === 'expired') {
    throw new Error('Cette réservation est déjà annulée.');
  }
  await updateBooking(booking, { status: 'cancelled', cancelReason: String(reason || '').trim().slice(0, 300) || 'admin' });
  // The places go back to the trip at once.
  await syncPlacesBooked(booking.trip);
  return { status: 'cancelled' };
}
