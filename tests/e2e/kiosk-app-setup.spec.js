import {test, expect} from '@playwright/test';
const fixture = '/portal/tests/fixtures/kiosk-app-setup.html';
const next = page => page.getByRole('button', {name: 'Continue', exact: true}).click();
async function chooseHardware(page, {connection = 'Direct connection to modules', machine = 'Besiter', market = 'US', station = 'US8010'} = {}) {
  await page.getByRole('button', {name: new RegExp(`^${connection}`)}).click(); await next(page);
  await page.getByRole('button', {name: new RegExp(`^${machine} `)}).click(); await next(page);
  await page.getByRole('group', {name: 'Filter stations by country'}).getByRole('button', {name: market, exact: true}).click();
  await page.getByLabel('Setup station').selectOption(station); await next(page);
}
async function connectScreen(page, terminal = 'Stripe M2') {
  await page.getByRole('button', {name: new RegExp(`^${terminal}`)}).click(); await next(page);
  if (terminal.startsWith('Stripe')) await chooseTestAccount(page);
  await page.getByRole('button', {name: 'Create enrollment code', exact: true}).click();
  await expect(page.getByText('123456', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: 'Simulate screen enrollment', exact: true}).click(); await next(page);
}
async function chooseTestAccount(page) {
  await expect(page.getByRole('heading', {name: 'Choose the Stripe account', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: /^Test Stripe account/}).click();
  await next(page);
}

test('guided direct Besiter setup provisions M2 and waits for reader and module reports @desktop', async ({page}) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture);
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await chooseHardware(page); await connectScreen(page);
  const requests = await page.evaluate(() => window.setupRequests);
  expect(requests[0].data.setup).toEqual({connectionMode: 'direct', hardwareVendor: 'besiter', paymentTerminal: 'stripe_m2', stripeMode: 'test'});
  await page.getByRole('button', {name: 'Provision Stripe M2', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Finish app setup', exact: true})).toBeDisabled();
  const assignment = await page.evaluate(() => window.setupRequests.at(-1));
  expect(assignment.data.terminalEnabled).toBe(true); expect(assignment.data.setup.paymentTerminal).toBe('stripe_m2');
  await page.getByRole('button', {name: 'Simulate kiosk confirmation'}).click();
  await expect(page.getByRole('button', {name: 'Finish app setup', exact: true})).toBeEnabled();
  await page.screenshot({path: '/tmp/chargerent-kiosk-setup-desktop.png', fullPage: true});
  await page.getByRole('button', {name: 'Simulate reader offline'}).click();
  await expect(page.getByRole('button', {name: 'Finish app setup', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: 'Simulate stale inventory'}).click();
  await expect(page.getByRole('button', {name: 'Finish app setup', exact: true})).toBeDisabled();
  expect(errors).toEqual([]);
});

test('remote control shows all stations and explains the Lita connection requirement @desktop', async ({page}) => {
  await page.goto(fixture); await page.getByRole('button', {name: /^Remote control of a station/}).click(); await next(page);
  await expect(page.getByRole('button', {name: /^Lita /})).toBeDisabled();
  await page.getByRole('button', {name: /^Besiter /}).click(); await next(page);
  await expect(page.getByLabel('Setup station').locator('option')).toHaveCount(8);
  await page.getByLabel('Setup station').selectOption('US8010');
  await expect(page.getByRole('status')).toContainText('configured for Direct control');
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByLabel('Setup station').selectOption('US8015'); await next(page); await connectScreen(page);
  expect((await page.evaluate(() => window.setupRequests[0])).data.setup.connectionMode).toBe('remote');
});

test('occupied stations stay visible and French WisePad setup requires live-charge acknowledgment @desktop', async ({page}) => {
  await page.goto(fixture); await page.getByRole('button', {name: /^Direct connection/}).click(); await next(page);
  await page.getByRole('button', {name: /^Besiter /}).click(); await next(page);
  await page.getByLabel('Setup station').selectOption('US8012');
  await expect(page.getByRole('status')).toContainText('Already assigned to another screen');
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByRole('group', {name: 'Filter stations by country'}).getByRole('button', {name: 'FR', exact: true}).click();
  await page.getByLabel('Setup station').selectOption('FR8011'); await next(page);
  await page.getByRole('button', {name: /^Stripe M2/}).click();
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: /^Stripe WisePad 3/}).click(); await next(page);
  await expect(page.getByRole('heading', {name: 'Choose the Stripe account', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: /^Live Stripe account/}).click();
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByRole('checkbox', {name: /I understand/}).check(); await next(page);
  await page.getByRole('button', {name: 'Create enrollment code', exact: true}).click(); await page.getByRole('button', {name: 'Simulate screen enrollment'}).click(); await next(page);
  await page.getByRole('button', {name: 'Provision Stripe WisePad 3', exact: true}).click();
  const requests = await page.evaluate(() => window.setupRequests);
  expect(requests[0].data.setup.stripeMode).toBe('live');
  expect(requests.at(-1).data.setup.paymentTerminal).toBe('bbpos_wisepad3');
  expect(requests.at(-1).data.stripeMode).toBe('live');
});

test('all stations remain listed across markets and unconfigured US8013 explains its required setup @desktop', async ({page}) => {
  await page.goto(fixture); await page.getByRole('button', {name: /^Direct connection/}).click(); await next(page);
  await page.getByRole('button', {name: /^Besiter /}).click(); await next(page);
  await expect(page.getByLabel('Setup station').locator('option')).toHaveCount(8);
  await page.getByLabel('Setup station').selectOption('US8013');
  await expect(page.getByRole('status')).toContainText('Module connection is not configured');
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByLabel('Setup station').selectOption('US6001');
  await expect(page.getByRole('status')).toContainText('configured as Lita');
  await page.getByLabel('Setup station').selectOption('FR8011');
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeEnabled();
  const filter = page.getByRole('group', {name: 'Filter stations by country'});
  await expect(filter.getByRole('button', {name: 'All', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await filter.getByRole('button', {name: 'US', exact: true}).click();
  await expect(page.getByLabel('Setup station').locator('option')).toHaveCount(6);
  await expect(page.getByLabel('Setup station')).toHaveValue('');
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeDisabled();
  await page.getByLabel('Setup station').selectOption('US8012');
  await expect(page.getByRole('status')).toContainText('Already assigned to another screen');
  await filter.getByRole('button', {name: 'CA', exact: true}).click();
  await expect(page.getByLabel('Setup station').locator('option')).toHaveCount(2);
  await page.getByLabel('Setup station').selectOption('CA8011');
  await expect(page.getByRole('button', {name: 'Continue', exact: true})).toBeEnabled();
  await filter.getByRole('button', {name: 'FR', exact: true}).click();
  await expect(page.getByLabel('Setup station').locator('option')).toHaveCount(2);
  await filter.getByRole('button', {name: 'All', exact: true}).click();
  await expect(page.getByLabel('Setup station').locator('option')).toHaveCount(8);
  expect(await page.evaluate(() => window.setupRequests)).toHaveLength(0);
});

test('Lita and Nayax choices persist while unavailable Nayax activation stays pending @desktop', async ({page}) => {
  await page.goto(fixture); await chooseHardware(page, {machine: 'Lita', station: 'US6001'}); await connectScreen(page, 'Nayax');
  await expect(page.getByRole('button', {name: 'Finish app setup', exact: true})).toBeDisabled();
  await expect(page.getByText('Nayax integration is required before payment setup can be completed.')).toBeVisible();
  expect((await page.evaluate(() => window.setupRequests[0])).data.setup.hardwareVendor).toBe('lita');
  expect(await page.evaluate(() => window.setupRequests.length)).toBe(1);
});

test('expired codes and enrollment failures have a recoverable state @desktop', async ({page}) => {
  await page.goto(fixture + '?expired=1'); await chooseHardware(page);
  await page.getByRole('button', {name: /^Stripe M2/}).click(); await next(page);
  await chooseTestAccount(page);
  await page.getByRole('button', {name: 'Create enrollment code', exact: true}).click();
  await expect(page.getByText('Code expired', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Create a new code', exact: true}).click();
  expect(await page.evaluate(() => window.setupRequests.length)).toBe(2);
  await page.goto(fixture + '?failure=1'); await chooseHardware(page);
  await page.getByRole('button', {name: /^Stripe M2/}).click(); await next(page);
  await chooseTestAccount(page);
  await page.getByRole('button', {name: 'Create enrollment code', exact: true}).click();
  await expect(page.getByRole('alert')).toContainText('Sample enrollment server unavailable.');
  await expect(page.getByRole('button', {name: 'Create enrollment code', exact: true})).toBeEnabled();
});

test('Stripe account step keeps live Canadian payments unavailable @desktop', async ({page}) => {
  await page.goto(fixture); await chooseHardware(page, {market: 'CA', station: 'CA8011'});
  await page.getByRole('button', {name: /^Stripe WisePad 3/}).click(); await next(page);
  await expect(page.getByRole('button', {name: /^Live Stripe account/})).toBeDisabled();
  await chooseTestAccount(page);
  await expect(page.getByRole('heading', {name: 'Connect the Android screen', exact: true})).toBeVisible();
});

test('Stripe account step stays readable on a narrow screen', async ({page}) => {
  await page.goto(fixture); await chooseHardware(page);
  await page.getByRole('button', {name: /^Stripe M2/}).click(); await next(page);
  await expect(page.getByRole('heading', {name: 'Choose the Stripe account', exact: true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({path: '/tmp/chargerent-stripe-account-step-mobile.png', fullPage: true});
});

test('guided setup is readable on a narrow screen', async ({page}) => {
  await page.goto(fixture); await chooseHardware(page); await connectScreen(page);
  await expect(page.getByRole('heading', {name: 'Confirm the setup'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({path: '/tmp/chargerent-kiosk-setup-mobile.png', fullPage: true});
});

test('preparing unassigned inventory keeps station and terminal activation pending @desktop', async ({page}) => {
  await page.goto(fixture);
  await page.getByRole('button', {name: /^Direct connection/}).click(); await next(page);
  await page.getByRole('button', {name: /^Besiter /}).click(); await next(page);
  await page.getByLabel('Station assignment').selectOption('unassigned'); await next(page);
  await connectScreen(page);
  await expect(page.getByRole('button', {name: 'Finish preparation', exact: true})).toBeEnabled();
  await expect(page.getByText('Preparation only: station assignment and payment terminal provisioning are still pending.')).toBeVisible();
  const requests = await page.evaluate(() => window.setupRequests);
  expect(requests).toHaveLength(1); expect(requests[0].data.stationId).toBe('');
  await page.getByRole('button', {name: 'Finish preparation', exact: true}).click();
  await expect(page.getByTestId('fixture-status')).toContainText('Station and payment setup are still pending.');
});
