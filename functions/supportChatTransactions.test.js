/* eslint-env node */
const test=require('node:test');
const assert=require('node:assert/strict');
const {ChatFakeDb,fakeAdmin}=require('./testsupport/chatFakeDb');
const {createSupportMobileService}=require('./supportMobile');
const {createSupportChatService}=require('./supportChat');
const {createSupportHelpLinks}=require('./supportHelpLinks');
const {matchWaitingReferenceCases}=require('./supportReferenceCases');
const auth={uid:'support-staff'};
function fixture(context={stationId:'CA8007',chargerId:'000123'}){
 const db=new ChatFakeDb();
 db.rows.set('supportTickets/QA',{supportLine:'+13655443855',source:'chat',details:{},qrContext:{brand:'chargerent',language:'en',supportNumber:'+13655443855',...context}});
 const service=createSupportMobileService({db,admin:fakeAdmin,telephonyService:{},ticketService:{async updateTicket({ticketId,changes}){
  await db.collection('supportTickets').doc(ticketId).set(changes,{merge:true});
 }}});
 return {db,service,ticket:()=>db.rows.get('supportTickets/QA')};
}
const rental=(i,extra={})=>({rentalStationid:'CA8007',sn:123,card_last4:'0042',rentalTime:new Date(Date.UTC(2026,10,i+1)).toISOString(),status:'returned',totalCharged:5,...extra});

test('manual card search returns only the newest ten in the case rental country', async()=>{
 const f=fixture();
 for(let i=0;i<24;i++)f.db.rows.set('rentals/card-'+i,rental(i,{sn:999}));
 f.db.rows.set('rentals/foreign-card',rental(26,{rentalStationid:'US8001'}));
 const result=await f.service.searchRentals({ticketId:'QA',manualSearch:true,searchMode:'card_last_four',cardLastFour:'0042'},auth);
 assert.deepEqual(result.rentals.map(x=>x.id),Array.from({length:10},(_,i)=>'card-'+(23-i)));
 assert.equal(f.ticket().details.rentalSearchMode,'card_last_four');
 assert.equal(f.ticket().payment.cardLastFour,'0042');
 assert.equal(f.ticket().linkedRental,undefined);
});

test('reference search normalizes input, respects country, and validates explicit attachment', async()=>{
 const f=fixture();
 f.db.rows.set('rentals/ref-match',rental(3,{customerReference:'R0001234',rentalStationid:'CA8008'}));
 f.db.rows.set('rentals/foreign-ref',rental(4,{customerReference:'R0001234',rentalStationid:'US8001'}));
 f.db.rows.set('rentals/other-ref',rental(5,{customerReference:'R0001235'}));
 for(const value of ['r0001234','0001234']){
  const result=await f.service.searchRentals({ticketId:'QA',manualSearch:true,searchMode:'customer_reference',customerReference:value},auth);
  assert.deepEqual(result.rentals.map(x=>x.id),['ref-match']);
  assert.equal(f.ticket().details.customerReference,'R0001234');
  assert.equal(f.ticket().linkedRental,undefined);
 }
 await assert.rejects(f.service.matchRental({ticketId:'QA',rentalId:'other-ref'},auth),/reference searched/);
 await f.service.matchRental({ticketId:'QA',rentalId:'ref-match'},auth);
 assert.equal(f.ticket().linkedRental.documentId,'ref-match');
 const locked=await f.service.searchRentals({ticketId:'QA',manualSearch:true,searchMode:'customer_reference',customerReference:'R0001235'},auth);
 assert.deepEqual(locked.rentals.map(x=>x.id),['ref-match']);
 await f.service.matchRental({ticketId:'QA',rentalId:'ref-match',action:'detach'},auth);
 const next=await f.service.searchRentals({ticketId:'QA',manualSearch:true,searchMode:'customer_reference',customerReference:'R0001235'},auth);
 assert.deepEqual(next.rentals.map(x=>x.id),['other-ref']);
});

test('manual reference searches keep receipt-bound cases restricted to their original transaction', async()=>{
 const f=fixture({stationId:'CA8007',chargerId:'',customerReference:'R0001234'});
 f.db.rows.set('rentals/receipt',rental(1,{customerReference:'R0001234'}));
 f.db.rows.set('rentals/other',rental(2,{customerReference:'R0001235'}));
 await f.service.searchRentals({ticketId:'QA',action:'chat_transactions'},auth);
 await f.service.matchRental({ticketId:'QA',rentalId:'receipt',action:'detach'},auth);
 const result=await f.service.searchRentals({ticketId:'QA',manualSearch:true,searchMode:'customer_reference',customerReference:'R0001235'},auth);
 assert.deepEqual(result.rentals,[]);
 await assert.rejects(f.service.matchRental({ticketId:'QA',rentalId:'other'},auth),/case reference/);
});

test('invalid references do not change case lookup state', async()=>{
 const f=fixture(), before=structuredClone(f.ticket());
 for(const value of ['R123','R00012345','X0001234','../R0001234']){
  await assert.rejects(f.service.searchRentals({ticketId:'QA',manualSearch:true,searchMode:'customer_reference',customerReference:value},auth),/reference/);
 }
 assert.deepEqual(f.ticket(),before);
});

test('charger cards page newest to oldest beyond ten without linking or changing case activity',async()=>{
 const f=fixture();for(let i=0;i<24;i++)f.db.rows.set('rentals/r'+String(i).padStart(2,'0'),rental(i));
 f.db.rows.set('rentals/foreign',rental(26,{rentalStationid:'US8001'}));
 const before=structuredClone(f.ticket());let cursor,ids=[];
 do{const page=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions',cursor},auth);ids.push(...page.rentals.map(r=>r.id));cursor=page.nextCursor;}while(cursor);
 assert.deepEqual(ids,Array.from({length:24},(_,i)=>'r'+String(23-i).padStart(2,'0')));
 assert.deepEqual(f.ticket(),before);
 await assert.rejects(f.service.searchRentals({ticketId:'QA',action:'chat_transactions',cursor:'foreign'},auth),/cursor/);
});

test('station cards paginate equal rental timestamps once per transaction',async()=>{
 const f=fixture({stationId:'CA8007',chargerId:''});
 for(let i=0;i<23;i++)f.db.rows.set('rentals/r'+String(i).padStart(2,'0'),rental(0));
 let cursor,ids=[];
 do{const page=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions',cursor},auth);ids.push(...page.rentals.map(r=>r.id));cursor=page.nextCursor;}while(cursor);
 assert.equal(ids.length,23);assert.equal(new Set(ids).size,23);
 assert.deepEqual(ids,[...ids].sort().reverse());
});

test('attachment locks every lookup until detach, then browsing and reattachment resume',async()=>{
 const f=fixture();for(let i=0;i<4;i++)f.db.rows.set('rentals/r'+i,rental(i));
 const unchanged=[...f.db.rows].filter(([key])=>key.startsWith('rentals/'));
 await f.service.matchRental({ticketId:'QA',rentalId:'r2',scope:'qr'},auth);
 assert.equal(f.ticket().linkedRental.documentId,'r2');
 const reopened=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions'},auth);
 assert.deepEqual(reopened.rentals.map(r=>r.id),['r2']);assert.equal(reopened.startingAtLinked,true);
 assert.equal(reopened.nextCursor,null);
 for(const lookup of [{action:'chat_transactions',cursor:'r2'},{action:'chat_transactions',latest:true},
  {searchMode:'station_id',stationId:'CA8007'},{searchMode:'charger_id',chargerId:'000123'}]){
  const locked=await f.service.searchRentals({ticketId:'QA',...lookup},auth);
  assert.deepEqual(locked.rentals.map(r=>r.id),['r2']);assert.ok(!locked.nextCursor);
 }
 await assert.rejects(f.service.matchRental({ticketId:'QA',rentalId:'r1',scope:'qr'},auth),/Detach the current/);
 await assert.rejects(f.service.matchRental({ticketId:'QA',rentalId:'r1',action:'detach'},auth),/changed/);
 await f.service.matchRental({ticketId:'QA',rentalId:'r2',action:'detach'},auth);
 assert.equal(f.ticket().linkedRental,null);assert.equal(f.ticket().rentalMatchDetached,true);
 await f.service.matchRental({ticketId:'QA',rentalId:'r2',action:'detach'},auth);
 const older=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions',cursor:'r2'},auth);
 assert.deepEqual(older.rentals.map(r=>r.id),['r1','r0']);
 await f.service.matchRental({ticketId:'QA',rentalId:'r1',scope:'qr'},auth);
 assert.equal(f.ticket().linkedRental.documentId,'r1');assert.equal(f.ticket().rentalMatchDetached,false);
 assert.deepEqual([...f.db.rows].filter(([key])=>key.startsWith('rentals/')),unchanged);
 assert.ok([...f.db.rows.values()].some(row=>row.channel==='dashboard'&&row.body==='Rental detached from the case.'));
});

test('partial, full and in-progress refunds retain their case association',async()=>{
 for(const refund of [{status:'refunded'},{refundStatus:'approved'},{refundStatus:'partially-refunded'},
  {refundAmount:1.25},{totalRefunded:1.25},{refundCompleted:true},{stripeRefund:{refundedCents:125}},
  {refundStatus:'pending'},{refundStatus:'processing'},{stripeRefund:{activeRequestId:'pending-refund'}}]){
  const f=fixture();f.db.rows.set('rentals/refunded',rental(0));
  await f.service.matchRental({ticketId:'QA',rentalId:'refunded',scope:'qr'},auth);
  // The processor can update a rental after the card was initially attached.
  f.db.rows.set('rentals/refunded',rental(0,refund));
  const page=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions'},auth);
  assert.equal(page.rentals[0].detachAllowed,false,JSON.stringify(refund));
  await assert.rejects(f.service.matchRental({ticketId:'QA',rentalId:'refunded',action:'detach'},auth),/must stay attached/);
  assert.equal(f.ticket().linkedRental.documentId,'refunded');
 }
 const f=fixture();f.db.rows.set('rentals/failed',rental(0,{refundStatus:'failed',refundAmount:0,stripeRefund:{activeRequestId:null,refundedCents:0}}));
 await f.service.matchRental({ticketId:'QA',rentalId:'failed',scope:'qr'},auth);
 await f.service.matchRental({ticketId:'QA',rentalId:'failed',action:'detach'},auth);
 assert.equal(f.ticket().linkedRental,null);
});

test('simultaneous attachments cannot silently replace each other',async()=>{
 const f=fixture();f.db.rows.set('rentals/one',rental(0));f.db.rows.set('rentals/two',rental(1));
 const results=await Promise.allSettled(['one','two'].map(rentalId=>f.service.matchRental({ticketId:'QA',rentalId,scope:'qr'},auth)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.match(results.find(r=>r.status==='rejected').reason.message,/Detach the current/);
 assert.equal(f.ticket().linkedRental.documentId,results.find(r=>r.status==='fulfilled').value.rental.id);
});

test('reference cards auto-attach only the unique matching rental and never fall back to station history',async()=>{
 const f=fixture({stationId:'CA8007',chargerId:'000123',customerReference:'R0000123'});
 f.db.rows.set('rentals/exact',rental(0,{customerReference:'R0000123',sn:'OTHER-CHARGER'}));
 f.db.rows.set('rentals/latest',rental(20,{customerReference:'R0000456'}));
 const page=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions'},auth);
 assert.deepEqual(page.rentals.map(r=>r.id),['exact']);assert.equal(page.referenceLocked,true);assert.equal(page.nextCursor,null);
 assert.equal(page.linkedRentalId,'exact');assert.equal(f.ticket().linkedRental.documentId,'exact');
 await assert.rejects(f.service.matchRental({ticketId:'QA',rentalId:'latest',scope:'qr'},auth),/case reference/);
 const alternate=await f.service.searchRentals({ticketId:'QA',searchMode:'station_id',stationId:'CA8007'},auth);
 assert.deepEqual(alternate.rentals.map(r=>r.id),['exact']);
 await f.service.matchRental({ticketId:'QA',rentalId:'exact',action:'detach'},auth);
 const detached=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions'},auth);
 assert.equal(detached.linkedRentalId,null);assert.deepEqual(detached.rentals.map(r=>r.id),['exact']);
 await f.service.matchRental({ticketId:'QA',rentalId:'exact',scope:'qr'},auth);
 assert.equal(f.ticket().linkedRental.documentId,'exact');
});

test('missing, ambiguous, wrong-country and wrong-client references never select a different rental',async()=>{
 for(const variant of ['missing','ambiguous','country','client']){
  const f=fixture({stationId:'CA8007',chargerId:'000123',customerReference:'R0000123',clientId:'CLIENT A'});
  f.db.rows.set('rentals/latest',rental(20,{customerReference:'R0000456'}));
  if(variant!=='missing')f.db.rows.set('rentals/exact',rental(0,{customerReference:'R0000123',...(variant==='country'?{rentalStationid:'US8001'}:{}),...(variant==='client'?{clientId:'CLIENT B'}:{})}));
  if(variant==='ambiguous')f.db.rows.set('rentals/duplicate',rental(1,{customerReference:'R0000123'}));
  const page=await f.service.searchRentals({ticketId:'QA',action:'chat_transactions'},auth);
  assert.equal(page.referenceLocked,true);assert.deepEqual(page.rentals,[]);assert.ok(!f.ticket().linkedRental);
 }
});

test('reference background matcher and subsequent customer messages honor explicit detachment',async()=>{
 const db=new ChatFakeDb(),context={brand:'chargerent',stationId:'CA8007',chargerId:'000123',customerReference:'R0000123',language:'en',supportNumber:'+13655443855'};
 const helpLinks=createSupportHelpLinks({signingKey:'fixture-key-that-is-over-thirty-two-bytes'});
 const supportToken=new URLSearchParams(new URL(helpLinks.link(context)).hash.slice(1)).get('support');
 const chat=createSupportChatService({db,admin:fakeAdmin,helpLinks});
 db.rows.set('rentals/exact',rental(0,{customerReference:'R0000123'}));
 const token='e'.repeat(64),sent=await chat.receive(token,{customerName:'Alex Rivera',context,supportToken,body:'QA',clientMessageId:'message-reference-001'},'fixture');
 const current=db.rows.get('supportTickets/'+sent.ticketId);assert.equal(current.linkedRental.documentId,'exact');
 current.linkedRental=null;current.rentalMatchDetached=true;
 assert.equal(await matchWaitingReferenceCases({db,admin:fakeAdmin,rental:rental(0,{customerReference:'R0000123'})}),0);
 current.lastInboundAtIso='2020-01-01T00:00:00Z';
 await chat.receive(token,{customerName:'Alex Rivera',context,supportToken,body:'Another QA message',clientMessageId:'message-reference-002'},'fixture');
 assert.equal(db.rows.get('supportTickets/'+sent.ticketId).linkedRental,null);
});
