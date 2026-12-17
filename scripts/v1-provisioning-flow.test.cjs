const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {EventEmitter}=require('node:events');
const core=require('../functions/v1Provisioning'),patcher=require('./v1-kiosk-bootstrap.cjs'),protocol=require('../server/v1-provisioning/protocol.cjs');
test('new V1 provisioning installs startup support and stays pending until a real bootstrap function validates the device snapshot',async()=>{
 let clock=500000;const values=new Map(),files=new Map(),published=[],listeners=[];
 const clone=x=>x===undefined?undefined:structuredClone(x);
 const snapshot=path=>({id:path.split('/').at(-1),exists:values.has(path),data:()=>clone(values.get(path))});
 const emit=()=>{for(const {name,field,allowed,cb} of listeners)cb({docs:[...values.keys()].filter(p=>p.startsWith(name+'/')&&allowed.includes(values.get(p)[field])).map(snapshot)});};
 const doc=path=>({path,get:async()=>snapshot(path),update:async fields=>{values.set(path,{...values.get(path),...clone(fields)});emit();}});
 const db={collection:name=>({doc:id=>doc(name+'/'+id),where:(field,op,allowed)=>({onSnapshot:cb=>{listeners.push({name,field,allowed,cb});emit();}})}),runTransaction:async fn=>fn({get:r=>r.get(),update:(r,v)=>r.update(v)})};
 const client=new EventEmitter();client.subscribe=(topics,opts,cb)=>cb();client.publish=(topic,bytes,opts,cb)=>{published.push({topic,payload:JSON.parse(bytes),opts});cb();};
 const broker={id:'8597d2b7.ba618',type:'mqtt-broker',name:'Mosquito Broker',broker:'fixture-only',port:1884};
 files.set('/home/george/.node-red/hq.json',JSON.stringify([broker]));files.set('/home/george/.node-red/hq_cred.json',JSON.stringify({}));
 const mockFs={readFileSync:path=>{assert(files.has(path),'Unexpected filesystem read: '+path);return files.get(path);},writeFileSync:(p,v)=>files.set(p,v),mkdirSync:()=>{},existsSync:p=>files.has(p)};
 const kiosk={stationid:'FR1012',provisionid:'id-fixture',status:'provisioned',fversion:'535',info:{client:'TEST',country:'FR'},hardware:{type:'CK30'},pricing:{currency:'EUR',rate:[{time:120,price:5}]},ui:{mode:'UI'}};
 const profile={id:'test',version:3,clientId:'TEST',languages:{schemaVersion:2,defaultLocale:'en',locales:{en:{meta:{code:'en'},screens:{start:{title:'Start'}}},fr:{meta:{code:'fr'},screens:{start:{title:'Commencer'}}}}}};
 const ui=core.profileSnapshot(profile,kiosk,'attempt-new');
 const job={attemptId:'attempt-new',provisionid:kiosk.provisionid,clientId:'TEST',stationid:'',status:'waiting_kiosk',expected:ui.profileBootstrap,kiosk:{...clone(kiosk),ui},startedAt:clock,createdAt:clock,reinitialize:false};
 values.set('v1Provisioning/attempt-new',clone(job));values.set('v1ProvisioningActive/id-fixture',{attemptId:job.attemptId});values.set('kiosks/id-fixture',{...clone(kiosk),stationid:'',status:'pending-provision'});
 class Clock extends Date {constructor(v){super(v===undefined?clock:v);}static now(){return clock;}}
 const context={require:name=>{
   if(name==='node:fs')return mockFs;
   if(name==='./v1Provisioning')return core;
   if(name==='./v1-kiosk-bootstrap.cjs')return patcher;
   if(name==='./protocol.cjs')return protocol;
   if(name.endsWith('/node_modules/mqtt'))return {connect:()=>client};
   if(name.endsWith('/node_modules/firebase-admin'))return {initializeApp:()=>{},credential:{cert:()=>({})},firestore:()=>db};
   if(name==='/home/george/firestore/firestore-key.json')return {};
   return require(name);
 },__dirname:'/fixture',process:{env:{}},console:{log:()=>{}},Date:Clock,setInterval:()=>0,Buffer};
 vm.createContext(context);vm.runInContext(fs.readFileSync('server/v1-provisioning/worker.cjs','utf8')+'\nglobalThis.fixture={handle,tick};',context);client.emit('connect');
 const {handle,tick}=context.fixture;
 await tick();assert.equal(published.length,0,'pending hardware must not receive a screen or flow update');
 const template=[{id:'1be654ec.c9af3b',type:'function',z:'admin',func:'return msg;',wires:[[]]},
  {id:'c8a13f129b44d004',type:'change',z:'screen',wires:[[]]},
  {id:'c8a13f129b44d006',type:'function',z:'screen',func:'msg.pricingValid=true;return msg;',wires:[[]]},
  {id:'ui_global_language_resolver_fn',type:'function',z:'language',func:'return msg;'},
  {id:'79d98e4bec5870ef',type:'link in',z:'screen',links:[],wires:[[]]},broker];
 await handle('admin/res-provision',Buffer.from(JSON.stringify({kioskinfo:{provisionid:kiosk.provisionid},flow:{fversion:'535',data:JSON.stringify(template)}})));
 values.set('kiosks/id-fixture',clone(kiosk));await tick();
 assert.equal(published.filter(p=>p.topic==='admin/res-update').length,0,'installation must wait for device connectivity');
 const push=published.find(p=>p.topic==='admin/req-change');assert(push);assert.deepEqual(push.payload.kiosk.ui.languages,ui.languages);
 const legacy={requestId:job.attemptId,status:'applied',profileId:'test',profileVersion:3};
 await handle('ack/FR1012/ui-profile',Buffer.from(JSON.stringify({...legacy,requestId:'stale'})));clock+=40000;await tick();assert.equal(published.filter(p=>p.topic==='admin/res-update').length,0);
 await handle('ack/FR1012/ui-profile',Buffer.from(JSON.stringify(legacy)));clock+=36000;await tick();
 const update=published.find(p=>p.topic==='admin/res-update');assert(update);assert.equal(update.payload.provisionid,kiosk.provisionid);assert.equal(JSON.parse(update.payload.flow.data).length,template.length+9);
 assert.notEqual(values.get('v1Provisioning/attempt-new').status,'ready');
 const runtime=new Map([['kiosk',{...clone(kiosk),ui:clone(ui)}]]),global={get:key=>runtime.get(key),set:(key,value)=>runtime.set(key,value)},node={status:()=>{}};
 const prepared=new Function('global','node','msg',patcher.checkSource)(global,node,{v1Startup:true});runtime.set('selectedlanguage',ui.languages.locales.en);
 const render={...prepared[0],uiLanguageValid:true,pricingValid:true,view:{screen:'start'}};
 const invalid=new Function('global','node','msg',patcher.ackSource)(global,node,{...render,pricingValid:false});await handle(invalid.topic,Buffer.from(JSON.stringify(invalid.payload)));assert.notEqual(values.get('v1Provisioning/attempt-new').status,'ready');
 const ack=new Function('global','node','msg',patcher.ackSource)(global,node,render);await handle(ack.topic,Buffer.from(JSON.stringify(ack.payload)));
 assert.equal(values.get('v1Provisioning/attempt-new').status,'ready');assert.equal(values.get('v1Provisioning/attempt-new').acknowledgement.attemptId,values.get('kiosks/id-fixture').ui.profileBootstrap.attemptId);assert.deepEqual(values.get('kiosks/id-fixture').pricing,kiosk.pricing);assert.equal(values.get('kiosks/id-fixture').stationid,'FR1012');
 // The published master already contains startup support: never perform another OTA update.
 const id2='attempt-master-included',ui2=core.profileSnapshot(profile,kiosk,id2);
 values.set('v1Provisioning/'+id2,{...clone(job),attemptId:id2,stationid:'FR1012',expected:ui2.profileBootstrap,kiosk:{...clone(kiosk),ui:ui2},startedAt:clock});
 values.set('v1ProvisioningActive/id-fixture',{attemptId:id2});emit();
 await handle('admin/res-provision',Buffer.from(JSON.stringify({kioskinfo:{provisionid:kiosk.provisionid},flow:{fversion:'535',data:JSON.stringify(patcher.patchKioskFlows(template))}})));
 assert.equal(values.get('v1Provisioning/'+id2).bootstrapIncludedInMaster,true);
 await tick();await handle('ack/FR1012/ui-profile',Buffer.from(JSON.stringify({...legacy,requestId:id2})));clock+=36000;await tick();
 assert.equal(published.filter(p=>p.topic==='admin/res-update').length,1,'a master with startup support must not trigger a second flow install');
 assert.notEqual(values.get('v1Provisioning/'+id2).status,'ready','included support still requires a matching device acknowledgement');
});
