import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAccountingReport} from '../src/utils/accountingReports.js';
const line = (accountId, debitCents = 0, creditCents = 0) => ({accountId, debitCents, creditCents});
const state = {
  bankAccounts: [{id: 'bank_1', name: 'Checking'}],
  invoices: [{id: 'invoice_1', invoiceNumber: '1000', customerName: 'Example venue', clientId: 'client_1', dueDate: '2026-10-01', status: 'void'}],
  entries: [
    {id: 'opening', entryDate: '2026-09-01', description: 'Opening balance', lines: [line('bank_1', 100000), line('opening_equity', 0, 100000)]},
    {id: 'issue', invoiceId: 'invoice_1', entryDate: '2026-09-01', description: 'Invoice #1000', lines: [line('accounts_receivable', 10838), line('service_income', 0, 10000), line('sales_tax_payable', 0, 838)]},
    {id: 'payment', invoiceId: 'invoice_1', entryDate: '2026-10-02', description: 'Partial payment', lines: [line('bank_1', 5000), line('accounts_receivable', 0, 5000)]},
    {id: 'expense', entryDate: '2026-10-03', description: 'Bank fee', lines: [line('processing_fees', 1250), line('bank_1', 0, 1250)]},
    {id: 'void', invoiceId: 'invoice_1', entryDate: '2026-12-01', description: 'Reversal', lines: [line('service_income', 10000), line('sales_tax_payable', 838), line('accounts_receivable', 0, 10838)]},
  ],
};
const build = (type, startDate = '2026-09-01', endDate = '2026-11-26', data = state) => buildAccountingReport(data, {type, startDate, endDate});
const total = (report, label) => report.summary.find((item) => item.label === label).amountCents;
test('profit and loss uses posting dates and excludes tax, transfers and opening equity', () => {
  const report = build('profit_loss'); assert.equal(total(report, 'Total income'), 10000); assert.equal(total(report, 'Total expenses'), 1250); assert.equal(total(report, 'Net income'), 8750);
  const october = build('profit_loss', '2026-10-01'); assert.equal(total(october, 'Total income'), 0); assert.equal(total(october, 'Net income'), -1250);
});
test('balance sheet balances with opening equity, receivables, tax liability and accumulated income', () => {
  const report = build('balance_sheet'); assert.equal(total(report, 'Total assets'), 109588); assert.equal(total(report, 'Total liabilities'), 838); assert.equal(total(report, 'Total equity'), 108750); assert.equal(total(report, 'Assets less liabilities and equity'), 0);
  assert.equal(build('trial_balance').summary.at(-1).amountCents, 0);
});
test('receivables aging reconstructs historical balances despite later payments or void status', () => {
  const early = build('receivables', '2026-09-01', '2026-10-01'); assert.equal(early.rows[0].currentCents, 10838);
  const report = build('receivables'); assert.equal(report.rows[0].days60Cents, 5838); assert.equal(total(report, 'Total receivables'), 5838);
  assert.equal(report.rows[0].olderCents, 0); assert.equal(report.warning, '');
});
test('aging buckets cover each date boundary exactly', () => {
  const dates = ['2026-11-26', '2026-11-25', '2026-10-27', '2026-10-26', '2026-09-27', '2026-09-26', '2026-08-28', '2026-08-27'];
  const invoices = dates.map((dueDate, i) => ({id: `i${i}`, customerName: `Venue ${i}`, invoiceNumber: String(i), dueDate}));
  const entries = invoices.map((invoice, i) => ({id: `e${i}`, invoiceId: invoice.id, entryDate: '2026-01-01', lines: [line('accounts_receivable', 100), line('service_income', 0, 100)]}));
  const report = build('receivables', '2026-01-01', '2026-11-26', {...state, entries, invoices});
  assert.deepEqual(report.summary.map((s) => s.amountCents), [800, 100, 200, 200, 200, 100]);
});
test('sales by client follows accrual sales and reversal dates, independent of receipts', () => {
  const report = build('sales'); assert.equal(report.rows[0].revenueCents, 10000); assert.equal(report.rows[0].taxCents, 838); assert.equal(report.rows[0].totalCents, 10838);
  assert.equal(build('sales', '2026-10-01').rows.length, 0);
  assert.equal(build('sales', '2026-12-01', '2026-12-31').rows[0].totalCents, -10838);
});
test('general ledger stays balanced and reports reject invalid date ranges', () => {
  const report = build('ledger'); assert.equal(total(report, 'Total debits'), total(report, 'Total credits'));
  assert.equal(report.rows.length, 9);
  assert.throws(() => build('profit_loss', '2026-12-01', '2026-11-01'), /valid/);
  assert.throws(() => build('profit_loss', '2026-02-30'), /valid/);
  for (const type of ['profit_loss', 'balance_sheet', 'trial_balance', 'receivables', 'sales', 'ledger']) assert.equal(build(type, '2026-01-01', '2026-11-26', {...state, entries: [], invoices: []}).rows.length, 0);
});
