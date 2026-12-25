// Wix hides the message of every error thrown by a web method: the page only gets "Unable to handle the request".
// So a web method never throws: it gives back { failed: true, message } and the page code (public/*Page.js) turns that
// into an error again. Our own sentences reach the visitor; a technical error becomes a general sentence, and its
// details stay in the Wix Logs.
const GENERAL = 'Une erreur est survenue. Merci de réessayer dans quelques instants.';

/** True for a sentence written by us for the visitor: a plain Error, a capital letter, several words, a full stop. */
export function isOurSentence(error) {
  if (!error || error.name !== 'Error' || error.code !== undefined || error.details !== undefined) {
    return false;
  }
  const message = String(error.message || '');
  return message.length <= 400 && /^[A-ZÀ-Ý]\S*\s[\s\S]*\.$/.test(message) && !/WDE\d|^Error|[Uu]nable to|https?:\/\/(?!www\.lilika\.fr|static\.wixstatic\.com|\.\.\.)/.test(message);
}

/** Runs the work of a web method. Use it as: webMethod(Permissions.X, async (request) => answer(async () => { ... })). */
export async function answer(run) {
  try {
    return await run();
  } catch (error) {
    if (isOurSentence(error)) {
      console.log('[debug api] refused:', error.message);
      return { failed: true, message: error.message };
    }
    console.error('[api] unexpected error:', (error && error.name) || '', String((error && error.message) || error).slice(0, 300), String((error && error.stack) || '').slice(0, 900));
    return { failed: true, message: GENERAL };
  }
}
