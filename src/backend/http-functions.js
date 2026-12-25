// Web addresses of this site that other services call (https://www.lilika.fr/_functions/<name>).
// Today: the server notification (IPN) of Systempay, address /_functions/systempayIpn.
// In the Systempay Back Office (Paramétrage > Règles de notifications > "URL de notification à la fin du paiement")
// put https://www.lilika.fr/_functions/systempayIpn, once for TEST and once for PRODUCTION.
// Each payment can also carry its own address: see SYSTEMPAY_IPN_URL in backend/payments/systempayConfig.js.
import { response } from 'wix-http-functions';
import { parseForm, processIpn } from 'backend/payments/systempay';

/** POST /_functions/systempayIpn: Systempay tells the site that a payment is finished. */
export async function post_systempayIpn(request) {
  let fields = {};
  try {
    const text = await request.body.text();
    fields = String(text).trim().startsWith('{') ? JSON.parse(text) : parseForm(text);
  } catch (error) {
    fields = {};
  }
  const { status, text } = await processIpn(fields);
  return response({ status, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text });
}
