/* global document, window */
// Exercise real Admin cards and the allocation service on localhost.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile, readdir, mkdir} from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {build, transformWithEsbuild} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import {chromium, expect} from '@playwright/test';

const require = createRequire(import.meta.url);
const {setup} = require('../functions/usPartnerOnboardingTestSupport');
const {createLocationPartners} = require('../functions/locationPartners');
const {db, records} = setup();
const admin = {uid: 'fixture-admin', isAdmin: true, role: 'admin'};
const profiles = ['ONE', 'TWO', 'THREE'].map(id => ({uid: id, username: id.toLowerCase(), clientId: id, role: 'partner', active: true, commission: id === 'TWO' ? 5 : 20, contact: {name: `Partner ${id}`}, features: {}, commands: {}}));
for (const profile of profiles) records.set(`users/${profile.uid}`, profile);
records.set('users/venue', {clientId: 'VENUE', role: 'user', commission: 10});
const timestamp = new Date().toISOString();
const kiosk = (stationid, location = 'Zoo', country = 'US', rep = 'ONE') => ({stationid, active: true, timestamp, modules: [], pricing: {symbol: '$'}, info: {client: 'VENUE', country, location, rep, reppercent: 20, accountpercent: 10}});
const kiosks = [kiosk('US1000'), kiosk('US1001'), kiosk('CA1000', 'Zoo', 'CA'), kiosk('US1002', 'Mixed'), kiosk('US1003', 'Mixed', 'US', 'THREE')];
for (const item of kiosks) records.set(`kiosks/${item.stationid}`, item);
const service = createLocationPartners({db, HttpsError: class extends Error {constructor(code, message) {super(message); this.code = code;}}});
const initial = await service.read({stationid: 'US1000'}, admin);
await service.save({stationid: 'US1000', shares: [{partnerId: 'ONE', percent: 20}, {partnerId: 'THREE', percent: 0}], membershipHash: initial.membershipHash, revision: initial.revision}, admin);
const fixtureKiosks = kiosks.map(item => ({...item, info: {...item.info, ...(records.get(`kioskAccess/${item.stationid}`)?.partnerShares ? {partnerShares: records.get(`kioskAccess/${item.stationid}`).partnerShares} : {})}}));
const output = path.resolve('tmp/partner-admin-revenue-share-20261210/ui');
await mkdir(output, {recursive: true});
await build({configFile: false, publicDir: false, plugins: [react(), {
  name: 'partner-admin-fixture', enforce: 'pre',
  transform(code, id) {
    if (id === '\0partner-test-entry.jsx') return transformWithEsbuild(code, 'partner-test-entry.jsx', {loader: 'jsx', jsx: 'automatic'});
  },
  resolveId(id) {
    if (id.startsWith('\0partner-test')) return id;
    if (/\/utils\/callableRequest(?:\.js)?$/.test(id)) return '\0partner-test-api';
  },
  load(id) {
    if (id === '\0partner-test-api') return `export async function callFunctionWithAuth(name,data){const r=await fetch('/fixture/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const b=await r.json();if(b.error)throw Error(b.error);if(name==='kiosk_saveLocationPartners')window.dispatchEvent(new CustomEvent('fixture-saved',{detail:b.result}));return b.result}`;
    if (id === '\0partner-test.css') return '@tailwind base;@tailwind components;@tailwind utilities;body{font-family:system-ui,sans-serif}';
    if (id === '\0partner-test-entry.jsx') return `
      import React,{useEffect,useState} from 'react';import{createRoot}from'react-dom/client';
      import Card from '${path.resolve('src/pages/ClientAdminCard.jsx')}';
      import Summary from '${path.resolve('src/components/Dashboard/LocationSummary.jsx')}';
      import'\0partner-test.css';const noop=()=>{};
      const profiles=${JSON.stringify(profiles.slice(0, 2))},initial=${JSON.stringify(fixtureKiosks)};
      const viewer=new URLSearchParams(location.search).has('viewer')?{uid:'viewer',role:'partner'}:${JSON.stringify(admin)};
      function Fixture(){const[stations,setStations]=useState(initial);useEffect(()=>{const saved=e=>setStations(values=>values.map(k=>e.detail.stationIds.includes(k.stationid)?{...k,info:{...k.info,partnerShares:e.detail.shares}}:k));window.addEventListener('fixture-saved',saved);return()=>window.removeEventListener('fixture-saved',saved);},[]);
        return <main className="mx-auto max-w-6xl space-y-6 p-4"><div className="rounded-md bg-amber-50 p-3 text-sm">TEST PREVIEW · Local fixture data</div>
          <section aria-label="Dashboard preview"><h1 className="mb-3 text-xl font-bold">Dashboard</h1><Summary location="Zoo" kiosks={stations.slice(0,2)} clientInfo={{...viewer,features:{},commands:{}}} rentalData={[]} referenceTime="${timestamp}" t={key=>key}/></section>
          <section aria-label="Admin partner settings"><h1 className="mb-3 text-xl font-bold">Admin · Partners</h1><div className="grid items-start gap-4 md:grid-cols-2">{[...profiles,{uid:'customer',username:'customer',clientId:'VENUE',role:'user',active:true}].map(client=><section key={client.uid} aria-label={client.clientId+' account'}><Card client={client} currentUser={viewer} allStationsData={stations} featuresList={[]} commandsList={[]} t={key=>key} onPermissionChange={noop} onEdit={noop} onDelete={noop} onSendLoginInvite={noop}/></section>)}</div></section>
        </main>;}createRoot(document.getElementById('root')).render(<Fixture/>);`;
  },
}], css: {postcss: {plugins: [tailwindcss({content: ['./src/components/profiles/PartnerRevenueShares.jsx', './src/pages/ClientAdminCard.jsx', './src/components/Dashboard/LocationSummary.jsx', {raw: 'mx-auto max-w-6xl space-y-6 p-4 rounded-md bg-amber-50 p-3 text-sm mb-3 text-xl font-bold grid items-start gap-4 md:grid-cols-2'}]}), autoprefixer()]}}, build: {outDir: output, emptyOutDir: true, copyPublicDir: false, rollupOptions: {input: '\0partner-test-entry.jsx', output: {entryFileNames: 'assets/test.js'}}}});

const writes = [], requests = [], errors = [];
let failRead = false;
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/favicon.ico') {res.writeHead(204).end(); return;}
    if (url.pathname.startsWith('/fixture/')) {
      let body = ''; for await (const chunk of req) body += chunk;
      const data = JSON.parse(body), name = url.pathname.split('/').at(-1);
      requests.push({name, data});
      try {
        let result;
        if (name === 'kiosk_getLocationPartners') {
          if (failRead) throw Error('Saved shares are temporarily unavailable.');
          result = await service.read(data, admin);
        } else if (name === 'kiosk_saveLocationPartners') {result = await service.save(data, admin); writes.push(data);}
        else throw Error(`Unexpected fixture API: ${name}`);
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({result}));
      } catch (failure) {res.writeHead(409, {'Content-Type': 'application/json'}).end(JSON.stringify({error: failure.message}));}
      return;
    }
    if (url.pathname === '/') {
      const css = (await readdir(output + '/assets')).filter(name => name.endsWith('.css'));
      res.setHeader('Content-Type', 'text/html');
      res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css.map(name => `<link rel="stylesheet" href="/assets/${name}">`).join('')}<div id="root"></div><script type="module" src="/assets/test.js"></script>`); return;
    }
    if (!/^\/assets\/[A-Za-z0-9_.-]+$/.test(url.pathname)) throw Error('Invalid asset');
    res.setHeader('Content-Type', url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css');
    res.end(await readFile(output + url.pathname));
  } catch (failure) {errors.push(failure.message); res.writeHead(500).end();}
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({channel: 'chrome', headless: true});
try {
  const page = await browser.newPage({viewport: {width: 1365, height: 1000}});
  page.on('pageerror', failure => errors.push(failure.message));
  await page.route('**/*', route => route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`) ? route.continue() : route.abort());
  const url = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(url);
  const dashboard = page.getByRole('region', {name: 'Dashboard preview'});
  await expect(dashboard.getByText('Partners & revenue share')).toHaveCount(0);
  await expect(dashboard.getByRole('button', {name: 'Manage location partners'})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Location revenue share', exact: true})).toHaveCount(2);
  await expect(page.getByRole('region', {name: 'VENUE account'}).getByRole('button', {name: 'Location revenue share', exact: true})).toHaveCount(0);
  assert.equal(requests.length, 0, 'Collapsed sections do not fetch allocations.');
  const two = page.getByRole('region', {name: 'TWO account'});
  await two.getByRole('button', {name: 'Location revenue share', exact: true}).click();
  await expect(two.getByText('No locations assigned to this partner.')).toBeVisible();
  const location = two.getByLabel('Location', {exact: true});
  await expect(location.locator('option')).toHaveCount(4);
  await location.selectOption({label: 'ZOO · VENUE · US (2 kiosks)'});
  const input = two.getByLabel('TWO revenue share (%)');
  await expect(input).toHaveValue('5');
  await two.getByRole('button', {name: 'Save revenue share', exact: true}).click();
  await expect(two.getByRole('status')).toContainText("TWO's share saved for all 2 kiosks");
  assert.deepEqual(writes.at(-1).shares, [{partnerId: 'ONE', percent: 20}, {partnerId: 'THREE', percent: 0}, {partnerId: 'TWO', percent: 5}]);
  for (const id of ['US1000', 'US1001']) assert.deepEqual(records.get(`kioskAccess/${id}`).repIds, ['ONE', 'THREE', 'TWO']);
  assert.equal(records.has('kioskAccess/CA1000'), false);

  await input.fill('75');
  await two.getByRole('button', {name: 'Save revenue share', exact: true}).click();
  await expect(two.getByRole('alert')).toContainText('cannot exceed 100%');
  assert.equal(writes.length, 1);
  await input.fill('0');
  await two.getByRole('button', {name: 'Save revenue share', exact: true}).click();
  await expect(two.getByRole('status')).toBeVisible();
  assert.equal(writes.at(-1).shares.at(-1).percent, 0);
  await two.getByRole('button', {name: 'Reload saved shares'}).click();
  await expect(input).toHaveValue('0');

  const concurrent = await service.read({stationid: 'US1000'}, admin);
  await service.save({stationid: 'US1000', shares: concurrent.shares.map(row => row.partnerId === 'ONE' ? {...row, percent: 25} : row), revision: concurrent.revision, membershipHash: concurrent.membershipHash}, admin);
  await input.fill('8');
  await two.getByRole('button', {name: 'Save revenue share', exact: true}).click();
  await expect(two.getByRole('alert')).toContainText('changed. Reload before saving');
  await expect(input).toHaveValue('8');
  assert.equal(writes.length, 2);
  await two.getByRole('button', {name: 'Reload saved shares'}).click();
  await expect(input).toHaveValue('0');
  await expect(two.getByText('Other partners: ONE 25%, THREE 0%')).toBeVisible();
  await two.getByRole('button', {name: 'Remove TWO from this location'}).click();
  await expect(two.getByRole('status')).toContainText('TWO removed from all 2 kiosks');
  assert.deepEqual(writes.at(-1).shares, [{partnerId: 'ONE', percent: 25}, {partnerId: 'THREE', percent: 0}]);
  await expect(two.getByText('No locations assigned to this partner.')).toBeVisible();

  failRead = true;
  await two.getByRole('button', {name: 'Reload saved shares'}).click();
  await expect(two.getByRole('alert')).toHaveText('Saved shares are temporarily unavailable.');
  await expect(two.getByRole('button', {name: 'Save revenue share', exact: true})).toHaveCount(0);
  failRead = false;
  await two.getByRole('button', {name: 'Reload saved shares'}).click();
  await expect(input).toHaveValue('5');
  await input.fill('2.75');
  await two.getByRole('button', {name: 'Save revenue share', exact: true}).click();
  await expect(two.getByRole('status')).toBeVisible();
  assert.deepEqual(writes.at(-1).shares, [{partnerId: 'ONE', percent: 25}, {partnerId: 'THREE', percent: 0}, {partnerId: 'TWO', percent: 2.75}]);
  await page.screenshot({path: output + '/desktop.png', fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  await expect(two.getByRole('button', {name: 'Save revenue share', exact: true})).toBeVisible();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({path: output + '/mobile.png', fullPage: true});

  await location.selectOption({label: 'MIXED · VENUE · US (2 kiosks)'});
  await expect(two.getByText(/different partner assignments/)).toBeVisible();
  await expect(two.getByRole('button', {name: 'Save revenue share', exact: true})).toHaveCount(0);
  const one = page.getByRole('region', {name: 'ONE account'});
  await one.getByRole('button', {name: 'Location revenue share', exact: true}).click();
  await one.getByLabel('Location', {exact: true}).selectOption({label: 'ZOO · VENUE · US (2 kiosks)'});
  await expect(one.getByLabel('ONE revenue share (%)')).toHaveValue('25');
  await expect(one.getByText('Other partners: THREE 0%, TWO 2.75%')).toBeVisible();
  await page.goto(url + '?viewer=partner');
  await expect(page.getByRole('button', {name: 'Location revenue share', exact: true})).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log('Admin placement, dashboard removal, independent editing, country scope, zero/fractional rates, budget, stale saves, load failure, removal, mixed locations and desktop/mobile checks passed. No production writes.');
} catch (failure) {
  console.error(JSON.stringify({browserErrors: errors, body: await browser.contexts()[0]?.pages()[0]?.locator('body').innerText()}));
  throw failure;
} finally {await browser.close(); await new Promise(resolve => server.close(resolve));}
