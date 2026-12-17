'use strict';const test=require('node:test'),assert=require('node:assert/strict');const{createReceiptMailer}=require('./usQrReceiptMailer');const{receiptEmail}=require('./usQrReceiptDelivery');
test('US receipts use Chargerent sender, logo, links and source without calling a real mail transport',async()=>{
 const sent=[];const mailer=createReceiptMailer({secret:async name=>{assert.equal(name,'GMAIL_APP_PASSWORD');return 'fixture';},createTransport:()=>({sendMail:async message=>{sent.push(message);return {messageId:'fixture'};}})});
 const receipt={transactionId:'pi_fixture',customerReference:'R0012345',currency:'usd',payment:{finalChargeCents:0},station:{id:'US8015'},returnStation:{id:'US8015'},rentedAt:'2026-12-08T12:00:00Z',returnedAt:'2026-12-08T12:02:00Z'};
 await mailer({to:'sample@example.com',...receiptEmail({receipt,url:'https://charge.rent/r/receipt/pi_fixture#private',returnConfirmation:true})});
 assert.equal(sent[0].from,'Chargerent Receipts <solutions@charge.rent>');assert.equal(sent[0].subject,'Chargerent receipt');assert.match(sent[0].html,/Terms &amp; Help|Terms & Help/);assert.match(sent[0].html,/source=qr_landing_page/);assert.match(sent[0].html,/chargerent-logo|chargerent-receipt-logo/);assert.doesNotMatch(JSON.stringify(sent[0]),/chargedrops/i);
 assert.throws(()=>createReceiptMailer({fromEmail:'receipts@chargedrops.com'}),/unapproved/);
});

test('French receipt copies keep the signed link and financial amounts while translating the receipt',()=>{
 const receipt={transactionId:'pi_french',customerReference:'R0012345',currency:'usd',payment:{finalChargeCents:3500},station:{id:'US8015'},rentedAt:'2026-12-17T12:00:00Z',returnedAt:'2026-12-17T12:02:00Z'};
 const url='https://charge.rent/r/receipt/pi_french?lang=fr#private-capability';
 const email=receiptEmail({receipt,url,language:'fr',returnConfirmation:true});
 assert.equal(email.subject,'Reçu Chargerent');assert.match(email.html,/<html lang="fr">/);assert.match(email.html,/Votre reçu/);assert.match(email.html,/lang=fr/);assert.match(email.text,/Votre chargeur a été retourné/);assert.ok(email.html.includes(url));assert.match(email.text,/35/);
});
