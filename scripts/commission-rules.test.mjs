import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp, deleteApp} from 'firebase/app';
import {getFirestore, connectFirestoreEmulator, getDoc, getDocs, doc, collection, query, where, setDoc, terminate} from 'firebase/firestore';
test('both assigned partners can read their location and rentals; removal and unrelated locations are denied', async t => {
  const host=process.env.FIRESTORE_EMULATOR_HOST;assert.match(host||'',/^(127\.0\.0\.1|localhost):\d+$/);
  const projectId='demo-location-partners';
  const encode=value=>Array.isArray(value)?{arrayValue:{values:value.map(encode)}}:typeof value==='string'?{stringValue:value}:typeof value==='number'?{integerValue:String(value)}:typeof value==='boolean'?{booleanValue:value}:{mapValue:{fields:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encode(v)]))}};
  const seed=async(path,value)=>{const r=await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents/${path}`,{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer owner'},body:JSON.stringify({fields:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encode(v)]))})});assert.equal(r.ok,true,await r.text());};
  await seed('kiosks/test-a',{stationid:'US1000',info:{client:'VENUE',rep:'ONE'}});
  await seed('kiosks/test-other',{stationid:'US1002',info:{client:'OTHER',rep:'THREE'}});
  await seed('kioskAccess/US1000',{stationId:'US1000',kioskDocId:'test-a',clientId:'VENUE',repId:'ONE',repIds:['ONE','TWO'],partnerSharesVersion:1,partnerShares:[{partnerId:'ONE',percent:20},{partnerId:'TWO',percent:10}],partnerRentalSince:{TWO:'2026-12-16T00:00:00Z'}});
  await seed('kioskAccess/US1002',{stationId:'US1002',kioskDocId:'test-other',clientId:'OTHER',repId:'THREE',repIds:['THREE']});
  await seed('rentals/location-test',{rentalStationid:'US1000',rentalTime:'2026-12-09T12:00:00Z'});
  await seed('rentals/location-new',{rentalStationid:'US1000',rentalTime:'2026-12-17T12:00:00Z'});
  await seed('rentalDashboardStats/US1000',{count:1});
  await seed('partnerCommissionSnapshots/test-config',{version:1,shares:[]});
  const apps=[];
  const client=(id,role='partner')=>{const app=initializeApp({projectId},'location-rules-'+id);apps.push(app);const db=getFirestore(app),[h,p]=host.split(':');connectFirestoreEmulator(db,h,Number(p),{mockUserToken:{sub:id,role,clientId:id}});return db;};
  t.after(async()=>{for(const app of apps){await terminate(getFirestore(app));await deleteApp(app);}});
  const one=client('ONE'),two=client('TWO'),stranger=client('STRANGER'),admin=client('ADMIN','admin');
  for(const db of [one,two]){
    assert.equal((await getDoc(doc(db,'kiosks/test-a'))).exists(),true);
    assert.equal((await getDoc(doc(db,'rentals/location-new'))).exists(),true);
    await assert.rejects(getDoc(doc(db,'kiosks/test-other')),{code:'permission-denied'});
    await assert.rejects(getDocs(collection(db,'kioskAccess')),{code:'permission-denied'});
  }
  await assert.rejects(getDoc(doc(two,'rentals/location-test')),{code:'permission-denied'});
  await assert.rejects(getDoc(doc(two,'rentalDashboardStats/US1000')),{code:'permission-denied'});
  assert.equal((await getDoc(doc(one,'rentals/location-test'))).exists(),true);
  const scoped=await getDocs(query(collection(two,'rentals'),where('rentalStationid','==','US1000'),where('rentalTime','>=','2026-12-16T00:00:00Z')));assert.deepEqual(scoped.docs.map(d=>d.id),['location-new']);
  const assigned=await getDocs(query(collection(two,'kioskAccess'),where('repIds','array-contains','TWO')));
  assert.deepEqual(assigned.docs.map(d=>d.id),['US1000']);
  await assert.rejects(getDoc(doc(stranger,'rentals/location-test')),{code:'permission-denied'});
  for(const db of [one,two,admin]){
    await assert.rejects(getDoc(doc(db,'partnerCommissionSnapshots/test-config')),{code:'permission-denied'});
    await assert.rejects(setDoc(doc(db,'kioskAccess/US1000'),{repIds:['STRANGER']}),{code:'permission-denied'});
  }
  await seed('kioskAccess/US1000',{stationId:'US1000',kioskDocId:'test-a',clientId:'VENUE',repId:'TWO',repIds:['TWO'],partnerSharesVersion:1,partnerShares:[{partnerId:'TWO',percent:5}]});
  assert.equal((await getDoc(doc(one,'kiosks/test-a'))).exists(),true);
  await assert.rejects(getDoc(doc(one,'rentals/location-test')),{code:'permission-denied'});
  assert.equal((await getDoc(doc(two,'kiosks/test-a'))).exists(),true);
  await seed('kioskAccess/US1000',{stationId:'US1000',kioskDocId:'test-a',clientId:'VENUE',repId:'ONE',repIds:['ONE']});
  await assert.rejects(getDoc(doc(two,'kiosks/test-a')),{code:'permission-denied'});
  await assert.rejects(getDoc(doc(two,'rentals/location-new')),{code:'permission-denied'});
});
