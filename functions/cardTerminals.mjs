export const CARD_TERMINALS = Object.freeze([
  {id: 'p68', label: 'P68', gateway: 'PAYTERP68'},
  {id: 'apollo', label: 'APO', gateway: 'APOLLO'},
  {id: 'stripe_m2', label: 'Stripe M2', gateway: 'STRIPE'},
  {id: 'bbpos_wisepad3', label: 'Stripe Wisepad', gateway: 'STRIPE'},
  {id: 'nayax_micro', label: 'Nayax micro', gateway: 'NAYAX'},
]);
export function normalizeCardTerminal(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !CARD_TERMINALS.some(terminal => terminal.id === value)) throw new Error('Choose one valid credit card terminal.');
  return value;
}
export function cardTerminalForStation({pricing = {}, hardware = {}, paymentTerminal = {}} = {}) {
  if (pricing.cardTerminal !== undefined) return normalizeCardTerminal(pricing.cardTerminal);
  if (CARD_TERMINALS.some(terminal => terminal.id === hardware.cardTerminal)) return hardware.cardTerminal;
  if (['stripe_m2', 'bbpos_wisepad3'].includes(paymentTerminal.readerType)) return paymentTerminal.readerType;
  const gateway = String(hardware.gateway || '').toUpperCase();
  return ['P68', 'PAYTERP68'].includes(gateway) ? 'p68' : ['APO', 'APOLLO'].includes(gateway) ? 'apollo' : gateway === 'NAYAX' ? 'nayax_micro' : '';
}
// This records the chosen model/gateway. Reader identity and provisioning stay station-specific.
export function hardwareForCardTerminal(hardware = {}, pricing = {}) {
  const id = normalizeCardTerminal(pricing.cardTerminal);
  if (!id) return {...hardware};
  const terminal = CARD_TERMINALS.find(value => value.id === id);
  return {...hardware, gateway: terminal.gateway, cardTerminal: id, ...(terminal.gateway !== 'APOLLO' ? {scannerOnly: false} : {})};
}
