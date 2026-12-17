const test=require('node:test'),assert=require('node:assert/strict');const admin=require('firebase-admin');
const {createPartnerCommissionAccounting}=require('./partnerCommissionAccounting');const{POLICY_VERSION}=require('./partnerCommissionPolicy.mjs');
test('Firestore captures charger cost, restores a recovered charger and reports both partners consistently',{skip:!process.env.FIRESTORE_EMULATOR_HOST},async t=>{
 assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^(127\.0\.0\.1|localhost):\d+$/);
 const app=admin.initializeApp({projectId:'demo-chargedrops-loss-cost'},'loss-cost-test');t.after(()=>app.delete());const db=app.firestore();
 await db.collection('users').doc('venue').set({clientId:'VENUE',role:'user',product:'chargedrops',commission:20,regionalPartnerId:'CYNVOE'});
 await db.collection('users').doc('cyn').set({clientId:'CYNVOE',role:'partner',active:true,commission:20});
 await db.collection('users').doc('marko').set({clientId:'MARKO',role:'partner',active:true,commission:20,regionalPartner:{commissionPolicy:{version:POLICY_VERSION,kind:'gross_less_venue',poolPercent:40,effectiveAt:'2026-12-16T00:00:00Z',referrals:[{sourcePartnerId:'CYNVOE',percent:20,percentWithVenueShare:10,sourcePartnerPercent:20}]}}});
 await db.collection('systemConfig').doc('partnerCommissions').set({enabled:true});await db.collection('kiosks').doc('k1').set({stationid:'CD1',info:{client:'VENUE',rep:'CYNVOE',reppercent:20}});
 const rental={status:'purchased',rentalStationid:'CD1',rentalTime:'2026-12-17T10:00:00Z',totalCharged:35,paymentAmountCents:3500,paymentSettlement:{status:'completed',finalChargeCents:3500,refundCents:0},chargerid:'bank1'};
 await db.collection('rentals').doc('r1').set(rental);const service=createPartnerCommissionAccounting({db,admin,HttpsError:Error});await service.captureRental('r1');
 const snapshot=()=>db.collection('partnerCommissionSnapshots').doc('r1').get();assert.equal((await snapshot()).data().missingChargerCostCents,1800);
 const input={stationIds:['CD1'],start:'2026-12-01T00:00:00Z',end:'2026-12-31T23:59:59Z'};let result=await service.summary(input,{isAdmin:true,profile:{}});assert.equal(result.partners.find(p=>p.partnerId==='CYNVOE').share,3.4);assert.equal(result.partners.find(p=>p.partnerId==='MARKO').share,1.7);
 await db.collection('rentals').doc('r1').update({returnTime:'2026-12-18T10:00:00Z',physicalReturnStatus:'returned'});await service.captureRental('r1');assert.equal((await snapshot()).data().missingChargerCostCents,0);result=await service.summary(input,{isAdmin:true,profile:{}});assert.equal(result.partners.find(p=>p.partnerId==='CYNVOE').share,7);assert.equal(result.partners.find(p=>p.partnerId==='MARKO').share,3.5);
});
