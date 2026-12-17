'use strict';
// The dashboard authenticates its user as before. Canadian financial access
// remains on the Canadian server; this proxy forwards no Stripe credentials.
const ORIGIN='https://pay.chargerent.ca',OWNER='canada_checkout_v1',ACCOUNT='acct_1UNseYABXQwQ3BfR';
function createCanadaRefundRouter({db,HttpsError,request}){
 let client;
 request ||= async options=>{
  client ||= new (require('google-auth-library').GoogleAuth)().getIdTokenClient(ORIGIN);
  return (await client).request(options);
 };
 return async(data,auth)=>{
  if(typeof data?.rentalId!=='string'||!/^pi_[A-Za-z0-9_]{1,150}$/.test(data.rentalId))return {handled:false};
  const rental=(await db.collection('rentals').doc(data.rentalId).get()).data();
  if(rental?.billingOwner!==OWNER&&rental?.stripeAccountId!==ACCOUNT)return {handled:false};
  if(rental.billingOwner!==OWNER||rental.stripeAccountId!==ACCOUNT||rental.currency!=='cad'||rental.stripeMode!=='live')throw new HttpsError('failed-precondition','Canadian payment ownership needs reconciliation.');
  const clientId=String(auth?.profile?.clientId||'').trim().toUpperCase();
  if(!auth?.uid||auth.isAdmin!==true&&(!clientId||clientId!==String(rental.clientId||rental.clientid||'').trim().toUpperCase()||auth.profile.features?.rentals!==true||auth.profile.commands?.refund!==true))throw new HttpsError('permission-denied','You do not have refund permission for this rental.');
  const payload=Object.fromEntries(['action','rentalId','requestId','amount','amountCents','quoteVersion'].filter(k=>data[k]!==undefined).map(k=>[k,data[k]]));
  const safeAuth={uid:auth.uid,isAdmin:auth.isAdmin===true,profile:{clientId,features:{rentals:auth.profile?.features?.rentals===true},commands:{refund:auth.profile?.commands?.refund===true}}};
  let result;try{result=await request({url:ORIGIN+'/v1/dashboard/refund',method:'POST',data:{data:payload,auth:safeAuth},timeout:65000,validateStatus:()=>true});}catch{throw new HttpsError('unavailable','Canadian refund status is unavailable. Retry using the same request.');}
  if(result.data?.error){const e=result.data.error,codes=['unauthenticated','permission-denied','invalid-argument','not-found','failed-precondition','already-exists','aborted'];throw new HttpsError(codes.includes(e.code)?e.code:'unavailable',codes.includes(e.code)?String(e.message).slice(0,500):'Canadian refund status is unavailable. Retry using the same request.');}
  if(result.status!==200||!result.data?.result||result.data.result.rentalId!==data.rentalId)throw new HttpsError('unavailable','Canadian refund response could not be verified.');
  return {handled:true,result:result.data.result};
 };
}
module.exports={createCanadaRefundRouter};
