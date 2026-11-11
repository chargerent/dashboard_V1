import {test, expect} from '@playwright/test';

const preview = '/portal/tests/fixtures/station-branding.html';
const appFixture = '/portal/tests/fixtures/app-profile-publishing.html';
const tabs = page => page.getByRole('navigation', {name: 'Profile device sections'});
const openBranding = async page => tabs(page).getByRole('button', {name: 'Brand', exact: true}).click();
const choice = page => page.getByLabel('Station owner brand', {exact: true});

test('@desktop owner branding is a shared tab beside Campaigns and stays out of station cards', async ({page}) => {
  await page.goto(preview);
  await expect(page.locator('[data-station-card] select')).toHaveCount(0);
  const labels = await tabs(page).getByRole('button').allTextContents();
  expect(labels.indexOf('Brand')).toBe(labels.indexOf('Campaigns') + 1);
  await openBranding(page);
  await expect(choice(page)).toBeEnabled();
  await expect(choice(page)).toHaveValue('chargerent');
  await expect(page.getByText('One owner brand for all 3 kiosks assigned to MIXED SAMPLE.', {exact: false})).toBeVisible();
  await choice(page).selectOption('eventcharging');
  await expect(page.getByText('Brand selection saved in this browser.', {exact: false})).toBeVisible();
  const logo = page.getByRole('img', {name: 'Event Charging logo', exact: true});
  await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('button', {name: /^Publish /})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Save draft', exact: true})).toHaveCount(0);
  await page.reload(); await openBranding(page);
  await expect(choice(page)).toHaveValue('eventcharging');
  await expect(page.getByRole('img', {name: 'Event Charging station background', exact: true})).toBeVisible();
  await page.screenshot({path: '.codex-tmp/checkout-methods/shared-branding.png', fullPage: true});
});

test('@desktop a shared brand updates both app kiosk previews, stays isolated by client and never writes stations', async ({page}) => {
  await page.goto(appFixture);
  await openBranding(page);
  await choice(page).selectOption('chargedrops');
  await tabs(page).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  const kioskSelect = page.getByRole('combobox', {name: 'Preview kiosk', exact: true});
  for (const id of ['US8012', 'US8013']) {
    await kioskSelect.selectOption(id);
    await expect(page.locator('[data-testid="stripe-preview-media"] [data-station-brand="chargedrops"]')).toBeVisible();
  }
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await openBranding(page);
  await expect(choice(page)).toHaveValue('chargerent');
  await choice(page).selectOption('eventcharging');
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await openBranding(page);
  await expect(choice(page)).toHaveValue('chargedrops');
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
  expect(await page.evaluate(() => window.profileCommands)).toEqual([]);
});

test('@desktop mixed existing owner brands require one explicit shared choice', async ({page}) => {
  await page.goto(appFixture + '?mixedBrands=1');
  await openBranding(page);
  await expect(choice(page)).toHaveValue('');
  await expect(page.getByText('These kiosks currently use different owner brands.', {exact: false})).toBeVisible();
  await choice(page).selectOption('eventcharging');
  await expect(page.getByRole('img', {name: 'Event Charging station background', exact: true})).toBeVisible();
  await expect(page.getByText('These kiosks currently use different owner brands.', {exact: false})).toHaveCount(0);
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});

test('@desktop local branding remains usable if storage is unavailable and station-only editors cannot change brands', async ({page}) => {
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem, setItem = Storage.prototype.setItem;
    Storage.prototype.getItem = function(key) {
      if (key.startsWith('chargerent:client-brand:')) throw new Error('Unavailable');
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('chargerent:client-brand:')) throw new Error('Unavailable');
      return setItem.call(this, key, value);
    };
  });
  await page.goto(appFixture); await openBranding(page);
  await choice(page).selectOption('eventcharging');
  await expect(choice(page)).toHaveValue('eventcharging');
  await expect(page.getByText('The branding draft could not be loaded or saved.', {exact: false})).toBeVisible();
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
  await page.goto('/portal/tests/fixtures/client-station-workspace.html?role=editor');
  await expect(page.getByRole('navigation', {name: 'Station settings sections'})).toBeVisible();
  await expect(tabs(page).getByRole('button', {name: 'Brand', exact: true})).toHaveCount(0);
});
