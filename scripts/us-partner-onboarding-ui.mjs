/* global document, window */
// UI validation uses intercepted API responses and creates no live records.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from '@playwright/test';
const base = process.argv[2] || 'http://127.0.0.1:5187/portal/';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Use a local preview for this fixture.');
await mkdir('tmp/pdfs/cynamon-onboarding-20261204', {recursive: true});
const browser = await chromium.launch({headless: true, channel: 'chrome'});
try {
  const page = await browser.newPage({viewport: {width: 1365, height: 1000}});
  let status = {flow: 'us_existing_agreement_v1', countryCode: 'US', currency: 'USD', contractingEntity: 'Ocharge LLC', contactName: 'Dr. Cynamon Murphy-Bosley', clientId: 'CYNVOE', username: 'cynvoe', territory: 'United States and international opportunities worldwide', commissionPercent: 20, profile: {legalName: 'CynVoe Enterprises, LLC'}, profileStatus: 'not_started', agreement: {status: 'fully_executed', title: 'Chargerent Regional Representative Agreement', agreementUrl: 'https://storage.example/executed.pdf'}, payout: {status: 'not_started', ready: false}, activation: {status: 'not_ready'}};
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*partnerOnboarding_*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    const input = route.request().postDataJSON().data;
    if (name === 'partnerOnboarding_submitProfile') status = {...status, profile: input, profileStatus: 'complete'};
    await route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({result: status})});
  });
  await page.goto(`${base}?partnerInvite=${'b'.repeat(64)}`);
  await page.getByRole('heading', {name: 'US Partner Onboarding'}).waitFor();
  for (const [label, value] of [['Business telephone', '602-388-9760'], ['Business address', '221 E. Indianola Ave.'], ['City', 'Phoenix'], ['US state (two letters)', 'AZ'], ['ZIP code', '85012'], ['Authorized signer full name', 'Cynamon Murphy-Bosley'], ['Authorized signer title', 'Founder and CEO']]) await page.getByLabel(label, {exact: true}).fill(value);
  await page.screenshot({path: 'tmp/pdfs/cynamon-onboarding-20261204/us-onboarding-desktop.png', fullPage: true});
  await page.getByRole('button', {name: 'Save business details'}).click();
  await page.getByRole('button', {name: 'Set up payouts with Stripe'}).waitFor();
  status = {...status, payout: {status: 'complete', ready: true}};
  await page.getByRole('button', {name: 'Refresh status'}).click();
  await page.getByRole('heading', {name: 'Ready for Chargerent review'}).waitFor();
  await page.setViewportSize({width: 390, height: 844});
  await page.screenshot({path: 'tmp/pdfs/cynamon-onboarding-20261204/us-onboarding-mobile.png', fullPage: true});
  const width = await page.evaluate(() => ({scroll: document.documentElement.scrollWidth, viewport: window.innerWidth}));
  assert.ok(width.scroll <= width.viewport, 'Mobile page must fit the viewport');
  status = {...status, activation: {status: 'active'}};
  await page.reload();
  await page.getByRole('heading', {name: 'Your dashboard is ready'}).waitFor();
  assert.deepEqual(errors, []);
  console.log('US desktop/mobile profile, payout status, administrator review, and dashboard screens passed. No live records created.');
} finally { await browser.close(); }
