/* global window, document, innerWidth */
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from '@playwright/test';

const output = path.resolve(process.argv[2] || 'tmp/mdm-phone-actions-20261217/browser');
await mkdir(output, {recursive: true});
const fixture = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import PhoneControlPage from '/src/pages/PhoneControlPage.jsx';import '/src/index.css';
window.fixtureCalls=[];window.fixturePhones=[{id:'test-phone-0007',deviceId:'test-phone-0007',stationId:'CA0007',market:'CA',deviceKind:'managed_phone',enrollmentState:'enrolled',lastSeenAt:Date.now(),inventory:{manufacturer:'Google',model:'Pixel 6a',agentVersion:'1.2.53',isDeviceOwner:true,terminalPackageInstalled:false}}];
window.fixtureCall=async(name,data)=>{
 if(name==='phoneControl_listDevices'){await new Promise(r=>setTimeout(r,300));return{devices:window.fixturePhones};}
 if(name==='phoneControl_listCommands')return{commands:[]};
 if(['phoneControl_unassignDevice','phoneControl_deleteDevice'].includes(name)){
  window.fixtureCalls.push({name,data});await new Promise(r=>setTimeout(r,80));
  if(window.fixtureReject)throw Error('Wait for the current phone command to finish.');
  window.fixturePhones=name.endsWith('deleteDevice')?[]:window.fixturePhones.map(d=>({...d,stationId:'',assignmentState:'unassigned'}));
  return{ok:true,message:name.endsWith('deleteDevice')?'Phone deleted from Mobile Device Management.':'Phone moved to Unassigned inventory.'};
 }
 throw Error('Unmocked fixture request: '+name);
};
const params=new URLSearchParams(location.search);if(params.has('transition'))window.fixturePhones[0].assignmentTransition={toStationId:'CA0008'};
const admin=!params.has('partner');
createRoot(document.getElementById('root')).render(React.createElement(PhoneControlPage,{currentUser:admin?{username:'chargerent',role:'admin',isAdmin:true}:{role:'partner',clientId:'DEMO',features:{phone_control:true}},initialSearch:'CA0007',initialDeviceKind:'managed_phone',allStationsData:[{stationid:'CA0007',info:{country:'CA',rep:'DEMO',location:'Demo venue',place:'Test bench'}}],onNavigateToDashboard:()=>{},onNavigateToAdmin:()=>{},onLogout:()=>{}}));`;
const server = await createServer({configFile: false, root: process.cwd(), plugins: [react(), {
  name: 'mdm-actions-fixture', enforce: 'pre',
  resolveId(id) {
    if (id === 'virtual:mdm-fixture') return '\0mdm-fixture';
    if (id.endsWith('/utils/callableRequest.js')) return '\0mdm-fixture-api';
  },
  load(id) {
    if (id === '\0mdm-fixture') return fixture;
    if (id === '\0mdm-fixture-api') return 'export const callFunctionWithAuth=(...a)=>window.fixtureCall(...a);export const callFunctionPublic=callFunctionWithAuth;';
  },
  configureServer(s) {s.middlewares.use('/fixture', async (req, res) => {
    res.setHeader('Content-Type', 'text/html');res.end(await s.transformIndexHtml('/fixture', '<html><body><div id="root"></div><script type="module" src="/@id/virtual:mdm-fixture"></script></body></html>'));
  });},
}], server: {host: '127.0.0.1', port: 0}, css: {postcss: './postcss.config.js'}});
await server.listen();
console.log('MDM browser fixture server started.');
const address = server.httpServer.address();
const url = `http://127.0.0.1:${address.port}/fixture`;
const browser = await chromium.launch({headless: true, channel: 'chrome'});
console.log('MDM browser launched.');
const errors = [];
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => {errors.push(e.message);console.error('Fixture browser error:', e.message);});
  await page.route('https://**/*', route => route.fulfill({status: 404, body: '{}'}));
  await page.goto(url);
  console.log('MDM fixture page loaded.');
  await page.getByRole('button', {name: 'Unassign', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Unassign', exact: true}).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', {name: 'Cancel', exact: true}).click();
  assert.deepEqual(await page.evaluate(() => window.fixtureCalls), []);
  await page.getByRole('button', {name: 'Unassign', exact: true}).click();
  await page.getByRole('button', {name: 'Confirm', exact: true}).click();
  await page.getByText('Phone moved to Unassigned inventory.', {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Unassign', exact: true}).isDisabled(), true);
  assert.equal((await page.evaluate(() => window.fixtureCalls)).length, 1);
  assert.deepEqual((await page.evaluate(() => window.fixtureCalls))[0].data,
    {deviceId: 'test-phone-0007', expectedStationId: 'CA0007', confirmed: true});
  await page.getByRole('button', {name: 'Delete phone', exact: true}).click();
  await page.getByRole('dialog').getByText(/This does not factory-reset/).waitFor();
  await page.screenshot({path: path.join(output, 'delete-confirmation-desktop.png'), fullPage: true});
  await page.getByRole('button', {name: 'Confirm', exact: true}).click();
  await page.getByText('Phone deleted from Mobile Device Management.', {exact: true}).waitFor();
  assert.equal((await page.evaluate(() => window.fixturePhones)).length, 0);
  await page.goto(url);
  await page.getByRole('button', {name: 'Unassign', exact: true}).waitFor();
  await page.evaluate(() => {window.fixtureReject = true;});
  await page.getByRole('button', {name: 'Delete phone', exact: true}).click();
  await page.getByRole('button', {name: 'Confirm', exact: true}).click();
  await page.getByText('Wait for the current phone command to finish.', {exact: true}).waitFor();
  assert.equal((await page.evaluate(() => window.fixturePhones)).length, 1);
  await page.setViewportSize({width: 390, height: 844});
  await page.goto(url);
  await page.getByRole('button', {name: 'Delete phone', exact: true}).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.getByRole('button', {name: 'Delete phone', exact: true}).scrollIntoViewIfNeeded();
  await page.screenshot({path: path.join(output, 'phone-actions-mobile.png'), fullPage: true});
  await page.goto(url + '?partner=1');
  await page.getByText('Pixel 6a', {exact: false}).first().waitFor();
  assert.equal(await page.getByRole('button', {name: 'Delete phone', exact: true}).count(), 0);
  assert.equal(await page.getByRole('button', {name: 'Unassign', exact: true}).count(), 0);
  await page.goto(url + '?transition=1');
  await page.getByRole('button', {name: 'Delete phone', exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Delete phone', exact: true}).isDisabled(), true);
  assert.equal(await page.getByRole('button', {name: 'Unassign', exact: true}).isDisabled(), true);
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'verification.json'), JSON.stringify({passed: true, checks: [
    'cancel sends no request', 'unassign retains phone in inventory', 'delete removes phone',
    'backend refusal remains visible', 'mobile viewport has no overflow', 'partners have no removal buttons',
    'assignment changes disable removal', 'no browser errors',
  ]}, null, 2));
  console.log('MDM phone action browser checks passed.');
} finally {await browser.close();await server.close();}
