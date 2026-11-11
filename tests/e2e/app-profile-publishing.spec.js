import {test, expect} from '@playwright/test';
const fixture = '/portal/tests/fixtures/app-profile-publishing.html';

test('10% panel height saves and publishes the exact value @desktop', async ({page}) => {
  await page.goto(fixture);
  const slider = page.getByRole('slider', {name:'Expanded panel height'});
  await expect(slider).toHaveAttribute('min', '10');
  await slider.fill('10');
  await expect(slider).toHaveValue('10');
  await page.getByRole('button', {name:'Save draft', exact:true}).click();
  await expect(page.getByText(/draft saved.*No devices updated/)).toBeVisible();
  expect(await page.evaluate(() => window.profileWrites[0].data.profile.applicationProfiles.chargerentMedia.checkout.height)).toBe(.10);
  await page.getByRole('button', {name:'Publish Chargerent app to US8012', exact:true}).click();
  await expect.poll(() => page.evaluate(() => window.profileWrites.filter(item => item.name === 'uiProfile_apply').length)).toBe(1);
});

test('app checkout controls save as a draft and publish only to the chosen client kiosk @desktop', async ({page}) => {
  await page.goto(fixture + '?legacyTouch=1');
  await expect(page.getByRole('switch', {name:'Checkout visibility'})).toBeChecked();
  await page.getByRole('switch', {name:'Checkout visibility'}).uncheck();
  await expect(page.getByLabel('Touch / no touch', {exact:true})).toHaveCount(0);
  await page.getByRole('button', {name:'Save draft', exact:true}).click();
  await expect(page.getByText(/draft saved.*No devices updated/)).toBeVisible();
  let writes = await page.evaluate(() => window.profileWrites);
  expect(writes.map(item => item.name)).toEqual(['uiProfile_upsert']);
  expect(writes[0].data.profile.applicationProfiles.chargerentMedia.checkout).toMatchObject({enabled:false});
  expect(writes[0].data.profile.applicationProfiles.chargerentMedia.checkout.touch).toBeUndefined();
  await expect(page.getByLabel('Select FR8011 for app publishing')).toHaveCount(0);
  await page.getByRole('button', {name:'Publish Chargerent app to US8012', exact:true}).click();
  await expect(page.getByText(/published to US8012.*Awaiting kiosk confirmation/)).toBeVisible();
  writes = await page.evaluate(() => window.profileWrites);
  expect(writes.filter(item => item.name === 'uiProfile_apply').map(item => item.data.stationids)).toEqual([['US8012']]);
  await page.screenshot({path:'output/app-profile-publishing/individual.png',fullPage:true});
});

test('selected and all kiosk publication use the matching client targets @desktop', async ({page}) => {
  await page.goto(fixture);
  await expect(page.getByRole('button', {name:'Publish selected (0)', exact:true})).toBeDisabled();
  await page.getByLabel('Select US8013 for app publishing').check();
  await page.getByRole('button', {name:'Publish selected (1)', exact:true}).click();
  await expect(page.getByText(/published to US8013/)).toBeVisible();
  await page.getByRole('button', {name:'Publish all (2)', exact:true}).click();
  await expect.poll(() => page.evaluate(() => window.profileWrites.filter(item => item.name === 'uiProfile_apply').length)).toBe(2);
  const targets = await page.evaluate(() => window.profileWrites.filter(item => item.name === 'uiProfile_apply').map(item => item.data.stationids));
  expect(targets).toEqual([['US8013'], ['US8012','US8013']]);
});

test('an older service cannot expose individual publishing or silently change checkout mode @desktop', async ({page}) => {
  await page.goto(fixture + '?old=1');
  await expect(page.getByRole('switch', {name:'Checkout visibility'})).toBeDisabled();
  await expect(page.getByLabel('Touch / no touch', {exact:true})).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Publish Chargerent app to US8012', exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Select US8012 for app publishing')).toHaveCount(0);
});

const tabs = page => page.getByRole('navigation', {name: 'Profile device sections'});

test('app-only clients show the app tab without legacy screen or PIN tabs, even with 32-inch screens @desktop', async ({page}) => {
  await page.goto(fixture);
  await expect(tabs(page).getByRole('button', {name: 'Chargerent app', exact: true})).toBeVisible();
  await expect(tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true})).toHaveCount(0);
  await expect(tabs(page).getByRole('button', {name: 'Kiosk access', exact: true})).toHaveCount(0);
  await expect(page.locator('[data-profile-target="chargerentApp"]')).toHaveCount(2);
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});

test('mixed clients keep both tabs and each publication targets only its own screen software @desktop', async ({page}) => {
  await page.goto(fixture + '?types=mixed');
  await expect(tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true})).toBeVisible();
  await expect(tabs(page).getByRole('button', {name: 'Chargerent app', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Publish Chargerent app to US8014', exact: true})).toHaveCount(0);
  await tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true}).click();
  await expect(page.locator('[data-profile-target="kiosk"]')).toHaveCount(1);
  await expect(page.locator('[data-station-card="US8014"]')).toHaveAttribute('data-profile-target', 'kiosk');
  for (const id of ['US8012', 'US8013', 'US8015']) await expect(page.getByRole('button', {name: `Publish Kiosk screen to ${id}`, exact: true})).toHaveCount(0);
  await page.getByRole('button', {name: 'Publish Kiosk screen (1)', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.profileCommands)).toEqual([{stationid: 'US8014', command: 'uichange'}]);
  await tabs(page).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await expect(page.locator('[data-profile-target="chargerentApp"]')).toHaveCount(2);
  await page.getByRole('button', {name: 'Publish all (2)', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.profileWrites.filter(item => item.name === 'uiProfile_apply').length)).toBe(2);
  expect(await page.evaluate(() => window.profileWrites.filter(item => item.name === 'uiProfile_apply').map(item => ({section: item.data.section, ids: item.data.stationids})))).toEqual([
    {section: 'kiosk', ids: ['US8014']}, {section: 'chargerentApp', ids: ['US8012', 'US8013']},
  ]);
  expect(await page.evaluate(() => window.profileCommands)).toEqual([{stationid: 'US8014', command: 'uichange'}]);
});

test('client switching hides unsupported tabs despite saved app drafts and hides both for empty clients @desktop', async ({page}) => {
  await page.goto(fixture);
  await page.getByLabel('Client profile', {exact: true}).selectOption('legacy');
  await expect(tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true})).toBeVisible();
  await expect(tabs(page).getByRole('button', {name: 'Chargerent app', exact: true})).toHaveCount(0);
  await tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true}).click();
  await expect(page.locator('[data-profile-target="kiosk"]')).toHaveCount(1);
  await page.getByLabel('Client profile', {exact: true}).selectOption('empty');
  await expect(tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true})).toHaveCount(0);
  await expect(tabs(page).getByRole('button', {name: 'Chargerent app', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: /^Publish /})).toHaveCount(0);
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});

test('fresh assignment capabilities override stale station flags for visibility and targeting @desktop', async ({page}) => {
  await page.goto(fixture + '?types=mixed&stale=1');
  await expect(page.locator('[data-profile-target="chargerentApp"]')).toHaveCount(2);
  await expect(page.locator('[data-station-card="US8012"]')).toHaveAttribute('data-profile-target', 'chargerentApp');
  await tabs(page).getByRole('button', {name: 'Kiosk screen', exact: true}).click();
  await expect(page.locator('[data-profile-target="kiosk"]')).toHaveCount(1);
  await expect(page.locator('[data-station-card="US8014"]')).toHaveAttribute('data-profile-target', 'kiosk');
});

test('checkout cards combine methods, explain guest QR scanning and save only in this browser @desktop', async ({page}) => {
  await page.goto(fixture);
  const cards = page.getByRole('group', {name: 'Available checkout methods'});
  await expect(cards.locator('input[data-checkout-method]')).toHaveCount(6);
  await expect(cards.getByRole('checkbox', {name: 'Credit card', exact: true})).toBeChecked();
  for (const name of ['Barcode', 'Phone', 'QR code']) await cards.getByRole('checkbox', {name, exact: true}).check();
  await expect(cards.getByRole('checkbox', {name: 'Button', exact: true})).not.toBeChecked();
  await expect(cards).toContainText('Guests scan the kiosk’s QR code with their phone');
  await expect(cards).toContainText('Selection saved in this browser');
  await expect(page.getByLabel('Touch / no touch', {exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Save draft', exact: true})).toBeDisabled();
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
  await page.reload();
  for (const name of ['Credit card', 'Barcode', 'Phone', 'QR code']) await expect(cards.getByRole('checkbox', {name, exact: true})).toBeChecked();
  await page.screenshot({path: '.codex-tmp/checkout-methods/dashboard-only.png', fullPage: true});
});

test('Button replaces every other method and cannot be combined or leave an empty selection @desktop', async ({page}) => {
  await page.goto(fixture);
  const cards = page.getByRole('group', {name: 'Available checkout methods'});
  await cards.getByRole('checkbox', {name: 'Phone', exact: true}).check();
  await cards.getByRole('checkbox', {name: 'Barcode', exact: true}).check();
  await cards.getByRole('checkbox', {name: 'Button', exact: true}).check();
  await expect(cards.locator('input[data-checkout-method]:checked')).toHaveCount(1);
  await expect(cards.getByRole('checkbox', {name: 'Button', exact: true})).toBeChecked();
  await page.reload();
  await expect(cards.getByRole('checkbox', {name: 'Button', exact: true})).toBeChecked();
  await cards.getByRole('checkbox', {name: 'Credit card', exact: true}).check();
  await expect(cards.getByRole('checkbox', {name: 'Button', exact: true})).not.toBeChecked();
  await expect(cards.locator('input[data-checkout-method]:checked')).toHaveCount(1);
  await cards.getByRole('checkbox', {name: 'Credit card', exact: true}).click();
  await expect(cards.getByRole('checkbox', {name: 'Credit card', exact: true})).toBeChecked();
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});

test('local checkout selections survive client switching and keyboard selection works @desktop', async ({page}) => {
  await page.goto(fixture);
  const barcode = page.getByRole('checkbox', {name: 'Barcode', exact: true});
  await barcode.focus(); await barcode.press('Space'); await expect(barcode).toBeChecked();
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await page.getByRole('navigation', {name: 'Profile device sections'}).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await expect(barcode).not.toBeChecked();
  await page.getByRole('checkbox', {name: 'QR code', exact: true}).check();
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await page.getByRole('navigation', {name: 'Profile device sections'}).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await expect(barcode).toBeChecked();
  await expect(page.getByRole('checkbox', {name: 'QR code', exact: true})).not.toBeChecked();
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});

test('draft saves and app publication never send the local checkout selection to the backend @desktop', async ({page}) => {
  await page.goto(fixture);
  await page.getByRole('checkbox', {name: 'QR code', exact: true}).check();
  await page.getByRole('checkbox', {name: 'Phone', exact: true}).check();
  await page.getByRole('checkbox', {name: '6 hrs', exact: true}).check();
  await page.getByRole('switch', {name: 'Checkout visibility'}).uncheck();
  await page.getByRole('button', {name: 'Save draft', exact: true}).click();
  await expect(page.getByText(/draft saved.*No devices updated/)).toBeVisible();
  await expect(page.getByRole('checkbox', {name: 'QR code', exact: true})).toBeChecked();
  await page.getByRole('button', {name: 'Publish all (2)', exact: true}).click();
  await expect(page.getByText(/published to US8012, US8013/)).toBeVisible();
  const writes = await page.evaluate(() => window.profileWrites);
  expect(JSON.stringify(writes)).not.toContain('phoneReminders');
  for (const write of writes.filter(item => item.name === 'uiProfile_upsert')) {
    expect(write.data.profile.applicationProfiles.chargerentMedia.checkout).toEqual({enabled: false, height: .32});
  }
  expect(writes.filter(item => item.name === 'uiProfile_apply').map(item => item.data)).toEqual([
    {profileId: 'client', expectedVersion: 3, section: 'chargerentApp', stationids: ['US8012', 'US8013']},
  ]);
  expect(await page.evaluate(() => window.profileCommands)).toEqual([]);
});

test('checkout cards remain usable when browser storage is unavailable @desktop', async ({page}) => {
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem, setItem = Storage.prototype.setItem;
    Storage.prototype.getItem = function(key) {
      if (key.startsWith('chargerent:checkout-methods:')) throw new Error('Storage unavailable');
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('chargerent:checkout-methods:')) throw new Error('Storage unavailable');
      return setItem.call(this, key, value);
    };
  });
  await page.goto(fixture);
  await page.getByRole('checkbox', {name: 'Button', exact: true}).check();
  await expect(page.getByRole('checkbox', {name: 'Button', exact: true})).toBeChecked();
  await expect(page.getByText('The local draft could not be loaded or saved.', {exact: false})).toBeVisible();
  await expect(page.getByRole('group', {name: 'Available checkout methods'})).not.toContainText('Selection saved in this browser');
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});

test('Phone contains reminder defaults, multiple times and gated controls without the old SMS panel @desktop', async ({page}) => {
  await page.goto(fixture);
  await expect(page.getByRole('region', {name: 'Rental text messages', exact: true})).toHaveCount(0);
  await expect(page.getByText('First reminder after (minutes)', {exact: true})).toHaveCount(0);
  const reminders = page.getByRole('group', {name: 'Phone reminders', exact: true});
  const toggle = reminders.getByRole('switch', {name: 'Phone rental reminders', exact: true});
  await expect(toggle).toBeDisabled();
  await expect(toggle).toBeChecked();
  for (const hour of [2, 6, 24]) await expect(reminders.getByRole('checkbox', {name: `${hour} hrs`, exact: true})).toBeDisabled();
  await expect(reminders.getByRole('checkbox', {name: '2 hrs', exact: true})).toBeChecked();
  await page.getByRole('checkbox', {name: 'Phone', exact: true}).check();
  await expect(toggle).toBeEnabled();
  for (const hour of [6, 24]) await reminders.getByRole('checkbox', {name: `${hour} hrs`, exact: true}).check();
  await expect(reminders.getByRole('checkbox', {checked: true})).toHaveCount(3);
  await reminders.getByRole('checkbox', {name: '2 hrs', exact: true}).uncheck();
  await toggle.focus(); await toggle.press('Space');
  await expect(toggle).not.toBeChecked();
  for (const hour of [2, 6, 24]) await expect(reminders.getByRole('checkbox', {name: `${hour} hrs`, exact: true})).toBeDisabled();
  await toggle.click();
  await expect(reminders.getByRole('checkbox', {name: '6 hrs', exact: true})).toBeChecked();
  await expect(reminders.getByRole('checkbox', {name: '24 hrs', exact: true})).toBeChecked();
  await page.getByRole('checkbox', {name: 'Button', exact: true}).check();
  await expect(toggle).toBeDisabled();
  await expect(page.getByRole('checkbox', {name: 'Phone', exact: true})).not.toBeChecked();
  await page.getByRole('checkbox', {name: 'Phone', exact: true}).check();
  await page.reload();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toBeChecked();
  await expect(reminders.getByRole('checkbox', {name: '2 hrs', exact: true})).not.toBeChecked();
  await expect(reminders.getByRole('checkbox', {name: '6 hrs', exact: true})).toBeChecked();
  await expect(reminders.getByRole('checkbox', {name: '24 hrs', exact: true})).toBeChecked();
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
  await page.getByRole('group', {name: 'Available checkout methods'}).screenshot({path: '.codex-tmp/checkout-methods/phone-reminders.png'});
});

test('reminder toggles and times stay scoped to the client and retain at least one timing @desktop', async ({page}) => {
  await page.goto(fixture);
  await page.getByRole('checkbox', {name: 'Phone', exact: true}).check();
  const twoHours = page.getByRole('checkbox', {name: '2 hrs', exact: true});
  await twoHours.click();
  await expect(twoHours).toBeChecked();
  await page.getByRole('checkbox', {name: '6 hrs', exact: true}).check();
  await page.getByRole('switch', {name: 'Phone rental reminders', exact: true}).click();
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await tabs(page).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await page.getByRole('checkbox', {name: 'Phone', exact: true}).check();
  await expect(page.getByRole('switch', {name: 'Phone rental reminders', exact: true})).toBeChecked();
  await expect(twoHours).toBeChecked();
  await expect(page.getByRole('checkbox', {name: '6 hrs', exact: true})).not.toBeChecked();
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await tabs(page).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await expect(page.getByRole('switch', {name: 'Phone rental reminders', exact: true})).not.toBeChecked();
  await expect(page.getByRole('checkbox', {name: '6 hrs', exact: true})).toBeChecked();
  await expect(page.getByRole('checkbox', {name: '6 hrs', exact: true})).toBeDisabled();
  expect(await page.evaluate(() => window.profileWrites)).toEqual([]);
});
