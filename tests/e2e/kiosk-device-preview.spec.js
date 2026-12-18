import {test, expect} from '@playwright/test';

const assetId = 'fa2b074644fc0416e8e25d29';
const endpoint = 'https://chargerentstations.com/media-kiosk/api/';
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="2251" height="4001"><rect width="2251" height="4001" fill="#e0e7ff"/><text x="150" y="900" font-size="120">Published Gartner artwork</text></svg>';
function manifest(stationId, revision = 61) {
  return {stationId, revision, orientation: 'portrait', background: '#fff', stationBrandBackground: stationId === 'US8008', stationBrand: 'chargerent',
    zones: [{id: 'main', type: 'playlist', x: 0, y: 0, width: 1, height: 1, items: [{assetId, durationMs: 10000, fit: 'cover', rotation: 0}]}],
    assets: [{id: assetId, name: 'All except inside Peninsula .jpg', mimeType: 'image/jpeg', width: 2251, height: 4001}]};
}
async function service(page, options = {}) {
  const requests = [];
  // Keep this fixture independent of any real dashboard login or account.
  await page.route('**/src/integrated-media/dashboardAuth.js*', route => route.fulfill({
    contentType: 'text/javascript', body: 'export async function getDashboardIdToken(){return "local-preview-test";}',
  }));
  await page.route(`${endpoint}**`, async route => {
    const request = route.request(), path = request.url().slice(endpoint.length).split('?')[0];
    requests.push({method: request.method(), path});
    const match = path.match(/^stations\/(US\d+)\/manifest$/);
    if (match) {
      const revision = typeof options.revision === 'function' ? options.revision() : 61;
      return route.fulfill({status: options.fail ? 403 : 200, json: options.fail ? {error: {message: 'Denied'}} : {manifest: manifest(match[1], revision)}});
    }
    if (path === `assets/${assetId}/access`) return route.fulfill({json: {url: `/api/assets/${assetId}/content?access=local-test`, expiresAt: new Date(Date.now() + 300000).toISOString()}});
    if (path === `assets/${assetId}/content`) return route.fulfill({contentType: 'image/svg+xml', body: image});
    return route.fulfill({status: 500, json: {error: {message: 'Unexpected preview request'}}});
  });
  return requests;
}
const open = page => page.goto('/portal/tests/fixtures/kiosk-device-preview.html');

test('device-aware cards retain actual phone status, unknown fallback and no-device behavior @desktop', async ({page}) => {
  await service(page); await open(page);
  for (const station of ['US8010', 'US8011', 'US8012', 'US8008']) {
    const card = page.getByTestId(station);
    const link = card.locator('[data-kiosk-device-link]');
    await expect(link).toHaveAttribute('data-device-kind', 'integrated_kiosk');
    await expect(link).toHaveText('Local managed');
    await expect(card.locator('[data-checkout-badge="stripe_m2"]')).toHaveText('M2');
    await expect(card.locator('[data-checkout-badge="qr"]')).toHaveCount(0);
    await expect(link).not.toHaveAttribute('data-phone-power-state');
    await expect(link).not.toContainText('50%');
  }
  for (const [station, state, battery] of [['CA0007', 'powered', '77%'], ['CA0008', 'unplugged', '32%'], ['CA0009', 'offline', '15%']]) {
    const link = page.getByTestId(station).locator('[data-kiosk-phone-link]');
    await expect(link).toHaveAttribute('data-phone-power-state', state);
    await expect(link).toHaveText(battery);
  }
  for (const station of ['US8020', 'US8021']) {
    const link = page.getByTestId(station).locator('[data-kiosk-device-link]');
    await expect(link).toHaveAttribute('data-device-kind', 'unknown');
    await expect(link).toHaveText('Managed device');
    await expect(link).not.toHaveAttribute('data-phone-power-state');
  }
  const localWithoutDevice = page.getByTestId('US8009');
  await expect(localWithoutDevice.locator('[data-kiosk-device-link]')).toHaveCount(0);
  await expect(localWithoutDevice.getByText('Local managed', {exact: true})).toBeVisible();
  const remote = page.getByTestId('CD0001');
  await expect(remote.getByText('Remote managed', {exact: true})).toBeVisible();
  await expect(remote.getByRole('img', {name: 'QR checkout'})).toBeVisible();
  await page.getByTestId('US8010').getByRole('button', {name: /Local managed/}).click();
  await expect(page.getByLabel('Device navigation')).toHaveText('US8010:integrated_kiosk');
  await page.getByTestId('CA0007').getByRole('button', {name: /Phone charging/}).click();
  await expect(page.getByLabel('Device navigation')).toHaveText('CA0007:managed_phone');
});

test('previews use each station publication, show its artwork and never borrow another campaign @desktop', async ({page}) => {
  const requests = await service(page); await open(page);
  for (const station of ['US8010', 'US8011', 'US8012']) {
    const preview = page.getByTestId(station).locator('[data-kiosk-campaign-preview]');
    await expect(preview).toHaveAttribute('data-published-revision', '61');
    const artwork = preview.getByRole('img', {name: 'All except inside Peninsula .jpg'});
    await expect(artwork).toBeVisible();
    await expect.poll(() => artwork.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  }
  await expect(page.getByTestId('US8008').getByRole('img', {name: 'Chargerent station background'})).toBeVisible();
  await expect(page.getByTestId('US8008').locator('[data-campaign-asset]')).toHaveCount(0);
  await expect(page.getByTestId('US8009').locator('[data-kiosk-campaign-preview]')).toHaveCount(0);
  expect(requests.filter(item => item.path.includes('US8009'))).toEqual([]);
  expect(requests.filter(item => item.method !== 'GET').every(item => item.method === 'POST' && item.path.endsWith('/access'))).toBe(true);
});

test('an open preview refreshes to the next published revision @desktop', async ({page}) => {
  await page.clock.install();
  let revision = 61;
  await service(page, {revision: () => revision}); await open(page);
  const preview = page.getByTestId('US8010').locator('[data-kiosk-campaign-preview]');
  await expect(preview).toHaveAttribute('data-published-revision', '61');
  revision = 62;
  await page.clock.fastForward(30001);
  await expect(preview).toHaveAttribute('data-published-revision', '62');
});

test('manifest access failure shows an honest error instead of unrelated legacy media @desktop', async ({page}) => {
  await service(page, {fail: true}); await open(page);
  const preview = page.getByTestId('US8010').locator('[data-kiosk-campaign-preview]');
  await expect(preview.getByRole('status')).toHaveText('Published screen preview unavailable.');
  await expect(preview.locator('[data-campaign-asset]')).toHaveCount(0);
});

test('controller labels and campaign previews fit a narrow dashboard', async ({page}) => {
  await service(page); await open(page);
  await expect(page.getByTestId('US8010').getByRole('img', {name: 'All except inside Peninsula .jpg'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
