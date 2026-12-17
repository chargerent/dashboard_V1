import {moneyToCents} from './accountingCsv.js';
import {priceInput} from './accountingProducts.js';

export const recurringToday = (timezone = 'America/Phoenix') => new Intl.DateTimeFormat('en-CA', {timeZone: timezone}).format(new Date());
const blankLine = () => ({productId: '', productName: '', description: '', quantity: '1', unitPrice: ''});
export function newRecurringForm() {
  const now = new Date(recurringToday());
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  return {clientId: '', name: '', customerName: '', customerEmail: '', ccEmails: '', billingAddress: '', shippingAddress: '', startDate: first, billingDay: '1', endDate: '', termsDays: '30', purchaseOrder: '', notes: '', taxEnabled: false, taxRatePercent: '', status: 'active', lineItems: [blankLine()]};
}
export function recurringForm(schedule) {
  return {...newRecurringForm(), ...schedule, status: schedule.status === 'completed' ? 'paused' : schedule.status, customerEmail: (schedule.toEmails || [schedule.customerEmail]).join(', '), ccEmails: (schedule.ccEmails || []).join(', '), endDate: schedule.endDate || '', billingDay: String(schedule.billingDay), termsDays: String(schedule.termsDays), taxRatePercent: schedule.taxEnabled ? String(schedule.taxRateMilliPercent / 1000) : '', lineItems: schedule.lineItems.map((item) => ({...item, quantity: String(item.quantityMillis / 1000), unitPrice: priceInput(item.unitPriceCents)}))};
}
export function recurringProductLine(product) {
  if (!product) return blankLine();
  return {productId: product.id, productName: product.name, description: [product.description || product.name, 'Monthly lease'].join('\n'), quantity: '1', unitPrice: priceInput(product.monthlyLeaseCents)};
}
export function recurringPayload(form) {
  const lineItems = form.lineItems.map((item) => {
    const quantity = Number(item.quantity);
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 1000) throw new Error('Use a whole number of stations from 1 to 1,000.');
    if (String(item.unitPrice).trim() === '') throw new Error('Enter an agreed monthly rate for every lease item.');
    return {productId: item.productId || '', productName: item.productName.trim(), description: item.description.trim(), quantityMillis: quantity * 1000, unitPriceCents: moneyToCents(item.unitPrice), pricingMode: 'monthly'};
  });
  return {clientId: form.clientId || '', name: form.name.trim(), customerName: form.customerName.trim(), customerEmail: form.customerEmail.trim(), ccEmails: form.ccEmails.trim(), billingAddress: form.billingAddress.trim(), shippingAddress: form.shippingAddress.trim(), startDate: form.startDate, billingDay: Number(form.billingDay), endDate: form.endDate, termsDays: Number(form.termsDays), purchaseOrder: form.purchaseOrder.trim(), notes: form.notes.trim(), taxEnabled: form.taxEnabled, taxRateMilliPercent: form.taxEnabled ? Math.round(Number(form.taxRatePercent) * 1000) : 0, status: form.status, lineItems};
}
export function recurringTotals(form) {
  try {
    const payload = recurringPayload(form);
    const subtotalCents = payload.lineItems.reduce((sum, item) => sum + item.quantityMillis / 1000 * item.unitPriceCents, 0);
    const taxCents = payload.taxEnabled ? Number((BigInt(subtotalCents) * BigInt(payload.taxRateMilliPercent) + 50000n) / 100000n) : 0;
    return {subtotalCents, taxCents, totalCents: subtotalCents + taxCents};
  } catch { return null; }
}
