/* global document, innerWidth */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from '@playwright/test';
import {renderReceiptPage} from '../functions/receiptPage.mjs';

test('online, offline and forwarded receipts show the same transaction ending while retaining the full signed URL', async t => {
  const browser = await chromium.launch({headless:true,channel:'chrome'});
  t.after(() => browser.close());
  const output = process.env.TRANSACTION_REFERENCE_QA_DIR;
  if (output) await mkdir(output, {recursive:true});
  const localTransactionId = '798ea2ba-ef05-4ab6-83bc-a17b2c3d4e5f';
  const offlineId = `local_${'a'.repeat(64)}`;
  for (const [name, transactionId, status, state, language] of [
    ['online', 'pi_onlinePayment123', 'renting', 'authorized', 'en'],
    ['offline', offlineId, 'renting', 'pending', 'fr'],
    ['forwarded-return', offlineId, 'returned', 'settled', 'es'],
    ['returned-hold', 'pi_returnedHold', 'returned', 'settled', 'en'],
    ['reserved-reference', 'pi_reservedReference', 'renting', 'authorized', 'en'],
  ]) {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    try {
      const apiUrl = `/api/receipts/${transactionId}?key=rental.signature`;
      const receipt = {transactionId, localTransactionId, status, currency:'usd',
        ...(name === 'reserved-reference' ? {customerReference:'R1234567'} : {}),
        rentedAt:'2026-10-18T12:00:00Z', returnedAt:status === 'returned' ? '2026-10-18T13:00:00Z' : null,
        updatedAt:'2026-10-18T13:00:00Z', brand:{name:'Chargerent'},
        station:{id:'US8012',name:'Test venue'}, returnStation:{id:'US8012',name:'Test venue'},
        payment:{state,upfrontKind:'hold',upfrontCents:100,finalChargeCents:0,releasedCents:status === 'returned' ? 100 : 0,
          collectedOffline:name === 'offline'}, pricingLines:['Return your charger to any available slot.']};
      const html = renderReceiptPage({transactionId,apiUrl,receipt,language,preview:true});
      const url = `https://receipt.example/receipt/${transactionId}?key=rental.signature`;
      await page.route('https://receipt.example/**', route => route.fulfill({contentType:'text/html',body:html}));
      await page.goto(url);
      assert.equal(await page.locator('#transaction').textContent(), name === 'reserved-reference' ? 'R1234567' : '7B2C3D4E5F');
      assert.equal(page.url(), url);
      if (name === 'returned-hold') {assert.match(await page.locator('#payment-details').innerText(), /Card hold/);assert.doesNotMatch(await page.locator('#payment-details').innerText(), /Initial payment/);}
      assert.equal(await page.locator('#heading').textContent() !== 'Receipt unavailable', true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator('#save').count(), 1);
      await page.emulateMedia({media:'print'});
      assert.equal(await page.locator('#transaction').isVisible(), true);
      await page.emulateMedia({media:'screen'});
      if (output) await page.screenshot({path:join(output,`receipt-${name}.png`),fullPage:true});
    } finally {await page.close();}
  }
});
