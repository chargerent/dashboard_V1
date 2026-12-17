import {test, expect} from '@playwright/test';
import process from 'node:process';

const preview = process.env.PROVISION_PREVIEW_URL || '/portal/tests/fixtures/v1-provisioning.html';
const modeButton = (page, name) => page.getByRole('button', {name, exact: true});
const payload = async page => JSON.parse(await page.getByRole('dialog').locator('pre').textContent());

test('@desktop French V1 provisioning reviews and sends the same country, mode and rates', async ({page}) => {
  await page.goto(preview);
  await page.locator('select[name="provisionid"]').selectOption({index: 1});
  await expect(modeButton(page, 'UI')).toHaveClass(/bg-blue-600/);
  await modeButton(page, 'MEDIA').click();
  await expect(modeButton(page, 'MEDIA')).toHaveClass(/bg-blue-600/);
  await modeButton(page, 'UI').click();
  await expect(modeButton(page, 'UI')).toHaveClass(/bg-blue-600/);
  await page.locator('input[name="client"]').fill('CUSTOM CLIENT');
  await modeButton(page, 'France').click();
  await expect(modeButton(page, 'France')).toHaveClass(/bg-blue-600/);
  await expect(modeButton(page, 'EUR')).toHaveClass(/bg-blue-600/);
  await expect(page.locator('input[name="symbol"]')).toHaveValue('€');
  await expect(page.locator('input[name="city"]')).toHaveValue('PARIS');
  await expect(page.locator('input[name="client"]')).toHaveValue('CUSTOM CLIENT');
  await expect(page.getByText(/next available FR station ID/)).toBeVisible();
  await page.getByRole('button', {name: 'Provision Kiosk', exact: true}).click();
  const reviewed = await payload(page);
  expect(reviewed.info.country).toBe('FR');
  expect(reviewed.pricing.currency).toBe('EUR');
  expect(reviewed.ui.mode).toBe('UI');
  expect(reviewed.pricing.rate).toEqual([{time: 120, price: 5}, {time: 1440, price: 10}]);
  expect(reviewed).not.toHaveProperty('stationid');
  expect(reviewed.hardware).not.toHaveProperty('modversion');
  expect(reviewed.modules).toEqual({});
  await page.getByRole('dialog').getByRole('button', {name: 'confirm', exact: true}).click();
  const calls = await page.evaluate(() => window.provisionCommands);
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toBe('provision');
  expect(calls[0][5].kiosk).toEqual(reviewed);
});

test('country and lowercase hardware switches work on mobile and cancelling sends nothing', async ({page}) => {
  await page.goto(preview);
  await page.locator('select[name="provisionid"]').selectOption({index: 1});
  await modeButton(page, 'Canada').click();
  await expect(modeButton(page, 'CAN')).toHaveClass(/bg-blue-600/);
  await modeButton(page, 'US').first().click();
  // Country US and currency US are separate buttons.
  await expect(page.locator('input[name="city"]')).toHaveValue('Tarzana');
  await modeButton(page, 'off').click();
  await expect(modeButton(page, 'off')).toHaveClass(/bg-blue-600/);
  await modeButton(page, 'hours').click();
  await expect(modeButton(page, 'hours')).toHaveClass(/bg-blue-600/);
  await page.getByRole('button', {name: 'Provision Kiosk', exact: true}).click();
  expect((await payload(page)).hardware.audio).toBe('off');
  expect((await payload(page)).hardware.quarantine.unit).toBe('hours');
  await page.getByRole('dialog').getByRole('button', {name: 'cancel', exact: true}).click();
  await page.locator('input[name="dailyprice"]').fill('12');
  await page.getByRole('button', {name: 'Provision Kiosk', exact: true}).click();
  expect((await payload(page)).pricing.rate).toEqual([{time: 120, price: 5}, {time: 1440, price: 12}]);
  expect(await page.evaluate(() => window.provisionCommands)).toEqual([]);
});

test('@desktop Ready waits for the device confirmation and keeps the setup visible', async ({page}) => {
  await page.goto(preview);
  await page.locator('select[name="provisionid"]').selectOption({index: 1});
  await page.getByRole('button', {name: 'Provision Kiosk', exact: true}).click();
  const reviewed = await payload(page);
  expect(reviewed.ui.languages.schemaVersion).toBe(2);
  expect(reviewed.ui.profileId).toBe('fixture');
  await page.getByRole('dialog').getByRole('button', {name: 'confirm', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Setting up kiosk'})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Ready', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Waiting for kiosk confirmation…'})).toBeDisabled();
  await page.evaluate(() => {window.provisionState = 'awaiting_ack';});
  await expect(page.getByRole('heading', {name: 'Ready', exact: true})).toHaveCount(0);
  await page.evaluate(() => {window.provisionState = 'ready';});
  await expect(page.getByRole('heading', {name: 'Ready', exact: true})).toBeVisible({timeout: 10000});
  expect(await page.evaluate(() => window.provisionCommands.length)).toBe(1);
});
