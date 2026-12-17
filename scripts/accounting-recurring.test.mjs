import assert from 'node:assert/strict';
import test from 'node:test';
import {newRecurringForm, recurringForm, recurringPayload, recurringProductLine, recurringTotals} from '../src/utils/accountingRecurring.js';

test('recurring lease forms prefill monthly rates and preserve imported custom items and recipients', () => {
  const item = recurringProductLine({id: 'product_CTS12', name: 'CTS12 station', description: 'CTS12', monthlyLeaseCents: 20000});
  const form = {...newRecurringForm(), customerName: 'Venue', name: 'Venue lease', customerEmail: 'billing@example.com,manager@example.com', ccEmails: 'accounts@example.com', lineItems: [{...item, quantity: '2'}]};
  const payload = recurringPayload(form);
  assert.equal(payload.lineItems[0].unitPriceCents, 20000); assert.equal(payload.lineItems[0].quantityMillis, 2000);
  assert.equal(recurringTotals(form).totalCents, 40000);
  const edited = recurringForm({...payload, toEmails: ['billing@example.com', 'manager@example.com'], ccEmails: ['accounts@example.com'], status: 'paused', lineItems: [{...payload.lineItems[0], productId: '', productName: 'CK30 Lease [custom]'}]});
  assert.equal(edited.customerEmail, 'billing@example.com, manager@example.com');
  assert.equal(recurringPayload(edited).lineItems[0].productName, 'CK30 Lease [custom]');
});
test('recurring totals reproduce the imported 970-dollar lease and rounded sales tax', () => {
  const form = {...newRecurringForm(), lineItems: [{productId: '', productName: 'CK30 lease', description: 'Lease', quantity: '2', unitPrice: '485'}], taxEnabled: true, taxRatePercent: '9.25'};
  assert.deepEqual(recurringTotals(form), {subtotalCents: 97000, taxCents: 8973, totalCents: 105973});
  assert.throws(() => recurringPayload({...form, lineItems: [{...form.lineItems[0], unitPrice: ''}]}), /agreed monthly rate/);
});
