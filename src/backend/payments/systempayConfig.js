// The Systempay settings, read from the Wix Secrets Manager. Nothing here is kept in code or in the CMS.
//
// Secrets (names are exact):
//   SYSTEMPAY_MODE              TEST or PRODUCTION. Missing or anything else: card payment is OFF (it never starts by
//                               accident, so a test card can never mark a real booking as paid).
//   SYSTEMPAY_SHOP_ID           the shop number ("Utilisateur" in the Back Office), the same for test and production
//   SYSTEMPAY_PASSWORD_TEST     / SYSTEMPAY_PASSWORD_PROD       REST password (also signs the server notification)
//   SYSTEMPAY_PUBLIC_KEY_TEST   / SYSTEMPAY_PUBLIC_KEY_PROD     public key of the card form
//   SYSTEMPAY_HMAC_KEY_TEST     / SYSTEMPAY_HMAC_KEY_PROD       key that signs the answer sent back to the browser
//   SYSTEMPAY_IPN_URL           optional: notification address sent with each payment (see below)
import { readSecret } from 'backend/payments/secretStore';
import { debugLog } from 'backend/shared/debugLog';

export const API_BASE = 'https://api.systempay.fr/api-payment/V4';
export const STATIC_BASE = 'https://static.systempay.fr';

const CACHE_MS = 60 * 1000;
let cache = null;

/** For tests, and after a secret was changed: forget what was read. */
export function clearConfigCache() {
  cache = null;
}

const SUFFIX = { TEST: 'TEST', PRODUCTION: 'PROD' };
const PASSWORD_PREFIX = { TEST: 'testpassword_', PRODUCTION: 'prodpassword_' };

async function loadConfig() {
  const modeText = (await readSecret('SYSTEMPAY_MODE')).toUpperCase();
  if (modeText !== 'TEST' && modeText !== 'PRODUCTION') {
    debugLog('systempay', 'card payment is OFF', { reason: 'SYSTEMPAY_MODE is missing or is not TEST or PRODUCTION' });
    return { ready: false, reason: 'mode' };
  }
  const mode = modeText;
  const suffix = SUFFIX[mode];
  const names = {
    shopId: 'SYSTEMPAY_SHOP_ID',
    password: `SYSTEMPAY_PASSWORD_${suffix}`,
    publicKey: `SYSTEMPAY_PUBLIC_KEY_${suffix}`,
    hmacKey: `SYSTEMPAY_HMAC_KEY_${suffix}`
  };
  const [shopId, password, publicKey, hmacKey, ipnUrl] = await Promise.all([
    readSecret(names.shopId),
    readSecret(names.password),
    readSecret(names.publicKey),
    readSecret(names.hmacKey),
    readSecret('SYSTEMPAY_IPN_URL')
  ]);

  // Each value is checked for its shape, so a wrong paste (or a test key in production mode) is found at once.
  const problems = [];
  if (!/^\d{2,8}$/.test(shopId)) {
    problems.push(names.shopId);
  }
  if (!password.startsWith(PASSWORD_PREFIX[mode]) || password.length < 20) {
    problems.push(names.password);
  }
  const publicKeyPattern = mode === 'TEST' ? /^\d{2,8}:testpublickey_\S+$/ : /^\d{2,8}:publickey_\S+$/;
  if (!publicKeyPattern.test(publicKey) || (shopId && !publicKey.startsWith(`${shopId}:`))) {
    problems.push(names.publicKey);
  }
  if (hmacKey.length < 16 || /\s/.test(hmacKey)) {
    problems.push(names.hmacKey);
  }
  if (problems.length) {
    debugLog('systempay', 'card payment is OFF', { reason: 'a secret is missing or does not look right', mode, secrets: problems });
    return { ready: false, reason: 'secrets', mode, problems };
  }
  // The notification address is optional. Only a secure address is used.
  const ipn = /^https:\/\/\S{4,240}$/.test(ipnUrl) ? ipnUrl : '';
  if (ipnUrl && !ipn) {
    debugLog('systempay', 'SYSTEMPAY_IPN_URL ignored: it must start with https:// and be under 255 characters');
  }
  debugLog('systempay', 'settings loaded', { mode, notificationAddressSent: Boolean(ipn) });
  return { ready: true, mode, shopId, password, publicKey, hmacKey, ipnUrl: ipn };
}

/** The settings (kept for a minute). `ready` tells whether card payment can be used. */
export async function getConfig() {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) {
    return cache.config;
  }
  const config = await loadConfig();
  cache = { at: now, config };
  return config;
}

/** True only when the mode and every secret of that mode are there and well formed. Never throws. */
export async function isCardReady() {
  try {
    return (await getConfig()).ready === true;
  } catch (error) {
    debugLog('systempay', 'readiness check failed', { reason: String((error && error.message) || error).slice(0, 120) });
    return false;
  }
}
