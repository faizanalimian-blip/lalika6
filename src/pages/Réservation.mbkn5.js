// Page "Réservation" (/reservation?trip=<slug>): one custom element does the whole booking.
// Editor: custom element with tag `lilika-booking` and element ID `lilikaBooking`
// (source file public/custom-elements/lilika-booking.js). See public/bookingPage.js.
import { initBookingPage } from 'public/bookingPage.js';

$w.onReady(function () {
    initBookingPage($w);
});
