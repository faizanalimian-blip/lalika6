// The offline payment methods, shared by the booking, the payment confirmation and the e-mails.
// Card payment (Systempay) is an online method: offered in the booking form and on the balance page only when the
// Systempay secrets are set (see systempayConfig.js). Caroline never records it by hand.
export const OFFLINE_METHODS = ['transfer', 'cheque', 'ancv', 'eusko', 'cash'];

export const ONLINE_METHODS = ['card'];

export const METHOD_LABELS = {
  card: 'Carte bancaire',
  transfer: 'Virement',
  cheque: 'Chèque',
  ancv: 'Chèques-vacances ANCV',
  eusko: 'Eusko',
  cash: 'Espèces'
};

// How a method reads inside a sentence: "nous avons bien reçu votre règlement de 90 € par virement".
export const METHOD_IN_SENTENCE = {
  card: 'par carte bancaire',
  transfer: 'par virement',
  cheque: 'par chèque',
  ancv: 'par chèques-vacances ANCV',
  eusko: 'en Eusko',
  cash: 'en espèces'
};

// Which Settings field holds the instructions of each method.
export const INSTRUCTION_KEYS = {
  transfer: 'transferInstructions',
  cheque: 'chequeInstructions',
  ancv: 'ancvInstructions',
  eusko: 'euskoInstructions',
  cash: 'cashInstructions'
};

// Caroline fills in her payment details (IBAN, cheque address...) in the Settings collection. While a
// text is still empty, the visitor reads this sentence instead of an empty box.
export const FALLBACK_INSTRUCTIONS = 'Lilika vous communique très prochainement les informations de règlement.';

// With a RIB uploaded, a transfer needs no "we will contact you": the customer downloads the RIB.
export const RIB_INSTRUCTIONS = 'Indiquez votre référence de réservation en libellé du virement.';

export const CARD_INSTRUCTIONS = 'Vous payez juste après, en toute sécurité, sans quitter cette page.';

export function instructionsFor(settings, method) {
  if (method === 'card') {
    return CARD_INSTRUCTIONS;
  }
  const own = settings[INSTRUCTION_KEYS[method]];
  if (own) {
    return own;
  }
  return method === 'transfer' && settings.ribUrl ? RIB_INSTRUCTIONS : FALLBACK_INSTRUCTIONS;
}

// A file the customer can open to pay by this method (today only the RIB of a transfer).
export function documentFor(settings, method) {
  return method === 'transfer' && settings.ribUrl ? { label: 'Télécharger le RIB (PDF)', url: settings.ribUrl } : null;
}

// The same instructions for an e-mail, where a button is not possible: the address follows the text.
export function instructionsWithDocument(settings, method) {
  const document = documentFor(settings, method);
  const text = instructionsFor(settings, method);
  return document ? `${text}\n${document.label} : ${document.url}` : text;
}
