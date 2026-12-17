/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const admin = require('firebase-admin');
const {setup, INPUT, PROFILE, ADMIN, RAW} = require('./usPartnerOnboardingTestSupport');
const enabled = process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8189';
test('real Firestore transactions preserve signatures, reject concurrent use, and keep account gates', {skip: !enabled}, async () => {
  const app = admin.initializeApp({projectId: 'demo-us-partner-agreements'}, 'us-signature-emulator');
  const db = app.firestore();
  try {
    const input = {...INPUT, agreementMode: 'new', partnerName: 'Transaction QA', clientId: 'QA' + crypto.randomBytes(3).toString('hex').toUpperCase(), username: 'qa.' + crypto.randomBytes(4).toString('hex'), contactEmail: crypto.randomBytes(4).toString('hex') + '@example.test', commissionPercent: 40};
    await db.collection("systemConfig").doc("usRegionalPartnerPayouts").set({connectOnboardingEnabled: true, businessRiskApproved: true});
    const h = setup({db});
    const created = await h.service.createInvite({authState: ADMIN, input});
    const profile = {...PROFILE, legalName: 'Transaction QA LLC'};
    let status = await h.service.submitProfile({token: RAW, input: profile});
    await h.service.requestAgreementCode({token: RAW});
    const consent = {reviewedDocument: true, authorizedSigner: true, consentElectronic: true, intentToSign: true};
    const sign = {...consent, signerName: profile.signerName, signerTitle: profile.signerTitle, code: '654321', reviewedHash: status.agreement.sha256};
    const signed = await Promise.allSettled([h.service.signAgreement({token: RAW, input: sign}), h.service.signAgreement({token: RAW, input: sign})]);
    assert.equal(signed.filter(r => r.status === 'fulfilled').length, 1);
    const stored = (await db.collection('regionalPartnerOnboardingInvites').doc(created.id).get()).data();
    assert.equal(stored.agreement.partnerSigned, true); assert.equal(stored.agreement.companySigned, false);
    assert.equal(stored.profile.countryCode, 'US'); assert.equal(stored.agreementStatus, 'partner_signed');
    await assert.rejects(h.service.submitProfile({token: RAW, input: {...profile, legalName: 'Changed'}}), /locked/);
    await assert.rejects(h.service.createPayoutLink({token: RAW}), /Both parties/);
    status = await h.service.getStatus({token: RAW});
    const counter = {...consent, signerName: 'QA Signer', signerTitle: 'Director', reviewedHash: status.agreement.sha256};
    const results = await Promise.allSettled([h.service.countersignAgreement({authState: ADMIN, inviteId: created.id, input: counter}), h.service.countersignAgreement({authState: ADMIN, inviteId: created.id, input: counter})]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const executed = (await db.collection('regionalPartnerOnboardingInvites').doc(created.id).get()).data();
    assert.equal(executed.agreement.partnerSigned, true); assert.equal(executed.agreement.companySigned, true);
    assert.equal(executed.agreement.partnerSignature.sourceHash, executed.agreement.companySignature.sourceHash);
    assert.ok(executed.agreement.companySignature.identity);
    const user = (await db.collection('users').doc(created.uid).get()).data(); assert.equal(user.active, false);
    h.ready(); await h.service.activate({authState: ADMIN, inviteId: created.id});
    assert.equal((await db.collection('users').doc(created.uid).get()).data().active, true);
    await h.service.resendAccessEmail({authState: ADMIN, inviteId: created.id}).then(() => assert.fail('Cooldown must apply'), error => assert.match(error.message, /one minute/));
  } finally {await app.delete();}
});
