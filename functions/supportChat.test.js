/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createSupportChatService, sessionTicketId, chatContext} = require("./supportChat");
const {ChatFakeDb, fakeAdmin} = require("./testsupport/chatFakeDb");
const {createSupportMobileService} = require("./supportMobile");
const {createSupportTelephonyService} = require("./supportTelephony");

const token = "a".repeat(64), otherToken = "b".repeat(64);
const context = {brand: "chargerent", entryPoint: "charger_qr", stationId: "CA8007", chargerId: "000123", language: "fr", supportNumber: "+13655443855"};
const input = (id = "message-0000000001", body = "I need help returning my charger") => ({body, customerName: "Alex Rivera", clientMessageId: id, context});
function fixture() {
  const db = new ChatFakeDb(), notifications = [];
  let now = Date.parse("2026-12-05T23:00:00Z");
  const service = createSupportChatService({db, admin: fakeAdmin, clock: () => new Date(now),
    notify: async (value) => notifications.push(value)});
  return {db, notifications, service, advance: () => { now += 2000; }};
}

test("opening an empty chat does not create a case; first message creates one with QR context", async () => {
  const f = fixture();
  assert.equal((await f.service.thread(token)).ticket, null);
  assert.equal(f.db.rows.size, 0);
  const sent = await f.service.receive(token, input(), "test-network");
  const ticket = f.db.rows.get("supportTickets/" + sent.ticketId);
  assert.deepEqual(ticket.qrContext, context);
  assert.match(ticket.displayTicketNumber, /^CS-[A-Z0-9]{10}$/);
  assert.equal(ticket.supportLine, context.supportNumber);
  assert.equal(ticket.linkedRental, null);
  assert.equal(ticket.needsCaseMatch, true);
  assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].destination, "messages");
  const history = await f.service.thread(token);
  assert.equal(history.messages.length, 1);
  assert.equal(history.messages[0].body, input().body);
  assert.equal((await f.service.thread(otherToken)).messages.length, 0);
  assert.equal(history.ticket.customer, undefined);
});

test("network retries are idempotent and cases reopen on a new message", async () => {
  const f = fixture();
  const first = await f.service.receive(token, input(), "test-network");
  const retry = await f.service.receive(token, input(), "test-network");
  assert.equal(retry.duplicate, true); assert.equal(f.notifications.length, 1);
  const ref = f.db.collection("supportTickets").doc(first.ticketId);
  await ref.set({status: "resolved"}, {merge: true}); f.advance();
  await f.service.receive(token, input("message-0000000002", "I have another question"), "test-network");
  assert.equal((await ref.get()).data().status, "in_progress");
  assert.equal((await f.service.thread(token)).messages.length, 2);
});

test("session ownership, line consistency, expiry and validation fail closed", async () => {
  const f = fixture();
  assert.throws(() => sessionTicketId("guess"), /session/);
  assert.throws(() => chatContext({...context, supportNumber: "+19005550123"}), /Invalid/);
  await assert.rejects(f.service.receive(token, {...input(), body: "x".repeat(4001)}, "ip"), /4,000/);
  const sent = await f.service.receive(token, input(), "ip"); f.advance();
  await assert.rejects(f.service.receive(token, {...input("message-0000000002"), context: {...context, supportNumber: "+19179939355"}}, "ip"), /mismatch/);
  const ref = f.db.collection("supportTickets").doc(sent.ticketId);
  await ref.set({chatSessionExpiresAtIso: "2020-01-01T00:00:00Z"}, {merge: true});
  await assert.rejects(f.service.thread(token), (error) => error.status === 410);
});

test("staff chat replies stay in chat, enforce scope and never expose internal case data", async () => {
  const f = fixture(); const sent = await f.service.receive(token, input(), "ip");
  const reply = {ticketId: sent.ticketId, body: "I can help you", clientMessageId: "reply-00000000001"};
  await assert.rejects(f.service.reply(reply, {uid: "staff"}, ["+19179939355"]), (error) => error.status === 403);
  await f.service.reply(reply, {uid: "staff"}, [context.supportNumber]);
  await f.service.reply(reply, {uid: "staff"}, [context.supportNumber]);
  f.db.rows.set("supportTickets/" + sent.ticketId + "/messages/internal-note", {channel: "manual", direction: "internal", body: "Private note", createdAtIso: "2026-12-05T23:00:01Z"});
  const thread = await f.service.thread(token);
  assert.equal(thread.messages.length, 2);
  assert.ok(thread.messages.some((m) => m.direction === "outbound" && m.body === reply.body));
  assert.ok(thread.messages.every((m) => m.sentBy === undefined));
  assert.equal(f.notifications.length, 1);
});

test("chat appears in the app inbox and case list without a customer phone number", async () => {
  const f = fixture(); const sent = await f.service.receive(token, input(), "ip");
  const telephonyService = createSupportTelephonyService({db: f.db, admin: fakeAdmin});
  const mobile = createSupportMobileService({db: f.db, admin: fakeAdmin, ticketService: {}, telephonyService});
  const conversations = await mobile.listTextConversations(10, [context.supportNumber]);
  assert.equal(conversations.length, 1); assert.equal(conversations[0].channel, "chat");
  assert.equal((await mobile.listTextConversations(10, ["+19179939355"])).length, 0);
  const thread = await mobile.listTextMessages({ticketId: sent.ticketId}, [context.supportNumber]);
  assert.equal(thread.messages.length, 1); assert.deepEqual(thread.conversation.qrContext, context);
  const cases = await telephonyService.listActiveCases(10, [context.supportNumber]);
  assert.equal(cases[0].id, sent.ticketId); assert.deepEqual(cases[0].qrContext, context);
});

test("live listeners deliver customer replies and isolate staff line notifications", async () => {
  const f = fixture(); const sent = await f.service.receive(token, input(), "ip");
  const customer = [], allowed = [], excluded = [];
  const stopCustomer = await f.service.watchCustomer(token, (value) => customer.push(value), assert.fail);
  const stopAllowed = f.service.watchInbox([context.supportNumber], (value) => allowed.push(value), assert.fail);
  const stopExcluded = f.service.watchInbox(["+19179939355"], (value) => excluded.push(value), assert.fail);
  await new Promise(setImmediate); const before = excluded.length;
  f.advance();
  await f.service.reply({ticketId: sent.ticketId, body: "Live reply", clientMessageId: "reply-00000000002"}, {uid: "staff"}, [context.supportNumber]);
  await new Promise(setImmediate);
  assert.ok(customer.at(-1).messages.some((m) => m.body === "Live reply"));
  assert.ok(allowed.length >= 2); assert.equal(excluded.length, before);
  stopCustomer(); stopAllowed(); stopExcluded(); assert.equal(f.db.watchers.size, 0);
});

test("rapid message attempts are limited without creating another message", async () => {
  const f = fixture(); await f.service.receive(token, input(), "ip");
  await assert.rejects(f.service.receive(token, input("message-0000000002"), "ip"), (error) => error.status === 429);
  assert.equal((await f.service.thread(token)).messages.length, 1);
});

test('every QR brand remains attached to its case and to customer and support chat messages',async()=>{
 for(const brand of ['chargerent','chargedrops','eventcharging']){
  const f=fixture(),qr={...context,brand};
  const sent=await f.service.receive(token,{...input(),context:qr},'brand-test');
  await f.service.reply({ticketId:sent.ticketId,body:'Support reply',clientMessageId:'reply-brand-0000001'},{uid:'staff'},[qr.supportNumber]);
  const ticket=f.db.rows.get('supportTickets/'+sent.ticketId);assert.equal(ticket.originBrand,brand);
  const messages=await f.service.thread(token);assert.equal(messages.messages.length,2);assert.ok(messages.messages.every(m=>m.originBrand===brand));
  const mobile=createSupportMobileService({db:f.db,admin:fakeAdmin,ticketService:{},telephonyService:{assertCaseAccess:async()=>{}}});
  const inbox=await mobile.listTextConversations(10, [qr.supportNumber]);
  assert.equal(inbox[0].originBrand,brand);
 }
});

test('QR card last four survives into the case and app inbox without accepting a full card number',async()=>{
 const f=fixture(),qr={...context,chargerId:'',cardLastFour:'0042'};
 const sent=await f.service.receive(token,{...input(),context:qr},'card-title-test');
 assert.equal((await f.service.thread(token)).ticket.qrContext.cardLastFour,'0042');
 const mobile=createSupportMobileService({db:f.db,admin:fakeAdmin,ticketService:{},telephonyService:{assertCaseAccess:async()=>{}}});
 assert.equal((await mobile.listTextConversations(10,[qr.supportNumber]))[0].qrContext.cardLastFour,'0042');
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).qrContext.cardLastFour,'0042');
 await assert.rejects(f.service.receive(token,{...input('message-card-swapped'),context:{...qr,cardLastFour:'0043'}},'card-title-test'),/context mismatch/);
 assert.throws(()=>chatContext({...qr,cardLastFour:'4242424242424242'}),/Invalid/);
});

test('contact origin stays attached to the case, customer thread, staff inbox and replies',async()=>{
 for(const entryPoint of ['website','charger_qr','station_qr','qr_landing_page']){
  const f=fixture(), originContext={...context,entryPoint};
  const sent=await f.service.receive(token,{...input(),context:originContext},'origin-test');
  const telephonyService=createSupportTelephonyService({db:f.db,admin:fakeAdmin});
  const mobile=createSupportMobileService({db:f.db,admin:fakeAdmin,ticketService:{},telephonyService});
  assert.equal((await mobile.listTextConversations(10))[0].qrContext.entryPoint,entryPoint);
  assert.equal((await f.service.thread(token)).ticket.qrContext.entryPoint,entryPoint);
  await f.service.reply({ticketId:sent.ticketId,body:'QA reply',clientMessageId:'origin-reply-00001'},{uid:'staff'});
  assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId+'/messages/staff-origin-reply-00001').qrContext.entryPoint,entryPoint);
  f.advance();
  await assert.rejects(f.service.receive(token,{...input('origin-message-00002'),context:{...originContext,entryPoint:entryPoint==='website'?'station_qr':'website'}},'origin-test'),/origin mismatch/);
  const legacyContext={...originContext};delete legacyContext.entryPoint;
  await f.service.receive(token,{...input('origin-message-00003'),context:legacyContext},'origin-test');
  assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).qrContext.entryPoint,entryPoint);
 }
});

test('legacy support links receive an inferred origin without requiring a new browser session',async()=>{
 const f=fixture(),legacyContext={...context};delete legacyContext.entryPoint;
 const sent=await f.service.receive(token,{...input(),context:legacyContext},'legacy-origin');
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).qrContext.entryPoint,'charger_qr');
 assert.throws(()=>chatContext({...context,entryPoint:'unrecognized'}),/Invalid support link/);
});


test('name is required for a new chat, becomes the shared case title, and is immutable on later messages',async()=>{
 const f=fixture();
 for(const customerName of [undefined,'   ','<script>','x'.repeat(81),'A\u200bB']) {
  await assert.rejects(f.service.receive(token,{...input(),customerName},'name-test'),/name/i);
 }
 assert.equal(f.db.rows.size,0);
 const sent=await f.service.receive(token,{...input(),customerName:'  Zoë   李  '},'name-test');
 let record=f.db.rows.get('supportTickets/'+sent.ticketId);
 assert.equal(record.subject,'Zoë 李');assert.equal(record.customer.name,'Zoë 李');
 assert.equal((await f.service.thread(token)).ticket.customerName,'Zoë 李');
 f.advance();await f.service.receive(token,{...input('message-name-000002'),customerName:'Someone else'},'name-test');
 record=f.db.rows.get('supportTickets/'+sent.ticketId);assert.equal(record.customer.name,'Zoë 李');assert.equal(record.subject,'Zoë 李');
 f.advance();await f.service.receive(token,{...input('message-name-000003'),customerName:undefined},'name-test');
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).customer.name,'Zoë 李');
});

test('legacy unnamed chats can capture a name without losing their rental or history',async()=>{
 const f=fixture();const sent=await f.service.receive(token,input(),'legacy-name');
 const record=f.db.rows.get('supportTickets/'+sent.ticketId);record.customer.name='Website visitor';record.subject='Web chat';record.linkedRental={documentId:'keep-rental'};
 f.advance();await f.service.receive(token,{...input('legacy-name-message-002'),customerName:'Sam'},'legacy-name');
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).subject,'Sam');
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).linkedRental.documentId,'keep-rental');
 assert.equal((await f.service.thread(token)).messages.length,2);
});

test('visitor country survives shared cases, app summaries and replies, independently of the chosen support line', async () => {
 const f=fixture(),qr={...context,visitorCountry:'FR'};
 const sent=await f.service.receive(token,{...input(),context:qr},'country-test');
 const telephonyService=createSupportTelephonyService({db:f.db,admin:fakeAdmin});
 const mobile=createSupportMobileService({db:f.db,admin:fakeAdmin,ticketService:{},telephonyService});
 assert.equal((await mobile.listTextConversations(10))[0].qrContext.visitorCountry,'FR');
 assert.equal((await mobile.listTextMessages({ticketId:sent.ticketId})).conversation.qrContext.visitorCountry,'FR');
 assert.equal((await telephonyService.listActiveCases(10))[0].qrContext.visitorCountry,'FR');
 await f.service.reply({ticketId:sent.ticketId,body:'Hello',clientMessageId:'country-reply-00001'},{uid:'staff'});
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId+'/messages/staff-country-reply-00001').qrContext.visitorCountry,'FR');
 f.advance();
 await f.service.receive(token,{...input('country-message-00002'),context:{...qr,visitorCountry:'US'}},'country-test');
 assert.equal((await f.service.thread(token)).ticket.qrContext.visitorCountry,'FR');
 assert.equal(f.db.rows.get('supportTickets/'+sent.ticketId).supportLine,context.supportNumber);
});

test('existing chats without a country capture it on their next message', async () => {
 const f=fixture();await f.service.receive(token,input(),'country-legacy');f.advance();
 await f.service.receive(token,{...input('country-legacy-00002'),context:{...context,visitorCountry:'CA'}},'country-legacy');
 assert.equal((await f.service.thread(token)).ticket.qrContext.visitorCountry,'CA');
});
