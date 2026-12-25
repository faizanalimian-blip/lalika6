// Temporary debug lines for the owner dashboard. Open the site's Logs in Wix and look for "[debug admin api]"
// (every dashboard call) and "[debug catalog]" (every step of a trip or insurance save).
// What is logged: the method, ids, counts, yes/no values, a few known words (status, type, method), how long it took.
// What is NEVER logged: names, e-mails, phones, notes, reasons, titles, descriptions, addresses, settings texts.
// Every other text is only shown as text(<length>). Set DEBUG to false to silence everything here.
// The version stamp tells which code is running on the test site: change it when the code changes.
export const DEBUG = true;
export const BUILD = '2026-12-19 trips+insurance+debug';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Words that are safe to show in full (never something a person typed).
const SHOWN_TEXT = new Set(['status', 'kind', 'type', 'method', 'paymentMode', 'paymentMethod', 'slug', 'lang']);

/** A value described without its content: texts become text(<length>), lists array(<count>). */
export function shape(value, key = '', depth = 0) {
  if (value === null) {
    return null;
  }
  if (typeof value === 'boolean' || typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    return UUID.test(value) || (SHOWN_TEXT.has(key) && value.length <= 40) ? value : `text(${value.length})`;
  }
  if (value instanceof Date) {
    return 'date';
  }
  if (Array.isArray(value)) {
    const byStatus = {};
    value.forEach((item) => {
      if (item && typeof item === 'object' && typeof item.status === 'string' && item.status.length <= 40) {
        byStatus[item.status] = (byStatus[item.status] || 0) + 1;
      }
    });
    return Object.keys(byStatus).length ? { count: value.length, byStatus } : `array(${value.length})`;
  }
  if (typeof value === 'object') {
    if (depth >= 2) {
      return `object(${Object.keys(value).length})`;
    }
    const out = {};
    Object.keys(value)
      .slice(0, 30)
      .forEach((name) => {
        out[name] = shape(value[name], name, depth + 1);
      });
    return out;
  }
  return typeof value;
}

const cut = (text, max = 700) => (text.length > max ? `${text.slice(0, max)}...` : text);
const describe = (value) => {
  try {
    return cut(JSON.stringify(value === undefined ? null : value));
  } catch (error) {
    return '(not describable)';
  }
};

/** One debug line: debugLog('catalog', 'trip inserted (hidden)', { tripId }). */
export function debugLog(tag, message, details) {
  if (DEBUG) {
    console.log(`[debug ${tag}]`, message, details === undefined ? '' : describe(details));
  }
}

let calls = 0;

/** Wraps a dashboard method: logs the call (what was asked), the result (what came back) and the time taken. */
export function traced(name, run) {
  return async (...args) => {
    if (!DEBUG) {
      return run(...args);
    }
    calls += 1;
    const id = `#${calls}`;
    const startedAt = Date.now();
    console.log('[debug admin api]', id, name, 'called', describe(args.map((arg) => shape(arg))));
    try {
      const result = await run(...args);
      console.log('[debug admin api]', id, name, 'ok after', Date.now() - startedAt, 'ms', describe(shape(result)));
      return result;
    } catch (error) {
      console.warn('[debug admin api]', id, name, 'FAILED after', Date.now() - startedAt, 'ms:', cut(String((error && error.message) || error), 300));
      throw error;
    }
  };
}
