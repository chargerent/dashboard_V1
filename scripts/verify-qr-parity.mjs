/* global document, innerWidth */
// Local fixture verification only. Start the documented fixture, Vite and Next dev servers first.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const output=fileURLToPath(new URL('../output/qr-parity-20261217',import.meta.url));await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});const context=await browser.newContext({viewport:{width:1360,height:960}});
const errors=[],paymentRequests=[];context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
context.on('request',r=>{if(/stripe\.com|\/api\/mobile-checkout/.test(r.url()))paymentRequests.push(r.url().split('?')[0]);});
try{
 const page=await context.newPage();await page.goto('http://127.0.0.1:4319/portal/tests/fixtures/qr-checkout-customizer.html');
 await page.getByRole('button',{name:'Pricing',exact:true}).click();
 await page.getByRole('combobox',{name:'QR profile country'}).selectOption('CA');
 await page.getByRole('button',{name:'Customize landing page',exact:true}).click();
 const dialog=page.getByRole('dialog');await expect(dialog.getByLabel('Use inherited landing page')).toBeEnabled();
 await dialog.getByLabel('Use inherited landing page').uncheck();await dialog.getByRole('button',{name:'Load YYZ / Rogers preset'}).click();
 await expect(dialog.getByRole('switch',{name:'Enable customer details form'})).not.toBeChecked();
 await expect(dialog.getByRole('checkbox',{name:'Offer Français'})).toBeChecked();await expect(dialog.getByRole('checkbox',{name:'Offer Español'})).not.toBeChecked();
 const preview=page.frameLocator('iframe[title="QR landing page live preview"]');await expect(preview.getByText('YYZ / GATE D31',{exact:true})).toBeVisible();
 await expect(preview.getByRole('img',{name:'Rogers',exact:true})).toBeVisible();
 await preview.getByRole('button',{name:'Français',exact:true}).click();await expect(preview.getByRole('button',{name:'Louer un chargeur',exact:true})).toBeVisible();
 await preview.getByRole('button',{name:'FAQ',exact:true}).click();await expect(preview.getByRole('dialog')).toContainText('Quel est ce service');
 await preview.getByRole('button',{name:'Fermer',exact:true}).click();await preview.getByRole('button',{name:'Louer un chargeur',exact:true}).click();
 await expect(preview.getByRole('checkbox',{name:'Accepter les tarifs et conditions de location'})).toBeVisible();await expect(preview.getByRole('button',{name:'Payer',exact:true})).toBeDisabled();
 await preview.getByRole('checkbox',{name:'Accepter les tarifs et conditions de location'}).check();await expect(preview.getByRole('button',{name:'Payer',exact:true})).toBeEnabled();
 await preview.getByRole('button',{name:'Fermer',exact:true}).click();
 await dialog.getByLabel('EN Welcome message',{exact:true}).fill('YYZ sample preview '+randomUUID());
 await dialog.getByRole('button',{name:'Save landing page',exact:true}).click();await expect(dialog.getByRole('status')).toContainText('Landing page saved');
 const ca=await(await fetch('http://127.0.0.1:4320/qrCheckout_publicPage?stationId=CA8000')).json();
 if(ca.profile.appearance.layout!=='classic'||ca.profile.customerForm.enabled||ca.checkoutEnabled)throw Error('Canadian profile or commissioning isolation failed.');
 const us=await(await fetch('http://127.0.0.1:4320/qrCheckout_publicPage?stationId=US0000')).json();if(us.profile.appearance.layout!=='modern')throw Error('US profile changed.');
 await page.screenshot({path:output+'/dashboard.png',fullPage:true});
 const mobile=await context.newPage();await mobile.setViewportSize({width:390,height:844});await mobile.goto('http://127.0.0.1:4318/r/preview?preset=yyz');await expect(mobile.getByRole('button',{name:'Rent a charger',exact:true})).toBeVisible();
 await mobile.getByLabel('Design preview controls').evaluate(e=>e.style.display='none');await mobile.screenshot({path:output+'/replacement-en.png',fullPage:true});
 await mobile.getByRole('button',{name:'Français',exact:true}).click();await mobile.screenshot({path:output+'/replacement-fr.png',fullPage:true});
 await mobile.getByRole('button',{name:'FAQ',exact:true}).click();await expect(mobile.getByRole('dialog')).toContainText('Quel est ce service');await mobile.getByRole('button',{name:'Fermer',exact:true}).click();
 await mobile.getByLabel('Design preview controls').evaluate(e=>e.style.display='');await mobile.getByRole('button',{name:'Preview success',exact:true}).click();
 await mobile.getByRole('button',{name:'Voir votre reçu',exact:true}).click();await expect(mobile.getByRole('dialog')).toContainText('Votre reçu');
 if(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Mobile page overflows horizontally.');
 if(paymentRequests.length||errors.length)throw Error(JSON.stringify({paymentRequests,errors}));
 const result={passed:true,checks:['Canadian preset round trip','US/Canada isolation','English/French page and payment','original full FAQ','required consent with form off','mobile geometry','receipt preview','no payment or hardware requests'],errors,paymentRequests};
 await writeFile(output+'/browser-verification.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{await browser.close();}
