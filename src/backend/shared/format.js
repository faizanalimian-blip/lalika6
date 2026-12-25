// Shared French formatting and date helpers. Plain backend module (not callable from the browser).
// Dates are read in UTC, so a trip on 5 February is always 5 February.
//
// A CMS field of type "Date" comes back as TEXT ("2027-03-07"), a "Date and time" field as a Date
// object. toDate() accepts both (and the REST shape { $date }), so every helper below works with
// whatever the CMS gives.

const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'
];
const DAY_MS = 24 * 60 * 60 * 1000;
const NBSP = ' ';
const NARROW_NBSP = ' ';

export function toDate(value) {
  if (value instanceof Date) {
    return value;
  }
  if (value && typeof value === 'object' && value.$date) {
    return new Date(value.$date);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    const dayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    return dayOnly ? new Date(Date.UTC(Number(dayOnly[1]), Number(dayOnly[2]) - 1, Number(dayOnly[3]))) : new Date(text);
  }
  return new Date(NaN);
}

// "2027-03-07": the value to store in a CMS field of type "Date".
export function toDateOnly(value) {
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

export function dayNumber(value) {
  const date = toDate(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function addDays(date, days) {
  return new Date(dayNumber(date) + days * DAY_MS);
}

export function startOfTodayUtc() {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return today;
}

// True when the day is today or later. A missing or invalid date is not "from today on".
export function isFromToday(value) {
  return toDate(value).getTime() >= startOfTodayUtc().getTime();
}

// "5 février 2027"
export function formatLongDate(value) {
  const date = toDate(value);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

// "Du 15 au 17 janvier 2027", "Du 30 janvier au 2 février 2027", "Le 12 décembre 2026"
export function formatDateRange(startValue, endValue) {
  const start = toDate(startValue);
  const end = toDate(endValue);
  if (dayNumber(start) === dayNumber(end)) {
    return `Le ${formatLongDate(end)}`;
  }
  const sameMonth =
    start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear();
  const startPart = sameMonth
    ? `${start.getUTCDate()}`
    : `${start.getUTCDate()} ${MONTHS[start.getUTCMonth()]}`;
  return `Du ${startPart} au ${formatLongDate(end)}`;
}

// "3 jours · 2 nuits"
export function formatDuration(start, end) {
  const nights = Math.max(0, Math.round((dayNumber(end) - dayNumber(start)) / DAY_MS));
  const days = nights + 1;
  const daysText = `${days} ${days > 1 ? 'jours' : 'jour'}`;
  return nights > 0 ? `${daysText} · ${nights} ${nights > 1 ? 'nuits' : 'nuit'}` : daysText;
}

// A Wix image field holds "wix:image://v1/<mediaId>/<fileName>#originWidth=...".
// The booking element is not a Wix component, so it needs the public address of the picture.
export function toStaticImageUrl(value) {
  if (typeof value !== 'string' || !value) {
    return '';
  }
  if (/^https?:\/\//.test(value)) {
    return value;
  }
  const match = /^wix:image:\/\/v1\/([^/#]+)/.exec(value);
  return match ? `https://static.wixstatic.com/media/${match[1]}` : '';
}

// Only a web address may become a link: anything else (javascript:, data:) is dropped.
export function toWebUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^https?:\/\/\S+$/i.test(text) ? text : '';
}

// A Wix document field holds "wix:document://v1/ugd/<fileId>.pdf/<fileName>". A file of the Media
// Manager is public at /_files/ugd/<fileId>.pdf and that address does not expire, unlike a download
// link, so it is safe inside an e-mail. An ordinary web address is kept as it is.
const SITE_FILES_URL = 'https://www.lilika.fr/_files/';
export function toStaticFileUrl(value) {
  if (typeof value !== 'string' || !value) {
    return '';
  }
  const web = toWebUrl(value);
  if (web) {
    return web;
  }
  const match = /^wix:document:\/\/v1\/(ugd\/[^/#?]+)/.exec(value);
  return match ? `${SITE_FILES_URL}${match[1]}` : '';
}

// 290 -> "290 €", 2600 -> "2 600 €", 24.65 -> "24,65 €"
export function formatMoney(amount) {
  const isWhole = Math.abs(amount - Math.round(amount)) < 0.001;
  const fixed = isWhole ? String(Math.round(amount)) : amount.toFixed(2);
  const [whole, decimals] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, NARROW_NBSP);
  return `${decimals ? `${grouped},${decimals}` : grouped}${NBSP}€`;
}
