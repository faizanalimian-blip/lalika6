// Reads a secret from the Wix Secrets Manager (dashboard > Developer Tools > Secrets Manager). Backend only: a secret
// value never goes into a log, a web method answer or a page. The only module that talks to the Secrets Manager, so
// it is the one place to change if Wix retires this API (its replacement is `secrets.getSecretValue` of `@wix/secrets`).
import wixSecretsBackend from 'wix-secrets-backend';
import { debugLog } from 'backend/shared/debugLog';

/** The text of a secret, or '' when it does not exist or cannot be read (the reason is logged, never the value). */
export async function readSecret(name) {
  try {
    const value = await wixSecretsBackend.getSecret(name);
    return typeof value === 'string' ? value.trim() : '';
  } catch (error) {
    debugLog('secrets', 'a secret could not be read', { name, reason: String((error && error.message) || error).slice(0, 120) });
    return '';
  }
}
