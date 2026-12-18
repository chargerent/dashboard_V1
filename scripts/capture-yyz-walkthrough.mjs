/* global window, document, getComputedStyle */
// Render actual original/replacement components with the isolated local server.
import {chromium, expect} from '@playwright/test';
import {mkdir, writeFile, stat} from 'node:fs/promises';
const output='/Users/georgegazelian/Documents/ChatGPT/chargerent.ca/output/yyz-qr-walkthrough-20261217';
await mkdir(output+'/captures',{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
const phases=['landing','payment','dispense','ready','hold','return','receipt'];
const screens={},errors=[],blocked=[];
let checkoutAlignment;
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
            const faqLeft=await footer.getByRole('button',{name:'FAQ',exact:true}).evaluate(element=>element.getBoundingClientRect().left);
            const helpLeft=await help.evaluate(element=>element.getBoundingClientRect().left);
            if(faqLeft>=helpLeft)throw Error('Footer order changed.');
            const textPositions=await footer.locator('nav').evaluate(nav=>Array.from(nav.children).map(element=>{const range=document.createRange();range.selectNodeContents(element);return range.getBoundingClientRect().y;}));
            if(Math.abs(textPositions[0]-textPositions[1])>.5)throw Error('Footer FAQ and help text are misaligned.');
            const href=new URL(await help.getAttribute('href'));
            if(href.origin!=='https://chargerentstations.com'||href.pathname!=='/help/chargerent')throw Error('Wrong help landing page.');
            for(const [key,value] of Object.entries({source:'qr_landing_page',brand:'chargerent',phone:'CA',stationid:'CA8000',client:'SDI',lang:language}))if(href.searchParams.get(key)!==value)throw Error('Wrong help variable: '+key);
            const rent=page.getByRole('button',{name:language==='fr'?'Louer un chargeur':'Rent a charger',exact:true});
            await expect(rent).toBeVisible({timeout:10000});
            if(phase==='payment'){
              await rent.click();const checkbox=page.getByRole('checkbox');
              const divider=page.getByText(language==='fr'?'OU':'OR',{exact:true});
              await expect(divider).toBeVisible();
              const gaps=await divider.evaluate(element=>{
                const box=element.getBoundingClientRect();
                return [box.top-element.previousElementSibling.getBoundingClientRect().bottom,element.nextElementSibling.getBoundingClientRect().top-box.bottom];
              });
              if(gaps.some(gap=>gap<=0)||Math.abs(gaps[0]-gaps[1])>.5)throw Error('The payment divider is not centered between the wallet and card form.');
              await expect(checkbox.locator('..')).toHaveText(language==='fr'?'J’accepte les tarifs affichés et les conditions de location.':'I accept the displayed rates and rental terms.');
              await expect(page.getByText(language==='fr'?'Seul le montant final de votre location est prélevé.':'Only your final rental fee is collected.',{exact:true})).toBeVisible();
              await expect(checkbox.locator('..').getByRole('link')).toHaveCount(0);
              await expect(page.getByRole('button',{name:language==='fr'?'Payer':'Pay',exact:true})).toBeDisabled();
              await checkbox.check();await expect(page.getByRole('button',{name:language==='fr'?'Payer':'Pay',exact:true})).toBeEnabled();
              await expect(page.getByRole('heading',{name:language==='fr'?'Paiement sécurisé':'Secure payment',exact:true})).toHaveCount(0);
            }
          } else if(phase==='hold')await expect(page.getByText(language==='fr'?'En attente':'Pending',{exact:true})).toBeVisible();
          else if(phase==='receipt')await expect(page.getByText(language==='fr'?'0,00 $':'CA$0.00',{exact:true})).toBeVisible();
          else {
            const outcome=page.getByRole('status').filter({has:page.locator('h2')});
            await expect(outcome).toBeVisible();
            const receipt=page.getByRole('link',{name:language==='fr'?'Voir votre reçu':'View your receipt',exact:true});
            if(phase==='dispense'){
              await expect(receipt).toHaveCount(0);
              await expect(page.getByRole('link',{name:language==='fr'?'Conditions | Aide':'Terms | Help',exact:true})).toHaveCount(1);
            }
            else await expect(receipt).toBeVisible();
            if(phase==='ready'){
              await expect(outcome).not.toContainText(/Chargerent|slot 12|emplacement 12/i);
              await expect(outcome).toContainText(language==='fr'?'Retournez le chargeur dans une borne participante.':'Return to a participating station.');
            }
          }
        }
        if(side==='replacement'){
          const header=page.getByRole('banner');
          const logo=header.getByRole('img',{name:'Rogers',exact:true});
          await expect(logo).toHaveAttribute('src','/images/qr/rogers.svg');
          await logo.evaluate(image=>image.decode());
          const activeLanguage=header.getByRole('button',{name:language==='fr'?'Français':'English',exact:true});
          await expect(activeLanguage).toHaveAttribute('aria-pressed','true');
          await expect(activeLanguage).toHaveCSS('border-radius','50%');
          await expect(activeLanguage.locator('img')).toHaveAttribute('src',`/images/flags/${language}.svg`);
          const progress=page.getByRole('progressbar');
          if(phase==='dispense'){
            await expect(progress).toBeVisible();
            await expect(progress).toHaveAccessibleName(language==='fr'?'Progression de la distribution':'Dispensing progress');
            await expect(progress).not.toHaveAttribute('aria-valuenow',/./);
          } else await expect(progress).toHaveCount(0);
          if(['hold','receipt'].includes(phase)){
            await expect(header.getByRole('button',{name:'English',exact:true})).toBeVisible();
            await expect(header.getByRole('button',{name:'Français',exact:true})).toBeVisible();
            await expect(header.getByRole('button',{name:'Español',exact:true})).toHaveCount(0);
            await expect(page.locator('main dd').filter({hasText:/^CA8000$/})).toBeVisible();
            await expect(page.locator('[data-qr-station]')).toHaveCount(0);
            const emailReceipt=page.getByRole('button',{name:language==='fr'?'Envoyer le reçu':'Email receipt',exact:true});
            if(phase==='receipt')await expect(emailReceipt).toBeVisible();
            else await expect(emailReceipt).toHaveCount(0);
          }
          const footerHelp=page.getByRole('contentinfo').getByRole('link',{name:language==='fr'?'Conditions | Aide':'Terms | Help',exact:true});
          await expect(footerHelp).toBeVisible();
          if(!['landing','payment'].includes(phase))await expect(footerHelp).toHaveAttribute('href',/[?&]ref=R0000123/);
          const help=new URL(await footerHelp.getAttribute('href'));
          if(help.searchParams.get('lang')!==language||help.searchParams.get('client')!=='SDI'||help.searchParams.get('stationid')!=='CA8000'||help.searchParams.get('phone')!=='CA')throw Error('Help context lost at '+phase);
          if(['landing','payment'].includes(phase)&&help.searchParams.has('ref'))throw Error('Prepayment reference leaked.');
          if(!['landing','payment'].includes(phase)&&help.hash!=='#support=demo-matching-proof')throw Error('Matching proof lost at '+phase);
        }
        await page.evaluate(()=>document.fonts.ready);
        if(side==='replacement'&&!['hold','receipt'].includes(phase)){
          const geometry=await page.evaluate(()=>{
            const position=element=>{const box=element.getBoundingClientRect();return [box.left+scrollX,box.top+scrollY];};
            const station=document.querySelector('[data-qr-station]');
            return [position(station.querySelector('span')),position(station.querySelector('small')),position(document.querySelector('header a img')),position(document.querySelector('header [role="group"]')),position(document.querySelector('main'))];
          });
          checkoutAlignment??=geometry;
          if(geometry.some((position,i)=>position.some((value,j)=>Math.abs(value-checkoutAlignment[i][j])>0.5))){
            throw Error(`Checkout alignment changed in ${language} ${phase}: ${JSON.stringify(geometry)} vs ${JSON.stringify(checkoutAlignment)}`);
          }
        }
        const file=`${language}-${side}-${phase}.jpg`;
        await page.screenshot({path:output+'/captures/'+file,type:'jpeg',quality:52,fullPage:true});
        screens[language][side][phase]={file,text:(await page.locator(side==='current'?'.page.active':'body').innerText()).slice(0,5000),bytes:(await stat(output+'/captures/'+file)).size};
        if(side==='replacement'&&phase==='return'){
          await expect(page.getByRole('button',{name:language==='fr'?'Démarrer une nouvelle location':'Start a new rental',exact:true})).toHaveCount(0);
          const checkedSavedRental=page.waitForResponse(response=>response.url().includes('/v1/checkouts/')&&response.ok());
          await page.goto(`http://127.0.0.1:4323/r/CA8000?phase=rescan-after-return&lang=${language}`);
          await checkedSavedRental;
          await expect(page.getByRole('button',{name:language==='fr'?'Louer un chargeur':'Rent a charger',exact:true})).toBeVisible();
          await expect(page).not.toHaveURL(/[?&]rental=/);
          await expect(page.getByRole('contentinfo').getByRole('link')).not.toHaveAttribute('href',/[?&]ref=/);
        }
        if(side==='replacement'&&phase==='receipt'){
          await page.getByRole('textbox',{name:language==='fr'?'Courriel':'Email',exact:true}).fill('receipt@example.test');
          const emailRequest=page.waitForRequest(request=>request.url().endsWith('/v1/receipts/pi_demo/email')&&request.method()==='POST');
          await page.getByRole('button',{name:language==='fr'?'Envoyer le reçu':'Email receipt',exact:true}).click();
          const request=await emailRequest;
          if(request.postDataJSON().email!=='receipt@example.test'||request.postDataJSON().language!==language||request.headers()['x-receipt-key']!=='demo-private-link')throw Error('Receipt email lost its recipient, language or private key.');
          await expect(page.getByRole('button',{name:language==='fr'?'Reçu envoyé':'Receipt sent',exact:true})).toBeVisible();
        }
        if(side==='replacement'&&['landing','receipt'].includes(phase)){
          const next=language==='fr'?'en':'fr';
          const nextButton=page.getByRole('banner').getByRole('button',{name:next==='fr'?'Français':'English',exact:true});
          await nextButton.click();
          await expect(nextButton).toHaveAttribute('aria-pressed','true');
          await expect(page.getByRole('contentinfo').getByRole('link')).toHaveAttribute('href',new RegExp(`[?&]lang=${next}(?:&|#|$)`));
          if(phase==='receipt'&&!page.url().endsWith('#demo-private-link'))throw Error('Language selection lost the private receipt key.');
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
  console.log(JSON.stringify({passed:true,images:Object.values(screens).flatMap(x=>Object.values(x)).reduce((n,x)=>n+Object.keys(x).length,0),checkoutAlignment,errors,blockedExternalRequests:blocked.length}));
} finally {await browser.close();}
