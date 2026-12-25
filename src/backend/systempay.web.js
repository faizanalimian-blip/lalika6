import { Permissions, webMethod } from 'wix-web-module';
import { startCardPayment, confirmCardReturn } from 'backend/systempay';

// Called by the page "Payer par carte" (public/payPage.js). Open to visitors on purpose: the secret link
// (reference + key) is what proves the customer, and the amount is always worked out on the server.

/** The card form of a booking: form token, public key, amount and a few words about the trip. */
export const getCardForm = webMethod(Permissions.Anyone, async (request = {}) => startCardPayment(request));

/** The card form says the payment is finished: check it and record it. */
export const confirmCardPayment = webMethod(Permissions.Anyone, async (request = {}) => confirmCardReturn(request));
