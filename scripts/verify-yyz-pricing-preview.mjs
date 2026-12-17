/* global document */
// Local browser fixtures only: no live writes, payment requests or kiosk control.
import {chromium, expect} from '@playwright/test';
import {mkdir, writeFile} from 'node:fs/promises';
const output = 'output/yyz-pricing-20261217';
await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'chrome'});
const context = await browser.newContext({viewport: {width: 1400, height: 1050}});
const errors = [], financialRequests = [];
context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
context.on('request', request => {
  if (/stripe\.com|\/api\/mobile-checkout|\/v1\/checkouts/.test(request.url())) financialRequests.push(request.url().split('?')[0]);
});
try {
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4319/portal/tests/fixtures/qr-checkout-customizer.html?profile=yyz');
  await page.getByRole('button', {name: 'Pricing', exact: true}).click();
  await expect(page.getByLabel('QR profile country')).toHaveValue('CA');
  await page.getByRole('button', {name: 'Customize landing page', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Preview pricing station')).toHaveValue('CA8007');
  await expect(dialog.getByLabel('Rate presentation')).toHaveValue('free-day');
  const frame = page.frameLocator('iframe[title="QR landing page live preview"]');
  await expect(frame.getByText('FREE battery rental', {exact: true})).toBeVisible();
  await expect(frame.getByText(/\$35\.00 temporary card hold/)).toBeVisible();
  await expect(frame.getByText('Return deadline: 24 hours', {exact: true})).toBeVisible();
  await expect(frame.getByText('Station CA8007', {exact: false})).toBeVisible();
  await expect(frame.getByText('Saved station rates', {exact: false})).toBeVisible();
  await page.screenshot({path: output + '/yyz-profile-en.png', fullPage: true});
  await frame.getByRole('button', {name: 'Français', exact: true}).click();
  await expect(frame.getByText('Location de batteries GRATUITE', {exact: true})).toBeVisible();
  await expect(frame.getByText(/caution temporaire de 35,00/)).toBeVisible();
  await expect(frame.getByText('Délai de retour : 24 heures', {exact: true})).toBeVisible();
  await page.screenshot({path: output + '/yyz-profile-fr.png', fullPage: true});
  const read = await (await fetch('http://127.0.0.1:4320/fixture-api', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name: 'qrCheckout_getProfile', data: {scope: 'client', targetId: 'SDI', country: 'CA'}})})).json();
  const station = read.result.previewStations[0], profile = read.result.profile;
  async function send(candidate) {
    await page.evaluate(data => document.querySelector('iframe').contentWindow.postMessage(data, 'http://127.0.0.1:4318'),
      {type: 'chargerent-qr-preview', country: 'CA', profile, station: candidate});
  }
  const changed = structuredClone(station); changed.pricing.capCents = changed.pricing.authorizationCents = 4200;
  await send(changed); await expect(frame.getByText(/caution temporaire de 42,00/)).toBeVisible();
  const invalid = structuredClone(station); invalid.pricing.capCents = -1;
  await send(invalid); await expect(frame.getByText(/caution temporaire de 42,00/)).toBeVisible();
  const paid = structuredClone(station); paid.pricing.tiers = [{minutes: 1440, cents: 600}];
  await send(paid); await expect(frame.getByText('Location de batteries GRATUITE', {exact: true})).toHaveCount(0);
  await expect(frame.getByText(/6,00/).first()).toBeVisible();
  await send({...station, pricing: null});
  await expect(frame.getByRole('button', {name: 'Louer un chargeur', exact: true})).toHaveCount(0);
  await send(station); await expect(frame.getByText(/caution temporaire de 35,00/)).toBeVisible();
  const us = await (await fetch('http://127.0.0.1:4320/qrCheckout_publicPage?stationId=US0000')).json();
  if (us.station.pricing.hourlyCents !== 300 || us.profile.appearance.pricingDisplay !== 'rate-table') throw Error('US profile changed.');
  const saved = await context.newPage();
  await saved.goto('http://127.0.0.1:4318/r/preview?station=CA8007');
  await expect(saved.getByText('FREE battery rental', {exact: true})).toBeVisible();
  await expect(saved.getByText('Station CA8007', {exact: false})).toBeVisible();
  await expect(saved.getByText(/\$35\.00 temporary card hold/)).toBeVisible();
  if (errors.length || financialRequests.length) throw Error(JSON.stringify({errors, financialRequests}));
  const result = {passed: true, actualYyzPricing: true, englishFrench: true, selectedStationPreserved: true,
    overrideAmountsRespected: true, paidPlansNeverLabeledFree: true, invalidPricingNeverUsesDemo: true,
    savedPreviewUsesStationRates: true, usProfileUnchanged: true, errors, financialRequests};
  await writeFile(output + '/browser-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {await browser.close();}
