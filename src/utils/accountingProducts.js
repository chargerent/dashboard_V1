import {moneyToCents} from './accountingCsv.js';

export const newProductForm = () => ({sku: '', name: '', kind: 'station', description: '', oneTime: '', monthly: '', event: '', pricingNotes: '', active: true});
export const priceInput = (value) => value == null ? '' : (value / 100).toFixed(2);
export function productForm(product) {
  return {...newProductForm(), sku: product.sku, name: product.name, kind: product.kind, description: product.description, oneTime: priceInput(product.oneTimeCents), monthly: priceInput(product.monthlyLeaseCents), event: priceInput(product.eventPriceCents), pricingNotes: product.pricingNotes || '', active: product.active !== false};
}
export function productPayload(form) {
  const parse = (value) => String(value).trim() === '' ? null : moneyToCents(value);
  return {sku: form.sku.trim().toUpperCase(), name: form.name.trim(), kind: form.kind, description: form.description.trim(), oneTimeCents: parse(form.oneTime), monthlyLeaseCents: parse(form.monthly), eventPriceCents: parse(form.event), pricingNotes: form.pricingNotes.trim(), active: form.active};
}
export function productUnitPrice(product, mode) {
  if (mode === 'monthly') return product.monthlyLeaseCents;
  if (mode === 'event') return product.eventPriceCents ?? null;
  return product.oneTimeCents;
}
export function productLine(product, mode = product.kind === 'station' ? 'monthly' : 'one_time') {
  const duration = mode === 'monthly' ? 'Monthly lease' : mode === 'event' ? 'Event lease (1–7 days)' : '';
  return {productId: product.id, productName: product.name, sku: product.sku, pricingMode: mode, eventDays: null, productVersion: product.version, unitPrice: priceInput(productUnitPrice(product, mode)), description: [product.description || product.name, duration].filter(Boolean).join('\n')};
}
