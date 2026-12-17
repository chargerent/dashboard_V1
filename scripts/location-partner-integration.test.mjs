import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),admin=require('../functions/node_modules/firebase-admin');
const {createLocationPartners}=require('../functions/locationPartners');
const {syncKioskAccessFromWrite}=require('../functions/kioskAccessScope');
test('real Firestore transactions save the location and all kiosk access together, reject stale edits and preserve a heartbeat',async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^(localhost|127\.0\.0\.1):\d+$/);
  const app=admin.initializeApp({projectId:'demo-location-service-'+process.pid},'location-service-test'),db=app.firestore();
  const auth={uid:'admin',isAdmin:true};
  const service=createLocationPartners({db,HttpsError:class extends Error {constructor(code,message){super(message);this.code=code;}}});
  const info={client:'VENUE',country:'US',location:'Venue',rep:'ONE',reppercent:20};
  try{
    await Promise.all(['US3000','US3001'].map(id=>db.collection('kiosks').doc(id).set({stationid:id,info})));
    await Promise.all(['ONE','TWO'].map(id=>db.collection('users').doc(id).set({role:'partner',active:true,clientId:id})));
    const initial=await service.read({stationid:'US3000'},auth);
    const shares=[{partnerId:'ONE',percent:20},{partnerId:'TWO',percent:5}];
    const result=await service.save({stationid:'US3000',shares,revision:initial.revision,membershipHash:initial.membershipHash},auth);
    assert.equal(result.revision,1);assert.equal(result.stationIds.length,2);
    for(const id of result.stationIds)assert.deepEqual((await db.collection('kioskAccess').doc(id).get()).get('repIds'),['ONE','TWO']);
    await assert.rejects(service.save({stationid:'US3000',shares:[],revision:initial.revision,membershipHash:initial.membershipHash},auth),{code:'aborted'});
    const before={stationid:'US3000',info},after={stationid:'US3000',info:{...info,rep:'OUTDATED'}};
    await db.collection('kiosks').doc('US3000').set(after);
    await syncKioskAccessFromWrite({before,after,kioskDocId:'US3000',db,serverTimestamp:()=>admin.firestore.FieldValue.serverTimestamp()});
    assert.deepEqual((await db.collection('kioskAccess').doc('US3000').get()).get('partnerShares'),shares);
    const current=await service.read({stationid:'US3000'},auth);
    await service.save({stationid:'US3000',shares:[shares[1]],revision:current.revision,membershipHash:current.membershipHash},auth);
    for(const id of result.stationIds)assert.deepEqual((await db.collection('kioskAccess').doc(id).get()).get('repIds'),['TWO']);
  }finally{await app.delete();}
});
