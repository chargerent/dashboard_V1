/* global window, document, getComputedStyle */
// Render actual original/replacement components with the isolated local server.
import {chromium, expect} from '@playwright/test';
import {mkdir, writeFile, stat} from 'node:fs/promises';
const output='/Users/georgegazelian/Documents/ChatGPT/chargerent.ca/output/yyz-qr-walkthrough-20261217';
await mkdir(output+'/captures',{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const phases=['landing','payment','dispense','ready','hold','return','receipt'];
const screens={},errors=[],blocked=[];
try {
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,timezoneId:'America/Toronto'});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname==='127.0.0.1'&&url.port==='4323'||url.protocol==='data:')return route.continue();
    blocked.push(url.origin+url.pathname);return route.abort();
  });
  for(const language of ['en','fr']) {
    screens[language]={current:{},replacement:{}};
    for(const side of ['current','replacement']) {
      for(const phase of phases) {
        if(side==='current'&&['return','receipt'].includes(phase)){screens[language][side][phase]=screens[language][side].hold;continue;}
        const page=await context.newPage();page.on('pageerror',error=>errors.push({side,language,phase,message:error.message}));
        if(side==='current') {
          await page.goto(`http://127.0.0.1:4323/original?lang=${language}`,{waitUntil:'networkidle'});
          await page.waitForFunction(()=>window.reviewOriginalReady?.());
          await page.evaluate(phase=>window.reviewOriginal(phase),phase);
          const target={landing:'page-rent',payment:'page-payment',dispense:'page-dispensing',ready:'page-thankyou',hold:'page-receipt'}[phase];
          await page.waitForFunction(id=>{
            const element=document.getElementById(id);
            return element?.classList.contains('active')&&getComputedStyle(element).opacity==='1';
          },target);
          if(phase==='payment')await expect(page.locator('iframe')).toHaveCount(2);
          if(phase==='hold')await expect(page.locator('#receipt-amount')).toHaveText('$35.00');
        } else {
          const url=['hold','receipt'].includes(phase)?`/r/receipt/pi_demo?phase=${phase}&lang=${language}#demo-private-link`:`/r/CA8000?phase=${phase}&lang=${language}`;
          await page.goto('http://127.0.0.1:4323'+url,{waitUntil:'networkidle'});
          if(['landing','payment'].includes(phase)) {
            const footer=page.getByRole('contentinfo'),help=footer.getByRole('link',{name:language==='fr'?'Conditions | Aide':'Terms | Help',exact:true});
            await expect(footer.getByRole('button',{name:'FAQ',exact:true})).toBeVisible();
            await expect(footer.getByRole('link')).toHaveCount(1);
            const href=new URL(await help.getAttribute('href'));
            if(href.origin!=='https://chargerentstations.com'||href.pathname!=='/help/chargerent')throw Error('Wrong help landing page.');
            for(const [key,value] of Object.entries({source:'qr_landing_page',brand:'chargerent',phone:'CA',stationid:'CA8000',client:'SDI',lang:language}))if(href.searchParams.get(key)!==value)throw Error('Wrong help variable: '+key);
            const rent=page.getByRole('button',{name:language==='fr'?'Louer un chargeur':'Rent a charger',exact:true});
            await expect(rent).toBeVisible({timeout:10000});
            if(phase==='payment'){
              await rent.click();const checkbox=page.getByRole('checkbox');
              await expect(checkbox.locator('..').getByRole('link')).toHaveCount(0);
              await expect(page.getByRole('button',{name:language==='fr'?'Payer':'Pay',exact:true})).toBeDisabled();
              await checkbox.check();await expect(page.getByRole('button',{name:language==='fr'?'Payer':'Pay',exact:true})).toBeEnabled();
              await expect(page.getByRole('heading',{name:language==='fr'?'Paiement sécurisé':'Secure payment',exact:true})).toBeVisible();
            }
          } else if(phase==='hold')await expect(page.getByText(language==='fr'?'En attente':'Pending',{exact:true})).toBeVisible();
          else if(phase==='receipt')await expect(page.getByText(language==='fr'?'0,00 $':'CA$0.00',{exact:true})).toBeVisible();
          else await expect(page.getByRole('status').filter({has:page.locator('h2')})).toBeVisible();
        }
        if(side==='replacement'){
          const footerHelp=page.getByRole('contentinfo').getByRole('link',{name:language==='fr'?'Conditions | Aide':'Terms | Help',exact:true});
          await expect(footerHelp).toBeVisible();
          if(!['landing','payment'].includes(phase))await expect(footerHelp).toHaveAttribute('href',/[?&]ref=R0000123/);
          const help=new URL(await footerHelp.getAttribute('href'));
          if(help.searchParams.get('lang')!==language||help.searchParams.get('client')!=='SDI'||help.searchParams.get('stationid')!=='CA8000'||help.searchParams.get('phone')!=='CA')throw Error('Help context lost at '+phase);
          if(['landing','payment'].includes(phase)&&help.searchParams.has('ref'))throw Error('Prepayment reference leaked.');
          if(!['landing','payment'].includes(phase)&&help.hash!=='#support=demo-matching-proof')throw Error('Matching proof lost at '+phase);
        }
        await page.evaluate(()=>document.fonts.ready);
        const file=`${language}-${side}-${phase}.jpg`;
        await page.screenshot({path:output+'/captures/'+file,type:'jpeg',quality:52,fullPage:true});
        screens[language][side][phase]={file,text:(await page.locator(side==='current'?'.page.active':'body').innerText()).slice(0,5000),bytes:(await stat(output+'/captures/'+file)).size};
        if(side==='replacement'&&phase==='return'){
          await page.getByRole('button',{name:language==='fr'?'Commencer une nouvelle location':'Start a new rental',exact:true}).click();
          await expect(page.getByRole('contentinfo').getByRole('link')).not.toHaveAttribute('href',/[?&]ref=/);
        }
        await page.close();
      }
    }
  }
  if(errors.length)throw Error(JSON.stringify(errors));
  const report={capturedAt:new Date().toISOString(),stationId:'CA8000',simulation:true,
    source:'Original HTML/CSS/JavaScript and current replacement React components; simulated payment fields and state data.',
    phases,languages:['en','fr'],screens,errors,blockedExternalRequests:blocked,
    realPayments:0,realDispenses:0,realReturns:0};
  await writeFile(output+'/capture-manifest.json',JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({passed:true,images:Object.values(screens).flatMap(x=>Object.values(x)).reduce((n,x)=>n+Object.keys(x).length,0),errors,blockedExternalRequests:blocked.length}));
} finally {await browser.close();}
