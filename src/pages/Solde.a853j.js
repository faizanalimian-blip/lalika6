// Page "Solde" (/solde?ref=<reference>&key=<secret>): where a customer sees and pays the rest of a trip.
// Editor: one custom element, tag `lilika-balance`, element ID `lilikaBalance`
// (source file public/custom-elements/lilika-balance.js). See public/balancePage.js.
import { initBalancePage } from 'public/balancePage.js';

$w.onReady(function () {
    initBalancePage($w);
});
