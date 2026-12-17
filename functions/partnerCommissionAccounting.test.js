const test=require('node:test');const assert=require('node:assert/strict');
const {POLICY_VERSION}=require('./partnerCommissionPolicy.mjs');
const {commissionProjection,rentalCommissionInput,addCommissionCohort,allocateCommissionCohorts}=require('./partnerCommissionAccounting');
const {createPartnerCommissionReports}=require('./partnerCommissionReports');
const fs=require('node:fs');
const policy={version:POLICY_VERSION,kind:'gross_less_venue',poolPercent:40,referrals:[{sourcePartnerId:'CYNVOE',sourceName:'CynVoe',percent:20,percentWithVenueShare:10,sourcePartnerPercent:20}],effectiveAt:'2026-12-16T00:00:00Z'};
const people=[{uid:'marko',clientId:'MARKO',role:'partner',commission:20,email:'marko@example.test',regionalPartner:{commissionPolicy:policy}},{uid:'cyn',clientId:'CYNVOE',role:'partner',commission:20,email:'cyn@example.test'},{clientId:'VENUE',role:'client',revShareModel:'purchase',commission:10,email:'venue@example.test'}];
const kiosk={stationid:'US1',info:{client:'VENUE',location:'Phoenix',rep:'MARKO',reppercent:20},pricing:{kioskmode:'PURCHASE'}};
const period={key:'2026-12',label:'December 2026',start:'2026-12-01T00:00:00.000Z',end:'2026-12-31T23:59:59.999Z'};
function reportFunctions(rentals,snapshots=[],selectedPeriod=period){
 const query={where(){return this},orderBy(){return this},limit(){return this},get:async()=>({docs:snapshots.map(([id,value])=>({id,data:()=>value}))})};
 const deps={db:{collection:()=>query},functions:{https:{HttpsError:class extends Error{constructor(code,message){super(message);this.code=code}}}},cents:n=>Math.round(Number(n||0)*100)/100,normalizePayoutSchedule:()=> 'monthly',shouldRunPayoutSchedule:()=>true,getPayoutPeriod:()=>selectedPeriod,getPayoutContactEmail:u=>u?.email||'',getPayoutContactName:u=>u?.clientId||'',isValidEmail:e=>e.includes('@'),getPayoutAdminEmail:()=> 'admin@example.test',streamPayoutRentalsForPeriod:async(_period,next)=>rentals.forEach(next)};
 return {actual:createPartnerCommissionReports(deps),deps};
}
test('durable projection adds Marko to CynVoe access prospectively while keeping both percentages',()=>{
 const p=commissionProjection({...kiosk,info:{...kiosk.info,rep:'CYNVOE'}},people,new Date('2026-12-17'));
 assert.deepEqual(p.repIds,['CYNVOE','MARKO']);assert.equal(p.partnerShares.find(r=>r.partnerId==='CYNVOE').percent,20);assert.equal(p.partnerShares.find(r=>r.partnerId==='MARKO').percent,10);
 assert.equal(p.partnerRentalSince.MARKO,policy.effectiveAt.replace('00Z','00.000Z'));
 assert.equal(p.previousPartnerShares[0].percent,20);
});
test('a saved rate snapshot survives venue changes and refunds reduce only qualifying revenue',()=>{
 const rental={id:'r1',rentalStationid:'US1',rentalTime:'2026-12-17T10:00:00Z',totalCharged:100,paymentAmountCents:10000,refundAmount:20,tax:5};
 const snapshot={version:POLICY_VERSION,stationId:'US1',clientPercent:10,shares:[{partnerId:'MARKO',percent:30}],currency:'usd'};
 const changed=people.map(u=>u.clientId==='VENUE'?{...u,commission:34}:u);
 const input=rentalCommissionInput({kiosk,users:changed,rental,snapshot});assert.equal(input.revenue,75);assert.equal(input.shares[0].percent,30);assert.equal(input.clientPercent,10);
});
test('the real monthly generator reconciles pre- and post-signature Phoenix commissions',async()=>{
 const rentals=[{id:'old',rentalStationid:'US1',rentalTime:'2026-12-15T12:00:00Z',totalCharged:100},{id:'new',rentalStationid:'US1',rentalTime:'2026-12-17T12:00:00Z',totalCharged:100}];
 const reports=await reportFunctions(rentals).actual.purchase({users:people,kiosks:[kiosk],referenceDate:new Date('2027-01-01')});
 assert.equal(reports.length,1);assert.equal(reports[0].partnerBreakdown[0].share,50);assert.equal(reports[0].partnerBreakdown[0].percent,null);assert.equal(reports[0].totals.clientShare,20);
});
test('the real generator gives CynVoe 20% and Marko only 10% on post-signature CynVoe rentals',async()=>{
 const k={...kiosk,info:{...kiosk.info,rep:'CYNVOE'}};
 const rentals=[{id:'old',rentalStationid:'US1',rentalTime:'2026-12-15T12:00:00Z',totalCharged:100},{id:'new',rentalStationid:'US1',rentalTime:'2026-12-17T12:00:00Z',totalCharged:100}];
 const reports=await reportFunctions(rentals).actual.purchase({users:people,kiosks:[k],referenceDate:new Date('2027-01-01')});
 const rows=reports[0].partnerBreakdown;
 assert.equal(rows.find(p=>p.clientId==='CYNVOE').share,40);assert.equal(rows.find(p=>p.clientId==='MARKO').share,10);
 assert.equal(rows.find(p=>p.clientId==='MARKO').rentalCount,1);assert.equal(rows.reduce((n,p)=>n+p.share,0),50);
});
test('actual Phoenix Zoo venue share leaves 6% for Marko and protects explicit zero',async()=>{
 for(const [venue,expected]of[[34,6],[40,0]]){
  const users=people.map(u=>u.clientId==='VENUE'?{...u,commission:venue}:u);
  const result=await reportFunctions([{id:'r',rentalStationid:'US1',rentalTime:'2026-12-17T00:00:00Z',totalCharged:100}]).actual.purchase({users,kiosks:[kiosk],referenceDate:new Date()});
  assert.equal(result[0].partnerBreakdown.reduce((n,p)=>n+p.share,0),expected);
 }
});
test('legacy and earlier-period report output exactly matches the deployed generator',async()=>{
 const rentals=[{id:'r',rentalStationid:'US1',rentalTime:'2026-11-17T00:00:00Z',totalCharged:100}];
 const oldPeriod={...period,key:'2026-11',start:'2026-11-01T00:00:00.000Z',end:'2026-11-30T23:59:59.999Z'};
 const {actual,deps}=reportFunctions(rentals,[],oldPeriod);
 const source=fs.readFileSync('/private/tmp/marko-cynvoe-commission-20261216/release/payouts/functions/index.js','utf8');
 const code=source.slice(source.indexOf('function getProfileMaps(users)'),source.indexOf('\nasync function saveAndNotifyPayoutReport('));
 const basis=require('./chargeDropsRevenue');const all={...deps,...basis};
 const legacy=new Function(...Object.keys(all),code+';return {purchase:createPurchaseApprovalReports,lease:createPartnerLeaseReports}');
 const old=legacy(...Object.values(all));const args={users:people,kiosks:[kiosk],referenceDate:new Date('2026-12-01')};
 assert.deepEqual(await actual.purchase(args),await old.purchase(args));
 const leases={...args,kiosks:[{...kiosk,pricing:{kioskmode:'LEASE',leaseamount:100}}]};assert.deepEqual(actual.lease(leases),old.lease(leases));
});
test('cohort rounding conserves money without rounding each small rental independently',()=>{
 const m=new Map();for(let i=0;i<3;i++)addCommissionCohort(m,'US1',{revenue:.01,clientPercent:10,shares:[{partnerId:'MARKO',percent:30}]});
 const result=allocateCommissionCohorts(m.get('US1'));assert.equal(result.partners[0].share,.01);assert.equal(Math.round((result.clientShare+result.companyShare+result.partners[0].share)*100),3);
});
test('the real monthly report pays both partners 20% when a shared venue takes no share',async()=>{
 const users=people.map(u=>u.clientId==='VENUE'?{...u,commission:0}:u);
 const shared={...kiosk,info:{...kiosk.info,rep:'CYNVOE'}};
 const reports=await reportFunctions([{id:'none',rentalStationid:'US1',rentalTime:'2026-12-17T00:00:00Z',totalCharged:100}]).actual.purchase({users,kiosks:[shared],referenceDate:new Date()});
 assert.equal(reports[0].partnerBreakdown.find(p=>p.clientId==='CYNVOE').share,20);
 assert.equal(reports[0].partnerBreakdown.find(p=>p.clientId==='MARKO').share,20);
 assert.equal(reports[0].totals.clientShare,0);
});
