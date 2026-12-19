import {test, expect} from '@playwright/test';

test('partner profile saves Canada-only access and supports both countries or no access @desktop', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/portal/tests/fixtures/partner-support-access.html');
  await page.getByTitle('edit_client').click();
  const canada = page.getByRole('checkbox', {name: /Canada/});
  const us = page.getByRole('checkbox', {name: /United States/});
  await expect(us).toBeChecked();
  await expect(canada).not.toBeChecked();
  await us.uncheck();
  await expect(page.getByText('No support access', {exact: true})).toBeVisible();
  await canada.check();
  await page.screenshot({path: 'output/support-partner-isolation-20261219/profile-canada.png', fullPage: true});
  await page.getByRole('button', {name: /save/i}).click();
  await expect(page.getByLabel('Saved support numbers')).toHaveText('["+13655443855"]');
  await expect(page.getByText('Customer service: Canada', {exact: true})).toBeVisible();
  await page.getByTitle('edit_client').click();
  await expect(canada).toBeChecked();
  await expect(us).not.toBeChecked();
  await us.check();
  await page.getByRole('button', {name: /save/i}).click();
  await expect(page.getByLabel('Saved support numbers')).toHaveText('["+13655443855","+19179939355"]');
  await page.getByTitle('edit_client').click();
  await canada.uncheck();
  await us.uncheck();
  await page.getByRole('button', {name: /save/i}).click();
  await expect(page.getByLabel('Saved support numbers')).toHaveText('[]');
  await expect(page.getByText('Customer service: No support access', {exact: true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('partner country changes can be cancelled and individual numbers are preserved', async ({page}) => {
  await page.goto('/portal/tests/fixtures/partner-support-access.html');
  await page.getByTitle('edit_client').click();
  await page.getByText('Manage individual support numbers', {exact: true}).click();
  const input = page.getByLabel('Assigned support phone numbers');
  await input.fill('+1 917 993 9355, +33 1 87 65 43 21');
  await page.getByRole('checkbox', {name: /Canada/}).check();
  await expect(input).toHaveValue('+19179939355, +33187654321, +13655443855');
  await page.getByRole('button', {name: /cancel/i}).click();
  await page.getByTitle('edit_client').click();
  await expect(page.getByRole('checkbox', {name: /Canada/})).not.toBeChecked();
  await expect(page.getByRole('checkbox', {name: /United States/})).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
