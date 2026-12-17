const {test}=require('node:test'),assert=require('node:assert/strict');
const {createService}=require('./v1ProvisioningService');
class HttpsError extends Error {constructor(code,message){super(message);this.code=code;}}
function setup() {
 const values=new Map(),copy=v=>v===undefined?undefined:structuredClone(v);
 const snap=(path)=>({exists:values.has(path),id:path.split('/').at(-1),data:()=>copy(values.get(path))});
 const doc=(path)=>({id:path.split('/').at(-1),path,get:async()=>snap(path),create:async v=>{assert(!values.has(path));values.set(path,copy(v));},set:async v=>values.set(path,copy(v)),update:async v=>values.set(path,{...values.get(path),...copy(v)})});
 const db={collection:name=>({
   doc:id=>doc(name+'/'+id),
   where:(field,op,value)=>({get:async()=>({docs:[...values.keys()].filter(p=>p.startsWith(name+'/')&&values.get(p)[field]===value).map(snap)})})
 })};
 db.runTransaction=async fn=>fn({get:r=>r.get(),set:(r,v)=>r.set(v),update:(r,v)=>r.update(v)});
 const kiosk={provisionid:'id-test',status:'pending-provision',info:{client:'TEST',country:'FR'},hardware:{type:'CK30'},ui:{mode:'UI'},pricing:{currency:'EUR',rate:[{time:120,price:5},{time:1440,price:10}]}};
 values.set('kiosks/id-test',copy(kiosk));values.set('uiProfiles/test',{clientId:'TEST',version:3,status:'draft',languages:{schemaVersion:2,defaultLocale:'en',locales:{en:{meta:{code:'en'},screens:{start:{title:'Start'}}}}}});
 return {values,kiosk,service:createService({db,HttpsError})};
}
test('prepare reviews the exact profile, country and rate snapshot; start stays pending and is idempotent',async()=>{
 const {service,kiosk,values}=setup();const prepared=await service.prepare({kiosk},'admin');
 assert.equal(prepared.status,'prepared');assert.equal(prepared.kiosk.info.country,'FR');assert.deepEqual(prepared.kiosk.pricing.rate,kiosk.pricing.rate);
 assert.equal(prepared.kiosk.ui.languages.schemaVersion,2);assert.equal(prepared.kiosk.ui.profileVersion,3);
 assert.equal(values.get('kiosks/id-test').status,'pending-provision');
 const started=await service.start({attemptId:prepared.attemptId},'admin');assert.equal(started.status,'waiting_kiosk');
 assert.equal((await service.start({attemptId:prepared.attemptId},'admin')).status,'waiting_kiosk');
 assert.equal((await service.status({provisionid:'id-test'})).status,'waiting_kiosk');
});
test('missing client profile prevents provisioning; a second active attempt cannot allocate again',async()=>{
 const {service,kiosk,values}=setup();values.delete('uiProfiles/test');await assert.rejects(service.prepare({kiosk},'admin'),/screen profile/);
 values.set('uiProfiles/test',{clientId:'TEST',version:3,languages:{schemaVersion:2,locales:{en:{screens:{start:{}}}}}});
 const a=await service.prepare({kiosk},'admin'),b=await service.prepare({kiosk},'admin');await service.start(a,'admin');await assert.rejects(service.start(b,'admin'),/already running/);
});
test('retry reuses the reviewed profile and station identity without requesting another provision',async()=>{
 const {service,kiosk,values}=setup(),p=await service.prepare({kiosk},'admin');await service.start(p,'admin');
 Object.assign(values.get('v1Provisioning/'+p.attemptId),{status:'error',stationid:'FR1011',flowSentAt:Date.now()});Object.assign(values.get('kiosks/id-test'),{status:'provisioned',stationid:'FR1011'});
 const retry=await service.retry(p,'admin');assert.equal(retry.stationid,'FR1011');assert.notEqual(retry.attemptId,p.attemptId);assert.equal(retry.status,'waiting_kiosk');
 const stored=values.get('v1Provisioning/'+retry.attemptId);assert.equal(stored.reinitialize,true);assert.equal(stored.expected.profileVersion,3);assert.equal(stored.kiosk.ui.profileBootstrap.attemptId,retry.attemptId);
});
