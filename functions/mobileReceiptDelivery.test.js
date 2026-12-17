'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {FakeDb}=require('./testsupport/ctf7FakeDb');
const {createReceiptDelivery,receiptEmail}=require('./mobileReceiptDelivery');
function fixture(){const db=new FakeDb(),sent=[];let fail=false,clock=Date.parse('2026-11-23T13:00:00Z');
 const receipt={transactionId:'pi_test',customerReference:'R1234567',status:'returned',currency:'usd',rentedAt:'2026-11-23T12:00:00Z',returnedAt:'2026-11-23T12:30:00Z',station:{id:'CD0001',name:'Hudson'},charger:{id:'123'},card:{brand:'visa',last4:'4242'},payment:{state:'settled',finalChargeCents:300}};
 const service=createReceiptDelivery({db,now:()=>clock,receiptService:{read:async(id,key)=>{if(key!=='valid')throw Error('invalid receipt');return receipt;}},sendMail:async m=>{sent.push(m);if(fail)throw Error('network after send');return {messageId:'message-1',accepted:[m.to]};}});
 return {db,sent,receipt,service,input:{id:'pi_test',key:'valid',email:'renter@example.com',requestId:crypto.randomUUID(),ip:'1'},setFail:()=>{fail=true;},advance:()=>{clock+=61000;}};}
test('invalid capabilities and unsettled payments cannot send email',async()=>{const f=fixture();await assert.rejects(f.service({...f.input,key:'bad'}));f.receipt.payment.state='pending';await assert.rejects(f.service(f.input),/final payment/);assert.equal(f.sent.length,0);});
test('settled receipt email is private, fixed content, idempotent and has SMS-only support',async()=>{const f=fixture();assert.deepEqual(await f.service(f.input),{sent:true});await f.service(f.input);assert.equal(f.sent.length,1);assert.match(f.sent[0].text,/Total charged: \$3.00/);assert.match(f.sent[0].text,/SMS support only/);assert.match(f.sent[0].text,/#valid/);assert.equal([...f.db.rows.values()].some(d=>JSON.stringify(d).includes('renter@example.com')),false);});
test('changing an idempotent request or repeated requests cannot spam receipt email',async()=>{const f=fixture();await f.service(f.input);await assert.rejects(f.service({...f.input,email:'other@example.com'}),/already been used/);await assert.rejects(f.service({...f.input,requestId:crypto.randomUUID()}),/wait/);f.advance();await f.service({...f.input,requestId:crypto.randomUUID()});assert.equal(f.sent.length,2);});
test('ambiguous provider acceptance is not automatically resent',async()=>{const f=fixture();f.setFail();await assert.rejects(f.service(f.input),/could not be confirmed/);await assert.rejects(f.service(f.input),/being verified/);assert.equal(f.sent.length,1);});
test('Spanish receipt email retains real amounts and translated support wording',async()=>{const f=fixture();await f.service({...f.input,language:'es'});assert.match(f.sent[0].text,/Total cobrado: \$3.00/);assert.match(f.sent[0].text,/Ayuda solo por SMS/);});
test('receipt destination cannot contain trailing newlines or header syntax',async()=>{const f=fixture();for(const email of ['renter@example.com\n','renter@example.com\r\n','renter@example.com,other@example.com'])await assert.rejects(f.service({...f.input,email}),/valid email/);assert.equal(f.sent.length,0);});

test('all receipt email subjects are fixed and short references replace processor IDs in visible content',()=>{
 const f=fixture();for(const language of ['en','es'])for(const returnConfirmation of [true,false]){
  const m=receiptEmail({receipt:f.receipt,url:'https://chargedrops.com/receipt/private#key',language,returnConfirmation});
  assert.equal(m.subject,'chargedrops receipt');assert.match(m.text,/R1234567/);assert.match(m.html,/R1234567/);assert.doesNotMatch(m.text,/pi_test/);assert.doesNotMatch(m.html,/pi_test/);
 }
});
test('receipt HTML escapes venue and reference content and preserves its signed private link',()=>{
 const f=fixture();f.receipt.station.name='<img src=x onerror=alert(1)>';
 const m=receiptEmail({receipt:f.receipt,url:'https://chargedrops.com/receipt/private?lang=en&x=1#key'});
 assert.match(m.html,/&lt;img/);assert.doesNotMatch(m.html,/<img src=x/);assert.match(m.html,/lang=en&amp;x=1#key/);
});

test('receipt MIME embeds the ChargeDrops logo for automatic receipts and requested copies in both languages',async()=>{
 const transport=require('nodemailer').createTransport({streamTransport:true,buffer:true,newline:'windows'});
 for(const language of ['en','es'])for(const returnConfirmation of [true,false]){
  const m=receiptEmail({receipt:fixture().receipt,url:'https://chargedrops.com/receipt/private#key',language,returnConfirmation});
  assert.match(m.html,/<img src="cid:chargedrops-receipt-logo@chargedrops.com" alt="ChargeDrops"/);
  assert.equal(m.attachments.length,1);
  assert.equal(m.attachments[0].content.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const sent=await transport.sendMail({from:'ChargeDrops Receipts <receipts@chargedrops.com>',to:'renter@example.com',...m});
  const raw=sent.message.toString();
  assert.match(raw,/Content-Type: multipart\/related/);
  assert.match(raw,/Content-Type: image\/png/);
  assert.match(raw,/Content-ID: <chargedrops-receipt-logo@chargedrops.com>/);
  assert.match(raw,/Content-Disposition: inline; filename=chargedrops-logo.png/);
 }
});
