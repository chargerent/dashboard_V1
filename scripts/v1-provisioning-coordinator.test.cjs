const {test}=require('node:test'),assert=require('node:assert/strict');
const {patchKioskFlows}=require('./v1-kiosk-bootstrap.cjs');
test('provisioning template patch preserves every other node and remains idempotent for flow retries',()=>{
 const original=[{id:'1be654ec.c9af3b',type:'function',z:'admin',func:'return msg;',wires:[['legacy']]},
 {id:'c8a13f129b44d004',type:'change',z:'screen',wires:[['resolve']]},
 {id:'c8a13f129b44d006',type:'function',z:'screen',func:'msg.pricingValid=true;return msg;',wires:[['screen']]},
 {id:'ui_global_language_resolver_fn',type:'function',z:'language',func:'return msg;'},
 {id:'79d98e4bec5870ef',type:'link in',z:'screen',links:['legacy'],wires:[['legacy']]},
 {id:'8597d2b7.ba618',type:'mqtt-broker',name:'Mosquito Broker'},
 {id:'payments-untouched',type:'function',z:'payment',func:'return msg;',wires:[[]]}];
 const result=patchKioskFlows(original);assert.equal(result.length,original.length+9);
 assert.deepEqual(result.find(n=>n.id==='payments-untouched'),original.at(-1));
 assert.deepEqual(patchKioskFlows(result),result);
 const by=new Map(result.map(n=>[n.id,n]));
 for(const n of result)for(const wires of n.wires||[])for(const id of wires){const target=by.get(id);if(target)assert.equal(n.z,target.z,'flow wires must remain within their tab');}
 assert.equal(original[0].wires[0].length,1);
});
test('older base flows fail explicitly instead of falsely confirming initialization',()=>{assert.throws(()=>patchKioskFlows([]),/schema-v2/);});
const {shouldInstallStartup}=require('../server/v1-provisioning/protocol.cjs');
test('startup installation waits for a fresh device response and persisted profile; retries stay bounded',()=>{
 const now=500000;
 assert.equal(shouldInstallStartup({},now),false);
 assert.equal(shouldInstallStartup({profileDeliveredAt:now-10000},now),false);
 assert.equal(shouldInstallStartup({profileDeliveredAt:now-40000},now),true);
 assert.equal(shouldInstallStartup({profileDeliveredAt:now-40000,reinitialize:true},now),false);
 assert.equal(shouldInstallStartup({profileDeliveredAt:now-40000,startupCheckSeen:true},now),false);
 const retry={profileDeliveredAt:now-300000,flowSentAt:now-150000,latestLegacyAckAt:now-20000,flowAttempts:1};
 assert.equal(shouldInstallStartup(retry,now),true);
 assert.equal(shouldInstallStartup({...retry,flowAttempts:2},now),false);
 assert.equal(shouldInstallStartup({...retry,latestLegacyAckAt:now-200000},now),false);
});
