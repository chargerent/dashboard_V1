const test=require('node:test');
const assert=require('node:assert/strict');
const {POLICY_VERSION,normalizeCommissionTerms,policyPartnerShares,allocateCommissionRevenue}=require('./partnerCommissionPolicy.mjs');
const terms={version:POLICY_VERSION,kind:'gross_less_venue',poolPercent:40,referrals:[{sourcePartnerId:'CYNVOE',sourceName:'CynVoe Enterprises, LLC',percent:20,percentWithVenueShare:10,sourcePartnerPercent:20}]};
const effectiveAt='2026-12-16T12:00:00Z';
const users=[{uid:'marko',clientId:'MARKO',role:'partner',commission:20,regionalPartner:{commissionPolicy:{...terms,effectiveAt}}},{uid:'cyn',clientId:'CYNVOE',role:'partner',commission:20},{clientId:'VENUE',role:'client',commission:10}];
const station={stationid:'US1',info:{client:'VENUE',rep:'MARKO',reppercent:20},pricing:{kioskmode:'PURCHASE'}};
const run=(kiosk=station,list=users,at='2026-12-17')=>policyPartnerShares({kiosk,users:list,at});
test('Phoenix venue is deducted in percentage points, including the actual 34% venue example',()=>{
 assert.equal(run().shares.find(r=>r.partnerId==='MARKO').percent,30);
 const u=users.map(u=>u.clientId==='VENUE'?{...u,commission:34}:u);
 assert.equal(run(station,u).shares[0].percent,6);
 assert.deepEqual(allocateCommissionRevenue(100,34,run(station,u).shares),{clientShare:34,partners:[{partnerId:'MARKO',percent:6,reason:'gross_less_venue',share:6}],companyShare:60});
});
test('CynVoe keeps 20%, Marko receives a separate 10%, and venue share does not reduce either',()=>{
 const r=run({...station,info:{...station.info,rep:'CYNVOE'}});
 const a=allocateCommissionRevenue(100,r.clientPercent,r.shares);
 assert.equal(a.partners.find(p=>p.partnerId==='CYNVOE').share,20);
 assert.equal(a.partners.find(p=>p.partnerId==='MARKO').share,10);
 assert.equal(a.clientShare,10);assert.equal(a.companyShare,60);
});
test('client attribution covers all CynVoe stations and wins over a different operational representative',()=>{
 const u=users.map(u=>u.clientId==='VENUE'?{...u,regionalPartnerUid:'cyn'}:u);
 const r=run(station,u);
 assert.equal(r.shares.find(p=>p.partnerId==='MARKO').percent,10);
 assert.equal(r.shares.find(p=>p.partnerId==='CYNVOE').percent,20);
});
test('previous periods and unsigned policies preserve the previous 20% commission',()=>{
 assert.equal(run(station,users,'2026-12-15').shares[0].percent,20);
 const u=users.map(u=>u.clientId==='MARKO'?{...u,regionalPartner:{commissionPolicy:{...terms,effectiveAt:null}}}:u);
 assert.equal(run(station,u).shares[0].percent,20);
});
test('zero venue share and zero remaining partner share are explicit and do not fall back',()=>{
 for(const [venue,expected]of[[0,40],[40,0]]){const u=users.map(u=>u.clientId==='VENUE'?{...u,commission:venue}:u);assert.equal(run(station,u).shares[0].percent,expected)}
});
test('an excessive venue share and combined over-allocation require review rather than negative payouts',()=>{
 assert.throws(()=>run(station,users.map(u=>u.clientId==='VENUE'?{...u,commission:41}:u)),/exceeds/);
 assert.throws(()=>run({...station,info:{...station.info,rep:'CYNVOE'}},users.map(u=>u.clientId==='VENUE'?{...u,commission:71}:u)),/exceed 100/);
});
test('lease stations retain their lease amount as the revenue basis and no rental venue deduction',()=>{
 const r=run({...station,pricing:{kioskmode:'LEASE',leaseamount:100}});
 assert.equal(r.clientPercent,0);assert.equal(r.shares[0].percent,40);
});
test('penny allocations reconcile exactly at fractional rates',()=>{
 for(const revenue of[0,.01,.03,1.23,100.01]){const a=allocateCommissionRevenue(revenue,10,[{partnerId:'CYNVOE',percent:20},{partnerId:'MARKO',percent:10}]);assert.equal(Math.round((a.clientShare+a.companyShare+a.partners.reduce((n,p)=>n+p.share,0))*100),Math.round(revenue*100))}
});
test('invalid or substituted agreement policy data is rejected',()=>{
 for(const input of[{...terms,poolPercent:50},{...terms,referrals:[...terms.referrals,...terms.referrals]},{...terms,kind:'other'}])assert.throws(()=>normalizeCommissionTerms(input,40));
});
test('shared CynVoe clients pay Marko 20% without a venue share and 10% for every positive venue share',()=>{
 for(const [venue,marko]of[[0,20],[.01,10],[5,10],[10,10],[34,10]]){
  const list=users.map(u=>u.clientId==='VENUE'?{...u,commission:venue}:u);
  const result=run({...station,info:{...station.info,rep:'CYNVOE'}},list);
  assert.equal(result.shares.find(p=>p.partnerId==='MARKO').percent,marko);
  assert.equal(result.shares.find(p=>p.partnerId==='CYNVOE').percent,20);
  assert.equal(result.clientPercent,venue);
 }
});
