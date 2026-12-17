/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {createSupportHelpLinks} = require('./supportHelpLinks');
const {createSupportChatService} = require('./supportChat');
const {matchWaitingReferenceCases, rentalFromVerifiedHelp} = require('./supportReferenceCases');
const {ChatFakeDb, fakeAdmin} = require('./testsupport/chatFakeDb');
const context = {brand:'chargedrops',stationId:'CD0001',chargerId:'000123',customerReference:'R0000123',language:'en',supportNumber:'+19179939355'};
const rental = {customerReference:'R0000123',rentalStationid:'CD0001',stripeAccountCountry:'US',sn:'000456',status:'rented',rentalTime:'2026-12-05T10:00:00Z'};
function fixture(){const db=new ChatFakeDb(),helpLinks=createSupportHelpLinks({signingKey:'test-only-key'.repeat(4)});
 const supportToken=new URLSearchParams(new URL(helpLinks.link({...context,country:'US'})).hash.slice(1)).get('support');
 const service=createSupportChatService({db,admin:fakeAdmin,helpLinks});
 const send=(token='a',proof=supportToken,qr=context)=>service.receive(token.repeat(64),{customerName:'Alex Rivera',context:qr,supportToken:proof,body:'Help with my rental',clientMessageId:'message-0000000001'},'test');
 return {db,send,service};}
test('a signed checkout reference binds the exact rental and does not expose its private data',async()=>{const f=fixture();f.db.rows.set('rentals/rental-one',rental);const sent=await f.send();
 const ticket=f.db.rows.get('supportTickets/'+sent.ticketId);assert.equal(ticket.linkedRental.documentId,'rental-one');assert.equal(ticket.needsCaseMatch,false);assert.equal(ticket.qrContext.chargerId,'000456');
 const thread=await f.service.thread('a'.repeat(64));assert.equal(thread.ticket.linkedRental,undefined);assert.equal(thread.ticket.verifiedSupportContext,undefined);assert.equal(thread.messages.length,1);
});
test('raw references, edited context and ambiguous rental mappings never auto-link',async()=>{const f=fixture();f.db.rows.set('rentals/rental-one',rental);
 for(const [id,proof,qr] of [['a','',context],['b',undefined,{...context,stationId:'CD0002'}]]){const sent=await f.send(id,proof,qr);assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).linkedRental,null);}
 f.db.rows.set('rentals/rental-two',rental);const sent=await f.send('c');assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).linkedRental,null);
});
test('a checkout chat started before rental creation matches later and preserves a manual selection',async()=>{const f=fixture();const sent=await f.send();assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).needsCaseMatch,true);
 f.db.rows.set('rentals/rental-one',rental);assert.equal(await matchWaitingReferenceCases({db:f.db,admin:fakeAdmin,rentalId:'rental-one',rental}),1);
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).linkedRental.documentId,'rental-one');
 f.db.rows.get('supportTickets/'+sent.ticketId).linkedRental={documentId:'manual-rental'};
 assert.equal(await matchWaitingReferenceCases({db:f.db,admin:fakeAdmin,rentalId:'rental-one',rental}),0);
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).linkedRental.documentId,'manual-rental');
});
test('verified legacy rentals can match without a saved client, while a conflicting saved client is rejected',async()=>{
 const f=fixture();f.db.rows.set('rentals/rental-one',rental);
 const proof={...context,clientId:'CLIENT A',country:'US'};
 assert.equal((await rentalFromVerifiedHelp(f.db,proof)).id,'rental-one');
 f.db.rows.get('rentals/rental-one').clientId='CLIENT B';
 assert.equal(await rentalFromVerifiedHelp(f.db,proof),null);
});
