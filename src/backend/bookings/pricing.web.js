import { Permissions, webMethod } from 'wix-web-module';
import { answer } from 'backend/shared/answer';
import { formatMoney } from 'backend/shared/format';
import { calculateQuote, insuranceCost, loadActiveInsurances, loadBookingContext } from 'backend/bookings/pricing';

/**
 * Live price for the booking page. The browser sends only choices (ids and counts),
 * never amounts, and gets back numbers plus ready-to-show French text.
 * It also gets the price of every insurance for these choices, to show next to each one.
 */
export const getQuote = webMethod(Permissions.Anyone, async (request = {}) => answer(async () => {
  const [context, insurances] = await Promise.all([loadBookingContext(request), loadActiveInsurances()]);
  const quote = calculateQuote({
    ...context,
    participants: Number(request.participants),
    paymentMode: request.paymentMode,
    today: new Date()
  });

  return {
    ...quote,
    balanceDueDate: quote.balanceDueDate ? quote.balanceDueDate.toISOString() : null,
    insuranceOffers: insurances.map((insurance) => {
      const amount = insuranceCost(insurance, quote.tripTotal, quote.participants);
      return { _id: insurance._id, amount, display: formatMoney(amount) };
    })
  };
}));
