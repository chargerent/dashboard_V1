import {test,expect} from '@playwright/test';
const preview='/portal/tests/fixtures/stripe-offline-pricing.html';
test('pricing saves offline card opt-in separately from free mode and persists after saving @desktop',async({page})=>{
 await page.goto(preview);await page.getByText('Pricing',{exact:true}).click();
 await page.getByRole('radio',{name:'Stripe M2',exact:true}).check();
 const toggle=page.getByRole('switch',{name:'Stripe offline card payments',exact:true});
 await expect(toggle).not.toBeChecked();await toggle.check();
 await page.locator('input[name="stripeOfflineMaxPayment"]').fill('35.25');
 await page.locator('input[name="stripeOfflineMaxPending"]').fill('250');
 await page.getByRole('button',{name:'Save Pricing',exact:true}).click();
 const saved=await page.evaluate(()=>window.savedPricing.pricing);
 expect(saved.stripeOfflinePayments).toBe(true);expect(saved.offline).toBe(false);
 expect(saved.stripeOfflineMaxPayment).toBe(35.25);expect(saved.stripeOfflineMaxPending).toBe(250);
 expect(saved.buyprice).toBe(30);
 await expect(toggle).toBeChecked();
 await toggle.locator('xpath=ancestor::div[@data-terminal-settings][1]').screenshot({path:'.codex-tmp/library-sierra/stripe-offline-payments.png'});
 await toggle.uncheck();await page.getByRole('button',{name:'Save Pricing',exact:true}).click();
 expect((await page.evaluate(()=>window.savedPricing.pricing)).stripeOfflinePayments).toBe(false);
 await page.getByRole('checkbox',{name:'Button',exact:true}).check();
 await expect(toggle).toHaveCount(0);
 await expect(page.getByText('No-card rental mode takes priority.',{exact:false})).toHaveCount(0);

});
test('legacy server-controlled kiosks do not offer unsupported offline collection @desktop',async({page})=>{
 await page.goto(preview+'?legacy=true');await page.getByText('Pricing',{exact:true}).click();
 await expect(page.getByRole('switch',{name:'Stripe offline card payments',exact:true})).toHaveCount(0);
});
