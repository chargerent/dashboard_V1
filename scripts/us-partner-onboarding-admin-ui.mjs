/* global document, window */
// Isolated component test: all API calls stay on localhost; no accounts or mail.
import assert from 'node:assert/strict';
import {readFile, readdir, mkdir} from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import {chromium} from '@playwright/test';
const output = path.resolve('tmp/us-partner-onboarding-audit-20261207/admin-ui');
await mkdir(output, {recursive: true});
await build({configFile: false, plugins: [react(), {name: 'isolated-onboarding-test-api', enforce: 'pre',
  resolveId(id) {if (id === '\0onboarding-test-entry' || id === '\0onboarding-test.css' || id === '\0onboarding-test-api') return id; if (id.endsWith('/utils/callableRequest.js')) return '\0onboarding-test-api';},
  load(id) {
    if (id === '\0onboarding-test.css') return '@tailwind base; @tailwind components; @tailwind utilities; body{font-family:Arial,sans-serif}';
    if (id === '\0onboarding-test-api') return `export async function callFunctionWithAuth(name,data={}){const r=await fetch('/fixture-api/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const b=await r.json();if(b.error)throw new Error(b.error);return b.result} export const callFunctionPublic=callFunctionWithAuth;`;
    if (id === '\0onboarding-test-entry') return `import React from 'react';import {createRoot} from 'react-dom/client';import Admin from '${path.resolve('src/pages/RegionalPartnerOnboardingAdminPage.jsx')}';import '\0onboarding-test.css';createRoot(document.getElementById('root')).render(React.createElement(Admin,{onNavigateToDashboard:()=>{},onNavigateToAdmin:()=>{},onLogout:()=>{}}));`;
  },
}], css: {postcss: {plugins: [tailwindcss({content: ['./src/pages/RegionalPartnerOnboardingAdminPage.jsx', './src/components/UI/DashboardPageActions.jsx']}), autoprefixer()]}},
  build: {outDir: output, emptyOutDir: true, copyPublicDir: false, rollupOptions: {input: '\0onboarding-test-entry', output: {entryFileNames: 'assets/admin-test.js', assetFileNames: 'assets/[name]-[hash][extname]'}}}});
const common = {countryCode: 'US', partnerType: 'company', agreementStatus: 'fully_executed', createdAt: new Date().toISOString(), notificationStatus: 'sent'};
let invitations = [
  {...common, id: 'a'.repeat(64), contactName: 'Expired Partner', contactEmail: 'expired@example.test', clientId: 'EXPIRED', territory: 'West', profileStatus: 'complete', payoutReady: false, expiresAt: '2020-01-01T00:00:00Z', activation: {status: 'not_ready'}},
  {...common, id: 'd'.repeat(64), contactName: 'Approved Partner', contactEmail: 'approved@example.test', clientId: 'APPROVED', territory: 'East', profileStatus: 'complete', payoutReady: true, activation: {status: 'active', emailStatus: 'unknown'}},
  {...common, id: 'e'.repeat(64), contactName: 'Ready Partner', contactEmail: 'ready@example.test', clientId: 'READY', territory: 'Central', profileStatus: 'complete', payoutReady: true, activation: {status: 'not_ready'}},
];
const calls = []; const uiErrors = [];
const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/fixture-api/')) {
      const name = url.pathname.split('/').at(-1); let text = ''; for await (const part of request) text += part;
      const input = JSON.parse(text || '{}'); calls.push({name, input}); let result;
      if (name === 'admin_listRegionalPartnerInvites') result = {invitations};
      else if (name === 'admin_uploadUsPartnerExecutedAgreement') {assert.equal(input.companySigned, true); assert.equal(input.partnerSigned, true); result = {storagePath: 'regional-partners/executed/test.pdf', sha256: 'f'.repeat(64), companySigned: true, partnerSigned: true};}
      else if (name === 'admin_createRegionalPartnerInvite') {
        assert.equal(input.countryCode, 'US'); assert.equal(input.testMode, false); assert.equal(input.commissionPercent, input.clientId === 'NORTH' ? '20' : '15'); assert.equal(input.agreement.legalName, input.clientId === 'NORTH' ? 'North Partners LLC' : 'South Partners LLC');
        const id = (input.clientId === 'NORTH' ? 'b' : 'f').repeat(64); invitations.push({...common, ...input, id, payoutReady: false, profileStatus: 'not_started', activation: {status: 'not_ready'}});
        result = {id, inviteUrl: 'https://chargerentstations.com/portal/?partnerInvite=' + 'b'.repeat(64), notificationStatus: 'sent'};
      } else if (name === 'admin_resendUsPartnerInvite') {
        const entry = invitations.find((i) => i.id === input.inviteId); assert.equal(entry.contactName, 'Expired Partner');
        entry.id = 'c'.repeat(64); entry.expiresAt = '2099-01-01T00:00:00Z';
        result = {id: entry.id, inviteUrl: 'https://chargerentstations.com/portal/?partnerInvite=' + 'c'.repeat(64), notificationStatus: 'sent'};
      } else if (name === 'admin_resendUsPartnerAccessEmail') {
        const entry = invitations.find((i) => i.id === input.inviteId); assert.equal(entry.activation.status, 'active'); entry.activation.emailStatus = 'sent'; result = {emailStatus: 'sent'};
      } else if (name === 'admin_activateRegionalPartner') {
        const entry = invitations.find((i) => i.id === input.inviteId); assert.equal(entry.payoutReady, true); entry.activation = {status: 'active', emailStatus: 'sent'}; result = {emailStatus: 'sent'};
      } else throw new Error('Unexpected test API: ' + name);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({result})); return;
    }
    if (url.pathname === '/') {
      const css = (await readdir(output + '/assets')).filter((name) => name.endsWith('.css'));
      response.setHeader('Content-Type', 'text/html'); response.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css.map((name) => `<link rel="stylesheet" href="/assets/${name}">`).join('')}<div style="background:#ffefab;padding:8px;text-align:center">TEST FIXTURE — no real accounts or emails</div><div id="root"></div><script type="module" src="/assets/admin-test.js"></script>`); return;
    }
    if (!/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {response.writeHead(404).end(); return;}
    response.setHeader('Content-Type', url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css'); response.end(await readFile(output + url.pathname));
  } catch (error) {uiErrors.push(error.message); response.writeHead(500, {'Content-Type': 'application/json'}).end(JSON.stringify({error: error.message}));}
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({headless: true, channel: 'chrome'});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}}); page.on('pageerror', (error) => uiErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  assert.equal(await page.getByLabel('Partner country').inputValue(), 'US'); assert.equal(await page.getByRole('checkbox', {name: /Test invitation/}).isChecked(), false);
  await page.getByLabel('Agreement setup').selectOption('existing');
  for (const [label, value] of [['Contact name', 'North Partner'], ['Contact email', 'support@northpartners.example'], ['Partner ID', 'NORTH'], ['Agreed territory or account scope', 'US Northeast'], ['Legal company name in agreement', 'North Partners LLC'], ['Agreed commission (%)', '20']]) await page.getByLabel(label, {exact: true}).fill(value);
  assert.equal(await page.getByLabel('Dashboard username', {exact: true}).inputValue(), 'northpartners');
  await page.getByLabel('Executed agreement PDF').setInputFiles({name: 'executed-fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nExecuted test fixture\n%%EOF')});
  await page.getByRole('checkbox', {name: /verified Ocharge/}).check(); await page.getByRole('checkbox', {name: /verified the partner/}).check();
  await page.getByRole('button', {name: 'Create and email invitation'}).click(); await page.getByText('The US partner invitation and executed agreement were emailed.').waitFor();
  assert.equal(await page.getByLabel('Executed agreement PDF').count(), 0);
  await page.getByLabel('Agreement setup').selectOption('existing');
  assert.equal(await page.getByLabel('Executed agreement PDF').inputValue(), '');
  for (const [label, value] of [['Contact name', 'South Partner'], ['Contact email', 'support@southpartners.example'], ['Partner ID', 'SOUTH'], ['Agreed territory or account scope', 'US South'], ['Legal company name in agreement', 'South Partners LLC'], ['Agreed commission (%)', '15']]) await page.getByLabel(label, {exact: true}).fill(value);
  await page.getByLabel('Executed agreement PDF').setInputFiles({name: 'second-executed-fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nSecond executed test fixture\n%%EOF')});
  await page.getByRole('checkbox', {name: /verified Ocharge/}).check(); await page.getByRole('checkbox', {name: /verified the partner/}).check();
  await page.getByRole('button', {name: 'Create and email invitation'}).click(); await page.getByRole('article').filter({hasText: 'South Partner'}).waitFor();
  assert.equal(await page.getByLabel('Executed agreement PDF').count(), 0);
  await page.getByLabel('Agreement setup').selectOption('existing');
  assert.equal(await page.getByLabel('Executed agreement PDF').inputValue(), '');
  await page.getByRole('article').filter({hasText: 'Expired Partner'}).getByRole('button', {name: 'Send fresh onboarding link'}).click();
  await page.getByText(/Expired Partner was emailed a new 30-day link/).waitFor();
  await page.getByRole('article').filter({hasText: 'Approved Partner'}).getByRole('button', {name: 'Resend password-setup email'}).click(); await page.getByText(/Approved Partner's password-setup email was resent/).waitFor();
  await page.getByRole('article').filter({hasText: 'Ready Partner'}).getByRole('button', {name: 'Approve and activate dashboard'}).click(); await page.getByText(/Ready Partner's dashboard was activated/).waitFor();
  await page.screenshot({path: path.join(output, 'desktop.png'), fullPage: true}); await page.setViewportSize({width: 390, height: 844});
  const dimensions = await page.evaluate(() => ({width: document.documentElement.scrollWidth, viewport: window.innerWidth})); assert.ok(dimensions.width <= dimensions.viewport, JSON.stringify(dimensions));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({path: path.join(output, 'mobile.png')});
  assert.equal(await page.locator('header').count(), 1);
  await page.getByRole('article').last().scrollIntoViewIfNeeded();
  await page.screenshot({path: path.join(output, 'mobile-pipeline.png')});
  for (const name of ['admin_createRegionalPartnerInvite', 'admin_resendUsPartnerInvite', 'admin_resendUsPartnerAccessEmail', 'admin_activateRegionalPartner']) assert.equal(calls.filter((c) => c.name === name).length, name === 'admin_createRegionalPartnerInvite' ? 2 : 1);
  assert.deepEqual(uiErrors, []); console.log('US admin desktop/mobile invitation, renewal, access-email resend, and approval checks passed; no live accounts or emails.');
} finally {await browser.close(); await new Promise((resolve) => server.close(resolve));}
