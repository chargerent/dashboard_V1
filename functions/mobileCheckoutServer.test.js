/* eslint-env node */
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {createHandler, clientAddress} = require('./mobileCheckoutServer');
const {createReturnSpool} = require('./mobileCheckoutSpool');
test('station routes accept the requested three-digit CD001 and existing four-digit IDs', async t => {
  const called=[];
  const server=http.createServer(createHandler({station:async id=>{called.push(id);return {stationId:id};}}));
  server.listen(0,'127.0.0.1'); await new Promise(resolve=>server.once('listening',resolve));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}/v1/stations/`;
  for(const id of ['CD001','CD0001'])assert.equal((await fetch(base+id)).status,200);
  for(const id of ['CD01','CD00001','CA8027'])assert.equal((await fetch(base+id)).status,404);
  assert.deepEqual(called,['CD001','CD0001']);
});
test('private checkout status requires the bearer credential and never reflects arbitrary origins', async t => {
  let called;
  const server = http.createServer(createHandler({status: async (id, token) => {called = {id, token}; return {state:'rented'};}}));
  server.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/v1/checkouts/${'a'.repeat(8)}-aaaa-aaaa-aaaa-${'a'.repeat(12)}`;
  const denied = await fetch(url, {headers:{Origin:'https://unrelated.example'}});
  assert.equal(denied.status, 403); assert.equal(called, undefined);
  const accepted = await fetch(url, {headers:{Origin:'https://chargedrops.com',Authorization:`Bearer ${'t'.repeat(43)}`}});
  assert.equal(accepted.status, 200); assert.equal(called.token, 't'.repeat(43));
  assert.equal(accepted.headers.get('cache-control'), 'no-store');
  assert.equal(accepted.headers.get('access-control-allow-origin'), 'https://chargedrops.com');
});
test('checkout creation rejects originless posts, malformed JSON and oversized bodies', async t => {
  let called = 0;
  const server = http.createServer(createHandler({start: async () => {called++; return {};}}));
  server.listen(0,'127.0.0.1'); await new Promise(resolve => server.once('listening',resolve)); t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/v1/checkouts`;
  const cases = [
    {headers:{'Content-Type':'application/json'},body:'{}',status:403},
    {headers:{Origin:'https://chargedrops.com','Content-Type':'application/json'},body:'no',status:400},
    {headers:{Origin:'https://chargedrops.com','Content-Type':'application/json'},body:JSON.stringify({data:'a'.repeat(20000)}),status:413},
  ];
  for (const {status,...input} of cases) assert.equal((await fetch(url,{method:'POST',...input})).status,status);
  assert.equal(called,0);
});
test('hardware return spool survives process recreation with the original observation time', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'chargedrops-return-test-'));
  try {
    const report = {stationId:'CD0001',moduleId:'123',chargerId:'456',receivedAt:'2026-11-22T12:00:00Z'};
    const first = createReturnSpool(directory), id = first.save(report);
    assert.equal(first.save(report),id); assert.equal(first.pending().length,1);
    const restarted = createReturnSpool(directory); assert.deepEqual(restarted.pending()[0],{id,report});
    restarted.acknowledge(id); assert.deepEqual(restarted.pending(),[]);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
});
test('rate limiting ignores forged custom headers and untrusted forwarded prefixes', () => {
  const request={socket:{remoteAddress:'10.0.0.1'},headers:{'x-checkout-client-ip':'1.2.3.4',
    'x-forwarded-for':'1.2.3.4, 198.51.100.50, 203.0.113.1'}};
  assert.equal(clientAddress(request,true),'198.51.100.50');
  assert.equal(clientAddress(request,false),'10.0.0.1');
});
test('receipt email requires approved origin and forwards the private receipt key',async t=>{
 let call;const server=http.createServer(createHandler({}, {receiptDelivery:async input=>{call=input;return{sent:true};}}));server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>server.close());
 const url=`http://127.0.0.1:${server.address().port}/v1/receipts/pi_test/email`,body=JSON.stringify({email:'renter@example.com',requestId:'request'});
 assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body})).status,403);assert.equal(call,undefined);
 const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://chargedrops.com','X-Receipt-Key':'private-key'},body});assert.equal(response.status,200);assert.equal(call.key,'private-key');assert.equal(call.id,'pi_test');
});

test('embedded credentials use private no-store POST route with approved origin',async t=>{
 let call;const server=http.createServer(createHandler({payment:async(id,token,ip)=>{call={id,token,ip};return{clientSecret:'private'};}}));
 server.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
 const url=`http://127.0.0.1:${server.address().port}/v1/checkouts/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/payment`;
 assert.equal((await fetch(url)).status,404);
 assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
 assert.equal(call,undefined);
 const response=await fetch(url,{method:'POST',headers:{Origin:'https://chargedrops.com','Content-Type':'application/json',Authorization:`Bearer ${'t'.repeat(43)}`},body:'{}'});
 assert.equal(response.status,200);assert.equal(call.token,'t'.repeat(43));assert.equal(response.headers.get('cache-control'),'no-store');
});
test('reserve endpoint requires approved JSON origin and passes agreement to the private service',async t=>{
 let input;const server=http.createServer(createHandler({reserve:async(id,token,body)=>{input={id,token,body};return{pendingConsent:false};}}));server.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
 const url=`http://127.0.0.1:${server.address().port}/v1/checkouts/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/reserve`;
 assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);assert.equal(input,undefined);
 const response=await fetch(url,{method:'POST',headers:{Origin:'https://chargedrops.com','Content-Type':'application/json',Authorization:`Bearer ${'t'.repeat(43)}`},body:JSON.stringify({accepted:true,email:'rent-test@example.com'})});assert.equal(response.status,200);assert.equal(input.token,'t'.repeat(43));assert.equal(input.body.accepted,true);assert.equal(response.headers.get('cache-control'),'no-store');
});
