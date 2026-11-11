import {test,expect} from '@playwright/test';
const fixture='/portal/tests/fixtures/demos-access.html';
for(const suffix of ['', ' @desktop']){
 for(const role of ['user','partner']){
  test(`${role} sees Demos in the admin header only when granted${suffix}`,async({page})=>{
   await page.goto(fixture+'?role='+role);
   await expect(page.locator('header [data-demos-link]')).toHaveCount(0);
   await page.goto(fixture+'?role='+role+'&demos=1');
   await expect(page.locator('header[data-admin-page-header] [data-demos-link]')).toBeVisible();
   await expect(page.getByText('Demos are enabled for this account.',{exact:false})).toBeVisible();
   await expect(page.getByText('provision_kiosk',{exact:true})).toHaveCount(0);
   await page.getByRole('button',{name:'Back to dashboard'}).click();
   await expect(page.getByText('Dashboard',{exact:true})).toBeVisible();
   await expect(page.locator('[data-demos-link]')).toHaveCount(0);
  });
  test(`${role} Demos permission can be toggled and saved${suffix}`,async({page})=>{
   await page.goto(fixture+'?role='+role+'&card=1');
   await page.getByRole('button',{name:'features',exact:true}).click();
   const toggle=page.getByRole('checkbox',{name:'demos',exact:true});
   await expect(toggle).not.toBeChecked();await page.getByText('demos',{exact:true}).locator('..').locator('label').click();
   await expect(toggle).toBeChecked();
   await page.getByRole('button',{name:'Save',exact:true}).click();
   await expect(page.locator('[data-saved]')).toContainText('"demos":true');
  });
 }
 test(`scoped demo workspace defaults new demos to the owner and offers only authorized clients${suffix}`,async({page})=>{
  await page.route('https://demo.chargerentstations.com/api/admin/**',route=>{
   const path=new URL(route.request().url()).pathname;
   return route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(path.endsWith('/access')?{uid:'fixture-user',isAdmin:false,defaultClientId:'fixture-user',clients:[{uid:'fixture-user',clientId:'FIXTURE',name:'My company'}]}:{items:[]})});
  });
  await page.goto(fixture+'?workspace=1&demos=1');
  await expect(page.getByText('Create your first client demo.')).toBeVisible();
  await page.getByRole('button',{name:'New demo',exact:true}).click();
  const clients=page.getByRole('combobox',{name:'Client',exact:true});
  await expect(clients).toHaveValue('fixture-user');
  await expect(clients.locator('option')).toHaveText(['My company']);
  await expect(page.locator('[data-demos-link]')).toHaveCount(0);
 });
}
