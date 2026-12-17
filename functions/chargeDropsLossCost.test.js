const test=require('node:test');const assert=require('node:assert/strict');
const {rentalRevenueBasis}=require('./chargeDropsRevenue');
const {confirmedMissingChargeDropsCharger,isFrozenPayoutReport}=require('./chargeDropsLossCost.mjs');
const {rentalCommissionInput,addCommissionCohort,allocateCommissionCohorts}=require('./partnerCommissionAccounting');
const {createPartnerCommissionReports}=require('./partnerCommissionReports');
const {POLICY_VERSION}=require('./partnerCommissionPolicy.mjs');
const base={id:'missing1',chargerid:'bank1',rentalStationid:'CD1',rentalTime:'2026-12-17T01:00:00Z',status:'purchased',vendState:'dispensed',totalCharged:35,paymentAmountCents:3500,paymentSettlement:{status:'completed',finalChargeCents:3500,refundCents:0},currency:'usd'};
const people=[{uid:'venue',role:'user',clientId:'VENUE',revShareModel:'chargedrops',commission:20,email:'venue@example.test',regionalPartnerId:'CYNVOE'},{uid:'cyn',role:'partner',clientId:'CYNVOE',commission:20,email:'cyn@example.test'},{uid:'marko',role:'partner',clientId:'MARKO',email:'marko@example.test',regionalPartner:{commissionPolicy:{version:POLICY_VERSION,kind:'gross_less_venue',poolPercent:40,referrals:[{sourcePartnerId:'CYNVOE',percent:20,percentWithVenueShare:10,sourcePartnerPercent:20}],effectiveAt:'2026-12-16T00:00:00Z'}}}];
const kiosk={stationid:'CD1',info:{client:'VENUE',rep:'CYNVOE',reppercent:20},pricing:{kioskmode:'RENT'}};
const period={key:'2026-12',label:'December',start:'2026-12-01T00:00:00Z',end:'2026-12-31T23:59:59Z'};
function generate(rentals,prior=[]){
 const query=name=>({where(){return this},orderBy(){return this},limit(){return this},async get(){return{docs:(name==='payoutReports'?prior:[]).map((v,i)=>({id:'prior'+i,data:()=>v}))}}});
 return createPartnerCommissionReports({db:{collection:query},functions:{https:{HttpsError:Error}},cents:n=>Math.round(n*100)/100,normalizePayoutSchedule:()=> 'monthly',shouldRunPayoutSchedule:()=>true,getPayoutPeriod:()=>period,getPayoutContactEmail:u=>u?.email||'',getPayoutContactName:u=>u?.clientId||'',isValidEmail:e=>e.includes('@'),getPayoutAdminEmail:()=> 'admin@example.test',streamPayoutRentalsForPeriod:async(p,next)=>rentals.forEach(next)}).purchase({users:people,kiosks:[kiosk],referenceDate:new Date('2027-01-01')});
}
test('USD 35 non-return pays the venue and both partners only after USD 18 recovery',async()=>{
 const [report]=await generate([base]);assert.equal(report.totals.grossRevenue,35);assert.equal(report.totals.missingChargerCost,18);assert.equal(report.totals.qualifyingRevenue,17);assert.equal(report.totals.clientShare,3.4);assert.equal(report.partnerBreakdown.find(p=>p.clientId==='CYNVOE').share,3.4);assert.equal(report.partnerBreakdown.find(p=>p.clientId==='MARKO').share,1.7);assert.equal(report.totals.missingChargerCount,1);assert.deepEqual(await generate([base]),[report]);
});
test('a returned or still-rented charger never creates a missing-charger cost',()=>{
 for(const changes of [{status:'rented'}, {status:'returned',returnTime:'2026-12-17T02:00:00Z'}, {physicalReturnStatus:'returned'}, {status:'purchased',returnTime:'2026-12-17T02:00:00Z',purchaseCharge:{state:'captured'}}])assert.equal(confirmedMissingChargeDropsCharger({...base,...changes}),false);
 for(const status of ['vend_failed','purchase-pending','purchased-pending','cancelled'])assert.equal(confirmedMissingChargeDropsCharger({...base,status}),false);
 assert.equal(confirmedMissingChargeDropsCharger({...base,status:'returned',returnTime:'2026-12-17T02:00:00Z',physicalReturnStatus:'outstanding',purchaseCharge:{state:'captured'}}),true);
});
test('settled USD 3 uses the captured payment rather than a released USD 35 authorization',async()=>{
 const returned={...base,status:'returned',returnTime:'2026-12-17T02:00:00Z',totalCharged:3,paymentSettlement:{status:'completed',finalChargeCents:300,refundCents:0}};
 const [r]=await generate([returned]);assert.equal(r.totals.grossRevenue,3);assert.equal(r.totals.qualifyingRevenue,3);assert.equal(r.totals.clientShare,.6);assert.equal(r.totals.missingChargerCost,0);
 assert.equal(rentalRevenueBasis({...base,status:'rented',paymentSettlement:{status:'pending'}},{deductMissingChargers:true}).qualifyingCents,0);
});
test('refunds cannot erase the cost of an actually missing charger; the whole pool recovers it',async()=>{
 const refunded={...base,totalCharged:0,paymentSettlement:{status:'completed',finalChargeCents:0,refundCents:3500},refundAmount:'full'};
 const returned={...base,id:'returned',chargerid:'bank2',status:'returned',returnTime:'2026-12-17T02:00:00Z',totalCharged:100,paymentSettlement:{status:'completed',finalChargeCents:10000,refundCents:0}};
 const [r]=await generate([refunded,returned]);assert.equal(r.totals.grossRevenue,135);assert.equal(r.totals.refunds,35);assert.equal(r.totals.qualifyingRevenue,82);assert.equal(r.totals.clientShare,16.4);
});
test('shortfalls carry forward without negative payouts or losing the unrecovered cost',async()=>{
 const [r]=await generate([{...base,totalCharged:5,paymentSettlement:{status:'completed',finalChargeCents:500,refundCents:0}}]);assert.equal(r.totals.clientShare,0);assert.equal(r.totals.unrecoveredChargerCost,13);
 const prior={...r,period:{key:'2026-11',end:'2026-11-30T23:59:59Z'}};
 const returned={...base,status:'returned',returnTime:'2026-12-17T02:00:00Z',totalCharged:100,paymentSettlement:{status:'completed',finalChargeCents:10000,refundCents:0}};
 const [next]=await generate([returned],[prior]);assert.equal(next.totals.chargerCostCarryIn,13);assert.equal(next.totals.qualifyingRevenue,87);assert.equal(next.totals.unrecoveredChargerCost,0);
});
test('the same missing charger cannot be deducted twice from duplicate rental records',async()=>{
 const [r]=await generate([base,{...base,id:'duplicate'}]);assert.equal(r.totals.missingChargerCount,1);assert.equal(r.totals.missingChargerCost,18);assert.equal(r.totals.qualifyingRevenue,52);
});
test('ChargeDrops cost does not leak into other brands or silently become CAD 18',()=>{
 const other=people.map(p=>p.clientId==='VENUE'?{...p,revShareModel:'purchase'}:p);const input=rentalCommissionInput({kiosk,users:other,rental:base});assert.equal(input.missingChargerCostCents,undefined);assert.equal(input.revenue,35);
 assert.throws(()=>rentalRevenueBasis({...base,currency:'cad'},{deductMissingChargers:true}),/USD 18/);
});
test('all cents reconcile with mixed historical rates and missing-charger cost',()=>{
 const rows=new Map();for(const [i,revenue]of[20,20.01,20.02].entries())addCommissionCohort(rows,'client',{revenue,clientPercent:20,shares:[{partnerId:'CYNVOE',percent:20},{partnerId:'MARKO',percent:i?10:20}],missingChargerCostCents:i===0?1800:0,missingChargerKey:'bank'+i});const allocation=allocateCommissionCohorts(rows.get('client'));assert.equal(allocation.distributableRevenue,42.03);assert.equal(Math.round((allocation.clientShare+allocation.companyShare+allocation.partners.reduce((n,p)=>n+p.share,0))*100),4203);
});
test('approved, paid and in-flight reports stay immutable even if a status was reset',()=>{
 assert.equal(isFrozenPayoutReport({status:'pending_approval'}),false);
 for(const report of [{status:'paid'},{status:'approved'},{status:'processing'},{status:'pending_approval',approvedAt:new Date()},{status:'pending_approval',approvalStartedAt:new Date()},{status:'pending_approval',transfer:{id:'tr_existing'}}])assert.equal(isFrozenPayoutReport(report),true);
});
