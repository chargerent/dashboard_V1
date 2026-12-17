import assert from 'node:assert/strict';
import test from 'node:test';
import {parseBankCsv, moneyToCents, exportAccountingCsv} from '../src/utils/accountingCsv.js';

test('Chase-style CSV parses signed amounts, quoted descriptions, and posted dates', () => {
  assert.deepEqual(parseBankCsv('Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\r\nCREDIT,11/02/2026,"VENUE, DEPOSIT",500.00,ACH,1000,\r\nDEBIT,11/03/2026,"FEE ""MONTHLY""",-5.25,FEE,994.75,'), [
    {postedDate: '2026-11-02', description: 'VENUE, DEPOSIT', amountCents: 50000},
    {postedDate: '2026-11-03', description: 'FEE "MONTHLY"', amountCents: -525},
  ]);
});
test('separate debit and credit columns preserve direction', () => {
  assert.deepEqual(parseBankCsv('Date,Description,Debit,Credit\n2026-11-02,Payment,,100\n2026-11-03,Fee,2.50,'), [
    {postedDate: '2026-11-02', description: 'Payment', amountCents: 10000},
    {postedDate: '2026-11-03', description: 'Fee', amountCents: -250},
  ]);
});
test('malformed dates, amounts, headers, and quoting fail before import', () => {
  for (const source of ['Date,Description,Amount\n11/31/2026,Fee,-5', 'Date,Description,Amount\n11/01/2026,Fee,1.001', 'Date,Description,Amount\n11/01/2026,Fee,0', 'Date,Description,Amount\n11/01/2026,"Fee,-5', 'Date,Description,Amount\n11/01/2026,"Fee"x,-5', 'Date,Description,Amount\n11/01/2026,Fee,-5,unexpected', 'Date,Payee,Balance\n11/01/2026,Fee,50']) assert.throws(() => parseBankCsv(source));
  for (const amount of ['1e3', '1,2', 'NaN', 'Infinity', '1.001']) assert.throws(() => moneyToCents(amount));
  assert.equal(moneyToCents('($1,234.56)'), -123456);
  assert.equal(moneyToCents('0.29'), 29);
});
test('CSV export escapes spreadsheet formulas and embedded quotes', () => {
  const output = exportAccountingCsv(['Description', 'Amount'], [['=IMPORTXML("private")', 123], ['ordinary', -12]]);
  assert.ok(output.includes('"\'=IMPORTXML(""private"")"'));
  assert.ok(output.includes('"\'-12"'));
});


test('RBC CAD exports combine descriptions, preserve direction and reject foreign currency rows', () => {
  const csv = 'Account Type,Account Number,Transaction Date,Cheque Number,Description 1,Description 2,CAD$,USD$\nChequing,1234,2026-11-20,,Deposit,Venue payment,113.00,\nChequing,1234,2026-11-21,,Fee,Monthly,-12.50,';
  const rows = parseBankCsv(csv, {currency: 'CAD'});
  assert.deepEqual(rows.map(row => row.amountCents), [11300, -1250]);
  assert.equal(rows[0].description, 'Deposit · Venue payment');
  assert.throws(() => parseBankCsv(csv, {currency: 'USD'}), /USD transactions only/);
});
