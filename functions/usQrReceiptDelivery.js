'use strict';
const crypto=require('node:crypto');
const {transactionReference}=require('./transactionReference');
const receiptLogo=require('node:fs').readFileSync(require('node:path').join(__dirname,'assets/chargerent-receipt-logo.png'));
const receiptLogoCid='chargerent-receipt-logo@charge.rent';
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const error=(status,message)=>{throw Object.assign(new Error(message),{status,code:'receipt-delivery'});};
function receiptEmail({receipt,url,language='en',returnConfirmation=false}) {
  const fr=language==='fr',es=language==='es',money=n=>new Intl.NumberFormat(fr?"fr-CA":es?'es-US':'en-US',{style:'currency',currency:receipt.currency}).format(n/100);
  const reference=transactionReference(receipt.transactionId,receipt.customerReference);
  const date=s=>s?new Date(s).toLocaleString(fr?"fr-CA":es?'es-US':'en-US',{timeZone:'UTC'}):'—';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const row=(label,value)=>`<tr><td style="padding:10px 0;color:#68717d;font-size:13px;vertical-align:top">${escape(label)}</td><td style="padding:10px 0;text-align:right;color:#424242;font-size:13px;vertical-align:top">${escape(value)}</td></tr>`;
  const help=new URL(receipt.supportUrl||'https://chargerentstations.com/help/chargerent');help.searchParams.set('source','qr_landing_page');help.searchParams.set('brand','chargerent');help.searchParams.set('phone','US');help.searchParams.set('stationid',receipt.station.id);help.searchParams.set('lang',fr?"fr":es?'es':'en');
  const heading=receipt.returnedAt?(fr?"Chargeur retourné":es?'Cargador devuelto':'Charger returned'):(fr?"Location clôturée":es?'Alquiler cerrado':'Rental closed');
  const html=`<!doctype html><html lang="${fr?"fr":es?'es':'en'}"><body style="margin:0;background:#f5f7fc;font-family:Arial,sans-serif;color:#424242"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="padding:32px 16px"><table role="presentation" align="center" width="100%" style="max-width:440px;background:#fff;border:1px solid #e1e6ef;border-radius:20px" cellspacing="0" cellpadding="0"><tr><td style="padding:32px 28px"><img src="cid:${receiptLogoCid}" alt="Chargerent" width="230" height="26" style="display:block;width:230px;max-width:100%;height:auto;border:0"/><p style="margin:26px 0 10px;color:#3e5bcf;font-size:13px">&#10003; ${heading}</p><h1 style="font-size:16px;font-weight:400;margin:0;color:#68717d">${fr?"Votre reçu":es?'Tu recibo':'Your receipt'}</h1><p style="font-size:52px;font-weight:700;letter-spacing:-2px;margin:8px 0">${escape(money(receipt.payment.finalChargeCents))}</p><p style="font-size:13px;color:#68717d;margin:0 0 24px">${fr?"Total prélevé":es?'Total cobrado':'Total charged'} · ${escape(receipt.currency.toUpperCase())}</p><div style="background:#eef2fc;border-radius:12px;padding:16px;text-align:center"><span style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#626c7f">${fr?"Référence":es?'Referencia':'Reference'}</span><div style="font-size:23px;font-weight:700;letter-spacing:2px;color:#3e5bcf;margin-top:6px">${escape(reference)}</div></div><table role="presentation" width="100%" style="margin:20px 0;border-collapse:collapse">${row(fr?"Borne":es?'Estación':'Station',receipt.station.id)}${receipt.card?.last4?row(fr?"Carte":es?'Tarjeta':'Card',`${receipt.card.brand||''} •••• ${receipt.card.last4}`):''}${receipt.rentedAt?row(fr?"Loué le":es?'Alquilado':'Rented',`${date(receipt.rentedAt)} UTC`):''}${receipt.returnedAt?row(fr?"Retourné le":es?'Devuelto':'Returned',`${date(receipt.returnedAt)} UTC`):''}${receipt.returnStation?row(fr?"Retourné à":es?'Devuelto en':'Returned to',receipt.returnStation.id):''}</table><a href="${escape(url)}" style="display:block;background:#3e5bcf;color:#fff;text-decoration:none;text-align:center;padding:16px;border-radius:28px;font-size:14px;font-weight:700">${fr?"Voir le reçu":es?'Ver recibo':'View receipt'}</a><p style="text-align:center;font-size:12px;line-height:1.7;color:#68717d;margin:26px 0 0"><a href="${escape(help.href)}" style="color:#3e5bcf">${fr?"Conditions et aide":es?'Condiciones y ayuda':'Terms & Help'}</a></p></td></tr></table></td></tr></table></body></html>`;
  return {subject:fr?'Reçu Chargerent':'Chargerent receipt',html,
    attachments:[{filename:'chargerent-logo.png',content:receiptLogo,contentType:'image/png',contentDisposition:'inline',cid:receiptLogoCid}],
    text:[returnConfirmation?(fr?"Votre chargeur a été retourné. Voici votre reçu Chargerent.":es?'Tu cargador fue devuelto. Aquí tienes tu recibo de Chargerent.':'Your charger was returned. Here is your Chargerent receipt.'):fr?"Votre reçu Chargerent":es?'Tu recibo de Chargerent':'Your Chargerent receipt',`${fr?"Total prélevé":es?'Total cobrado':'Total charged'}: ${money(receipt.payment.finalChargeCents)}`,
      `${fr?"Borne":es?'Estación':'Station'}: ${receipt.station.id}`,
      `${fr?"Loué le":es?'Alquilado':'Rented'}: ${date(receipt.rentedAt)} (UTC)`,
      receipt.returnedAt?`${fr?"Retourné le":es?'Devuelto':'Returned'}: ${date(receipt.returnedAt)} (UTC)`:'',
      receipt.returnStation?`${fr?"Borne de retour":es?'Estación de devolución':'Return station'}: ${receipt.returnStation.id}`:'',
      receipt.charger?.id?`${fr?"Chargeur":es?'Cargador':'Charger'}: ${receipt.charger.id}`:'',
      receipt.card?.last4?`${fr?"Carte":es?'Tarjeta':'Card'}: ${receipt.card.brand||''} •••• ${receipt.card.last4}`:'',
      `${fr?"Référence":es?'Referencia':'Reference'}: ${reference}`,url,
      fr?`Conditions et aide : ${help.href}. Ce courriel est un reçu automatique.`:es?`Condiciones y ayuda: ${help.href}. Este correo es un recibo automático.`:`Terms & Help: ${help.href}. This email is an automated receipt.`].filter(Boolean).join('\n\n')};
}
function createReceiptDelivery({db,receiptService,sendMail,now=Date.now}) {
  return async function deliver({id,key,email,requestId,language,ip='unknown'}) {
    if(typeof email!=='string'||email!==email.trim()||/[\r\n]/.test(email)||email.length>254||!/^[-A-Za-z0-9.!#$%&'*+/=?^_`{|}~]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(email))error(400,'Enter a valid email address.');
    if(!/^[a-f0-9-]{36}$/.test(requestId||''))error(400,'Please try sending the receipt again.');
    const receipt=await receiptService.read(id,key);
    if(receipt.payment?.state!=='settled'||receipt.payment.finalChargeCents==null||!['returned','purchased'].includes(receipt.status))error(409,'Your receipt can be emailed once the final payment is confirmed.');
    const target=email.toLowerCase(),identity=hash(`${id}:${key}`),fingerprint=hash(`${identity}:${target}:${['fr','es'].includes(language)?language:'en'}`);
    const attempt=db.collection('usQrReceiptEmailAttempts').doc(hash(`${identity}:${requestId}`));
    const day=db.collection('usQrReceiptEmailLimits').doc(hash(`${identity}:${Math.floor(now()/86400000)}`));
    const address=db.collection('usQrReceiptEmailLimits').doc(hash(`${ip}:${Math.floor(now()/3600000)}`));
    const admitted=await db.runTransaction(async tx=>{
      const [prior,daily,hourly]=await Promise.all([tx.get(attempt),tx.get(day),tx.get(address)]);
      if(prior.exists){if(prior.data().fingerprint!==fingerprint)error(409,'This receipt request has already been used.');
        if(prior.data().state==='accepted')return false;error(409,'Delivery is being verified. Check your inbox before requesting another copy.');}
      if((daily.data()?.count||0)>=3||(hourly.data()?.count||0)>=10||now()-Number(daily.data()?.lastAt||0)<60000)error(429,'Please wait before requesting another receipt copy.');
      tx.create(attempt,{fingerprint,state:'sending',createdAt:new Date(now()).toISOString()});
      tx.set(day,{count:(daily.data()?.count||0)+1,lastAt:now(),expiresAt:new Date(now()+2*86400000)});
      tx.set(address,{count:(hourly.data()?.count||0)+1,lastAt:now(),expiresAt:new Date(now()+2*86400000)});return true;
    });
    if(!admitted)return{sent:true};
    const url=`https://charge.rent/r/receipt/${encodeURIComponent(id)}?lang=${['fr','es'].includes(language)?language:'en'}#${key}`;
    try {
      const message=receiptEmail({receipt,url,language}),result=await sendMail({to:target,...message});
      if(!result?.messageId||!result.accepted?.some(a=>String(a).toLowerCase()===target))throw Error('email-acceptance-unknown');
      await db.runTransaction(async tx=>{const p=(await tx.get(attempt)).data();tx.set(attempt,{...p,state:'accepted',messageId:result.messageId,acceptedAt:new Date(now()).toISOString()});});
      return{sent:true};
    } catch {
      await db.runTransaction(async tx=>{const p=(await tx.get(attempt)).data();tx.set(attempt,{...p,state:'needs_review'});});
      error(503,'Email delivery could not be confirmed. Check your inbox; your receipt is also available on this page.');
    }
  };
}
module.exports={createReceiptDelivery,receiptEmail};
