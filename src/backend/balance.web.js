// What the page "Solde" (/solde) calls. The customer is not logged in, so this is open to anyone on purpose:
// the access check is the secret key in the link, verified in backend/balance.js.
import { Permissions, webMethod } from 'wix-web-module';
import { answer } from 'backend/answer';
import { loadBalanceView } from 'backend/balance';

/** The customer's own booking: amounts, what is left to pay and how. Fails with the same message for any wrong link. */
export const getBalance = webMethod(Permissions.Anyone, async (request = {}) => answer(() => loadBalanceView(request)));
