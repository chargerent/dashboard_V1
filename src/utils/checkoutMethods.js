import {CHECKOUT_METHODS, normalizeCheckoutMethods} from '../../functions/checkoutMethods.mjs';
export {CHECKOUT_METHODS, normalizeCheckoutMethods, normalizePricingUids, pricingWithCheckoutMethods} from '../../functions/checkoutMethods.mjs';
export const PHONE_REMINDER_HOURS = [2, 6, 24];

export function normalizePhoneReminders(value) {
  if (value === undefined) return {enabled: true, hours: [2]};
  if (!value || typeof value.enabled !== 'boolean' || !Array.isArray(value.hours) || !value.hours.length ||
      value.hours.some(hour => !PHONE_REMINDER_HOURS.includes(hour)) || new Set(value.hours).size !== value.hours.length) {
    throw new Error('Choose at least one reminder time: 2, 6 or 24 hours.');
  }
  return {enabled: value.enabled, hours: PHONE_REMINDER_HOURS.filter(hour => value.hours.includes(hour))};
}

export function toggleCheckoutMethod(methods, method) {
  const current = normalizeCheckoutMethods(methods);
  if (!CHECKOUT_METHODS.includes(method)) throw new Error('Unknown checkout method.');
  if (method === 'button') return ['button'];
  const next = (current || []).filter(value => value !== 'button');
  if (next.includes(method)) return next.length === 1 ? next : next.filter(value => value !== method);
  return normalizeCheckoutMethods([...next, method]);
}

export function checkoutMethodsForStation(pricing = {}, hardware = {}) {
  if (pricing.checkoutMethods !== undefined) return normalizeCheckoutMethods(pricing.checkoutMethods);
  if (pricing.text === 'EVENT - COMP') return ['card'];
  if (pricing.rfidCheckout === true) return ['card', ...(pricing.barcodeCheckout === true ? ['barcode'] : []), 'rfid', ...(pricing.phoneCheckout === true ? ['phone'] : [])].filter(method => method !== 'card' || pricing.cardCheckout !== false);
  if (String(hardware.gateway || '').toUpperCase() === 'RFID') return ['rfid'];
  if (pricing.barcodeCheckout === true) return ['card', 'barcode', ...(pricing.phoneCheckout === true ? ['phone'] : [])].filter(method => method !== 'card' || pricing.cardCheckout !== false);
  if (pricing.phoneCheckout === true) return pricing.cardCheckout === false ? ['phone'] : ['card', 'phone'];
  return pricing.offline === true ? ['button'] : ['card'];
}
export function checkoutPricingDisabled(pricing = {}, hardware = {}) {
  try {return checkoutMethodsForStation(pricing, hardware).every(method => ['button', 'barcode', 'rfid'].includes(method));}
  catch {return false;}
}

export function checkoutMethodsDraftKey(userId, profileId) {
  return `chargerent:checkout-methods:v1:${encodeURIComponent(userId)}:${encodeURIComponent(profileId)}`;
}

export function readCheckoutMethodsDraft(storage, key) {
  const raw = storage.getItem(key);
  if (raw === null) return undefined;
  const draft = JSON.parse(raw);
  if (draft?.version !== 1 || draft.qrFlow !== 'guest_scans_kiosk' || draft.methods === undefined) {
    throw new Error('Invalid local checkout draft.');
  }
  return {methods: normalizeCheckoutMethods(draft.methods), phoneReminders: normalizePhoneReminders(draft.phoneReminders)};
}

export function saveCheckoutMethodsDraft(storage, key, draft) {
  const selected = normalizeCheckoutMethods(draft?.methods);
  if (!selected) throw new Error('Choose at least one valid checkout method.');
  storage.setItem(key, JSON.stringify({version: 1, methods: selected, qrFlow: 'guest_scans_kiosk', phoneReminders: normalizePhoneReminders(draft.phoneReminders)}));
}
