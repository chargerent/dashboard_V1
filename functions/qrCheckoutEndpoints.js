'use strict';
const {requireDashboardMfa}=require('./dashboardMfa');

function createQrCheckoutEndpoints({admin,db,functions,service}) {
  const fail=(code,message)=>{throw new functions.https.HttpsError(code,message);};
  async function authorized(uid,claims) {
    if(!uid)fail('unauthenticated','Sign in to customize checkout.');
    const snapshot=await db.collection('users').doc(uid).get();
    if(!snapshot.exists)fail('permission-denied','No profile.');
    const profile=snapshot.data();requireDashboardMfa(profile,claims);
    const isAdmin=(String(claims.role||'').toLowerCase()==='admin'&&profile.role==='admin')||
      (String(claims.username||'').trim().toLowerCase()==='chargerent'&&profile.username==='chargerent');
    return {uid,profile,isAdmin,tokenClaims:claims};
  }
  const callable=action=>functions.region('us-central1').https.onCall(async(data,context)=>service[action](data||{},await authorized(context.auth?.uid,context.auth?.token||{})));
  const http=action=>functions.region('us-central1').https.onRequest(async(req,res)=>{
    const origin=req.headers.origin;
    if(origin){res.set('Access-Control-Allow-Origin',origin);res.set('Vary','Origin');}
    res.set('Access-Control-Allow-Headers','Content-Type, Authorization');res.set('Access-Control-Allow-Methods','POST, OPTIONS');res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
    if(req.method==='OPTIONS')return res.status(204).send('');
    if(req.method!=='POST')return res.status(405).json({error:{status:'INVALID_ARGUMENT',message:'POST required.'}});
    try{
      const data=req.body?.data&&typeof req.body.data==='object'?req.body.data:req.body||{};
      const raw=String(req.headers.authorization||'').replace(/^Bearer /,'').trim()||String(data.__authToken||'').trim();
      if(!raw)fail('unauthenticated','Sign in to customize checkout.');
      let claims;try{claims=await admin.auth().verifyIdToken(raw);}catch{fail('unauthenticated','Sign in again.');}
      return res.status(200).json({result:await service[action](data,await authorized(claims.uid,claims))});
    }catch(error){const code=error.code||'internal';const status={unauthenticated:401,'permission-denied':403,'invalid-argument':400,'failed-precondition':409,'not-found':404,aborted:409}[code]||500;
      return res.status(status).json({error:{status:String(code).toUpperCase().replaceAll('-','_'),message:status===500?'Could not update the landing page.':error.message}});}
  });
  return {qrCheckout_getProfile:callable('read'),qrCheckout_saveProfile:callable('save'),qrCheckout_httpGetProfile:http('read'),qrCheckout_httpSaveProfile:http('save')};
}
module.exports={createQrCheckoutEndpoints};
