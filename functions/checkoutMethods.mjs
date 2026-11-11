import {normalizeCardTerminal} from './cardTerminals.mjs';
export const CHECKOUT_METHODS = ['card', 'barcode', 'rfid', 'phone', 'qr', 'button'];
export function normalizePricingUids(value) {
  const source = Array.isArray(value) || value && typeof value === 'object' ? value : {};
  const keys = Object.keys(source).map(Number).filter(key => Number.isInteger(key) && key >= 0);
  const length = Math.max(9, ...keys.map(key => key + 1));
  return Array.from({length}, (_, index) => source[index] == null ? '' : String(source[index]));
}
export function normalizeCheckoutMethods(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > CHECKOUT_METHODS.length ||
      value.some(method => !CHECKOUT_METHODS.includes(method)) || new Set(value).size !== value.length)
    throw new Error('Choose at least one valid checkout method.');
  if (value.includes('button') && value.length !== 1) throw new Error('Button checkout must be selected by itself.');
  return CHECKOUT_METHODS.filter(method => value.includes(method));
}
export function pricingWithCheckoutMethods(pricing, methods) {
  const selected = normalizeCheckoutMethods(methods);
  if (!selected) return {...pricing};
  return {...pricing, checkoutMethods: selected, cardCheckout: selected.includes('card'), barcodeCheckout: selected.includes('barcode'),
    rfidCheckout: selected.includes('rfid'), phoneCheckout: selected.includes('phone'), qrCheckout: selected.includes('qr'), offline: selected.includes('button'),
    ...(selected.some(method => ['button', 'barcode', 'rfid', 'phone'].includes(method)) ? {touch: true} : {})};
}
export function normalizeCheckoutPricing(pricing = {}) {
  normalizeCardTerminal(pricing.cardTerminal);
  const normalized = {...pricing, ...(pricing.uids !== undefined ? {uids: normalizePricingUids(pricing.uids)} : {})};
  if (pricing.checkoutMethods === undefined) return normalized;
  const next = pricingWithCheckoutMethods(normalized, pricing.checkoutMethods);
  if (next.text === 'EVENT - COMP' && next.checkoutMethods.some(method => ['card', 'phone', 'qr'].includes(method)) && (next.checkoutMethods.length !== 1 || next.checkoutMethods[0] !== 'card'))
    throw new Error('Event Comp requires credit card checkout. Choose a different pricing plan for other methods.');
  return next;
}
