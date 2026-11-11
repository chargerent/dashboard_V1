import {test, expect} from '@playwright/test';

test('charger SN hover reveals a barcode only for library integration and retains charger navigation @desktop', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    const library = page.getByTestId('library-linked').getByRole('button', {name: 'Open charger: LCLIBRARY01'});
    await library.hover();
    await expect(library).toHaveAttribute('title', 'Library barcode: 00000123456789');
    await library.click();
    expect(await page.evaluate(() => window.__lastCharger)).toBe('LCLIBRARY01');
    await expect(page.getByTestId('library-static').getByText('LCLIBRARY02', {exact: true})).toHaveAttribute('title', 'Library barcode: 00000123456789');
    await expect(page.getByTestId('webhook-barcode').getByRole('button', {name: 'Open charger: LCWEBHOOK01'})).toHaveAttribute('title', 'Open charger: LCWEBHOOK01');
    await expect(page.getByTestId('ordinary-card').getByRole('button', {name: 'Open charger: LCSTANDARD01'})).toHaveAttribute('title', 'Open charger: LCSTANDARD01');
    await page.goto('/portal/tests/fixtures/rental-process-log.html?lang=fr');
    await expect(page.getByTestId('library-linked').getByText('LCLIBRARY01', {exact: true})).toHaveAttribute('title', 'Code-barres bibliothèque: 00000123456789');
});

test('rental card shows its reference and a successful dispense without an error', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    const card = page.getByTestId('reference-rental-card');
    await expect(card.getByText('R0000435', {exact: true})).toBeVisible();
    await expect(card.getByText('Reference', {exact: false}).first()).toBeVisible();
    await expect(card.getByText('Transaction ID', {exact: true})).toBeVisible();
    await expect(card.locator('summary .bg-red-100')).toHaveCount(0);
    await card.locator('summary').click();
    await expect(card.getByText('Attempt 1: Charger dispensed', {exact: true})).toBeVisible();
    await expect(page.getByTestId('legacy-rental-card').getByText('Reference', {exact: false})).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    expect(errors).toEqual([]);
    await page.screenshot({path: '/tmp/chargerent-rental-log-audit/reference-card.png'});
});

test('YYZ refunded purchase displays an ordered five-step log without internal queue noise @desktop', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    const card = page.getByTestId('yyz-refunded-purchase');
    await card.locator('summary').click();
    await expect(card.locator('summary')).toContainText('5 entries');
    await expect(card.getByText('Return deadline passed', {exact: true})).toBeVisible();
    await expect(card.getByText('Payment captured', {exact: true})).toBeVisible();
    await expect(card.getByText('Refund recorded', {exact: true})).toBeVisible();
    await expect(card.getByText('Purchase Verification Held')).toHaveCount(0);
    await expect(card.getByText('Dispense command queued')).toHaveCount(0);
    const titles = await card.locator('details > div > div p.font-semibold').allTextContents();
    expect(titles).toEqual(['Rental created', 'Charger dispensed', 'Return deadline passed', 'Payment captured', 'Refund recorded']);
    await card.screenshot({path: '/tmp/chargerent-rental-log-audit/yyz-refunded-purchase.png'});
});

test('French rental card displays the reference label @desktop', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html?lang=fr');
    const card = page.getByTestId('reference-rental-card');
    await expect(card.getByText('Référence', {exact: false})).toBeVisible();
    await expect(card.getByText('R0000435', {exact: true})).toBeVisible();
});

test('late physical returns retain Purchased status across payment gateways', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    for (const gateway of ['STRIPE', 'PAYTERP68']) {
        const card = page.getByTestId(`late-purchase-${gateway}`);
        await expect(card.getByText('Purchased', {exact: true})).toBeVisible();
        await expect(card.getByTestId('returned-after-purchase-cutoff')).toContainText('Returned after purchase cutoff');
    }
});

test('all rental log schemas render with matching error badges @desktop', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    await expect(page.getByRole('heading', {name: 'Rental process log verification'})).toBeVisible();
    for (const name of ['Besiter local', 'Lita local', 'Payter legacy', 'Stripe backend', 'CTF7', 'UID', 'Apollo']) {
        const sample = page.getByTestId(name);
        await sample.locator('summary').click();
        await expect(sample.getByText('Error filter: no', {exact: false})).toBeVisible();
        await expect(sample.locator('.bg-red-100')).toHaveCount(0);
        await expect(sample.getByText(/Charger dispensed/, {exact: false})).toHaveCount(1);
        await expect(sample.getByText('Rental returned', {exact: true})).toBeVisible();
    }
    const local = page.getByTestId('Besiter local');
    await expect(local.getByText(/S: 12.*Board: 3.*Board slot: 4/)).toBeVisible();
    await expect(local.getByText('Authorization released', {exact: true})).toBeVisible();
    const failed = page.getByTestId('Vend failed');
    await expect(failed.locator('summary').getByText('1 error', {exact: true})).toBeVisible();
    const pending = page.getByTestId('Pending');
    await pending.locator('summary').click();
    await expect(pending.locator('.bg-red-50')).toHaveCount(0);
    await expect(pending.getByText('Attempt 1: Dispense requested')).toBeVisible();
    expect(errors).toEqual([]);
    await page.screenshot({path: '/tmp/chargerent-rental-log-audit/desktop.png', fullPage: true});
});

test('French rental logs translate the new payment and controller labels @desktop', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html?lang=fr');
    const local = page.getByTestId('Besiter local');
    await local.locator('summary').click();
    await expect(local.getByText('Autorisation libérée', {exact: true})).toBeVisible();
    await expect(local.getByText(/Carte: 3.*Emplacement sur la carte: 4/)).toBeVisible();
});

test('Payter duplicate audit renders one numbered dispense with hardware evidence @desktop', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    const sample = page.getByTestId('Payter duplicated audit');
    await sample.locator('summary').click();
    await expect(sample.getByText('Attempt 1: Charger dispensed', {exact: true})).toBeVisible();
    await expect(sample.getByText(/Attempt 2/)).toHaveCount(0);
    await expect(sample.getByText(/Exit: 1/)).toBeVisible();
});

test('rental details stay readable on a narrow screen', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    const local = page.getByTestId('Besiter local');
    await local.locator('summary').click();
    await expect(local.getByText('Attempt 1: Charger dispensed')).toBeVisible();
    await expect(local.getByText('Authorization released', {exact: true})).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    expect(overflow).toBe(false);
    await page.screenshot({path: '/tmp/chargerent-rental-log-audit/mobile.png'});
});

test('YYZ refund timeline fits a narrow rental card', async ({page}) => {
    await page.goto('/portal/tests/fixtures/rental-process-log.html');
    const card = page.getByTestId('yyz-refunded-purchase');
    await card.locator('summary').click();
    await expect(card.getByText('Refund recorded', {exact: true})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await card.screenshot({path: '/tmp/chargerent-rental-log-audit/yyz-refunded-purchase-mobile.png'});
});
