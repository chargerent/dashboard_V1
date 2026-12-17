import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp, deleteApp} from 'firebase/app';
import {getFirestore, connectFirestoreEmulator, collection, query, where, terminate} from 'firebase/firestore';
import {subscribeKiosksWithPartnerAccess} from '../src/utils/locationPartnerSubscriptions.js';
test('real partner subscription joins durable shares, survives heartbeat replacement and clears revoked stations',async()=>{
  const host=process.env.FIRESTORE_EMULATOR_HOST;assert.match(host||'',/^(127\.0\.0\.1|localhost):\d+$/);const projectId='demo-location-stream';
  const encode=v=>Array.isArray(v)?{arrayValue:{values:v.map(encode)}}:typeof v==='string'?{stringValue:v}:typeof v==='number'?{integerValue:String(v)}:typeof v==='boolean'?{booleanValue:v}:{mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]))}};
  const seed=async(path,value)=>{const r=await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents/${path}`,{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer owner'},body:JSON.stringify({fields:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encode(v)]))})});assert.equal(r.ok,true,await r.text());};
  const shares=[{partnerId:'ONE',percent:20},{partnerId:'TWO',percent:5}];
  for(const id of ['US2000','US2001']){await seed('kiosks/'+id,{stationid:id,info:{client:'VENUE',rep:'ONE',location:'VENUE'}});await seed('kioskAccess/'+id,{stationId:id,kioskDocId:id,clientId:'VENUE',repId:'ONE',repIds:['ONE','TWO'],partnerSharesVersion:1,partnerShares:shares});}
  const app=initializeApp({projectId},'stream-two'),db=getFirestore(app),[h,p]=host.split(':');connectFirestoreEmulator(db,h,Number(p),{mockUserToken:{sub:'stream-two',role:'partner',clientId:'TWO'}});
  let latest=[],received=false;const errors=[];
  const wait=async predicate=>{const end=Date.now()+6000;while(!predicate()){if(Date.now()>end)throw Error('Subscription did not reach the expected state');await new Promise(resolve=>setTimeout(resolve,25));}};
  const stop=subscribeKiosksWithPartnerAccess(db,query(collection(db,'kioskAccess'),where('repIds','array-contains','TWO')),{role:'partner',clientId:'TWO'},snapshot=>{received=true;latest=snapshot.docs.map(doc=>doc.data());},e=>errors.push(e.code));
  try{
    await wait(()=>received&&latest.length===2);assert.deepEqual(latest[0].info.partnerShares,shares);
    await seed('kiosks/US2000',{stationid:'US2000',timestamp:'heartbeat-2',info:{client:'VENUE',rep:'ONE',location:'VENUE'}});
    await wait(()=>latest.find(k=>k.stationid==='US2000')?.timestamp==='heartbeat-2');assert.deepEqual(latest[0].info.partnerShares,shares);
    for(const id of ['US2000','US2001'])await seed('kioskAccess/'+id,{stationId:id,kioskDocId:id,clientId:'VENUE',repId:'ONE',repIds:['ONE'],partnerSharesVersion:1,partnerShares:[shares[0]]});
    await wait(()=>latest.length===0);assert.deepEqual(errors,[]);
  }finally{stop();await terminate(db);await deleteApp(app);}
});
