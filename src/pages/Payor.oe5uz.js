import { initPayPage } from 'public/payPage.js';

// Card payment page (/payer?ref=...&key=...). Custom element: tag `lilika-pay`, ID `lilikaPay`.
$w.onReady(function () {
  initPayPage($w);
});
