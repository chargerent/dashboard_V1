import {expect, test} from '@playwright/test';

const fixture = '/portal/tests/fixtures/kiosk-slot-layout.html';
const slots = '[data-kiosk-slot-debug="true"]';
const eject = '[data-kiosk-action="compact slot eject"]';
const groups = '[data-kiosk-slot-group]';
const ct12Order = [[3, 1, 4, 2], [7, 5, 8, 6], [11, 9, 12, 10]];
const cts12Order = [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]];
const positionsByGroup = page => page.locator(groups).evaluateAll(cards => cards.map(card =>
  [...card.querySelectorAll('[data-kiosk-slot-debug]')].map(slot => Number(slot.dataset.kioskSlotid))));
const displayLabels = page => page.locator(`${eject} > div:first-child > span:first-child`).allTextContents();

async function verifyTarget(page, {cell, stationid, moduleid, slotid, chargerid}) {
  const dialog = page.getByRole('dialog');
  for (const action of ['eject specific', 'lock slot']) {
    if (action === 'eject specific') await cell.locator(eject).click();
    else await cell.getByRole('button', {name: `Lock slot ${slotid} on ${moduleid}`, exact: true}).click();
    await dialog.getByRole('button', {name: 'Confirm', exact: true}).click();
    expect(await page.evaluate(() => window.__lastSlotCommand)).toEqual({
      stationid, action, moduleid, slotid, info: action === 'lock slot' ? '' : null,
      ...(action === 'eject specific' && chargerid ? {chargerid} : {}),
    });
  }
}

for (const suffix of ['', ' @desktop']) {
  test(`CTS12 matches the photographed six rows and preserves command targets${suffix}`, async ({page}, testInfo) => {
    await page.goto(`${fixture}?model=CT12&hardwareModel=CTS12`);
    await expect(page.locator(slots)).toHaveCount(12);
    const layout = await page.locator(slots).evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return {position: Number(node.dataset.kioskSlotid), x: rect.x, y: rect.y, bottom: rect.bottom};
    }));
    expect(layout.map(slot => slot.position)).toEqual(Array.from({length: 12}, (_, i) => i + 1));
    for (let row = 0; row < 6; row += 1) {
      const [left, right] = layout.slice(row * 2, row * 2 + 2);
      expect(left.y).toBe(right.y);
      expect(left.x).toBeLessThan(right.x);
      if (row > 0) expect(left.y).toBeGreaterThan(layout[row * 2 - 2].y);
    }
    // Six slots per physical group: only the middle of the tower has a wider gap.
    expect(await positionsByGroup(page)).toEqual(cts12Order);
    const rowSpacing = Array.from({length: 5}, (_, row) => layout[(row + 1) * 2].y - Math.max(...layout.slice(row * 2, row * 2 + 2).map(slot => slot.bottom)));
    expect(rowSpacing[2]).toBeGreaterThan(rowSpacing[0]);
    expect(rowSpacing.filter((_, index) => index !== 2)).toEqual(Array(4).fill(rowSpacing[0]));
    const absent = await page.locator(slots).filter({hasText: '—'}).evaluateAll(nodes => nodes.map(node => Number(node.dataset.kioskSlotid)));
    expect(absent).toEqual([1, 3, 4, 7, 12]);
    for (let position = 1; position <= 12; position += 1) {
      const cell = page.locator(`${slots}[data-kiosk-slotid="${position}"]`);
      await verifyTarget(page, {cell, stationid: 'CTS12-SAMPLE', moduleid: 'sample-cabinet', slotid: position,
        chargerid: absent.includes(position) ? undefined : `SAMPLE-${position}`});
    }
    await page.screenshot({path: testInfo.outputPath('cts12-slot-layout.png'), fullPage: true});
  });

  test(`Templates page gives CT12 and CTS12 their own layouts${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?template=1`);
    await page.getByRole('button', {name: 'CT12', exact: true}).click();
    await expect(page.locator(slots)).toHaveCount(12);
    expect(await positionsByGroup(page)).toEqual(Array.from({length: 3}, () => [3, 1, 4, 2]));
    expect((await displayLabels(page)).map(Number)).toEqual(ct12Order.flat());
    expect(await page.locator(slots).evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.kioskModuleid))]))
      .toEqual(['ct12-m1', 'ct12-m2', 'ct12-m3']);
    await expect(page.locator(eject).first()).toBeDisabled();
    await page.getByRole('button', {name: 'CTS12', exact: true}).click();
    await expect(page.locator(slots)).toHaveCount(12);
    expect(await positionsByGroup(page)).toEqual(cts12Order);
    expect(await page.locator(slots).evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.kioskModuleid))]))
      .toEqual(['cts12-m1']);
    await expect(page.locator(eject).first()).toBeDisabled();
  });

  test(`CT12 keeps its physical order and targets board-local positions${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?model=CT12&modules=3&positions=4`);
    await expect(page.locator(slots)).toHaveCount(12);
    expect((await displayLabels(page)).map(Number)).toEqual(ct12Order.flat());
    expect(await positionsByGroup(page)).toEqual(Array.from({length: 3}, () => [3, 1, 4, 2]));
    for (const board of [1, 2, 3]) {
      const moduleid = `sample-board-${board}`;
      const cell = page.locator(`${slots}[data-kiosk-moduleid="${moduleid}"][data-kiosk-slotid="2"]`);
      await verifyTarget(page, {cell, stationid: 'CT12-SAMPLE', moduleid, slotid: 2, chargerid: 40850000 + (board - 1) * 4 + 2});
    }
  });

  test(`CT12 keeps its physical order with a single twelve-slot report${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?model=CT12`);
    await expect(page.locator(slots)).toHaveCount(12);
    expect(await positionsByGroup(page)).toEqual(ct12Order);
    const cell = page.locator(`${slots}[data-kiosk-slotid="11"]`);
    await verifyTarget(page, {cell, stationid: 'CT12-SAMPLE', moduleid: 'sample-cabinet', slotid: 11, chargerid: 40850011});
  });

  test(`CT12 preserves selection between full twelve-slot modules${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?model=CT12&modules=2`);
    await expect(page.locator(slots)).toHaveCount(12);
    expect(await positionsByGroup(page)).toEqual(ct12Order);
    await page.locator('[role="button"][aria-pressed]').filter({hasText: 'sample-board-2'}).click();
    const second = page.locator(`${slots}[data-kiosk-moduleid="sample-board-2"]`);
    await expect(second).toHaveCount(12);
    const cell = second.and(page.locator('[data-kiosk-slotid="11"]'));
    await verifyTarget(page, {cell, stationid: 'CT12-SAMPLE', moduleid: 'sample-board-2', slotid: 11, chargerid: 40850023});
  });

  test(`A station registered directly as CTS12 uses the CTS12 layout${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?model=CTS12`);
    await expect(page.locator(slots)).toHaveCount(12);
    expect(await positionsByGroup(page)).toEqual(cts12Order);
  });

  test(`CT4 retains its existing compact slot order${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?model=CT4`);
    await expect(page.locator(slots)).toHaveCount(4);
    expect(await page.locator(slots).evaluateAll(nodes => nodes.map(node => Number(node.dataset.kioskSlotid))))
      .toEqual([3, 1, 4, 2]);
  });
}
