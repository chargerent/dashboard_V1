import {test, expect} from '@playwright/test';

const fixture = '/portal/tests/fixtures/dashboard-name-visibility.html';
const preview = page => page.getByRole('region', {name: 'Client dashboard preview'});
const features = page => page.getByRole('button', {name: 'Features', exact: true});

for (const suffix of ['', ' @desktop']) {
  test(`Location and Place switches independently control client names${suffix}`, async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(fixture);
    await features(page).click();
    const location = page.getByRole('checkbox', {name: 'Location', exact: true});
    const place = page.getByRole('checkbox', {name: 'Place', exact: true});
    await expect(location).toBeChecked();
    await expect(place).toBeChecked();
    await expect(preview(page).getByRole('heading', {name: 'Test venue', exact: true})).toBeVisible();
    await expect(preview(page).getByText('Test venue - North entrance', {exact: true})).toBeVisible();
    await location.locator('xpath=ancestor::label').click();
    await expect(preview(page).getByRole('heading', {name: 'Test venue', exact: true})).toHaveCount(0);
    await expect(preview(page).getByText('North entrance', {exact: true})).toBeVisible();
    await place.locator('xpath=ancestor::label').click();
    await expect(preview(page).getByText('North entrance', {exact: true})).toHaveCount(0);
    await expect(preview(page).getByRole('heading', {name: 'US8012', exact: true})).toBeVisible();
    await expect(preview(page).getByText('123 Test Street', {exact: false})).toBeVisible();
    await location.locator('xpath=ancestor::label').click();
    await expect(preview(page).locator('[data-kiosk-location-row="US8012"]')).toHaveText('Test venue');
    await place.locator('xpath=ancestor::label').click();
    await expect(preview(page).getByRole('heading', {name: 'Test venue', exact: true})).toBeVisible();
    await expect(preview(page).getByText('Test venue - North entrance', {exact: true})).toBeVisible();
    expect(await page.evaluate(() => window.permissionWrites)).toEqual([
      {uid: 'fixture-client', type: 'features', key: 'location', value: false},
      {uid: 'fixture-client', type: 'features', key: 'place', value: false},
      {uid: 'fixture-client', type: 'features', key: 'location', value: true},
      {uid: 'fixture-client', type: 'features', key: 'place', value: true},
    ]);
    expect(errors).toEqual([]);
  });
}

test('Place remains hidden when Station ID is also hidden @desktop', async ({page}) => {
  await page.goto(fixture + '?noStationId=1');
  await features(page).click();
  await expect(preview(page).getByRole('heading', {name: 'Test venue - North entrance', exact: true})).toBeVisible();
  await page.getByRole('checkbox', {name: 'Place', exact: true}).locator('xpath=ancestor::label').click();
  await expect(preview(page).getByText(/North entrance/)).toHaveCount(0);
  await expect(preview(page).getByRole('heading', {name: 'Test venue', exact: true})).toHaveCount(2);
  await expect(preview(page).getByRole('heading', {name: 'US8012', exact: true})).toHaveCount(0);
  await page.getByRole('checkbox', {name: 'Place', exact: true}).locator('xpath=ancestor::label').click();
  await expect(preview(page).getByRole('heading', {name: 'Test venue - North entrance', exact: true})).toBeVisible();
});

test('edit mode keeps explicit false values through Save @desktop', async ({page}) => {
  await page.goto(fixture);
  await page.getByRole('button', {name: 'Edit Client', exact: true}).click();
  await features(page).click();
  await page.getByRole('checkbox', {name: 'Location', exact: true}).locator('xpath=ancestor::label').click();
  await page.getByRole('checkbox', {name: 'Place', exact: true}).locator('xpath=ancestor::label').click();
  await page.getByRole('button', {name: 'Save', exact: true}).click();
  await features(page).click();
  await expect(page.getByRole('checkbox', {name: 'Location', exact: true})).not.toBeChecked();
  await expect(page.getByRole('checkbox', {name: 'Place', exact: true})).not.toBeChecked();
  await expect(preview(page).getByText('Test venue', {exact: true})).toHaveCount(0);
  await expect(preview(page).getByText('North entrance', {exact: true})).toHaveCount(0);
});

test('new client form exposes both names enabled by default @desktop', async ({page}) => {
  await page.goto(fixture + '?create=1');
  await features(page).click();
  await expect(page.getByRole('checkbox', {name: 'Location', exact: true})).toBeChecked();
  await expect(page.getByRole('checkbox', {name: 'Place', exact: true})).toBeChecked();
});
