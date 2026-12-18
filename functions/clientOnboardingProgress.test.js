const test=require('node:test'),assert=require('node:assert/strict');const{createClientOnboardingProgress}=require('./clientOnboardingProgress');
const client={clientId:'CLIENT',role:'user',contact:{email:'client@example.test'},product:'chargedrops',chargedrops:{publicVenueId:'venue1',agreement:{id:'a'},onboarding:{profileStatus:'complete',agreementStatus:'awaiting_signature',publicMapStatus:'published',notificationsDeferred:true}}};
function fixture(profile=client){let stored=structuredClone(profile);const sent=[];const notifications={notificationPolicy:async()=>({enabled:true,effectiveAt:'2026-12-17T00:00:00Z'}),notify:async event=>{sent.push(event);return{status:'sent'}}};const ref={get:async()=>({exists:!!stored,data:()=>stored}),update:async changes=>{for(const[path,value]of Object.entries(changes)){const parts=path.split('.');let p=stored;for(const k of parts.slice(0,-1))p=p[k]||={};p[parts.at(-1)]=value;}}};const db={collection:()=>({doc:()=>ref}),runTransaction:async run=>run({get:r=>r.get(),update:(r,data)=>r.update(data)})};return {service:createClientOnboardingProgress({db,admin:{firestore:{FieldValue:{serverTimestamp:()=> 'time'}}},notifications}),sent,stored:()=>stored,set:p=>stored=p};}
test('preparation holds all milestone notifications and ignores administrative or partner profiles',()=>{
 const f=fixture();assert.deepEqual(f.service.milestones(null,client,'c'),[]);for(const role of ['admin','partner'])assert.deepEqual(f.service.milestones(null,{...client,role,chargedrops:{onboarding:{}}},'c'),[]);
});
test('accepted login invite releases preparation without exposing credentials',async()=>{
 const f=fixture();await f.service.invitationCreated({invitation:{uid:'c',contactEmail:client.contact.email},eventTime:'2026-12-17T12:00:00Z'});assert.equal(f.stored().chargedrops.onboarding.notificationsDeferred,false);assert.equal(f.stored().chargedrops.onboarding.invitationStatus,'sent');assert.equal(f.sent[0].eventType,'client_invitation_sent');assert.equal(f.sent[0].eventKey,'c');
 const events=f.service.milestones(client,f.stored(),'c');assert.deepEqual(events.map(e=>e.eventType),['onboarding_started','profile_complete','coming_soon_published','agreement_ready']);assert.equal(events.find(e=>e.eventType==='agreement_ready').eventKey,'a');
});
test('duplicate field writes and old events do not replay completed steps',async()=>{
 const f=fixture({...client,chargedrops:{...client.chargedrops,onboarding:{...client.chargedrops.onboarding,notificationsDeferred:false}}});const p=f.stored();assert.deepEqual(f.service.milestones(p,p,'c'),[]);await f.service.profileWritten({uid:'c',before:null,after:p,eventTime:'2026-12-16T12:00:00Z'});assert.equal(f.sent.length,0);
});
test('client and company signatures use the same event keys as direct agreement handlers',()=>{
 const f=fixture();const before={...client,chargedrops:{...client.chargedrops,onboarding:{agreementStatus:'awaiting_signature'}}};const signed={...before,chargedrops:{...before.chargedrops,onboarding:{agreementStatus:'client_signed'}}};const executed={...signed,chargedrops:{...signed.chargedrops,onboarding:{agreementStatus:'fully_executed'}}};assert.equal(f.service.milestones(before,signed,'c')[0].eventKey,'a');assert.equal(f.service.milestones(signed,executed,'c')[0].eventType,'agreement_countersigned');
});
test('Stripe completion requires actual readiness; installation and launch stay separate',()=>{
 const f=fixture();const before={role:'user',clientId:'CLIENT',product:'chargedrops',chargedrops:{onboarding:{payoutStatus:'in_progress'}}};const incomplete={...before,chargedrops:{onboarding:{payoutStatus:'complete'},payout:{ready:false}}};assert.deepEqual(f.service.milestones(before,incomplete,'c'),[]);const ready={...before,chargedrops:{onboarding:{payoutStatus:'complete'},payout:{ready:true,status:'complete',mode:'live',accounts:{live:'acct_fixture'}}}};assert.equal(f.service.milestones(before,ready,'c')[0].eventKey,'acct_fixture:complete');for(const status of ['installation_scheduled','kiosk_installed','location_live']){const after={...before,chargedrops:{onboarding:{status,installationScheduledFor:'2026-12-21T17:00:00Z'}}};const event=f.service.milestones(before,after,'c')[0];assert.equal(event.eventType,status);assert.equal(event.eventKey,status==='installation_scheduled'?'2026-12-21T17:00:00Z':status);}
});
test('standard clients also emit completed agreement, payout and overall onboarding steps',()=>{
 const f=fixture();const before={role:'user',clientId:'STANDARD',clientOnboarding:{}};const after={...before,clientOnboarding:{profileStatus:'complete',agreementStatus:'fully_executed',payoutStatus:'complete',status:'complete'}};assert.deepEqual(f.service.milestones(before,after,'s').map(e=>e.eventType),['profile_complete','agreement_countersigned','payout_complete','onboarding_complete']);
});
test('late delivery uses current client assignments and ignores invitations for an old contact',async()=>{
 const f=fixture({...client,chargedrops:{...client.chargedrops,onboarding:{notificationsDeferred:false}}});f.stored().regionalPartnerId='CURRENT';await f.service.profileWritten({uid:'c',before:null,after:{...f.stored(),regionalPartnerId:'FORMER'},eventTime:'2026-12-17T12:00:00Z'});assert.ok(f.sent.every(e=>e.clientProfile.regionalPartnerId==='CURRENT'));const count=f.sent.length;await f.service.invitationCreated({invitation:{uid:'c',contactEmail:'old@example.test'},eventTime:'2026-12-17T12:00:00Z'});assert.equal(f.sent.length,count);
});

test('a concurrent sender keeps the Firestore event retryable until delivery is recorded', async () => {
  const profile={role:'user',clientId:'CLIENT'};
  const db={collection:()=>({doc:()=>({get:async()=>({data:()=>profile})})})};
  let status='sending';
  const service=createClientOnboardingProgress({db,admin:{},notifications:{notificationPolicy:async()=>({enabled:true}),notify:async()=>({status})}});
  await assert.rejects(service.profileWritten({uid:'c',before:null,after:profile}),/needs retry/);
  status='sent';await service.profileWritten({uid:'c',before:null,after:profile});
});
