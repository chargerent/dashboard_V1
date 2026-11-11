import {expect, test} from '@playwright/test';

const fixture = '/portal/tests/fixtures/kiosk-slot-layout.html';
const slots = '[data-kiosk-slot-debug="true"]';
const eject = '[data-kiosk-action="compact slot eject"]';

for (const suffix of ['', ' @desktop']) {
  test(`CTS12 matches the photographed six rows and preserves command targets${suffix}`, async ({page}, testInfo) => {
    await page.goto(fixture);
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
    expect(await page.locator('[data-kiosk-slot-group]').evaluateAll(groups => groups.map(group =>
      [...group.querySelectorAll('[data-kiosk-slot-debug]')].map(slot => Number(slot.dataset.kioskSlotid)))))
      .toEqual([[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]]);
    const rowSpacing = Array.from({length: 5}, (_, row) => layout[(row + 1) * 2].y - Math.max(...layout.slice(row * 2, row * 2 + 2).map(slot => slot.bottom)));
    expect(rowSpacing[2]).toBeGreaterThan(rowSpacing[0]);
    expect(rowSpacing.filter((_, index) => index !== 2)).toEqual(Array(4).fill(rowSpacing[0]));
    const absent = await page.locator(slots).filter({hasText: '—'}).evaluateAll(nodes => nodes.map(node => Number(node.dataset.kioskSlotid)));
    expect(absent).toEqual([1, 3, 4, 7, 12]);
    for (let position = 1; position <= 12; position += 1) {
      const cell = page.locator(`${slots}[data-kiosk-slotid="${position}"]`);
      await cell.locator(eject).click();
      expect(await page.evaluate(() => window.__lastSlotEject)).toEqual(['CTS12-SAMPLE', 'sample-cabinet', position]);
      await cell.getByRole('button', {name: `Lock slot ${position} on sample-cabinet`, exact: true}).click();
      expect(await page.evaluate(() => window.__lastSlotLock)).toEqual(['CTS12-SAMPLE', 'sample-cabinet', position, false]);
    }
    await page.screenshot({path: testInfo.outputPath('cts12-slot-layout.png'), fullPage: true});
  });

  test(`CTS12 Templates page displays all twelve slots on one controller${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?template=1`);
    await page.getByRole('button', {name: 'CT12', exact: true}).click();
    await expect(page.locator(slots)).toHaveCount(12);
    expect(await page.locator(slots).evaluateAll(nodes => nodes.map(node => Number(node.dataset.kioskSlotid))))
      .toEqual(Array.from({length: 12}, (_, i) => i + 1));
    expect(await page.locator(slots).evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.kioskModuleid))]))
      .toEqual(['ct12-m1']);
    await expect(page.locator('[data-kiosk-slot-group]')).toHaveCount(2);
    for (const group of await page.locator('[data-kiosk-slot-group]').all()) await expect(group.locator(slots)).toHaveCount(6);
  });

  test(`CT4 retains its existing compact slot order${suffix}`, async ({page}) => {
    await page.goto(`${fixture}?model=CT4`);
    await expect(page.locator(slots)).toHaveCount(4);
    expect(await page.locator(slots).evaluateAll(nodes => nodes.map(node => Number(node.dataset.kioskSlotid))))
      .toEqual([3, 1, 4, 2]);
  });
}
