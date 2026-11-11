import {test, expect} from '@playwright/test';
const open = async (page, scenario) => {
    await page.goto(`/portal/tests/fixtures/stripe-refunds.html?scenario=${scenario}`);
    await page.getByRole('button', {name: 'Refund', exact: true}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
};
test('QR full refund uses the processor balance and double clicks cannot duplicate it @desktop', async ({page}) => {
    await open(page, 'qr');
    await expect(page.getByText('QR / online', {exact: true})).toBeVisible();
    await expect(page.getByTestId('refundable-balance')).toHaveText('$25.00');
    await page.getByRole('button', {name: 'Full refund', exact: true}).dblclick();
    await expect(page.getByRole('status')).toContainText('Stripe confirmed $25.00 refunded.');
    expect(await page.evaluate(() => window.__refundWrites)).toBe(1);
    await expect(page.getByTestId('refundable-balance')).toHaveText('$0.00');
    await page.screenshot({path: '.codex-tmp/stripe-refunds/qr-full.png'});
});
test('M2 partial refund validates cents and sends only the requested amount @desktop', async ({page}) => {
    await open(page, 'm2'); await expect(page.getByText('Stripe Terminal / M2', {exact: true})).toBeVisible();
    const input = page.getByLabel('Partial refund amount');
    for (const bad of ['0', '-1', '1.001', '25.01']) {
        await input.fill(bad); await page.getByRole('button', {name: 'Partial refund', exact: true}).click();
        await expect(page.getByRole('alert')).toContainText('Enter a positive amount');
    }
    await input.fill('7.50'); await page.getByRole('button', {name: 'Partial refund', exact: true}).click();
    await expect(page.getByRole('status')).toContainText('Stripe confirmed $7.50 refunded.');
    expect(await page.evaluate(() => window.__refundCalls.filter(c => c.action === 'refund').map(c => c.amountCents))).toEqual([750]);
    await expect(page.getByTestId('refundable-balance')).toHaveText('$17.50');
    await page.screenshot({path: '.codex-tmp/stripe-refunds/m2-partial.png'});
});
test('a timeout preserves the same refund identity and amount for retry @desktop', async ({page}) => {
    await open(page, 'timeout'); await page.getByLabel('Partial refund amount').fill('10.00');
    await page.getByRole('button', {name: 'Partial refund', exact: true}).click();
    await expect(page.getByRole('alert')).toContainText('timed out');
    await page.getByRole('button', {name: 'Retry same request'}).click();
    await expect(page.getByRole('status')).toContainText('Stripe confirmed $10.00 refunded.');
    const calls = await page.evaluate(() => window.__refundCalls.filter(c => c.action === 'refund'));
    expect(calls).toHaveLength(2); expect(calls[0]).toEqual(calls[1]);
    expect(await page.evaluate(() => window.__refundWrites)).toBe(1);
});
test('pending refunds stay pending and block further refund controls @desktop', async ({page}) => {
    await open(page, 'pending'); await page.getByRole('button', {name: 'Full refund', exact: true}).click();
    await expect(page.getByRole('status')).toContainText('pending Stripe confirmation');
    await expect(page.getByRole('button', {name: 'Full refund', exact: true})).toHaveCount(0);
    await expect(page.getByRole('button', {name: 'Partial refund', exact: true})).toHaveCount(0);
    await expect(page.getByTestId('last-result')).toHaveText('pending');
    await page.screenshot({path: '.codex-tmp/stripe-refunds/pending.png'});
});
test('partial-refunded Stripe rentals keep the refund action available @desktop', async ({page}) => {
    await open(page, 'partial-card'); await expect(page.getByRole('button', {name: 'Full refund', exact: true})).toBeEnabled();
});
test('unavailable creating accounts show an error and cannot fall back to a legacy refund @desktop', async ({page}) => {
    await open(page, 'unavailable'); await expect(page.getByRole('alert')).toContainText('original Stripe account');
    await expect(page.getByRole('button', {name: 'Full refund', exact: true})).toBeDisabled();
    expect(await page.evaluate(() => window.__refundWrites || 0)).toBe(0);
});
