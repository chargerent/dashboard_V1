import {test, expect} from '@playwright/test';
const fixture = '/portal/tests/fixtures/client-station-workspace.html';
const panel = page => page.getByRole('navigation', {name: 'Station settings sections'});
const open = async (page, suffix = '') => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture + suffix);
  await expect(panel(page)).toBeVisible();
  return errors;
};

test('Active remains authoritative while an administrator searches stations @desktop', async ({page}) => {
  await page.goto(fixture + '?dashboard=1&activeFilter=1');
  await page.getByRole('textbox', {name: 'search_placeholder', exact: true}).fill('IAAPA');
  await expect(page.getByRole('heading', {name: 'US8090', exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'US0190', exact: true})).toHaveCount(0);
});

test('Active removes stale stations for regular client accounts @desktop', async ({page}) => {
  await page.goto(fixture + '?dashboard=1&activeFilter=1&role=viewer');
  await expect(page.getByRole('heading', {name: 'US8090', exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'US0190', exact: true})).toHaveCount(0);
});

for (const suffix of ['', ' @desktop']) {
  test(`editing waits on a blank profile page, then station ID returns to a filtered dashboard${suffix}`, async ({page}, testInfo) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(fixture + '?dashboard=1&roundtrip=1&holdProfiles=1');
    await page.getByRole('textbox', {name: 'search_placeholder', exact: true}).fill('FR0002');
    await page.getByRole('button', {name: 'Edit FR0002', exact: true}).click();
    await expect(page.getByRole('status')).toHaveText('Loading profile…');
    await expect(page.getByRole('heading', {name: 'Client profiles', exact: true})).toBeVisible();
    await expect(page.getByLabel('Client profile', {exact: true})).toHaveCount(0);
    await expect(page.locator('[data-station-card]')).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('profile-loading.png'), fullPage: true});
    await page.evaluate(() => window.releaseProfileList());
    await expect(page.getByLabel('Client profile', {exact: true})).toHaveValue('other');
    await expect(page.locator('[data-station-card]')).toHaveCount(1);
    await expect(page.getByText('OTHER settings', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'FR0002', exact: true}).click();
    await expect(page.getByRole('textbox', {name: 'search_placeholder', exact: true})).toHaveValue('FR0002');
    await expect(page.getByRole('button', {name: /^Edit /})).toHaveCount(1);
    await expect(page.getByRole('heading', {name: 'FR0002', exact: true})).toBeVisible();
    expect(await page.evaluate(() => window.workspaceDashboardSearch)).toBe('FR0002');
    expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test(`station IDs link to the dashboard for editable and legacy kiosks${suffix}`, async ({page}) => {
    await open(page);
    for (const stationId of ['US8012', 'US8013', 'US0118']) {
      const link = page.getByRole('button', {name: stationId, exact: true});
      await expect(link).toHaveAttribute('title', `Show ${stationId} on the dashboard`);
      await link.click();
      expect(await page.evaluate(() => window.workspaceDashboardSearch)).toBe(stationId);
    }
    expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  });
}

test('station cards stay visible across sections and settings are shared across the client @desktop', async ({page}) => {
  const errors = await open(page);
  await expect(page.locator('[data-station-card]')).toHaveCount(3);
  await panel(page).getByRole('button', {name: 'Pricing', exact: true}).click();
  await page.locator('input[name="dailyprice"]').fill('12');
  await page.getByRole('button', {name: 'Save Pricing', exact: true}).click();
  await expect(page.getByText(/CLIENT: pricing saved for 2 stations/)).toBeVisible();
  const writes = await page.evaluate(() => window.stationWrites);
  expect(writes).toHaveLength(1); expect(writes[0].data.section).toBe('pricing');
  expect(writes[0].name).toBe('kiosk_saveClientSettings');
  expect(Object.keys(writes[0].data.kiosk)).toEqual(['pricing', 'hardware']);
  expect(await page.evaluate(() => window.fixtureStations.find(station => station.stationid === 'US8013').pricing.dailyprice)).toBe(12);
  await page.screenshot({path: '.codex-tmp/client-station-workspace/editor-desktop.png', fullPage: true});
  await page.getByRole('navigation', {name: 'Profile device sections'}).getByRole('button', {name: 'Chargerent app', exact: true}).click();
  await expect(page.locator('[data-station-card]')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('Place edits use a popup without renaming Location or discarding shared drafts @desktop', async ({page}) => {
  await open(page);
  await page.locator('input[name="account"]').fill('ORLANDO');
  await expect(page.getByLabel('Place for US8013', {exact: true})).toHaveCount(0);
  await page.getByRole('button', {name: 'Edit Place for US8013', exact: true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Place for US8013', {exact: true}).fill('NEW SOUTH PLACE');
  await page.getByRole('button', {name: 'Save place', exact: true}).click();
  await expect(page.getByText('US8013: Place saved.')).toBeVisible();
  const kiosk = await page.evaluate(() => window.fixtureStations.find(station => station.stationid === 'US8013'));
  expect(kiosk.info.place).toBe('NEW SOUTH PLACE'); expect(kiosk.info.location).toBe('CONVENTION CENTER');
  page.once('dialog', prompt => prompt.dismiss());
  await page.locator('[data-station-card="US8013"]').getByRole('button', {name: 'US8013', exact: true}).click();
  expect(await page.evaluate(() => window.workspaceNavigation)).toEqual([]);
  await expect(page.getByText('CLIENT settings', {exact: true})).toBeVisible();
  await expect(page.locator('input[name="account"]')).toHaveValue('ORLANDO');
});

test('existing owner is reviewed before a transfer and cancel does not write @desktop', async ({page}) => {
  await open(page);
  await page.getByRole('button', {name: 'Add station to CLIENT', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: /FR0002/}).click();
  await expect(page.getByText('Switch FR0002 from OTHER to CLIENT?', {exact: true})).toBeVisible();
  await page.screenshot({path: '.codex-tmp/client-station-workspace/transfer-desktop.png', fullPage: true});
  await expect(page.getByRole('dialog').getByRole('button', {name: /US0118/})).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', {name: 'Cancel', exact: true}).click();
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  await page.getByRole('button', {name: 'Add station to CLIENT', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: /FR0002/}).click();
  await page.getByRole('button', {name: 'Switch client', exact: true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-station-card="FR0002"]')).toBeVisible();
  await expect(page.getByText('CLIENT settings', {exact: true})).toBeVisible();
  const writes = await page.evaluate(() => window.stationWrites);
  expect(writes.map(write => write.name)).toEqual(['kiosk_assignClient']);
  expect(writes[0].data).toMatchObject({clientId: 'CLIENT', expectedClientId: 'OTHER', confirmed: true});
});

test('empty clients can receive unassigned stations and the card leaves the old client @desktop', async ({page}) => {
  await open(page);
  await page.getByLabel('Client profile', {exact: true}).selectOption('empty');
  await expect(page.getByText('No stations assigned to this client.')).toBeVisible();
  await page.getByRole('button', {name: 'Add station to EMPTY', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: /US8014/}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Add station', exact: true}).click();
  await expect(page.locator('[data-station-card="US8014"]')).toBeVisible();
});

test('station card changes client directly, including an empty destination, without moving another station @desktop', async ({page}) => {
  const errors = await open(page);
  await expect(page.getByRole('button', {name: /^Change client for /})).toHaveCount(2);
  await page.getByRole('button', {name: 'Change client for US8012', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Change client for US8012'});
  await expect(dialog.getByText('Current client: CLIENT', {exact: true})).toBeVisible();
  await expect(dialog.getByRole('button', {name: 'Change client', exact: true})).toBeDisabled();
  await dialog.getByLabel('New client for US8012').selectOption('EMPTY');
  await expect(dialog.getByText('Switch US8012 from CLIENT to EMPTY?', {exact: true})).toBeVisible();
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  await page.getByRole('button', {name: 'Change client for US8012', exact: true}).click();
  await dialog.getByLabel('New client for US8012').selectOption('EMPTY');
  await page.screenshot({path: '.codex-tmp/client-station-workspace/change-client-desktop.png', fullPage: true});
  await dialog.getByRole('button', {name: 'Change client', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-station-card="US8012"]')).toHaveCount(0);
  await expect(page.locator('[data-station-card="US8013"]')).toBeVisible();
  await expect(page.getByText('US8012 assigned to EMPTY. Review and publish this client’s app content and campaigns.', {exact: true})).toBeVisible();
  const writes = await page.evaluate(() => window.stationWrites);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({name: 'kiosk_assignClient', data: {stationid: 'US8012', clientId: 'EMPTY', expectedClientId: 'CLIENT', expectedAssignmentVersion: 0, confirmed: true}});
  await page.getByLabel('Client profile', {exact: true}).selectOption('empty');
  await expect(page.locator('[data-station-card="US8012"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('change client can create a new TEST-based client profile before the confirmed transfer @desktop', async ({page}) => {
  const errors = await open(page);
  await page.getByRole('button', {name: 'Change client for US8012', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Change client for US8012'});
  await dialog.getByRole('button', {name: 'Create new client', exact: true}).click();
  await expect(dialog.getByText('This creates a client profile from the default TEST profile. It does not create dashboard login credentials.', {exact: true})).toBeVisible();
  await dialog.getByLabel('Client ID', {exact: true}).fill('new venue');
  await dialog.getByRole('button', {name: 'Create client', exact: true}).click();
  await expect(dialog.getByRole('status')).toHaveText('NEW VENUE was created and selected. Review the transfer below, then click Change client.');
  await expect(dialog.getByLabel('New client for US8012')).toHaveValue('NEW VENUE');
  await expect(dialog.getByText('Switch US8012 from CLIENT to NEW VENUE?', {exact: true})).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.stationWrites.map(write => write.name))).toEqual(['uiProfile_createClient']);
  await dialog.getByRole('button', {name: 'Change client', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  const writes = await page.evaluate(() => window.stationWrites);
  expect(writes.map(write => write.name)).toEqual(['uiProfile_createClient', 'kiosk_assignClient']);
  expect(writes[1].data).toMatchObject({stationid: 'US8012', clientId: 'NEW VENUE', expectedClientId: 'CLIENT', confirmed: true});
  expect(errors).toEqual([]);
});

test('localhost compatibility shows client creation before the new backend capability is deployed @desktop', async ({page}) => {
  const errors = await open(page, '?legacyCreate=1');
  await page.getByRole('button', {name: 'Change client for US8012', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Change client for US8012'});
  await expect(dialog.getByRole('button', {name: 'Create new client', exact: true})).toBeVisible();
  await dialog.getByRole('button', {name: 'Create new client', exact: true}).click();
  await dialog.getByLabel('Client ID', {exact: true}).fill('local venue');
  await dialog.getByRole('button', {name: 'Create client', exact: true}).click();
  await expect(dialog.getByLabel('New client for US8012')).toHaveValue('LOCAL VENUE');
  await expect.poll(() => page.evaluate(() => window.stationWrites.map(write => write.name))).toEqual(['uiProfile_upsert']);
  await dialog.getByRole('button', {name: 'Change client', exact: true}).click();
  expect((await page.evaluate(() => window.stationWrites.map(write => write.name)))).toEqual(['uiProfile_upsert', 'kiosk_assignClient']);
  expect(errors).toEqual([]);
});

test('direct client changes reject a stale owner and can review the current assignment before retrying @desktop', async ({page}) => {
  await open(page);
  await page.getByRole('button', {name: 'Change client for US8012', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('New client for US8012').selectOption('EMPTY');
  await page.evaluate(() => window.changeFixtureStation('US8012', 'info', {client: 'OTHER'}));
  await dialog.getByRole('button', {name: 'Change client', exact: true}).click();
  await expect(dialog.getByRole('alert')).toContainText('assignment changed');
  await expect(dialog.getByRole('button', {name: 'Change client', exact: true})).toBeDisabled();
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  await dialog.getByRole('button', {name: 'Review current assignment', exact: true}).click();
  await expect(dialog.getByText('Switch US8012 from OTHER to EMPTY?', {exact: true})).toBeVisible();
  await dialog.getByRole('button', {name: 'Change client', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  expect((await page.evaluate(() => window.stationWrites))[0].data.expectedClientId).toBe('OTHER');
});

test('concurrent transfers and stale settings fail without losing the draft @desktop', async ({page}) => {
  await open(page);
  await page.locator('input[name="account"]').fill('MY UNSAVED CITY');
  await page.evaluate(() => window.changeFixtureStation('US8013', 'info', {account: 'REMOTE CHANGE'}));
  await page.getByRole('button', {name: 'Save Info', exact: true}).click();
  await expect(page.getByText(/These client settings changed/)).toBeVisible();
  await expect(page.locator('input[name="account"]')).toHaveValue('MY UNSAVED CITY');
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  await page.getByRole('button', {name: 'Add station to CLIENT', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: /FR0002/}).click();
  await expect(page.getByText('Switch FR0002 from OTHER to CLIENT?', {exact: true})).toBeVisible();
  await page.evaluate(() => window.changeFixtureStation('FR0002', 'info', {client: 'THIRD'}));
  await page.getByRole('button', {name: 'Switch client', exact: true}).click();
  await expect(page.getByRole('alert')).toContainText('assignment changed');
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
});

test('station editors retain access without gaining transfer or shared profile publishing permissions @desktop', async ({page}) => {
  await open(page, '?role=editor');
  await expect(page.getByRole('button', {name: 'Add station to CLIENT', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: /^Change client for /})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Save draft', exact: true})).toHaveCount(0);
  await expect(page.locator('input[name="client"]')).toBeDisabled();
  await expect(page.locator('input[name="rep"]')).toBeDisabled();
});

test('partner station editing follows managing partner scope across actual clients @desktop', async ({page}) => {
  await open(page, '?role=partner');
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await expect(page.locator('[data-station-card="FR0002"]')).toBeVisible();
  await expect(page.getByRole('navigation', {name: 'Station settings sections'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Add station to OTHER', exact: true})).toHaveCount(0);
});

test('old services gate station mutations and profile viewers cannot edit stations @desktop', async ({page}) => {
  await page.goto(fixture + '?old=1');
  await expect(page.getByText(/Shared client settings and assignment safeguards require/)).toBeVisible();
  await expect(page.getByRole('button', {name: 'Save Info', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Edit Place for US8012', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Edit address for US8012', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Add station to CLIENT', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Change client for US8012', exact: true})).toBeDisabled();
  await page.goto(fixture + '?role=viewer');
  await expect(page.getByRole('button', {name: 'Station settings', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Edit Place for US8012', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Edit address for US8012', exact: true})).toHaveCount(0);
});

test('mobile station settings remain usable and transferring is keyboard accessible', async ({page}) => {
  const errors = await open(page);
  await expect(page.getByText('Desktop required')).toHaveCount(0);
  await page.getByRole('button', {name: 'Location and pricing for US8012'}).click();
  await expect(page.getByRole('dialog').getByRole('button', {name: 'Wi-Fi', exact: true})).toHaveCount(0);
  await expect(page.getByRole('dialog').getByLabel('Location name', {exact: true})).toBeVisible();
  await page.getByRole('dialog').getByRole('button', {name: 'Close', exact: true}).click();
  await page.screenshot({path: '.codex-tmp/client-station-workspace/editor-mobile.png', fullPage: true});
  await page.getByRole('button', {name: 'Add station to CLIENT', exact: true}).click();
  await expect(page.getByLabel('Find station to add')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

for (const suffix of ['', ' @desktop']) {
  test(`a V1 P68-only client defaults to its publishable profile${suffix}`, async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(fixture + '?v1P68Only=1');
    const sections = page.getByRole('navigation', {name: 'Profile device sections'});
    await expect(sections).toBeVisible();
    await expect(sections.getByRole('button', {name: 'Station settings', exact: true})).toHaveCount(0);
    await expect(sections.getByRole('button', {name: 'P68', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', {name: 'Publish P68 to FR0135', exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Publish P68 (1)', exact: true})).toBeVisible();
    await expect(page.getByText('Desktop required', {exact: true})).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('every station settings tab saves its own section and leaves profile publishing untouched @desktop', async ({page}) => {
  await open(page);
  const actions = [
    ['Info', 'Info', async () => page.locator('input[name="account"]').fill('ORLANDO')],
    ['Hardware', 'Hardware', async () => page.locator('input[name="power"]').press('End')],
    ['Pricing', 'Pricing', async () => page.locator('input[name="dailyprice"]').fill('17.5')],
    ['Forms', 'Form Options', async () => page.locator('label[for="active"]').click()],
    ['Marketing', 'Marketing Options', async () => page.locator('label[for="active"]').click()],
    ['Analytics', 'Analytics Options', async () => page.locator('label[for="active"]').click()],
  ];
  for (const [tab, save, edit] of actions) {
    await panel(page).getByRole('button', {name: tab, exact: true}).click();
    await edit();
    await page.getByRole('button', {name: `Save ${save}`, exact: true}).click();
    await expect.poll(() => page.evaluate(() => window.stationWrites.length)).toBe(actions.findIndex(action => action[0] === tab) + 1);
  }
  const writes = await page.evaluate(() => window.stationWrites);
  expect(writes.map(write => write.data.section)).toEqual(['info', 'hardware', 'pricing', 'formoptions', 'marketingoptions', 'analyticsoptions']);
  expect(writes.every(write => write.name === 'kiosk_saveClientSettings')).toBe(true);
  expect(writes[1].data.kiosk.hardware.power).toBe(100);
});

test('client switching retains station drafts and leaving the workspace prompts before discarding @desktop', async ({page}) => {
  await open(page);
  await page.locator('input[name="account"]').fill('MY DRAFT');
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await expect(page.getByText('OTHER settings', {exact: true})).toBeVisible();
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await expect(page.locator('input[name="account"]')).toHaveValue('MY DRAFT');
  const prompts = [];
  page.once('dialog', async prompt => {prompts.push(prompt.message()); await prompt.dismiss();});
  await page.getByRole('button', {name: 'Back to dashboard', exact: true}).click();
  expect(prompts[0]).toContain('discard unsaved changes');
  expect(await page.evaluate(() => window.workspaceNavigation)).toEqual([]);
  await expect(page.locator('input[name="account"]')).toHaveValue('MY DRAFT');
});

test('dashboard editing routes V2 and app kiosks to Client profiles while V1 retains its inline editor @desktop', async ({page}) => {
  await page.goto(fixture + '?dashboard=1');
  const search = page.getByRole('textbox', {name: 'search_placeholder', exact: true});
  await search.fill('US8012');
  await page.getByRole('button', {name: 'Edit US8012', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.workspaceNavigation.length)).toBe(1);
  expect(await page.evaluate(() => window.workspaceNavigation[0])).toEqual({initialClientId: 'CLIENT', initialSection: 'stationSettings', initialStationId: 'US8012'});
  await search.fill('FR0002');
  await page.getByRole('button', {name: 'Edit FR0002', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.workspaceNavigation.length)).toBe(2);
  expect(await page.evaluate(() => window.workspaceNavigation[1].initialStationId)).toBe('FR0002');
  await search.fill('US0118');
  await page.getByRole('button', {name: 'Edit US0118', exact: true}).click();
  await expect(page.getByText('Edit Kiosk: US0118', {exact: true})).toBeVisible();
  expect(await page.evaluate(() => window.workspaceNavigation.length)).toBe(2);
});

test('station branding moves out of Hardware and station cards into a shared client tab @desktop', async ({page}) => {
  await open(page);
  await panel(page).getByRole('button', {name: 'Hardware', exact: true}).click();
  await expect(page.getByText('Station owner brand', {exact: true})).toHaveCount(0);
  await expect(page.locator('[data-station-card] select')).toHaveCount(0);
  await page.getByRole('button', {name: 'Brand', exact: true}).click();
  await page.getByLabel('Station owner brand', {exact: true}).selectOption('eventcharging');
  await expect(page.getByText('One owner brand for all 3 kiosks assigned to CLIENT.', {exact: false})).toBeVisible();
  await expect(page.getByRole('img', {name: 'Event Charging station background', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: /^Publish /})).toHaveCount(0);
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  expect(await page.evaluate(() => window.fixtureStations.filter(station => station.info.client === 'CLIENT').map(station => station.stationBrand))).toEqual([undefined, undefined, undefined]);
});

test('Credit card terminal and payment mode save to hardware without a duplicate Gateway selector @desktop', async ({page}) => {
  await open(page);
  await panel(page).getByRole('button', {name: 'Hardware', exact: true}).click();
  await expect(page.getByText('Gateway', {exact: true})).toHaveCount(0);
  await expect(page.getByText('Gateway Options', {exact: true})).toHaveCount(0);
  await panel(page).getByRole('button', {name: 'Pricing', exact: true}).click();
  await expect(page.getByText('Gateway', {exact: true})).toHaveCount(0);
  await expect(page.getByText('Gateway Options', {exact: true})).toHaveCount(0);
  await page.getByRole('radio', {name: 'P68', exact: true}).check();
  await page.getByRole('button', {name: 'FULL', exact: true}).click();
  // Saving Hardware must not accidentally commit the gateway draft.
  await panel(page).getByRole('button', {name: 'Hardware', exact: true}).click();
  await page.getByRole('button', {name: 'Save Hardware', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.stationWrites.length)).toBe(1);
  expect(await page.evaluate(() => window.fixtureStations.find(station => station.stationid === 'US8012').hardware.gateway)).toBe('STRIPE');
  await panel(page).getByRole('button', {name: 'Pricing', exact: true}).click();
  await page.getByRole('button', {name: 'Save Pricing', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.stationWrites.length)).toBe(2);
  const stations = await page.evaluate(() => window.fixtureStations.filter(station => ['US8012', 'US8013'].includes(station.stationid)));
  expect(stations.map(station => station.hardware.gateway)).toEqual(['PAYTERP68', 'PAYTERP68']);
  expect(stations.map(station => station.hardware.gatewayoptions)).toEqual(['FULLPRICE', 'FULLPRICE']);
  expect(stations.map(station => station.hardware.sn)).toEqual(['TERMINAL-NORTH', 'TERMINAL-SOUTH']);
  expect(stations.every(station => station.pricing.gateway === undefined && station.pricing.gatewayoptions === undefined)).toBe(true);
});

test('Place popup cancels with Escape and keeps a failed concurrent-edit draft', async ({page}) => {
  await open(page);
  await expect(page.locator('input[name="place"]')).toHaveCount(0);
  const pencil = page.getByRole('button', {name: 'Edit Place for US8012', exact: true});
  await pencil.click();
  const field = page.getByLabel('Place for US8012', {exact: true});
  await expect(field).toBeFocused(); await field.fill('CANCEL THIS');
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
  await expect(pencil).toBeFocused();
  await pencil.click(); await expect(field).toHaveValue('NORTH LOBBY');
  await field.fill('KEEP THIS DRAFT');
  await page.evaluate(() => window.changeFixtureStation('US8012', 'info', {place: 'REMOTE PLACE'}));
  await page.getByRole('button', {name: 'Save place', exact: true}).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('changed');
  await expect(field).toHaveValue('KEEP THIS DRAFT');
  expect(await page.evaluate(() => window.stationWrites)).toEqual([]);
});

test('saving one section cannot authorize overwriting a concurrent draft in another section @desktop', async ({page}) => {
  await open(page);
  await panel(page).getByRole('button', {name: 'Pricing', exact: true}).click();
  await page.locator('input[name="dailyprice"]').fill('18');
  await page.evaluate(() => window.changeFixtureStation('US8013', 'pricing', {dailyprice: 99}));
  await panel(page).getByRole('button', {name: 'Info', exact: true}).click();
  await page.locator('input[name="account"]').fill('Shared account');
  await page.getByRole('button', {name: 'Save Info', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.stationWrites.length)).toBe(1);
  await panel(page).getByRole('button', {name: 'Pricing', exact: true}).click();
  await page.getByRole('button', {name: 'Save Pricing', exact: true}).click();
  await expect(page.getByText(/These client settings changed/)).toBeVisible();
  await expect(page.locator('input[name="dailyprice"]')).toHaveValue('18');
  expect(await page.evaluate(() => window.stationWrites.length)).toBe(1);
});

test('a newly assigned station inherits the saved shared pricing without copying Place or terminal identity @desktop', async ({page}) => {
  await open(page);
  await panel(page).getByRole('button', {name: 'Pricing', exact: true}).click();
  await page.locator('input[name="dailyprice"]').fill('14');
  await page.getByRole('button', {name: 'Save Pricing', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.stationWrites.length)).toBe(1);
  await page.getByRole('button', {name: 'Add station to CLIENT', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: /FR0002/}).click();
  await expect(page.getByRole('dialog')).toContainText('saved shared settings');
  await page.getByRole('button', {name: 'Switch client', exact: true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const station = await page.evaluate(() => window.fixtureStations.find(station => station.stationid === 'FR0002'));
  expect(station.pricing.dailyprice).toBe(14); expect(station.info.place).toBe('APP KIOSK');
});

test('moving the last app kiosk to another client removes only the source client’s app tab @desktop', async ({page}) => {
  await open(page);
  const tabs = page.getByRole('navigation', {name: 'Profile device sections'});
  await expect(tabs.getByRole('button', {name: 'Kiosk screen', exact: true})).toBeVisible();
  await expect(tabs.getByRole('button', {name: 'Chargerent app', exact: true})).toBeVisible();
  await page.getByLabel('Client profile', {exact: true}).selectOption('other');
  await page.getByRole('button', {name: 'Add station to OTHER', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: /US8012/}).click();
  await page.getByRole('button', {name: 'Switch client', exact: true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(tabs.getByRole('button', {name: 'Chargerent app', exact: true})).toBeVisible();
  await expect(tabs.getByRole('button', {name: 'Kiosk screen', exact: true})).toHaveCount(0);
  await page.getByLabel('Client profile', {exact: true}).selectOption('client');
  await expect(tabs.getByRole('button', {name: 'Chargerent app', exact: true})).toHaveCount(0);
  await expect(tabs.getByRole('button', {name: 'Kiosk screen', exact: true})).toBeVisible();
});
