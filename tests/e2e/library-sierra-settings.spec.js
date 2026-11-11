import {test, expect} from '@playwright/test';
const fixture = '/portal/tests/fixtures/client-station-workspace.html';
const tabs = page => page.getByRole('navigation', {name: 'Profile device sections'});
async function open(page, suffix = '?sierra=1') {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture + suffix);
  await expect(tabs(page)).toBeVisible();
  return errors;
}
async function selectIntegration(page) {
  await tabs(page).getByRole('button', {name: 'Station settings', exact: true}).click();
  await page.getByRole('navigation', {name: 'Station settings sections'}).getByRole('button', {name: 'Pricing', exact: true}).click();
  await page.getByRole('group', {name: 'Checkout options', exact: true}).getByRole('checkbox', {name: 'Barcode', exact: true}).check();
  await page.getByRole('checkbox', {name: 'Add Sierra SIP2 integration', exact: true}).check();
  await tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Sierra SIP2 integration', exact: true})).toBeVisible();
}

test('Sierra switch lives inside the Barcode card and saves only the client integration @desktop', async ({page}) => {
  const errors = await open(page);
  await expect(page.getByRole('checkbox', {name: 'Add Sierra SIP2 integration'})).toHaveCount(0);
  await selectIntegration(page);
  await expect(page.getByText('Setup pending', {exact: true})).toBeVisible();
  await page.reload();
  await expect(tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true})).toBeVisible();
  await tabs(page).getByRole('button', {name: 'Station settings', exact: true}).click();
  await page.getByRole('navigation', {name: 'Station settings sections'}).getByRole('button', {name: 'Pricing', exact: true}).click();
  const cards = page.getByRole('group', {name: 'Checkout options', exact: true});
  await expect(cards.getByRole('checkbox', {name: 'Barcode', exact: true})).not.toBeChecked();
  await cards.getByRole('checkbox', {name: 'Barcode', exact: true}).check();
  await expect(cards.locator('[data-checkout-card="barcode"]').getByRole('checkbox', {name: 'Add Sierra SIP2 integration'})).toBeChecked();
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Sierra configuration remains scoped to the selected client @desktop', async ({page}) => {
  const errors = await open(page); await selectIntegration(page);
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await expect(tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true})).toHaveCount(0);
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await expect(tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true})).toBeVisible();
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  expect(errors).toEqual([]);
});

test('connection drafts survive tab and client switching and save only through the library service @desktop', async ({page}) => {
  const errors = await open(page); await selectIntegration(page);
  await page.getByLabel('Sierra host', {exact: true}).fill('sierra.library.org');
  await page.getByLabel('Sierra port', {exact: true}).fill('45550');
  await page.getByLabel('Institution ID (AO)', {exact: true}).fill('SMCL');
  await page.getByLabel('Current location (AP)', {exact: true}).fill('III');
  await page.getByLabel('SIP2 login (CN)', {exact: true}).fill('selfcheck');
  await page.getByLabel('Login secret reference', {exact: true}).fill('projects/node-red-alerts/secrets/sierra-login/versions/latest');
  await page.getByLabel('Connector HTTPS endpoint', {exact: true}).fill('https://connector.example.org/');
  await tabs(page).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true}).click();
  await expect(page.getByLabel('Sierra host', {exact: true})).toHaveValue('sierra.library.org');
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await expect(tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true})).toHaveCount(0);
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true}).click();
  await expect(page.getByLabel('Sierra host', {exact: true})).toHaveValue('sierra.library.org');
  await page.getByRole('button', {name: 'Save connection settings', exact: true}).click();
  await expect(page.getByText(/Connection settings saved/)).toBeVisible();
  const writes = await page.evaluate(() => window.sierraWrites);
  expect(writes.map(write => write.action)).toEqual(['select', 'save']);
  expect(writes[1]).toMatchObject({clientId: 'CLIENT', settings: {sip2: {host: 'sierra.library.org', port: '45550', institutionId: 'SMCL'}, enabled: false}});
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  await page.screenshot({path: '.codex-tmp/library-sierra/connection-desktop.png', fullPage: true});
  expect(errors).toEqual([]);
});

test('pool imports retain leading zeroes, validate duplicates and keep unsaved connection changes @desktop', async ({page}) => {
  const errors = await open(page); await selectIntegration(page);
  await page.getByLabel('Sierra host', {exact: true}).fill('unsaved.library.org');
  const barcodes = page.getByLabel('Add library-issued item barcodes', {exact: true});
  await barcodes.fill('00000001\n00000001');
  await expect(page.getByRole('button', {name: 'Add barcodes to pool'})).toBeDisabled();
  await barcodes.fill('00000001\n00000002,39041121576994');
  await page.getByRole('button', {name: 'Add barcodes to pool'}).click();
  await expect(page.getByText(/3 barcodes processed/)).toBeVisible();
  await expect(barcodes).toHaveValue('');
  await expect(page.getByLabel('Sierra host', {exact: true})).toHaveValue('unsaved.library.org');
  const writes = await page.evaluate(() => window.sierraWrites);
  expect(writes.at(-1)).toMatchObject({action: 'import', clientId: 'CLIENT', catalogState: 'test', barcodes: ['00000001', '00000002', '39041121576994']});
  await page.getByRole('checkbox', {name: 'Automatically assign barcodes to new chargers'}).check();
  await page.getByRole('group', {name: 'Stations allowed to allocate barcodes'}).getByRole('checkbox', {name: 'US8012', exact: true}).check();
  await page.getByRole('button', {name: 'Save allocation settings'}).click();
  await expect(page.getByText(/Barcode allocation settings saved/)).toBeVisible();
  expect((await page.evaluate(() => window.sierraWrites)).at(-1)).toMatchObject({action: 'pool', enabled: true, stationIds: ['US8012']});
  expect(errors).toEqual([]);
});

test('save failures keep the draft and allow an explicit reload @desktop', async ({page}) => {
  const errors = await open(page); await selectIntegration(page);
  await page.getByLabel('Sierra host', {exact: true}).fill('my-unsaved.library.org');
  await page.evaluate(() => {window.failSierraAction = true;});
  await page.getByRole('button', {name: 'Save connection settings'}).click();
  await expect(page.getByRole('alert')).toContainText('Library settings changed');
  await expect(page.getByLabel('Sierra host', {exact: true})).toHaveValue('my-unsaved.library.org');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', {name: 'Reload Sierra settings', exact: true}).click();
  await expect(page.getByLabel('Sierra host', {exact: true})).toHaveValue('');
  expect(errors).toEqual([]);
});

test('kiosk pricing saves barcode availability separately from the client integration @desktop', async ({page}) => {
  const errors = await open(page, '?sierra=1');
  await page.getByRole('navigation', {name: 'Station settings sections'}).getByRole('button', {name: 'Pricing', exact: true}).click();
  const cards = page.getByRole('group', {name: 'Checkout options', exact: true});
  await cards.getByRole('checkbox', {name: 'Barcode', exact: true}).check();
  await expect(cards.getByRole('checkbox', {name: 'Credit card', exact: true})).toBeChecked();
  await page.getByRole('checkbox', {name: 'Add Sierra SIP2 integration'}).check();
  await expect(tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Save Pricing', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.stationWrites.length)).toBe(1);
  expect((await page.evaluate(() => window.stationWrites))[0].data.kiosk.pricing).toMatchObject({barcodeCheckout: true, touch: true, offline: false});
  expect((await page.evaluate(() => window.stationWrites))[0].data.kiosk.pricing).not.toHaveProperty('sierra');
  expect(errors).toEqual([]);
});

test('client editors can add barcodes to an existing pool and cannot change connection or station access @desktop', async ({page}) => {
  const errors = await open(page, '?sierra=existing&role=viewer');
  await tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true}).click();
  await expect(page.getByLabel('Sierra host', {exact: true})).toBeDisabled();
  await expect(page.getByRole('checkbox', {name: 'Automatically assign barcodes to new chargers'})).toBeDisabled();
  await page.getByLabel('Add library-issued item barcodes', {exact: true}).fill('0000001234');
  await expect(page.getByRole('button', {name: 'Add barcodes to pool'})).toBeEnabled();
  await page.getByRole('button', {name: 'Add barcodes to pool'}).click();
  await expect(page.getByText(/1 barcode processed/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('Sierra settings and pool controls fit a narrow screen', async ({page}) => {
  const errors = await open(page, '?sierra=existing');
  await tabs(page).getByRole('button', {name: 'Sierra SIP2', exact: true}).click();
  await page.getByLabel('Add library-issued item barcodes', {exact: true}).fill('0000001234');
  await expect(page.getByRole('button', {name: 'Add barcodes to pool'})).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path: '.codex-tmp/library-sierra/settings-mobile.png', fullPage: true});
  expect(errors).toEqual([]);
});
