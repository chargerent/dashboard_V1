import {test,expect} from '@playwright/test';

const fixture='/portal/tests/fixtures/preview-screen-resolution.html';
test.beforeEach(async({page})=>{
  await page.route('**/src/integrated-media/dashboardAuth.js*',route=>route.fulfill({
    contentType:'text/javascript',body:'export async function getDashboardIdToken(){return "local-preview-test";}',
  }));
  await page.route('**/api/stations/*/manifest',route=>route.fulfill({json:{manifest:{
    schemaVersion:1,stationId:'US6000',revision:1,orientation:'landscape',
    stationBrand:'eventcharging',background:'#FFFFFF',zones:[],assets:[],checkout:{enabled:true,height:.16},
  }}}));
});

test('reported station dimensions drive the full preview and enlarged checkout @desktop',async({page})=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(fixture);
  const preview=page.getByTestId('stripe-device-preview');
  await expect(preview).toHaveAttribute('data-screen-width','1280');
  await expect(preview).toHaveAttribute('data-screen-height','800');
  await expect(page.getByTestId('preview-screen-source')).toHaveText('Screen size reported by US6000.');
  await expect(page.getByText('1280 × 800 · full-screen media',{exact:true})).toBeVisible();
  await expect(page.getByText('Expanded checkout card: 1233 × 386 px · 24 px from the bottom.',{exact:true})).toBeVisible();
  await expect.poll(()=>preview.evaluate(element=>{
    const bounds=element.getBoundingClientRect();
    return Math.round(bounds.width/bounds.height*100);
  })).toBe(160);
  await page.getByRole('complementary',{name:'Stripe preview'}).screenshot({path:'output/preview-screen-resolution/US6000-preview.png'});
  await page.getByRole('button',{name:'Enlarge floating card'}).click();
  const detail=page.getByTestId('stripe-payment-detail');
  await expect(detail).toHaveAttribute('data-screen-width','1280');
  await expect(detail).toHaveAttribute('data-screen-height','800');
  await page.getByRole('dialog',{name:'Enlarged payment preview'}).screenshot({path:'output/preview-screen-resolution/US6000-enlarged.png'});
  await page.getByRole('button',{name:'Close enlarged payment preview'}).click();
  await page.getByLabel('Preview screen orientation',{exact:true}).selectOption('portrait');
  await expect(preview).toHaveAttribute('data-screen-width','800');
  await expect(preview).toHaveAttribute('data-screen-height','1280');
  await page.getByLabel('Preview screen orientation',{exact:true}).selectOption('auto');
  await page.getByLabel('Preview kiosk',{exact:true}).selectOption('US6001');
  await expect(preview).toHaveAttribute('data-screen-width','1920');
  await expect(page.getByTestId('preview-screen-source')).toHaveText('Station screen size unavailable. Using an example canvas.');
  await expect(page.getByText('1920 × 1080 · example canvas',{exact:true})).toBeVisible();
  await page.getByLabel('Preview kiosk',{exact:true}).selectOption('US8012');
  await expect(preview).toHaveAttribute('data-screen-width','1080');
  await expect(preview).toHaveAttribute('data-screen-height','1920');
  await expect(preview).toHaveAttribute('data-screen-template','ck40-v1');
  await expect(page.getByTestId('preview-screen-template')).toHaveText('CK40 · large portrait · v1');
  await expect(page.getByText('Expanded checkout card: 1016 × 307 px · 32 px from the bottom.',{exact:true})).toBeVisible();
  await page.getByRole('complementary',{name:'Stripe preview'}).screenshot({path:'output/preview-screen-resolution/CK40-preview.png'});
  await page.getByLabel('Preview kiosk',{exact:true}).selectOption('US6000');
  await expect(preview).toHaveAttribute('data-screen-width','1280');
  await expect(preview).toHaveAttribute('data-screen-template','cts12-v1');
  expect(await page.evaluate(()=>window.profileWrites)).toEqual([]);
  expect(await page.evaluate(()=>window.screenReads)).toBe(1);
  expect(errors).toEqual([]);
});

test('failed device lookup labels the fallback instead of claiming a station resolution @desktop',async({page})=>{
  await page.goto(fixture+'?unavailable=1');
  await expect(page.getByTestId('preview-screen-source')).toHaveText('Station screen size unavailable. Using an example canvas.');
  await expect(page.getByText('1280 × 800 · example canvas',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.profileWrites)).toEqual([]);
});
