// What Caroline types in the dashboard to add or change a trip or an insurance is checked and cleaned here.
// Nothing in this file touches the database (see catalogStore.js): it only reads what came in and either
// returns the clean values or throws an Error whose French message is shown as it is in the dashboard.
//
// Photos and PDF files: the dashboard sends an address pasted from the Wix Media Manager. It is turned into
// the form the CMS keeps ("wix:image://..." / "wix:document://..."). An address that is already what the
// row holds is kept untouched, so nothing is lost by saving.
import { toStaticFileUrl, toStaticImageUrl, toWebUrl } from 'backend/shared/format';

export const LIMITS = {
  title: 120,
  shortText: 80,
  description: 5000,
  options: 20,
  optionLabel: 60,
  filterValues: 10,
  filterValue: 40,
  places: 500,
  insuranceName: 80,
  insuranceDescription: 600,
  sortOrder: 999
};

// The five kinds of trip Caroline offers (a trip may have another, typed by hand).
export const DEFAULT_ACTIVITIES = ['Raquette', 'Randonnée', 'Trail', 'Trek', 'Canyoning'];

export const FILTER_KEYS = ['filterLevel', 'filterWhen', 'filterDuration', 'filterActivity'];

const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

/** "Raquette à Issarbe" -> "raquette-a-issarbe" */
export function slugify(title) {
  return text(title)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

// A typed number: "12,5" and "12.5" both work; an empty box is not a number.
export function toNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : NaN;
  }
  const typed = text(value).replace(/\s/g, '').replace(',', '.');
  return typed === '' ? NaN : Number(typed);
}

const whole = (value, min, max) => {
  const number = toNumber(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : NaN;
};

// Two decimals at most, so 12.349999 never reaches the CMS.
const money = (value) => Math.round(value * 100) / 100;

/** "2027-02-30" is not a day. Returns the text when it is a real calendar day, else ''. */
export function realDay(value) {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(value));
  if (!found) {
    return '';
  }
  const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const same = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return same && year >= 2000 && year <= 2100 ? found[0] : '';
}

// ---------- pictures and files ----------

const IMAGE_ID = '[A-Za-z0-9_~.-]+';

/**
 * The photo of a trip as the CMS keeps it. Accepts what the row already holds, a "wix:image://" value, or
 * the public address of an image of the Media Manager (https://static.wixstatic.com/media/<id>...).
 */
export function toImageValue(input, previous = '') {
  const typed = text(input);
  if (!typed) {
    return '';
  }
  if (typed === previous || (previous && typed === toStaticImageUrl(previous))) {
    return previous;
  }
  if (new RegExp(`^wix:image://v1/${IMAGE_ID}/[^#\\s]*(#\\S*)?$`).test(typed)) {
    return typed;
  }
  const found = new RegExp(`^https://static\\.wixstatic\\.com/media/(${IMAGE_ID})(?:[/?#]|$)`).exec(typed);
  if (!found) {
    throw new Error("Photo : collez l'adresse d'une image du gestionnaire de médias Wix (https://static.wixstatic.com/...).");
  }
  const id = found[1];
  return `wix:image://v1/${id}/${id.replace(/~mv2/, '')}`;
}

/**
 * A PDF of the CMS ("wix:document://..."): what the row already holds, a "wix:document://" value, or the
 * public address of a file of the Media Manager (https://www.lilika.fr/_files/ugd/<id>.pdf).
 */
export function toDocumentValue(input, previous = '') {
  const typed = text(input);
  if (!typed) {
    return '';
  }
  if (typed === previous || (previous && typed === toStaticFileUrl(previous))) {
    return previous;
  }
  if (/^wix:document:\/\/v1\/ugd\/[^/\s#?]+\.pdf\/[^#?\s]*$/i.test(typed)) {
    return typed;
  }
  const found = /^https:\/\/[^/\s]+(?:\/[^/\s?#]+)*?\/_files\/ugd\/([A-Za-z0-9_~.-]+\.pdf)(?:\?([^#\s]*))?(?:#\S*)?$/i.exec(typed);
  if (!found) {
    throw new Error("Fiche PDF : collez l'adresse d'un fichier PDF du gestionnaire de médias Wix (https://www.lilika.fr/_files/ugd/...).");
  }
  // The name shown to people is the "dn" of the link when there is one, else the file id.
  const params = new URLSearchParams(found[2] || '');
  const name = (params.get('dn') || found[1]).replace(/[/#?\s]+/g, '_');
  return `wix:document://v1/ugd/${found[1]}/${name}`;
}

// ---------- lists (the home page filters) ----------

/** A list typed as a list or as one comma separated text: trimmed, without doubles, without blanks. */
export function cleanList(value, label) {
  const raw = Array.isArray(value) ? value : String(value === undefined || value === null ? '' : value).split(',');
  const seen = new Set();
  const list = [];
  raw.forEach((item) => {
    const entry = text(item);
    const key = entry.toLowerCase();
    if (entry && !seen.has(key)) {
      seen.add(key);
      list.push(entry);
    }
  });
  if (list.length > LIMITS.filterValues || list.some((entry) => entry.length > LIMITS.filterValue)) {
    throw new Error(`${label} : ${LIMITS.filterValues} valeurs au plus, ${LIMITS.filterValue} caractères chacune.`);
  }
  return list;
}

// ---------- a trip ----------

const FILTER_LABELS = {
  filterLevel: 'Filtre niveau',
  filterWhen: 'Filtre période',
  filterDuration: 'Filtre durée',
  filterActivity: 'Filtre activité'
};

function shortText(value, label) {
  const typed = text(value);
  if (typed.length > LIMITS.shortText) {
    throw new Error(`${label} : ${LIMITS.shortText} caractères au plus.`);
  }
  return typed;
}

/** One price line of a trip. `number` is its place in the list (1, 2, ...), for the messages. */
function cleanOption(option, number) {
  const label = text(option && option.label);
  if (!label || label.length > LIMITS.optionLabel) {
    throw new Error(`Formule ${number} : donnez un nom (${LIMITS.optionLabel} caractères au plus).`);
  }
  const price = toNumber(option.price);
  if (!(price > 0) || price > 100000) {
    throw new Error(`Formule ${number} : le prix doit être un nombre supérieur à 0.`);
  }
  const typedDeposit = text(option.depositAmount);
  let depositAmount = null;
  if (typedDeposit !== '') {
    depositAmount = toNumber(typedDeposit);
    if (!(depositAmount > 0) || depositAmount >= price) {
      throw new Error(`Formule ${number} : l'acompte doit être un nombre supérieur à 0 et inférieur au prix.`);
    }
    depositAmount = money(depositAmount);
  }
  return { _id: text(option._id), label, price: money(price), depositAmount };
}

/**
 * What the trip form sent, checked and cleaned. Returns { id, fields, options }:
 * `fields` are the columns of the Trips row, `options` the price lines in the order to keep.
 * The slug is not changed here once the trip exists (links to it are already shared).
 */
export function cleanTripInput(input) {
  const source = input && typeof input === 'object' ? input : {};

  const title = text(source.title);
  if (!title || title.length > LIMITS.title) {
    throw new Error(`Titre : obligatoire (${LIMITS.title} caractères au plus).`);
  }

  const id = text(source._id);
  let slug = '';
  if (!id) {
    slug = text(source.slug) || slugify(title);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) {
      throw new Error("Adresse du séjour : lettres minuscules, chiffres et tirets seulement (60 caractères au plus).");
    }
  }

  const startDate = realDay(source.startDate);
  if (!startDate) {
    throw new Error('Date de début : choisissez un jour valide.');
  }
  const endDate = text(source.endDate) ? realDay(source.endDate) : startDate;
  if (!endDate) {
    throw new Error('Date de fin : choisissez un jour valide.');
  }
  if (endDate < startDate) {
    throw new Error('La date de fin ne peut pas être avant la date de début.');
  }

  const totalPlaces = whole(source.totalPlaces, 0, LIMITS.places);
  if (Number.isNaN(totalPlaces)) {
    throw new Error(`Places au total : un nombre entier entre 0 et ${LIMITS.places}.`);
  }
  const manualPlacesTaken = text(source.manualPlacesTaken) === '' ? 0 : whole(source.manualPlacesTaken, 0, LIMITS.places);
  if (Number.isNaN(manualPlacesTaken)) {
    throw new Error(`Places prises hors site : un nombre entier entre 0 et ${LIMITS.places}.`);
  }

  const description = text(source.description);
  if (description.length > LIMITS.description) {
    throw new Error(`Description : ${LIMITS.description} caractères au plus.`);
  }

  const typedInfo = text(source.detailPageUrl);
  if (typedInfo && !toWebUrl(typedInfo)) {
    throw new Error("Page d'information : adresse web complète (https://...).");
  }

  const fields = {
    title,
    activity: shortText(source.activity, 'Activité'),
    level: shortText(source.level, 'Niveau'),
    format: shortText(source.format, 'Format'),
    startDate,
    endDate,
    location: shortText(source.location, 'Lieu'),
    lodging: shortText(source.lodging, 'Hébergement'),
    guideName: shortText(source.guideName, 'Accompagnateur-trice'),
    description,
    totalPlaces,
    manualPlacesTaken,
    detailPageUrl: typedInfo,
    published: source.published === true || source.published === 'true'
  };
  if (!id) {
    fields.slug = slug;
  }
  FILTER_KEYS.forEach((key) => {
    fields[key] = cleanList(source[key], FILTER_LABELS[key]);
  });

  const rawOptions = Array.isArray(source.options) ? source.options : [];
  if (rawOptions.length > LIMITS.options) {
    throw new Error(`Formules : ${LIMITS.options} au plus.`);
  }
  const options = rawOptions.map((option, index) => cleanOption(option || {}, index + 1));
  const labels = new Set();
  options.forEach((option, index) => {
    const key = option.label.toLowerCase();
    if (labels.has(key)) {
      throw new Error(`Formule ${index + 1} : ce nom est déjà utilisé par une autre formule.`);
    }
    labels.add(key);
  });
  if (fields.published && !options.length) {
    throw new Error('Ajoutez au moins une formule (un prix) avant de rendre le séjour visible.');
  }

  return { id, fields, options, image: text(source.image) };
}

// ---------- an insurance ----------

/** What the insurance form sent, checked and cleaned: { id, fields }. */
export function cleanInsuranceInput(input) {
  const source = input && typeof input === 'object' ? input : {};
  const name = text(source.name);
  if (!name || name.length > LIMITS.insuranceName) {
    throw new Error(`Nom : obligatoire (${LIMITS.insuranceName} caractères au plus).`);
  }
  const description = text(source.description);
  if (description.length > LIMITS.insuranceDescription) {
    throw new Error(`Description : ${LIMITS.insuranceDescription} caractères au plus.`);
  }
  const type = text(source.type);
  if (type !== 'percent' && type !== 'fixed') {
    throw new Error('Type : pourcentage du prix ou montant fixe par personne.');
  }
  const value = toNumber(source.value);
  if (type === 'percent' && !(value > 0 && value <= 100)) {
    throw new Error('Pourcentage : un nombre supérieur à 0 et au plus 100.');
  }
  if (type === 'fixed' && !(value > 0 && value <= 100000)) {
    throw new Error('Montant par personne : un nombre supérieur à 0.');
  }
  const sortOrder = text(source.sortOrder) === '' ? null : whole(source.sortOrder, 0, LIMITS.sortOrder);
  if (Number.isNaN(sortOrder)) {
    throw new Error(`Ordre : un nombre entier entre 0 et ${LIMITS.sortOrder}.`);
  }
  return {
    id: text(source._id),
    infoPdf: text(source.infoPdf),
    fields: {
      name,
      description,
      type,
      // Two decimals are enough for a rate such as 1.25 % or 4.55 %.
      value: money(value),
      active: source.active === true || source.active === 'true'
    },
    sortOrder
  };
}
