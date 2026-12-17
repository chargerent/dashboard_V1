import {test, expect} from '@playwright/test';
const fixture = '/portal/tests/fixtures/module-wifi-change.html';
async function send(page, allModules = false) {
  await page.getByRole('button', {name: 'Change Wi-Fi for US8018'}).click();
  const popup = page.getByRole('dialog');
  await popup.getByRole('checkbox', {name: 'Apply to all modules on this station'}).setChecked(allModules);
  await popup.getByLabel('Wi-Fi username (network name)', {exact: true}).fill('New network');
  await popup.getByLabel('Wi-Fi password', {exact: true}).fill('fixture-password');
  await popup.getByRole('button', {name: 'Change Wi-Fi', exact: true}).click();
  await expect(popup.getByRole('button', {name: 'Waiting for confirmation…'})).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.wifiFixture.sent.length)).toBe(1);
  return popup;
}
for (const suffix of ['', ' @desktop']) {
  test(`Wi-Fi waits for fresh telemetry instead of a save or acknowledgement${suffix}`, async ({page}) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(fixture);
    const popup = await send(page);
    await expect(popup.getByLabel('Wi-Fi password', {exact: true})).toHaveValue('');
    await page.evaluate(() => window.wifiFixture.report('saved'));
    await expect(popup.getByRole('button', {name: 'Done', exact: true})).toHaveCount(0);
    await page.evaluate(() => window.wifiFixture.report('stale'));
    await expect(popup.getByRole('button', {name: 'Done', exact: true})).toHaveCount(0);
    await page.evaluate(() => window.wifiFixture.report('fresh'));
    await expect(popup.getByText(/Fresh Wi-Fi telemetry confirmed/)).toBeVisible();
    await popup.getByRole('button', {name: 'Done', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Change Wi-Fi for US8018'})).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
  test(`module-card placement and popup are usable${suffix}`, async ({page}) => {
    await page.goto(fixture + '?layout=1');
    const button = page.getByRole('button', {name: 'Change Wi-Fi for US8018'});
    await expect(button).toBeVisible();
    const wifi = page.locator('[data-kiosk-module-wifi]');
    await expect(wifi.getByRole('button', {name: 'Change Wi-Fi for US8018'})).toBeVisible();
    await expect(button).toHaveText('');
    const name = wifi.getByText('Old network', {exact: true});
    const buttonBox = await button.boundingBox(), nameBox = await name.boundingBox();
    expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(nameBox.x);
    await button.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.screenshot({path: `.codex-tmp/module-wifi-${suffix ? 'desktop' : 'mobile'}.png`, fullPage: true});
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}
test('offline controls, rejection, and timeout never show success @desktop', async ({page}) => {
  await page.goto(fixture + '?offline=1');
  await expect(page.getByRole('button', {name: 'Change Wi-Fi for US8018'})).toBeDisabled();
  await page.goto(fixture + '?viewer=1');
  await expect(page.getByRole('button', {name: 'Change Wi-Fi for US8018'})).toHaveCount(0);
  await page.goto(fixture + '?reject=1');
  await page.getByRole('button', {name: 'Change Wi-Fi for US8018'}).click();
  const popup = page.getByRole('dialog');
  await popup.getByLabel('Wi-Fi username (network name)', {exact: true}).fill('New network');
  await popup.getByLabel('Wi-Fi password', {exact: true}).fill('fixture-password');
  await popup.getByRole('button', {name: 'Change Wi-Fi', exact: true}).click();
  await expect(popup.getByRole('alert')).toHaveText('Fixture: network rejected');
  await page.goto(fixture + '?timeout=1');
  await send(page);
  await expect(page.getByRole('alert')).toContainText('not confirmed');
  await expect(page.getByRole('button', {name: 'Done', exact: true})).toHaveCount(0);
});
for (const suffix of ['', ' @desktop']) {
  test(`unchecked targets the clicked module, checked targets every module${suffix}`, async ({page}) => {
    await page.goto(fixture + '?multi=1&second=1');
    const single = await send(page);
    await expect(single.getByRole('checkbox', {name: 'Apply to all modules on this station'})).not.toBeChecked();
    await expect(single.getByText('Only module 100049231111490582', {exact: true})).toBeVisible();
    expect(await page.evaluate(() => window.wifiFixture.sent[0].moduleids)).toEqual(['100049231111490582']);
    expect(await page.evaluate(() => window.wifiFixture.sent[0].action)).toBe('modulewifichange');
    await page.evaluate(() => window.wifiFixture.report('fresh', ['100049231111490582']));
    await expect(single.getByText(/Fresh Wi-Fi telemetry confirmed for module 100049231111490582/)).toBeVisible();
    await page.goto(fixture + '?multi=1&second=1');
    const all = await send(page, true);
    expect(await page.evaluate(() => window.wifiFixture.sent[0].moduleids)).toEqual(['100049231111490581', '100049231111490582']);
    expect(await page.evaluate(() => window.wifiFixture.sent[0].wifiScope)).toBe('all');
    await page.evaluate(() => window.wifiFixture.report('fresh', ['100049231111490581']));
    await expect(all.getByRole('button', {name: 'Done', exact: true})).toHaveCount(0);
    await page.evaluate(() => window.wifiFixture.report('fresh', ['100049231111490582']));
    await expect(all.getByText(/Fresh Wi-Fi telemetry confirmed for all 2 modules/)).toBeVisible();
  });
}
test('older command services never receive a single-module password @desktop', async ({page}) => {
  await page.goto(fixture + '?multi=1&unsupported=1');
  await page.getByRole('button', {name: 'Change Wi-Fi for US8018'}).click();
  const popup = page.getByRole('dialog');
  await popup.getByLabel('Wi-Fi username (network name)', {exact: true}).fill('New network');
  await popup.getByLabel('Wi-Fi password', {exact: true}).fill('fixture-password');
  await popup.getByRole('button', {name: 'Change Wi-Fi', exact: true}).click();
  await expect(popup.getByRole('alert')).toContainText('No Wi-Fi settings were sent');
  expect(await page.evaluate(() => window.wifiFixture.sent)).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify(window.wifiFixture.capabilityChecks))).not.toContain('fixture-password');
});
test('offline neighbours do not block this module, but block applying to all @desktop', async ({page}) => {
  await page.goto(fixture + '?multi=1&otherOffline=1');
  await page.getByRole('button', {name: 'Change Wi-Fi for US8018'}).click();
  const popup = page.getByRole('dialog');
  await popup.getByLabel('Wi-Fi password', {exact: true}).fill('fixture-password');
  await expect(popup.getByRole('button', {name: 'Change Wi-Fi', exact: true})).toBeEnabled();
  await popup.getByRole('checkbox', {name: 'Apply to all modules on this station'}).check();
  await expect(popup.getByRole('button', {name: 'Change Wi-Fi', exact: true})).toBeDisabled();
  await popup.getByRole('checkbox', {name: 'Apply to all modules on this station'}).uncheck();
  await expect(popup.getByRole('button', {name: 'Change Wi-Fi', exact: true})).toBeEnabled();
});
