import wixData from 'wix-data';
import { toStaticFileUrl } from 'backend/shared/format';

// One row in the "Settings" collection, edited by Caroline in her dashboard.
// Anything she leaves empty falls back to these defaults, so the flow still works.
const SETTINGS = 'Settings';

export const DEFAULT_SETTINGS = {
  depositPercent: 30,
  balanceDaysBefore: 31,
  holdDays: 7,
  maxParticipantsPerBooking: 8,
  enabledMethods: ['transfer', 'cheque', 'ancv', 'eusko', 'cash'],
  ribPdf: '',
  transferInstructions: '',
  chequeInstructions: '',
  ancvInstructions: '',
  euskoInstructions: '',
  cashInstructions: ''
};

export async function getSettings() {
  const { items } = await wixData.query(SETTINGS).limit(1).find({ suppressAuth: true });
  const row = items[0] || {};
  const settings = { ...DEFAULT_SETTINGS };
  Object.keys(DEFAULT_SETTINGS).forEach((key) => {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') {
      settings[key] = value;
    }
  });
  // The RIB (bank details) as a PDF the customer can download. Empty when none is uploaded.
  settings.ribUrl = toStaticFileUrl(settings.ribPdf);
  return settings;
}

/** Caroline's dashboard saves her settings here: the existing row is updated, nothing else is touched. */
export async function saveSettings(changes) {
  const { items } = await wixData.query(SETTINGS).limit(1).find({ suppressAuth: true });
  if (items[0]) {
    await wixData.update(SETTINGS, { ...items[0], ...changes }, { suppressAuth: true });
  } else {
    await wixData.insert(SETTINGS, changes, { suppressAuth: true });
  }
  return getSettings();
}
