/* global document, window */
// Exercises the real US onboarding service from isolated React screens. Every
// account, email and Stripe call uses the local test adapters; no live calls.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile, readdir, mkdir} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import {chromium} from '@playwright/test';
const require = createRequire(import.meta.url);
const {setup, ADMIN} = require('../functions/usPartnerOnboardingTestSupport.js');
const h = setup();
const output = path.resolve('tmp/us-agreement-onboarding-20261209/ui');
await mkdir(output, {recursive: true});
await build({configFile: false, plugins: [react(), {name: 'local-agreement-fixture', enforce: 'pre',
  resolveId(id) {if (id.startsWith('\0us-agreement-')) return id; if (id.endsWith('/utils/callableRequest.js')) return '\0us-agreement-api';},
  load(id) {
    if (id === '\0us-agreement-style.css') return '@tailwind base; @tailwind components; @tailwind utilities;body{font-family:Arial,sans-serif}';
    if (id === '\0us-agreement-api') return `export async function callFunctionPublic(name,data={}){const r=await fetch('/fixture-api/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const b=await r.json();if(b.error)throw new Error(b.error);return b.result;}export const callFunctionWithAuth=callFunctionPublic;`;
    if (id === '\0us-agreement-entry') return `import React from 'react';import{createRoot}from'react-dom/client';import Admin from '${path.resolve('src/pages/RegionalPartnerOnboardingAdminPage.jsx')}';import Partner from '${path.resolve('src/pages/RegionalPartnerOnboardingPage.jsx')}';import '\0us-agreement-style.css';const q=new URLSearchParams(location.search);createRoot(document.getElementById('root')).render(q.get('view')==='admin'?React.createElement(Admin):React.createElement(Partner,{token:q.get('partnerInvite')}));`;
  },
}], css: {postcss: {plugins: [tailwindcss({content: ['./src/pages/*Partner*.jsx', './src/components/UI/DashboardPageActions.jsx']}), autoprefixer()]}},
  build: {outDir: output, emptyOutDir: true, copyPublicDir: false, rollupOptions: {input: '\0us-agreement-entry', output: {entryFileNames: 'assets/test.js', assetFileNames: 'assets/[name]-[hash][extname]'}}}});
const calls = [], unexpected = [];
let currentId;
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/fixture-api/')) {
      let body = ''; for await (const part of req) body += part;
      const input = JSON.parse(body || '{}'), name = url.pathname.split('/').at(-1); calls.push(name);
      let result;
      if (name === 'admin_listRegionalPartnerInvites') result = {invitations: [...h.records].filter(([key, value]) => key.startsWith('regionalPartnerOnboardingInvites/') && !value.revokedAt).map(([key, value]) => ({...value, id: key.split('/').at(-1), payoutReady: value.payout?.ready, payoutStatus: value.payout?.status, createdAt: value.createdAt.toISOString(), expiresAt: value.expiresAt.toISOString()}))};
      else if (name === 'admin_createRegionalPartnerInvite') {result = await h.service.createInvite({authState: ADMIN, input}); currentId = result.id;}
      else if (name === 'partnerOnboarding_status') result = await h.service.getStatus(input);
      else if (name === 'partnerOnboarding_submitProfile') result = await h.service.submitProfile({token: input.token, input});
      else if (name === 'partnerOnboarding_requestAgreementCode') result = await h.service.requestAgreementCode(input);
      else if (name === 'partnerOnboarding_signAgreement') result = await h.service.signAgreement({token: input.token, input});
      else if (name === 'admin_reviewUsPartnerAgreement') result = await h.service.reviewAgreement({authState: ADMIN, ...input});
      else if (name === 'admin_countersignUsPartnerAgreement') result = await h.service.countersignAgreement({authState: ADMIN, inviteId: input.inviteId, input});
      else if (name === 'admin_activateRegionalPartner') result = await h.service.activate({authState: ADMIN, ...input});
      else if (name === 'admin_resendUsPartnerExecutedAgreement') result = await h.service.resendExecutedAgreement({authState: ADMIN, ...input});
      else if (name === 'partnerOnboarding_usPayoutLink') result = await h.service.createPayoutLink(input);
      else throw new Error('Unexpected API: ' + name);
      res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({result})); return;
    }
    if (url.pathname === '/') {
      const css = (await readdir(output + '/assets')).filter(n => n.endsWith('.css'));
      res.writeHead(200, {'Content-Type': 'text/html'}).end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css.map(n => `<link rel="stylesheet" href="/assets/${n}">`).join('')}<div style="background:#ffefab;padding:8px;text-align:center">LOCAL TEST FIXTURE — no real accounts or emails</div><div id="root"></div><script type="module" src="/assets/test.js"></script>`); return;
    }
    if (!/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {res.writeHead(404).end(); return;}
    res.writeHead(200, {'Content-Type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css'}).end(await readFile(output + url.pathname));
  } catch (error) {unexpected.push(error.message); res.writeHead(400, {'Content-Type': 'application/json'}).end(JSON.stringify({error: error.message}));}
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({headless: true, channel: 'chrome'});
try {
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}});
  const uiErrors = [];
  context.on('page', p => p.on('pageerror', e => uiErrors.push(e.message)));
  await context.route('**/*', async route => {
    const host = new URL(route.request().url()).hostname;
    if (host === '127.0.0.1') await route.continue();
    else if (host === 'storage.example') await route.fulfill({contentType: 'text/html', body: 'LOCAL TEST PDF VIEW'});
    else {uiErrors.push('Unexpected external request: ' + host); await route.abort();}
  });
  const admin = await context.newPage(); await admin.goto(base + '?view=admin');
  assert.equal(await admin.getByLabel('Agreement setup').inputValue(), 'new');
  for (const [label, value] of [['Contact name','Natasha Peri'], ['Contact email','msc-workflow@example.test'], ['Dashboard username','msc'], ['Partner ID','MSC'], ['Agreed territory or account scope','New York approved accounts'], ['Partner business name','MSC'], ['Agreed commission (%)','40']]) await admin.getByLabel(label, {exact: true}).fill(value);
  assert.equal(await admin.getByLabel('Legal company name in agreement').count(), 0);
  await admin.getByRole('button', {name: 'Create and email invitation'}).click();
  await admin.getByText(/The US invitation was emailed/).waitFor();
  assert.equal(h.mails.length, 1); assert.equal(h.authUsers.get('us-partner-MSC').disabled, true);
  const inviteUrl = h.mails[0].body.match(/https:\/\/chargerentstations.com\/portal\/\?partnerInvite=[a-f0-9]+/)[0];
  const token = new URL(inviteUrl).searchParams.get('partnerInvite');
  const partner = await context.newPage(); await partner.goto(base + '?partnerInvite=' + token);
  await partner.getByRole('heading', {name: 'Enter your business details'}).waitFor();
  for (const [label, value] of [['Legal company name','MSC Workflow QA LLC'], ['Business telephone','+1 212-555-0100'], ['Business address','100 Test Avenue'], ['City','New York'], ['US state (two letters)','NY'], ['ZIP code','10001'], ['Authorized signer full name','Natasha Peri'], ['Authorized signer title','Authorized Representative']]) await partner.getByLabel(label, {exact: true}).fill(value);
  await partner.getByRole('button', {name: 'Save details and prepare agreement'}).click();
  await partner.getByRole('heading', {name: 'Review and sign your agreement'}).waitFor();
  assert.equal(await partner.getByRole('button', {name: 'Email verification code'}).isEnabled(), false);
  const popup = partner.waitForEvent('popup'); await partner.getByRole('link', {name: 'Open agreement PDF', exact: true}).click(); await (await popup).close();
  await partner.getByRole('button', {name: 'Email verification code'}).click();
  await partner.getByText(/Verification code emailed/).waitFor();
  for (const label of [/reviewed the complete agreement/, /authorized to sign/, /consent to electronic/, /intend my electronic/]) await partner.getByRole('checkbox', {name: label}).check();
  await partner.getByLabel('Six-digit email code').fill('654321');
  await partner.screenshot({path: output + '/partner-signing-desktop.png', fullPage: true});
  await partner.getByRole('button', {name: 'Sign agreement', exact: true}).click();
  await partner.getByRole('heading', {name: 'Awaiting Chargerent countersignature'}).waitFor();
  assert.equal(await partner.getByRole('button', {name: /payout setup|Set up payouts/}).count(), 0);
  await partner.reload(); await partner.getByRole('heading', {name: 'Awaiting Chargerent countersignature'}).waitFor();
  await admin.reload(); const card = admin.getByRole('article').filter({hasText:'Natasha Peri'});
  assert.equal(await card.getByRole('button', {name: 'Approve and activate dashboard'}).count(), 0);
  await card.getByRole('button', {name: 'Review and countersign agreement'}).click();
  await card.getByText('MSC Workflow QA LLC · 40% · USD').waitFor();
  assert.equal(await card.getByRole('button', {name: 'Countersign and email executed copy'}).isEnabled(), false);
  const adminPopup = admin.waitForEvent('popup'); await card.getByRole('link', {name: 'Open current agreement PDF'}).click(); await (await adminPopup).close();
  await card.getByLabel('Your full name').fill('QA Company Signer'); await card.getByLabel('Your company title').fill('Authorized Officer');
  for (const label of [/reviewed the complete partner-signed/, /authorized to sign/, /consent to electronic/, /intend to bind/]) await card.getByRole('checkbox', {name:label}).check();
  await admin.screenshot({path: output + '/admin-review-desktop.png', fullPage:true});
  await card.getByRole('button', {name: 'Countersign and email executed copy'}).click();
  await card.getByText('Countersigned and executed copy emailed.').waitFor();
  await partner.getByRole('button', {name: 'Refresh status'}).click(); await partner.getByRole('heading', {name:'Commission payouts'}).waitFor();
  assert.ok(h.mails.at(-1).attachments[0].content.length > 1000);
  h.ready(); await partner.getByRole('button', {name:'Refresh status'}).click(); await partner.getByRole('heading', {name:'Ready for Chargerent review'}).waitFor();
  await partner.setViewportSize({width:390,height:844}); await partner.screenshot({path:output + '/partner-mobile.png',fullPage:true});
  assert.equal(await partner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);
  await admin.reload(); await admin.setViewportSize({width:390,height:844}); await admin.screenshot({path:output + '/admin-mobile.png',fullPage:true});
  assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);
  await admin.getByRole('article').getByRole('button', {name:'Approve and activate dashboard'}).click(); await admin.getByText(/Natasha Peri's dashboard was activated/).waitFor();
  await partner.reload(); await partner.getByRole('heading', {name:'Your dashboard is ready'}).waitFor();
  assert.equal(await partner.getByRole('link', {name:/Password link expired/}).count(),1);
  assert.equal(h.records.get('regionalPartnerOnboardingInvites/'+currentId).commissionPercent,40);
  assert.equal(h.stripeCalls.filter(c => c.method==='create').length,1);
  assert.deepEqual(unexpected,[]); assert.deepEqual(uiErrors,[]);
  console.log('Passed full local browser journey: invitation, business profile, exact PDF review, OTP signature, reload, admin review/countersign, executed email attachment, payout readiness, activation and password recovery; desktop/mobile fit.');
} finally {await browser.close(); await new Promise(resolve => server.close(resolve));}
