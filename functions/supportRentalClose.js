/* eslint-env node */
const crypto = require('node:crypto');
const {returnCharge, millis} = require('./ctf7Rental');
const marker = rental => Boolean(rental?.supportClose?.requestId);
const isManuallyClosedRental = rental => marker(rental) || rental?.forceClosed === true ||
  ['support-close','force-close','pending-return'].includes(String(rental?.returnType || '').toLowerCase()) ||
  String(rental?.status || '').toLowerCase() === 'closed';
const physicalReturnTime = rental => marker(rental) ? rental.physicalReturnTime || rental.physicalReturnedAt || '' : rental?.returnTime || '';
const fail = message => { throw Object.assign(new Error(message), {status:409}); };
const operationId = (rentalId, requestId) => crypto.createHash('sha256').update(rentalId+'\n'+requestId).digest('hex');
const terminal = state => ['completed','needs_review','failed'].includes(state);
function assertFinancialAccess(rental, auth) {
  if (!auth?.uid) fail('Sign in before closing a transaction.');
  if (auth.isAdmin === true) return;
  const client = String(auth.profile?.clientId || '').toUpperCase();
  if (!client || client !== String(rental.clientId || rental.clientid || '').toUpperCase() ||
      auth.profile?.features?.rentals !== true || auth.profile?.commands?.refund !== true)
    throw Object.assign(new Error('You do not have financial permission for this rental.'), {status:403});
}
function closeQuote(rental, rentalId, at) {
  if (String(rental.status).toLowerCase() !== 'rented' || rental.returnTime || marker(rental)) fail('This rental has already ended or is being closed.');
  if (rental.stripeRefund?.activeRequestId || ['pending','processing'].includes(String(rental.refundStatus).toLowerCase()) || rental.localSettlement?.state === 'processing' ||
      rental.paymentSettlement?.status === 'processing') fail('Payment is processing. Refresh the transaction before closing it.');
  const owner = rental.billingOwner;
  const cps = !['local_station_v1','mobile_checkout_v1'].includes(owner) && ['APOLLO','APO','PAYTER'].includes(String(rental.gateway).toUpperCase());
  if (!['local_station_v1','mobile_checkout_v1'].includes(owner) && !cps) fail('This rental uses a billing flow that requires manual review before it can be closed.');
  if (!cps && rental.vendState !== 'dispensed') fail('A confirmed rental is required before closing.');
  const originalPricing = rental.pricingSnapshot || rental.pricingAtStart || rental.pricing;
  if (!originalPricing) fail('The original pricing is unavailable. Review the transaction before closing it.');
  const pricing = cps ? {...originalPricing,taxrate:originalPricing.taxrate ?? originalPricing.taxpercent ?? 0} : originalPricing;
  const start = millis(rental.rentalTime || rental.rentedAt);
  if (!(start > 0) || at < start) fail('The original rental start time is unavailable.');
  let bill;
  try { bill = returnCharge(pricing, Math.max(1, at-start)); }
  catch { fail('The original pricing is incomplete. Review the transaction before closing it.'); }
  const amountCents = Math.round(bill.totalCharged*100), currency=String(rental.currency || pricing.currency || '').toLowerCase();
  if (!Number.isSafeInteger(amountCents) || amountCents<0 || !/^[a-z]{3}$/.test(currency)) fail('A valid original amount and currency are required.');
  const channel = cps ? 'cps' : owner;
  if (cps && (!/^[A-Za-z0-9_-]{1,80}$/.test(rental.terminalsn || rental.paymentTerminalSn || rental.terminalSn || '') ||
      !/^[A-Za-z0-9_-]{1,160}$/.test(rental.rawid || rental.paymentSessionId || '') ||
      !['live','test'].includes(String(rental.terminalserver || rental.paymentTerminalServer || rental.terminalServer || '').toLowerCase()))) fail('The original payment terminal, session and mode must be verified before closing.');
  const version = crypto.createHash('sha256').update(JSON.stringify([rentalId,channel,start,pricing,currency,amountCents,
    rental.status,rental.returnTime || '',rental.rawid || rental.paymentSessionId || '',rental.terminalsn || rental.paymentTerminalSn || rental.terminalSn || '',rental.stripeAccountId || '',rental.stripeMode || '',rental.terminalserver || rental.paymentTerminalServer || rental.terminalServer || ''])).digest('hex');
  return {rentalId,channel,amountCents,currency,taxRate:Number(pricing.taxrate || 0),quoteVersion:version,bill};
}
function createSupportRentalClose({db,admin,now=Date.now,getCpsKey=()=>null,fetchImpl=globalThis.fetch}) {
  const rentals=db.collection('rentals'),requests=db.collection('supportRentalCloseRequests');
  const stamp=()=>new Date(now()).toISOString(),serverStamp=()=>admin.firestore.FieldValue.serverTimestamp();
  async function load(data,auth) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(data?.ticketId || '')) fail('Choose a support case.');
    const ticketRef=db.collection('supportTickets').doc(data.ticketId),ticket=(await ticketRef.get()).data();
    const rentalId=ticket?.linkedRental?.documentId;
    if (!rentalId || rentalId.includes('/')) fail('Tie a transaction to the case first.');
    if (data.rentalId && data.rentalId!==rentalId) fail('The linked transaction changed. Refresh the case.');
    const rental=(await rentals.doc(rentalId).get()).data();if(!rental)fail('The linked rental is unavailable.');
    assertFinancialAccess(rental,auth);return {ticketRef,ticket,rentalId,rental};
  }
  const result=op=>({ok:true,requestId:op.requestId,state:op.state,amountCents:op.actualAmountCents ?? op.amountCents,currency:op.currency,
    message:op.state==='completed'?'The rental has ended and its accrued fee is confirmed.':op.state==='needs_review'?
      'The rental has ended, but its payment needs review. Do not submit another charge.':'The rental has ended. Its accrued fee is being processed.'});
  async function preview(data,auth) {
    const {rentalId,rental}=await load(data,auth),quote=closeQuote(rental,rentalId,now());
    if(quote.channel==='cps'&&!getCpsKey(String(rental.terminalserver || rental.paymentTerminalServer || rental.terminalServer).toLowerCase()))fail('The original payment account is unavailable.');
    return {ok:true,amountCents:quote.amountCents,currency:quote.currency,quoteVersion:quote.quoteVersion};
  }
  async function start(data,auth) {
    const loaded=await load(data,auth);
    if(!/^[A-Za-z0-9_-]{16,100}$/.test(data.requestId || '')) fail('A close request identifier is required.');
    const ref=requests.doc(operationId(loaded.rentalId,data.requestId));
    const op=await db.runTransaction(async tx=>{
      const [existing,ticketDoc,rentalDoc]=await Promise.all([tx.get(ref),tx.get(loaded.ticketRef),tx.get(rentals.doc(loaded.rentalId))]);
      if(existing.exists){const op=existing.data();if(op.ticketId!==data.ticketId||op.actorUid!==auth.uid)fail('This close request belongs to another case.');return op;}
      const rental=rentalDoc.data();if(!rental)fail('The rental is unavailable.');assertFinancialAccess(rental,auth);
      if(ticketDoc.data()?.linkedRental?.documentId!==loaded.rentalId)fail('The linked transaction changed. Refresh the case.');
      const quote=closeQuote(rental,loaded.rentalId,now());
      if(quote.quoteVersion!==data.quoteVersion)fail('The accrued fee changed. Refresh the quote before confirming.');
      if(quote.channel==='cps'&&!getCpsKey(String(rental.terminalserver || rental.paymentTerminalServer || rental.terminalServer).toLowerCase()))fail('The original payment account is unavailable.');
      if(quote.channel==='mobile_checkout_v1'){
        const flow=rental.mobileCheckoutId?(await tx.get(db.collection('mobileCheckouts').doc(rental.mobileCheckoutId))).data():null;
        if(flow?.state!=='rented'||flow.paymentIntentId!==loaded.rentalId)fail('The original checkout must be verified before closing.');
        if(millis(flow.leaseUntil)>now())fail('The checkout is processing. Try again in a moment.');
      }
      const endedAt=stamp(),op={id:ref.id,requestId:data.requestId,rentalId:loaded.rentalId,ticketId:data.ticketId,
        actorUid:auth.uid,channel:quote.channel,amountCents:quote.amountCents,currency:quote.currency,taxRate:quote.taxRate,bill:quote.bill,
        endedAt,state:'queued',createdAt:endedAt};
      tx.set(ref,op);
      tx.update(rentals.doc(loaded.rentalId),{supportClose:{requestId:data.requestId,operationId:ref.id,state:'queued',endedAt,amountCents:quote.amountCents,actorUid:auth.uid},
        billingEndAt:endedAt,returnTime:endedAt,returnTimeSource:'support-billing-close',returnType:'support-close',forceClosed:true,
        physicalReturnStatus:'outstanding',...(quote.channel==='cps'?{status:'returned',paymentStatus:'support-close-pending'}:{})});
      if(quote.channel==='local_station_v1')tx.set(db.collection('localStationBillingJobs').doc(loaded.rentalId),{rentalId:loaded.rentalId,dueAt:new Date(now())});
      tx.update(loaded.ticketRef,{updatedAt:serverStamp(),lastActivityAt:serverStamp(),lastActivityAtIso:endedAt});
      tx.set(loaded.ticketRef.collection('messages').doc('close-request-'+data.requestId),{type:'system',direction:'internal',channel:'dashboard',
        body:`Rental close requested. Accrued fee: ${(quote.amountCents/100).toFixed(2)} ${quote.currency.toUpperCase()}.`,createdAt:serverStamp(),createdAtIso:endedAt,sentBy:auth.uid});
      return op;
    });
    if(op.channel==='cps'&&!terminal(op.state))await processCps(ref.id);
    return status(data,auth);
  }
  async function synchronize(rentalId) {
    const rental=(await rentals.doc(rentalId).get()).data(),id=rental?.supportClose?.operationId;if(!id)return null;
    const ref=requests.doc(id),op=(await ref.get()).data();if(!op)return null;
    if(op.state==='failed')return op;
    if(op.channel==='cps')return op;
    const paid=rental.paymentSettlement;
    if(paid?.status!=='completed'||!Number.isSafeInteger(paid.finalChargeCents)){
      if(['payment_failed','verification_pending'].includes(rental.localSettlement?.state)||['failed','requires_action','review_required'].includes(paid?.status))return review(id);
      return op;
    }
    const expected=Math.max(0,op.amountCents-(Number.isSafeInteger(rental.manualRefundCents)?rental.manualRefundCents:0));
    return finish(id,paid.finalChargeCents,paid.finalChargeCents===expected?'completed':'needs_review');
  }
  async function finish(id,actualAmountCents,state,processor={}) {
    const ref=requests.doc(id);
    return db.runTransaction(async tx=>{
      const op=(await tx.get(ref)).data();if(op.state==='failed'||op.state===state&&op.actualAmountCents===actualAmountCents)return op;
      const rentalRef=rentals.doc(op.rentalId),rental=(await tx.get(rentalRef)).data();
      const ticketRef=db.collection('supportTickets').doc(op.ticketId),ticket=(await tx.get(ticketRef));
      if(rental.supportClose?.requestId!==op.requestId)fail('The close operation changed.');
      const completedAt=stamp(),next={...op,state,actualAmountCents,completedAt};
      const gross=actualAmountCents/100,subtotal=+(gross/(1+(op.taxRate||0)/100)).toFixed(2);
      const bill=actualAmountCents===op.amountCents?op.bill:{...op.bill,totalCharged:gross,subtotal,tax:+(gross-subtotal).toFixed(2),
        initialCharge:Math.min(gross,op.bill.initialCharge),overageCharge:+(gross-Math.min(gross,op.bill.initialCharge)).toFixed(2)};
      tx.set(ref,next);
      tx.update(rentalRef,{status:'returned',supportClose:{...rental.supportClose,state,completedAt},
        ...(op.channel==='cps'?{...bill,totalCharged:actualAmountCents/100,paymentStatus:/CANCEL/.test(processor.state||'')?'CANCELED':'COMMITED',cpsCommitConfirmed:!/CANCEL/.test(processor.state||''),
          paymentState:processor.state||'COMMITED',paymentAction:/CANCEL/.test(processor.state||'')?'cancel':'commit',paymentActionStatus:/CANCEL/.test(processor.state||'')?'canceled':'committed',paymentActionCompletedAt:completedAt,
          paymentAmountCents:actualAmountCents,paymentAmount:actualAmountCents/100,
          paymentSettlement:{status:'completed',finalChargeCents:actualAmountCents,settledAt:completedAt}}:{})});
      if(ticket.exists){tx.update(ticketRef,{updatedAt:serverStamp(),lastActivityAt:serverStamp(),lastActivityAtIso:stamp()});
      tx.set(ticketRef.collection('messages').doc(op.state==='completed'?'close-adjustment-'+op.requestId+'-'+actualAmountCents:'close-result-'+op.requestId),{
        type:'system',direction:'internal',channel:'dashboard',body:`Transaction ${rental.customerReference||op.rentalId}: ${result(next).message}`,createdAt:serverStamp(),createdAtIso:completedAt});}
      return next;
    });
  }
  async function status(data,auth) {
    const {rentalId,rental}=await load(data,auth);
    if(!rental.supportClose?.operationId)fail('This rental has no close request.');
    const existing=(await requests.doc(rental.supportClose.operationId).get()).data();
    if(existing?.channel==='cps'&&!terminal(existing.state))await processCps(existing.id);
    const op=await synchronize(rentalId);if(!op)fail('The close operation is unavailable.');return result(op);
  }
  async function review(id) {
    const ref=requests.doc(id);
    return db.runTransaction(async tx=>{
      const op=(await tx.get(ref)).data();if(terminal(op.state))return op;
      const rentalRef=rentals.doc(op.rentalId),rental=(await tx.get(rentalRef)).data();
      const ticketRef=db.collection('supportTickets').doc(op.ticketId),ticket=(await tx.get(ticketRef));
      const next={...op,state:'needs_review',reviewAt:stamp()};tx.set(ref,next);
      if(rental.supportClose?.requestId===op.requestId)tx.update(rentalRef,{supportClose:{...rental.supportClose,state:'needs_review'}});
      if(ticket.exists){tx.update(ticketRef,{updatedAt:serverStamp(),lastActivityAt:serverStamp(),lastActivityAtIso:stamp()});
      tx.set(ticketRef.collection('messages').doc('close-result-'+op.requestId),{
        type:'system',direction:'internal',channel:'dashboard',body:result(next).message,createdAt:serverStamp(),createdAtIso:stamp()});}
      return next;
    });
  }
  async function processCps(id) {
    const ref=requests.doc(id),lease=crypto.randomUUID();
    const op=await db.runTransaction(async tx=>{const op=(await tx.get(ref)).data();if(!op||terminal(op.state)||millis(op.leaseUntil)>now())return null;
      const rental=(await tx.get(rentals.doc(op.rentalId))).data();
      if(rental.supportClose?.requestId!==op.requestId)fail('The close operation changed.');
      tx.update(ref,{lease,leaseUntil:new Date(now()+60000).toISOString()});return {...op,rental};});
    if(!op)return;
    const rental=op.rental,mode=String(rental.terminalserver || rental.paymentTerminalServer || rental.terminalServer).toLowerCase(),key=getCpsKey(mode);
    if(!key)fail('The original payment account is unavailable.');
    const session=rental.rawid||rental.paymentSessionId,serial=rental.terminalsn||rental.paymentTerminalSn||rental.terminalSn;
    const url=`https://${mode==='test'?'cps-test.mypayter.com':'cps.mypayter.com'}/terminals/${encodeURIComponent(serial)}/sessions/${encodeURIComponent(session)}`;
    const request=async(suffix='',method='GET')=>{
      const response=await fetchImpl(url+suffix,{method,headers:{Accept:'application/json',Authorization:key},signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw Object.assign(Error('Payment response is not confirmed.'),{permanent:[401,403,404].includes(response.status)});return response.json();};
    const checked=value=>{
      const currency=value.currency || value.currencyCode;
      const currencyCode=typeof currency==='string'&&/^[A-Za-z]{3}$/.test(currency)?currency.toLowerCase():({840:'usd',124:'cad',978:'eur',826:'gbp'})[String(currency)];
      if(currencyCode&&currencyCode!==op.currency)throw Object.assign(Error('The original payment currency does not match.'),{permanent:true});
      if(value.sessionId!==session||value.serialNumber&&String(value.serialNumber)!==String(serial))throw Object.assign(Error('Payment session identity does not match.'),{permanent:true});
      return String(value.state||'').toUpperCase();};
    try{
      let value=await request(),state=checked(value);
      const complete=state==='COMMITED'||state==='COMMITTED',canceled=['CANCELED','CANCELLED'].includes(state);
      if(!complete&&!canceled){
        if(!['AUTHORIZED','AUTHORISED'].includes(state))throw Object.assign(Error('Payment authorization is not ready to close.'),{permanent:['EXPIRED','FAILED','DECLINED'].includes(state)});
        // Resolve every retry against this same original session before sending anything.
        await request(op.amountCents?`/commit?commitAmount=${op.amountCents}&uiMessageTimeout=0`:'/cancel?uiMessageTimeout=0','POST');
        value=await request();state=checked(value);
      }
      const captured=['COMMITED','COMMITTED'].includes(state),released=['CANCELED','CANCELLED'].includes(state);
      const amount=released?0:Number(value.finalAmount);
      if(!captured&&!released||!Number.isSafeInteger(amount)||amount<0||captured&&String(value.result||'').toUpperCase()!=='APPROVED')throw Error('Payment completion is not confirmed.');
      await finish(id,amount,amount===op.amountCents?'completed':'needs_review',{state});
    }catch(error){
      if(error.permanent){await review(id);return;}
      await db.runTransaction(async tx=>{const current=(await tx.get(ref)).data();if(current?.lease===lease&&!terminal(current.state))tx.update(ref,{leaseUntil:new Date(now()+30000).toISOString(),lastAttemptAt:stamp()});});
    }
  }
  async function tick(){const docs=(await requests.where('state','==','queued').limit(20).get()).docs;let cps=0;for(const doc of docs){const op=doc.data();if(op.channel==='cps'){if(cps++>=5)continue;await processCps(doc.id);}else await synchronize(op.rentalId);}return {checked:docs.length};}
  return {preview,start,status,tick,synchronize,processCps};
}
function supportRentalState(rental) {
  if(!marker(rental))return rental?.status || '';
  if(rental.supportClose.state==='needs_review')return 'payment_review';
  if(rental.supportClose.state==='completed'||rental.paymentSettlement?.status==='completed')return physicalReturnTime(rental)?'returned':'closed';
  return 'closing';
}
module.exports={supportRentalState,createSupportRentalClose,closeQuote,isManuallyClosedRental,isSupportBillingClose:marker,physicalReturnTime,assertFinancialAccess,operationId};
