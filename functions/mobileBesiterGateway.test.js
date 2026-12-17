/* eslint-env node */
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {decodeReport, moduleBindings, createDirectBesiterGateway} = require('./mobileBesiterGateway');
const {EventEmitter} = require('node:events');
function packet(opcode, body) {
  const b = Buffer.from([0xa8, 0, body.length + 5, opcode, ...body, 0]);
  b[b.length - 1] = (-b.subarray(0, -1).reduce((sum, byte) => sum + byte, 0)) & 255; return b;
}
function inventory() {
  const body = [1, 4, 0xa1, 0, 0x12, 0x34];
  for (let n = 1; n <= 4; n++) body.push(n, n === 2 ? 0 : 1, 0, 200, 0xb2, 0x81, 2, 3, n, 95, 26, 50, 1, 7, 0xc0);
  return packet(0x10, body);
}
test('CT3 uses its observed board address 16 only when explicitly provisioned', () => {
  // Live CD001/CA8027 header: A8 00 38 10 10 03 00 00 04 03.
  const body=[16,3,0,0,4,3];
  for(let slot=1;slot<=3;slot++)body.push(slot,slot===1?1:0,0,0,0,0,0,0,slot===1?1:0,slot===1?6:255,0,0,0,0,0);
  const frame=packet(0x10,body);
  assert.throws(()=>decodeReport(frame,3),/unsupported/);
  const result=decodeReport(frame,3,[16]);
  assert.equal(result.slots.length,3);assert.equal(result.slots[0].board,16);assert.equal(result.slots[0].batteryLevel,6);
  assert.throws(()=>decodeReport(frame,3,[1]),/unsupported/);
  assert.throws(()=>decodeReport(frame,3,[16,17]),/incomplete/);
});
test('duplicate or invalid configured board addresses are rejected', () => {
  const binding={productKey:'CA8027',clientId:'module',moduleId:'module',slotCount:3,topicVersion:'user',boardIds:[16]};
  const kiosk={modules:[{id:'module',slots:new Array(3)}],mobileCheckout:{mqttModules:[binding]}};
  assert.deepEqual(moduleBindings(kiosk)[0].boardIds,[16]);
  for(const boardIds of [[16,16],[0],[255],[],[16.5]]){binding.boardIds=boardIds;assert.throws(()=>moduleBindings(kiosk),/invalid/);}
});
test('A8 reports enforce full frame length and checksum', () => {
  const valid = inventory(); assert.equal(decodeReport(valid, 4).slots.length, 4);
  for (const changed of [Buffer.from(valid.subarray(0, -1)), Buffer.from(valid)]) {
    changed[5] ^= 1; assert.throws(() => decodeReport(changed, 4));
  }
});
test('complete topology and contiguous slot positions are required', () => {
  assert.throws(() => decodeReport(inventory(), 8), /incomplete/);
  const frame = inventory(); frame[10] = 7; frame[frame.length - 1] = 0;
  frame[frame.length - 1] = (-frame.reduce((a, b) => a + b, 0)) & 255;
  assert.throws(() => decodeReport(frame, 4), /unordered/);
});
test('serial numbers are unsigned and physical success is distinct from status 255', () => {
  const eject = decodeReport(packet(0x31, [1, 0xff, 0xff, 0xff, 0xff, 1, 1]), 4);
  assert.equal(eject.chargerId, '4294967295'); assert.equal(eject.status, 1);
  const unknown = decodeReport(packet(0x31, [1, 0, 0, 1, 2, 255, 1]), 4);
  assert.equal(unknown.status, 255);
});
test('return packets include the battery byte and require the exact 15-byte vendor envelope', () => {
  const returned = decodeReport(packet(0x40, [2, 5, 0xb2, 0x81, 2, 3, 4, 1, 7, 88]), 8);
  assert.equal(returned.type, 'return'); assert.equal(returned.slot, 5); assert.equal(returned.battery, 88);
  assert.equal(returned.chargerId, '2164392708');
  assert.throws(() => decodeReport(packet(0x40, [2, 5, 0xb2, 0x81, 2, 3, 4, 1, 7]), 8));
});
test('a display station ID cannot replace the provisioned MQTT topic identity', () => {
  const kiosk = {stationid: 'CD0001', modules: [{id: 'imei', slots: new Array(4)}], mobileCheckout: {mqttModules: [
    {productKey: 'original-key', clientId: 'imei', moduleId: 'imei', slotCount: 4, topicVersion: 'user'}]}};
  assert.equal(moduleBindings(kiosk)[0].root, '/original-key/imei/user');
  kiosk.mobileCheckout.mqttModules[0].slotCount = 8; assert.throws(() => moduleBindings(kiosk), /topology/);
});
test('direct MQTT subscribes to the provisioned topic and publishes one nonretained at-most-once motor command', async () => {
  const client = new EventEmitter(), calls = []; client.connected = true;
  client.subscribeAsync = async (...args) => {calls.push(['subscribe',...args]);}; client.unsubscribeAsync = async () => {};
  const kiosk = {stationid:'CD0001',provisionid:'p1',hardware:{power:80}, modules:[{id:'imei',slots:[1,2,3,4].map(position=>({position}))}],
    mobileCheckout:{mqttModules:[{productKey:'original',clientId:'imei',moduleId:'imei',slotCount:4,topicVersion:'user'}]}};
  let removed = false;
  client.publishAsync = async (topic,payload,options) => {
    calls.push(['publish',topic,JSON.parse(payload),options]);
    const command = JSON.parse(payload);
    if (command.cmd === 'popup_sn') {removed = true; client.emit('message','/original/imei/user/update',packet(0x31,[1,0x81,2,3,1,1,1]),{});}
    else {const b = inventory(); if (removed) {
      b[11] = 0; b[b.length-1] = 0; b[b.length-1] = (-b.reduce((a,v)=>a+v,0))&255;
    } client.emit('message','/original/imei/user/update',b,{});}
  };
  const gateway = createDirectBesiterGateway({client,timeoutMs:100}); await gateway.configure([kiosk]);
  const availability = await gateway.availability(kiosk);
  assert.equal(availability.emptySlotCount,1);
  let admitted = false;
  const result = await gateway.vend(kiosk,availability.candidates[0],async()=>{admitted=true;});
  assert.equal(admitted,true); assert.equal(result.state,'dispensed');
  const motor = calls.filter(c=>c[0]==='publish'&&c[2].cmd==='popup_sn');
  assert.equal(motor.length,1); assert.equal(motor[0][1],'/original/imei/user/get');
  assert.deepEqual(motor[0][3],{qos:0,retain:false});
  assert.equal(calls.some(c=>JSON.stringify(c).includes('CSTA')),false);
});
test('retained inventory and impossible battery values cannot make a charger rentable', async () => {
  const client = new EventEmitter();client.connected=true;client.subscribeAsync=async()=>{};client.unsubscribeAsync=async()=>{};
  const kiosk = {stationid:'CD0001',hardware:{power:80},modules:[{id:'imei',slots:[1,2,3,4].map(position=>({position}))}],
    mobileCheckout:{mqttModules:[{productKey:'station',clientId:'imei',moduleId:'imei',slotCount:4,topicVersion:'user'}]}};
  client.publishAsync=async()=>{client.emit('message','/station/imei/user/update',inventory(),{retain:true});};
  const gateway=createDirectBesiterGateway({client,timeoutMs:5});await gateway.configure([kiosk]);
  assert.equal((await gateway.availability(kiosk)).state,'offline');
  const b=inventory();b[19]=255;b[b.length-1]=0;b[b.length-1]=(-b.reduce((a,v)=>a+v,0))&255;
  assert.equal(decodeReport(b,4).slots[0].fault,true);
});

test('return-space counts use fresh complete inventory, tolerate empty battery sentinels, and exclude locked slots',async()=>{
 const client=new EventEmitter();client.connected=true;client.subscribeAsync=async()=>{};client.unsubscribeAsync=async()=>{};
 const kiosk={stationid:'CD0001',hardware:{power:20},modules:[{id:'imei',slots:[1,2,3,4].map(position=>({position}))}],mobileCheckout:{mqttModules:[{productKey:'station',clientId:'imei',moduleId:'imei',slotCount:4,topicVersion:'user'}]}};
 let retained=false;client.publishAsync=async()=>{const b=inventory();b[34]=255;b[b.length-1]=0;b[b.length-1]=(-b.reduce((a,v)=>a+v,0))&255;client.emit('message','/station/imei/user/update',b,{retain:retained});};
 const gateway=createDirectBesiterGateway({client,timeoutMs:5});await gateway.configure([kiosk]);
 assert.equal((await gateway.availability(kiosk)).emptySlotCount,1);
 kiosk.modules[0].slots[1].lock=true;assert.equal((await gateway.availability(kiosk)).emptySlotCount,0);
 kiosk.modules[0].slots[1].lock=false;retained=true;const stale=await gateway.availability(kiosk);assert.equal(stale.state,'offline');assert.equal(stale.emptySlotCount,0);
 retained=false;kiosk.modules[0].operationalEnabled=false;assert.equal((await gateway.availability(kiosk)).emptySlotCount,0);
});
