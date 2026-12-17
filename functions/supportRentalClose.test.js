/* eslint-env node */
const test=require('node:test'),assert=require('node:assert/strict');
const {ChatFakeDb,fakeAdmin}=require('./testsupport/chatFakeDb');
const {createSupportRentalClose,isManuallyClosedRental,supportRentalState,physicalReturnTime}=require('./supportRentalClose');
const auth={uid:'staff-admin',isAdmin:true};
function fixture(channel='local_station_v1'){
 const db=new ChatFakeDb();let time=Date.parse('2026-12-06T11:00:00Z'),state='AUTHORIZED',captured=0,lose=false,identity='session-original';const calls=[];
 const rental={status:'rented',billingOwner:channel==='cps'?'':channel,vendState:'dispensed',rentalTime:'2026-12-06T10:00:00Z',currency:'USD',clientId:'CLIENT_A',rentalStationid:'US8001',
  pricingSnapshot:{buyprice:45,taxrate:0,currency:'USD',rate:[{time:60,price:3},{time:1440,price:6}]},
  ...(channel==='cps'?{gateway:'APO',terminalserver:'live',terminalsn:'terminal-original',rawid:'session-original'}:{}),mobileCheckoutId:'mobile-original'};
 db.rows.set('rentals/rental-original',rental);db.rows.set('supportTickets/CASE-1',{linkedRental:{documentId:'rental-original'}});
 db.rows.set('mobileCheckouts/mobile-original',{state:'rented',paymentIntentId:'rental-original'});
 const fetchImpl=async(url,options)=>{calls.push({url,method:options.method});
  if(options.method==='POST'){if(url.includes('/commit?')){state='COMMITED';captured=Number(new URL(url).searchParams.get('commitAmount'));}else{state='CANCELED';captured=0;}
   if(lose){lose=false;throw Error('response lost after processor accepted');}}
  return {ok:true,json:async()=>({sessionId:identity,serialNumber:'terminal-original',state,result:'APPROVED',finalAmount:captured})};};
 const service=createSupportRentalClose({db,admin:fakeAdmin,now:()=>time,getCpsKey:()=> 'test-only-key-never-sent',fetchImpl});
 const data={ticketId:'CASE-1',rentalId:'rental-original',requestId:'close-request-original-001'};
 return {db,service,data,calls,rental,advance:ms=>time+=ms,lose:()=>lose=true,wrongSession:()=>identity='different-session',
  close:async()=>{const quote=await service.preview(data,auth);return service.start({...data,quoteVersion:quote.quoteVersion},auth);}};
}
test('closing queues the original owner, freezes its billing end, and retries idempotently',async()=>{
 const f=fixture();const quote=await f.service.preview(f.data,auth);assert.equal(quote.amountCents,300);assert.equal(f.calls.length,0);
 await f.service.start({...f.data,quoteVersion:quote.quoteVersion},auth);await f.service.start({...f.data,quoteVersion:quote.quoteVersion},auth);
 const rental=f.db.rows.get('rentals/rental-original');assert.equal(rental.returnTime,'2026-12-06T11:00:00.000Z');
 assert.equal(rental.returnTimeSource,'support-billing-close');assert.equal(rental.physicalReturnStatus,'outstanding');assert.equal(physicalReturnTime(rental),'');
 assert.equal(supportRentalState(rental),'closing');assert.ok(f.db.rows.has('localStationBillingJobs/rental-original'));
 assert.equal([...f.db.rows.keys()].filter(k=>k.startsWith('supportRentalCloseRequests/')).length,1);
 rental.paymentSettlement={status:'completed',finalChargeCents:300};rental.status='returned';
 const result=await f.service.status(f.data,auth);assert.equal(result.state,'completed');assert.equal(supportRentalState(rental),'closed');
 assert.equal(f.calls.length,0);
});
test('mobile closes require the exact creating session and let its existing settlement worker collect',async()=>{
 const f=fixture('mobile_checkout_v1');const result=await f.close();assert.equal(result.state,'queued');assert.equal(f.calls.length,0);
 assert.equal(f.db.rows.has('localStationBillingJobs/rental-original'),false);
 const g=fixture('mobile_checkout_v1');g.db.rows.get('mobileCheckouts/mobile-original').paymentIntentId='different-payment';await assert.rejects(g.close(),/original checkout/);
});
test('close admission rejects stale fees, another client, missing pricing, an existing return and active billing',async()=>{
 const f=fixture(),quote=await f.service.preview(f.data,auth);f.advance(120000);
 await assert.rejects(f.service.start({...f.data,quoteVersion:quote.quoteVersion},auth),/fee changed/);
 await assert.rejects(f.service.preview(f.data,{uid:'other',profile:{clientId:'OTHER',features:{rentals:true},commands:{refund:true}}}),/permission/);
 const g=fixture();delete g.rental.pricingSnapshot;await assert.rejects(g.close(),/pricing/);
 const h=fixture();h.rental.returnTime='2026-12-06T10:30:00Z';await assert.rejects(h.close(),/already ended/);
 const i=fixture();i.rental.localSettlement={state:'processing'};await assert.rejects(i.close(),/processing/);
 assert.equal(f.db.rows.get('rentals/rental-original').returnTime,undefined);assert.equal(f.calls.length,0);
});
test('CPS closes commit the accrued fee on its exact original session once',async()=>{
 const f=fixture('cps');const result=await f.close();assert.equal(result.state,'completed');assert.equal(result.amountCents,300);
 assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.match(f.calls.find(c=>c.method==='POST').url,/terminals\/terminal-original\/sessions\/session-original\/commit\?commitAmount=300/);
 await f.service.start({...f.data,quoteVersion:'retry-same-request'},auth);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
 const rental=f.db.rows.get('rentals/rental-original');assert.equal(rental.totalCharged,3);assert.equal(rental.cpsCommitConfirmed,true);assert.equal(physicalReturnTime(rental),'');
});
test('a lost CPS response is recovered by reading its original session before any retry',async()=>{
 const f=fixture('cps');f.lose();assert.equal((await f.close()).state,'queued');f.advance(31000);
 const result=await f.service.status(f.data,auth);assert.equal(result.state,'completed');
 assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});
test('legacy CPS quotes retain taxpercent pricing while an explicit Stripe billing owner remains authoritative',async()=>{
 const f=fixture('cps');delete f.rental.pricingSnapshot.taxrate;f.rental.pricingSnapshot.taxpercent=8;
 assert.equal((await f.service.preview(f.data,auth)).amountCents,324);
 const g=fixture();g.rental.gateway='APOLLO';assert.equal((await g.close()).state,'queued');assert.equal(g.calls.length,0);
});
test('a zero accrued fee releases the original hold; a mismatched session never receives a payment command',async()=>{
 const f=fixture('cps');f.rental.pricingSnapshot.rate=[{time:1440,price:0}];f.rental.pricingSnapshot.buyprice=0;
 assert.equal((await f.close()).state,'completed');assert.match(f.calls.find(c=>c.method==='POST').url,/\/cancel\?/);
 assert.equal(f.db.rows.get('rentals/rental-original').paymentAction,'cancel');assert.equal(f.db.rows.get('rentals/rental-original').cpsCommitConfirmed,false);
 const g=fixture('cps');g.wrongSession();assert.equal((await g.close()).state,'needs_review');assert.equal(g.calls.filter(c=>c.method==='POST').length,0);
});
test('CS and dashboard closure markers are final even while settlement is pending',()=>{
 for(const rental of [{supportClose:{requestId:'id'},status:'rented'},{forceClosed:true,status:'returned'},
  {returnType:'pending-return',status:'returned'},{returnType:'support-close'},{status:'closed'}])assert.equal(isManuallyClosedRental(rental),true);
 assert.equal(isManuallyClosedRental({status:'rented'}),false);
 assert.equal(isManuallyClosedRental({status:'returned',returnType:'normal'}),false);
});
