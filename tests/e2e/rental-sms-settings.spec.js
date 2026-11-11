import {test, expect} from '@playwright/test';
test('client reminder defaults, custom delays and disabled reminders save independently @desktop', async ({page}) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/portal/tests/fixtures/rental-sms-settings.html');
  const delay = page.getByLabel('First reminder after (minutes)');
  await expect(delay).toHaveValue('120');
  await delay.fill('5'); await expect(page.getByRole('button', {name: 'Save text settings'})).toBeDisabled();
  await delay.fill('45'); await page.getByRole('button', {name: 'Save text settings'}).click();
  await expect(page.getByRole('status')).toContainText('Saved for this client');
  await page.getByLabel('Client', {exact: true}).selectOption('CLIENT_B');
  await expect(delay).toHaveValue('60'); await expect(page.getByRole('checkbox')).not.toBeChecked();
  await page.getByLabel('Client', {exact: true}).selectOption('CLIENT_A');
  await expect(delay).toHaveValue('45'); await expect(page.getByRole('checkbox')).toBeChecked();
  await page.screenshot({path: 'output/phone-checkout/client-sms-settings.png'});
  expect(errors).toEqual([]);
});
