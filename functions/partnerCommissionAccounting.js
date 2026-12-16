/* eslint-env node */
const {POLICY_VERSION,milliseconds,originatingPartner,legacyPartnerShares,policyPartnerShares,allocateCommissionRevenue}=require('./partnerCommissionPolicy.mjs');
const {rentalRevenueBasis}=require('./chargeDropsRevenue');
const normalize=value=>String(value||'').trim().toUpperCase();
const SNAPSHOTS='partnerCommissionSnapshots';
const hasRule=(kiosk,users,at)=>{
 const owner=originatingPartner(kiosk,users);
 return users.some(user=>{const p=user.regionalPartner?.commissionPolicy;return p?.version===POLICY_VERSION&&p.effectiveAt&&milliseconds(at)>=milliseconds(p.effectiveAt)&&(normalize(user.clientId)===owner||p.referrals?.some(r=>normalize(r.sourcePartnerId)===owner));});
};
const legacyVenue=(kiosk,users)=>{
 if(normalize(kiosk.pricing?.kioskmode)==='LEASE')return 0;
 const client=users.find(u=>normalize(u.clientId)===normalize(kiosk.info?.client||kiosk.info?.clientId)&&u.role!=='partner'&&u.partner!==true);
 return Number(client?.revShare??client?.commission)||Number(kiosk.info?.accountpercent)||0;
};
function commissionProjection(kiosk,users,at=new Date()){
 const basic=legacyPartnerShares(kiosk,users);
 const repIds=[...new Set(basic.map(r=>r.partnerId).filter(Boolean))];
 if(!hasRule(kiosk,users,at))return {repIds};
 const resolved=policyPartnerShares({kiosk,users,at});
 const owner=resolved.originatingPartnerId;
 const effective=users.filter(u=>{const p=u.regionalPartner?.commissionPolicy;return p?.effectiveAt&&milliseconds(at)>=milliseconds(p.effectiveAt)&&(normalize(u.clientId)===owner||p.referrals?.some(r=>normalize(r.sourcePartnerId)===owner))}).map(u=>milliseconds(u.regionalPartner.commissionPolicy.effectiveAt));
 const starts=Math.min(...effective),before=new Date(starts-1);
 const previous=policyPartnerShares({kiosk,users,at:before}).shares;
 const oldIds=new Set(previous.map(r=>r.partnerId));
 return {repIds:[...new Set(resolved.shares.map(r=>r.partnerId))],partnerSharesVersion:1,partnerShares:resolved.shares,previousPartnerShares:previous,commissionEffectiveAt:new Date(starts).toISOString(),commissionPolicyVersion:POLICY_VERSION,commissionVenuePercent:resolved.clientPercent,partnerRentalSince:Object.fromEntries(resolved.shares.filter(r=>!oldIds.has(r.partnerId)).map(r=>[r.partnerId,new Date(starts).toISOString()]))};
}
function rentalCommissionInput({kiosk,users,rental,snapshot}){
 const time=rental.rentalTime;
 if(snapshot){
  if(normalize(snapshot.stationId)!==normalize(rental.rentalStationid))throw new Error('A commission snapshot does not match its rental station.');
  const basis=rentalRevenueBasis(rental,{fallbackCurrency:snapshot.currency||'usd'});
  return {revenue:basis.qualifyingCents/100,clientPercent:snapshot.clientPercent,shares:snapshot.shares,policyApplied:true,version:snapshot.version};
 }
 if(!hasRule(kiosk,users,time))return {revenue:Number(rental.totalCharged)||0,clientPercent:legacyVenue(kiosk,users),shares:legacyPartnerShares(kiosk,users),policyApplied:false};
 const value=policyPartnerShares({kiosk,users,at:time});
 const basis=rentalRevenueBasis(rental);
 return {revenue:basis.qualifyingCents/100,clientPercent:value.clientPercent,shares:value.shares,policyApplied:true,version:POLICY_VERSION};
}
function addCommissionCohort(map,stationId,input,rentalCount=1){
 if(!map.has(stationId))map.set(stationId,new Map());
 const rows=map.get(stationId),key=JSON.stringify([input.clientPercent,input.shares]);
 const row=rows.get(key)||{clientPercent:input.clientPercent,shares:input.shares,revenueCents:0,rentalCount:0};
 row.revenueCents+=Math.round(input.revenue*100);row.rentalCount+=rentalCount;rows.set(key,row);
}
function allocateCommissionCohorts(cohorts){
 let clientShare=0,companyShare=0;const partners=new Map();
 for(const row of cohorts.values()){
  const amount=allocateCommissionRevenue(row.revenueCents/100,row.clientPercent,row.shares);
  clientShare+=amount.clientShare;companyShare+=amount.companyShare;
  for(const p of amount.partners){const old=partners.get(p.partnerId)||{partnerId:p.partnerId,percent:p.percent,share:0,revenue:0,rentalCount:0};if(old.percent!==p.percent)old.percent=null;old.share+=p.share;old.revenue+=row.revenueCents/100;old.rentalCount+=row.rentalCount;partners.set(p.partnerId,old);}
 }
 const money=x=>Math.round(x*100)/100;
 return {clientShare:money(clientShare),companyShare:money(companyShare),partners:[...partners.values()].map(p=>({...p,share:money(p.share),revenue:money(p.revenue)}))};
}
async function loadCommissionSnapshots(db,start,end){
 const values=new Map();
 let query=db.collection(SNAPSHOTS).where('rentalTime','>=',start).where('rentalTime','<=',end).orderBy('rentalTime').limit(1000),last;
 do{const page=await(last?query.startAfter(last):query).get();for(const d of page.docs)values.set(d.id,d.data());last=page.docs.length===1000?page.docs.at(-1):null;}while(last);
 return values;
}
function createPartnerCommissionAccounting({db,admin,HttpsError,now=()=>new Date()}){
 const users=async()=>{const s=await db.collection('users').get();return s.docs.map(d=>({...d.data(),uid:d.id}));};
 async function captureRental(rentalId){
  const rentalRef=db.collection('rentals').doc(rentalId),snapshotRef=db.collection(SNAPSHOTS).doc(rentalId);
  return db.runTransaction(async tx=>{
   const settings=await tx.get(db.collection('systemConfig').doc('partnerCommissions'));
   if(settings.data()?.enabled!==true)return {ignored:true};
   const [rentalDoc,snapshotDoc,people]=await Promise.all([tx.get(rentalRef),tx.get(snapshotRef),tx.get(db.collection('users'))]);
   if(!rentalDoc.exists)return {ignored:true};
   const rental=rentalDoc.data(),list=people.docs.map(d=>({...d.data(),uid:d.id})),existing=snapshotDoc.data();
   const stationId=normalize(rental.rentalStationid);
   if(!stationId||!rental.rentalTime)return {ignored:true};
   if(!existing&&!list.some(u=>u.regionalPartner?.commissionPolicy?.effectiveAt))return {ignored:true};
   const stations=await tx.get(db.collection('kiosks').where('stationid','==',stationId).limit(2));
   if(stations.docs.length!==1)return {ignored:true};
   const kiosk=stations.docs[0].data();
   if(!existing&&!hasRule(kiosk,list,rental.rentalTime))return {ignored:true};
   const value=rentalCommissionInput({kiosk,users:list,rental,snapshot:existing});
   const basis=rentalRevenueBasis(rental);
   const next={version:POLICY_VERSION,rentalId,stationId,rentalTime:new Date(milliseconds(rental.rentalTime)).toISOString(),clientPercent:value.clientPercent,shares:value.shares,currency:basis.currency,qualifyingCents:basis.qualifyingCents,updatedAt:now(),...(existing?{}:{capturedAt:now()})};
   // Rates are frozen; later refunds and tax corrections only change the revenue basis.
   if(existing&&existing.qualifyingCents===next.qualifyingCents&&existing.currency===next.currency)return {unchanged:true};
   tx.set(snapshotRef,next,{merge:true});return {captured:true};
  });
 }
 async function synchronizeUser(before,after){
  const pick=u=>[u?.clientId,u?.commission,u?.revShare,u?.regionalPartnerId,u?.regionalPartnerUid,u?.regionalPartner?.commissionPolicy,u?.partnerAccessVersion];
  if(JSON.stringify(pick(before))===JSON.stringify(pick(after)))return {ignored:true};
  const ids=new Set([before?.clientId,after?.clientId,...(before?.regionalPartner?.commissionPolicy?.referrals||[]).map(r=>r.sourcePartnerId),...(after?.regionalPartner?.commissionPolicy?.referrals||[]).map(r=>r.sourcePartnerId)].map(normalize).filter(Boolean));
  const [people,stations]=await Promise.all([users(),db.collection('kiosks').get()]);
  const owned=new Set(people.filter(u=>ids.has(normalize(u.regionalPartnerId))||ids.has(normalize(people.find(p=>p.uid===u.regionalPartnerUid)?.clientId))).map(u=>normalize(u.clientId)));
  const targets=stations.docs.filter(d=>{const k=d.data();return ids.has(normalize(k.info?.client||k.info?.clientId))||ids.has(normalize(k.info?.rep||k.info?.repId))||owned.has(normalize(k.info?.client||k.info?.clientId));});
  const {syncKioskAccessFromWrite}=require('./kioskAccessScope');
  for(const d of targets)await syncKioskAccessFromWrite({before:d.data(),after:d.data(),kioskDocId:d.id,db,serverTimestamp:()=>admin.firestore.FieldValue.serverTimestamp(),force:true});
  return {stations:targets.length};
 }
 async function summary(data,auth){
  const raw=Array.isArray(data.stationIds)?data.stationIds:[];
  const stationIds=[...new Set(raw.map(normalize))];
  if(!stationIds.length||stationIds.length>30||stationIds.some(s=>!/^[A-Z0-9_-]{1,60}$/.test(s)))throw new HttpsError('invalid-argument','Select up to 30 stations.');
  const start=milliseconds(data.start),end=milliseconds(data.end);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>370*86400000)throw new HttpsError('invalid-argument','Select a valid reporting period of up to one year.');
  const requester=auth.profile;
  if(!auth.isAdmin&&(requester?.role!=='partner'||requester.active!==true||normalize(auth.tokenClaims?.clientId)!==normalize(requester.clientId)))throw new HttpsError('permission-denied','An active partner account is required.');
  const [people,kiosks,access]=await Promise.all([users(),db.collection('kiosks').where('stationid','in',stationIds).get(),Promise.all(stationIds.map(id=>db.collection('kioskAccess').doc(id).get()))]);
  if(!auth.isAdmin&&access.some(d=>!d.exists||!(d.data().repIds||[d.data().repId]).map(normalize).includes(normalize(requester.clientId))))throw new HttpsError('permission-denied','A station is outside this partner account.');
  const byId=new Map(kiosks.docs.map(d=>[normalize(d.data().stationid),d.data()]));
  const snapshots=await loadCommissionSnapshots(db,new Date(start).toISOString(),new Date(end).toISOString());
  const cohorts=new Map();let count=0,cursor;
  const q=db.collection('rentals').where('rentalStationid','in',stationIds).where('rentalTime','>=',new Date(start).toISOString().slice(0,19)).where('rentalTime','<=',new Date(end).toISOString().slice(0,19)+'\uffff').orderBy('rentalTime').limit(1000);
  do{const page=await(cursor?q.startAfter(cursor):q).get();for(const doc of page.docs){const rental=doc.data(),kiosk=byId.get(normalize(rental.rentalStationid));if(!kiosk||!Number.isFinite(milliseconds(rental.rentalTime))||milliseconds(rental.rentalTime)<start||milliseconds(rental.rentalTime)>end)continue;const input=rentalCommissionInput({kiosk,users:people,rental,snapshot:snapshots.get(doc.id)});if(!Number.isFinite(input.revenue)||input.revenue<0)continue;addCommissionCohort(cohorts,'summary',input);count++;}cursor=page.docs.length===1000?page.docs.at(-1):null;}while(cursor);
  const total=cohorts.has('summary')?allocateCommissionCohorts(cohorts.get('summary')):{partners:[],clientShare:0,companyShare:0};
  return {ok:true,version:POLICY_VERSION,rentalCount:count,commission:Math.round(total.partners.filter(p=>auth.isAdmin||p.partnerId===normalize(requester.clientId)).reduce((n,p)=>n+p.share,0)*100)/100,partners:auth.isAdmin?total.partners:total.partners.filter(p=>p.partnerId===normalize(requester.clientId)),generatedAt:now().toISOString()};
 }
 return {captureRental,synchronizeUser,summary};
}
module.exports={SNAPSHOTS,hasCommissionRule:hasRule,commissionProjection,rentalCommissionInput,addCommissionCohort,allocateCommissionCohorts,loadCommissionSnapshots,createPartnerCommissionAccounting};
