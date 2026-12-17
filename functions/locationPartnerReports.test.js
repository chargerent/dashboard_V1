/* eslint-env node */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const helpers=require('./locationPartnerShares.mjs'),revenue=require('./chargeDropsRevenue');
const source=fs.readFileSync(require.resolve('./index.js'),'utf8');
const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const leaseSource=extract('function createPartnerLeaseReports(', '\nasync function createPurchaseApprovalReports(');
const purchaseSource=extract('async function createPurchaseApprovalReports(', '\nasync function saveAndNotifyPayoutReport(');
const mapSource=extract('function getProfileMaps(', '\nfunction createPartnerLeaseReports(');
const cents=n=>Math.round((Number(n)||0)*100)/100;
function functions(rentals=[]) {
 const dependencies={...helpers,...revenue,cents,normalizePayoutSchedule:()=> 'monthly',shouldRunPayoutSchedule:()=>true,getPayoutPeriod:()=>({key:'2026-11',start:'2026-11-01',end:'2026-11-30'}),getPayoutContactEmail:u=>u?.email||'',getPayoutContactName:u=>u?.clientId||'',isValidEmail:e=>e.includes('@'),getPayoutAdminEmail:()=> 'admin@example.test',streamPayoutRentalsForPeriod:async(_period,callback)=>rentals.forEach(callback),functions:{https:{HttpsError:class extends Error {constructor(code,message){super(message);this.code=code;}}}}};
 return new Function(...Object.keys(dependencies),`${mapSource}\n${leaseSource}\n${purchaseSource}\nreturn {lease:createPartnerLeaseReports,purchase:createPurchaseApprovalReports}`)(...Object.values(dependencies));
}
const users=[{clientId:'VENUE',role:'client',revShareModel:'purchase',commission:10,email:'venue@example.test'},...['ONE','TWO'].map(clientId=>({clientId,role:'partner',email:clientId+'@example.test',commission:99}))];
const kiosk={stationid:'US1000',info:{client:'VENUE',location:'VENUE',partnerShares:[{partnerId:'ONE',percent:20},{partnerId:'TWO',percent:5}]},pricing:{kioskmode:'PURCHASE',leaseamount:1000}};
test('actual lease report generator creates separate 20% and 5% partner reports',()=>{
 const reports=functions().lease({users,kiosks:[{...kiosk,pricing:{...kiosk.pricing,kioskmode:'LEASE'}}],referenceDate:new Date()});
 assert.equal(reports.length,2);assert.equal(reports.find(r=>r.partner.clientId==='ONE').totals.partnerShare,200);assert.equal(reports.find(r=>r.partner.clientId==='TWO').totals.partnerShare,50);
});
test('actual rental report generator preserves venue share and assigns each partner the same revenue base',async()=>{
 const reports=await functions([{rentalStationid:'US1000',totalCharged:100}]).purchase({users,kiosks:[kiosk],referenceDate:new Date()});
 assert.equal(reports.length,1);assert.equal(reports[0].totals.clientShare,10);assert.equal(reports[0].totals.partnerShare,25);
 assert.deepEqual(reports[0].partnerBreakdown.map(p=>[p.clientId,p.share,p.percent]),[['ONE',20,20],['TWO',5,5]]);
});
test('report penny allocation and later client-share edits cannot create an overpayment',async()=>{
 const zeroClient=users.map(u=>u.clientId==='VENUE'?{...u,commission:0}:u);
 const tiny={...kiosk,info:{...kiosk.info,partnerShares:[{partnerId:'ONE',percent:50},{partnerId:'TWO',percent:50}]}};
 const report=(await functions([{rentalStationid:'US1000',totalCharged:0.01}]).purchase({users:zeroClient,kiosks:[tiny],referenceDate:new Date()}))[0];
 assert.equal(report.totals.clientShare+report.totals.partnerShare,0.01);
 await assert.rejects(functions([{rentalStationid:'US1000',totalCharged:100}]).purchase({users:users.map(u=>u.clientId==='VENUE'?{...u,commission:90}:u),kiosks:[kiosk],referenceDate:new Date()}),{code:'failed-precondition'});
});
test('an explicit zero share never falls back to the partner profile commission',async()=>{
 const zero={...kiosk,info:{...kiosk.info,partnerShares:[{partnerId:'ONE',percent:0},{partnerId:'TWO',percent:5}]}};
 const report=(await functions([{rentalStationid:'US1000',totalCharged:100}]).purchase({users,kiosks:[zero],referenceDate:new Date()}))[0];
 assert.deepEqual(report.partnerBreakdown.map(p=>p.clientId),['TWO']);assert.equal(report.totals.partnerShare,5);
});
