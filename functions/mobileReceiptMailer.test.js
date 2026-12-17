'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReceiptMailer,CHARGEDROPS_SENDER}=require('./mobileReceiptMailer');

test('verified ChargeDrops sender uses existing SMTP credentials and cannot be overridden by message headers',async()=>{
 const sent=[],transports=[],secrets=[];
 const send=createReceiptMailer({fromEmail:CHARGEDROPS_SENDER,secret:async name=>{secrets.push(name);return 'fixture-password';},
  createTransport:options=>{transports.push(options);return {sendMail:async m=>{sent.push(m);return {messageId:'accepted',accepted:[m.to]};}};}});
 const attachments=[{cid:'logo',content:Buffer.from('fixture')}];
 await send({to:'renter@example.com',subject:'chargedrops receipt',text:'receipt',html:'receipt',attachments,from:'untrusted@example.com',envelope:{from:'untrusted@example.com'}});
 await send({to:'other@example.com',subject:'chargedrops receipt',text:'receipt',html:'receipt',attachments});
 assert.equal(transports.length,1);assert.deepEqual(secrets,['GMAIL_APP_PASSWORD']);
 assert.equal(transports[0].auth.user,'solutions@charge.rent');
 assert.equal(sent[0].from,'ChargeDrops Receipts <receipts@chargedrops.com>');
 assert.equal(sent[0].envelope,undefined);assert.equal(sent[0].attachments,attachments);
});

test('unconfigured sender preserves delivery and arbitrary sender configuration is rejected',async()=>{
 let sent;
 const send=createReceiptMailer({secret:async()=> 'fixture',createTransport:()=>({sendMail:async m=>{sent=m;}})});
 await send({to:'renter@example.com'});assert.equal(sent.from,'ChargeDrops Receipts <solutions@charge.rent>');
 assert.throws(()=>createReceiptMailer({fromEmail:'unverified@example.com'}),/unapproved-receipt-sender/);
});
