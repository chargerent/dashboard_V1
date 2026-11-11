import {test, expect} from '@playwright/test';

test.use({timezoneId: 'UTC'});

const firestoreStub = `
export const collection = (_db, path) => ({path});
export const where = (field, op, value) => ({field, op, value});
export const query = (collection, ...filters) => ({collection, filters});
export const getDocs = query => window.__reportingHarness.getDocs(query);
`;

test.beforeEach(async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-11-03T12:00:00.000Z'));
  await page.route(/\/src\/firebase-config(?:\.js)?(?:\?|$)/, route => route.fulfill({contentType: 'text/javascript', body: 'export const db = {};'}));
  await page.route(/\/firebase_firestore\.js(?:\?|$)/, route => route.fulfill({contentType: 'text/javascript', body: firestoreStub}));
});

async function openReport(page, parameters = '') {
  await page.goto(`/portal/tests/fixtures/reporting.html${parameters}`);
  if (/role=/.test(parameters)) await page.locator('select[multiple]').first().selectOption('ZOO');
  await page.getByRole('button', {name: 'Select All', exact: true}).click();
  await page.getByRole('button', {name: 'Last Month', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.__reportingHarness.requests.length)).toBeGreaterThan(0);
}

for (const [clientId, ids] of [['PHXZOO', ['US0061', 'US0939']], ['STLZOO', ['US0104', 'US0105', 'US0106', 'US0092']]]) {
  test(`@desktop ${clientId} scopes reporting-only clients to their stations and waits before export`, async ({page}) => {
    await openReport(page, `?client=${clientId}`);
    const filters = await page.evaluate(() => window.__reportingHarness.requests[0].query.filters);
    expect(filters).toContainEqual({field: 'rentalStationid', op: 'in', value: ids});
    expect(filters.filter(filter => filter.field === 'rentalTime')).toHaveLength(2);
    await expect(page.getByRole('button', {name: 'Export PDF'})).toBeDisabled();
    await expect(page.getByText('Loading report...', {exact: true})).toBeVisible();
    await expect(page.getByText('Total Revenue', {exact: true})).toHaveCount(0);
    await page.evaluate(() => window.__reportingHarness.finish(0));
    await expect(page.getByRole('button', {name: 'Export PDF'})).toBeEnabled();
    await expect(page.getByText(`$${(ids.length * 6).toFixed(2)}`, {exact: true})).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}

test('@desktop denied reads show an error, block zero-dollar exports, and can be retried', async ({page}) => {
  await openReport(page);
  await page.evaluate(() => window.__reportingHarness.fail(0));
  await expect(page.getByRole('alert')).toContainText('The report could not be loaded');
  await expect(page.getByText('Total Revenue', {exact: true})).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeDisabled();
  await expect(page.getByTitle('Station Analytics')).toHaveCount(0);
  await page.getByRole('button', {name: 'Retry report'}).click();
  await expect.poll(() => page.evaluate(() => window.__reportingHarness.requests.length)).toBe(2);
  await page.evaluate(() => window.__reportingHarness.finish(1));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('$12.00', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeEnabled();
});

test('@desktop a successful empty result can produce a zero report', async ({page}) => {
  await openReport(page);
  await page.evaluate(() => window.__reportingHarness.finish(0, []));
  await expect(page.getByText('Total Revenue', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('@desktop larger fleets stay within security-rule read limits and merge all query results', async ({page}) => {
  await openReport(page, '?largeFleet=1');
  await expect.poll(() => page.evaluate(() => window.__reportingHarness.requests.length)).toBe(2);
  const batches = await page.evaluate(() => window.__reportingHarness.requests.map(request =>
    request.query.filters.find(filter => filter.field === 'rentalStationid').value));
  expect(batches.map(batch => batch.length)).toEqual([8, 4]);
  expect(new Set(batches.flat()).size).toBe(12);
  await page.evaluate(() => window.__reportingHarness.finish(0));
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeDisabled();
  await page.evaluate(() => window.__reportingHarness.finish(1));
  await expect(page.locator('p').filter({hasText: /^\$72\.00$/})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeEnabled();
});

test('@desktop abandoned reads cannot replace a newer selection or show a stale error', async ({page}) => {
  await openReport(page);
  await page.locator('select[multiple]').selectOption('US0061');
  await page.getByRole('button', {name: 'Last Month', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.__reportingHarness.requests.length)).toBe(2);
  await page.evaluate(() => {
    window.__reportingHarness.finish(1, [{rentalStationid: 'US0061', rentalLocation: 'ZOO', rentalTime: '2026-10-20T12:00:00.000Z', status: 'returned', totalCharged: 6, symbol: '$'}]);
    window.__reportingHarness.fail(0);
  });
  await expect(page.locator('p').filter({hasText: /^\$6\.00$/})).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeEnabled();
});

test('@desktop transferred clients keep their ownership date and a failed scope prevents a partial report', async ({page}) => {
  await openReport(page, '?transferred=1');
  await expect.poll(() => page.evaluate(() => window.__reportingHarness.requests.length)).toBe(2);
  const queries = await page.evaluate(() => window.__reportingHarness.requests.map(request => request.query.filters));
  expect(queries[0]).toContainEqual({field: 'rentalStationid', op: '==', value: 'US0061'});
  expect(queries[0]).toContainEqual({field: 'rentalTime', op: '>=', value: '2026-10-15T12:00:00.000Z'});
  expect(queries[1]).toContainEqual({field: 'rentalStationid', op: '==', value: 'US0939'});
  await page.evaluate(() => {window.__reportingHarness.finish(0); window.__reportingHarness.fail(1);});
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Total Revenue', {exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Export PDF'})).toBeDisabled();
});

for (const role of ['admin', 'partner']) {
  test(`@desktop ${role} reporting retains station history across a client transfer`, async ({page}) => {
    await openReport(page, `?role=${role}&transferred=1`);
    expect(await page.evaluate(() => window.__reportingHarness.requests.length)).toBe(1);
    const filters = await page.evaluate(() => window.__reportingHarness.requests[0].query.filters);
    expect(filters).toContainEqual({field: 'rentalStationid', op: 'in', value: ['US0061', 'US0939']});
    expect(filters.find(filter => filter.field === 'rentalTime' && filter.op === '>=').value).toMatch(/^2026-10-01T/);
    await page.evaluate(() => window.__reportingHarness.finish(0));
    await expect(page.getByRole('button', {name: 'Export PDF'})).toBeEnabled();
  });
}
