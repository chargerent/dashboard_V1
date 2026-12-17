const test=require('node:test');
const assert=require('node:assert/strict');
const {setup,INPUT,PROFILE,ADMIN,RAW}=require('./usPartnerOnboardingTestSupport');
const {POLICY_VERSION}=require('./partnerCommissionPolicy.mjs');
const {agreementTermsForInvite}=require('./usPartnerAgreementTemplate');
const TERMS={version:POLICY_VERSION,kind:'gross_less_venue',poolPercent:40,referrals:[{sourcePartnerId:'CYNVOE',sourceName:'CynVoe Enterprises, LLC',percent:20,percentWithVenueShare:10,sourcePartnerPercent:20}]};
const LEGACY='existing-marko';
const INPUT_MARKO={...INPUT,agreement:undefined,agreementMode:'new',partnerName:'Marko Hanoosh',contactName:'Marko Hanoosh',contactEmail:'marko@example.test',username:'marko',clientId:'MARKO',territory:'Phoenix, Arizona',commissionPercent:40,commissionTerms:TERMS,existingPartnerUid:LEGACY,sendNotification:false};
const BUSINESS={...PROFILE,legalName:'Marko Workflow QA LLC',signerName:'Marko Hanoosh',signerTitle:'Owner'};
const consent={reviewedDocument:true,consentElectronic:true,intentToSign:true,authorizedSigner:true};
function fixture(){const h=setup();h.records.set('users/'+LEGACY,{username:'marko',clientId:'MARKO',role:'partner',active:true,authEmail:'marko@auth.charge.rent',commission:'20',contact:{name:'Marko Hanoosh',email:'marko@example.test'},features:{reporting:true,phone_control:false},commands:{},createdAt:new Date('2026-09-09')});h.authUsers.set(LEGACY,{email:'marko@auth.charge.rent',disabled:false,customClaims:{username:'marko',clientId:'MARKO',role:'partner',commands:{}}});h.records.set('users/cynvoe',{clientId:'CYNVOE',role:'partner',active:true,commission:'20'});return h;}
test('adopting Marko preserves UID, access, permissions, previous commission and existing Auth claims',async()=>{
 const h=fixture(),before=structuredClone(h.records.get('users/'+LEGACY)),auth=structuredClone(h.authUsers.get(LEGACY));
 const created=await h.service.createInvite({authState:ADMIN,input:INPUT_MARKO});
 assert.equal(created.uid,LEGACY);assert.equal(h.authUsers.size,1);assert.deepEqual(h.authUsers.get(LEGACY),auth);
 const after=h.records.get('users/'+LEGACY);
 for(const field of ['username','clientId','active','commission','features','commands','createdAt'])assert.deepEqual(after[field],before[field]);
 assert.equal(h.records.get(`regionalPartnerOnboardingInvites/${created.id}`).existingAccount,true);
 assert.equal(after.regionalPartner.commissionPolicy,undefined);assert.equal(h.mails.length,0);
 const status=await h.service.getStatus({token:RAW});assert.equal(status.existingAccount,true);assert.equal(status.commissionTerms.referrals[0].percent,20);
});
test('the existing partner cannot be replaced, reinvited concurrently or adopted with a different contact',async()=>{
 for(const changes of[{contactEmail:'other@example.test'},{username:'other'},{clientId:'OTHER'}]){const h=fixture();await assert.rejects(h.service.createInvite({authState:ADMIN,input:{...INPUT_MARKO,...changes}}),/do not match/);assert.equal(h.stripeCalls.length,0);assert.equal(h.authUsers.get(LEGACY).disabled,false)}
 const h=fixture();const results=await Promise.allSettled([1,2].map(()=>h.service.createInvite({authState:ADMIN,input:INPUT_MARKO})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(h.authUsers.get(LEGACY).disabled,false);
 assert.equal([...h.records.keys()].filter(k=>k.startsWith('regionalPartnerOnboardingInvites/')).length,1);
});
test('Stripe failure cannot delete or disable an existing partner',async()=>{
 const h=fixture();h.stripe.v2.core.accounts.create=async()=>{throw Object.assign(new Error('failed'),{code:'account_create_activation_required'})};
 await assert.rejects(h.service.createInvite({authState:ADMIN,input:INPUT_MARKO}));
 assert.equal(h.authUsers.get(LEGACY).disabled,false);assert.equal(h.records.get('users/'+LEGACY).regionalPartner,undefined);assert.equal(h.mails.length,0);
});
test('the new policy activates only after both signatures, and completion does not reset an existing password',async()=>{
 const h=fixture(),created=await h.service.createInvite({authState:ADMIN,input:INPUT_MARKO});
 let status=await h.service.submitProfile({token:RAW,input:{...BUSINESS,commissionTerms:{poolPercent:99}}});
 assert.equal(status.commissionTerms.poolPercent,40);assert.equal(h.records.get('users/'+LEGACY).regionalPartner.commissionPolicy,undefined);
 await h.service.requestAgreementCode({token:RAW});status=await h.service.signAgreement({token:RAW,input:{...consent,signerName:BUSINESS.signerName,signerTitle:BUSINESS.signerTitle,reviewedHash:status.agreement.sha256,code:'654321'}});
 assert.equal(h.records.get('users/'+LEGACY).regionalPartner.commissionPolicy,undefined);
 await h.service.countersignAgreement({authState:ADMIN,inviteId:created.id,input:{...consent,signerName:'QA Company Signer',signerTitle:'Officer',reviewedHash:status.agreement.sha256}});
 const policy=h.records.get('users/'+LEGACY).regionalPartner.commissionPolicy;assert.equal(policy.poolPercent,40);assert.equal(policy.referrals[0].percent,20);assert(policy.effectiveAt instanceof Date);
 h.ready();await h.service.activate({authState:ADMIN,inviteId:created.id});
 assert.match(h.mails.at(-1).body,/existing dashboard login/);assert.doesNotMatch(h.mails.at(-1).body,/code=|Set or reset/);
 assert.equal(h.records.get('users/cynvoe').commission,'20');
});
test('custom agreement wording consistently defines the venue deduction and independent referral share',()=>{
 const text=agreementTermsForInvite(INPUT_MARKO).map(t=>t.text).join('\n');
 assert.match(text,/40 percentage points minus the Venue Share Percentage/);
 assert.match(text,/20% of Gross Revenue when the venue receives no revenue share/);assert.match(text,/10% of Gross Revenue when the venue receives any approved revenue share/);
 assert.match(text,/separate 20% of Gross Revenue/);
 assert.doesNotMatch(text,/does not reduce.*Representative's 40% commission/);
 const standard=agreementTermsForInvite({...INPUT,commissionPercent:20}).map(t=>t.text).join('\n');
 assert.match(standard,/does not reduce.*20% commission/);assert.doesNotMatch(standard,/Referral Commissions/);
});
