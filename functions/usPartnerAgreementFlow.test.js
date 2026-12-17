/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {mkdirSync, writeFileSync} = require('node:fs');
const {PDFDocument} = require('pdf-lib');
const {setup, INPUT, PROFILE, ADMIN, RAW} = require('./usPartnerOnboardingTestSupport');
const {generateUsPartnerAgreement} = require('./usPartnerAgreementTemplate');
const {NEW_FLOW} = require('./usPartnerAgreementFlow');
const NEW = {...INPUT, agreement: undefined, agreementMode: 'new', partnerName: 'MSC', clientId: 'MSC', username: 'msc', contactName: 'Natasha Peri', contactEmail: 'msc-workflow@example.test', territory: 'New York approved accounts', commissionPercent: 40};
const BUSINESS = {...PROFILE, legalName: 'MSC Workflow QA LLC', businessAddress: '100 Test Avenue', city: 'New York', state: 'NY', postalCode: '10001', telephone: '+1 212-555-0100', signerName: 'Natasha Peri', signerTitle: 'Authorized Representative'};
const consent = {reviewedDocument: true, consentElectronic: true, intentToSign: true, authorizedSigner: true};
const id = crypto.createHash('sha256').update(RAW).digest('hex');
const key = `regionalPartnerOnboardingInvites/${id}`;
const challenge = `regionalPartnerAgreementChallenges/${id}`;
async function prepared(options = {}) {
  const h = setup(options);
  h.created = await h.service.createInvite({authState: ADMIN, input: NEW});
  h.status = await h.service.submitProfile({token: RAW, input: BUSINESS});
  return h;
}
async function signed(options) {
  const h = await prepared(options);
  await h.service.requestAgreementCode({token: RAW});
  h.signInput = {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, reviewedHash: h.status.agreement.sha256, code: '654321'};
  h.status = await h.service.signAgreement({token: RAW, input: h.signInput, evidence: {ipAddress: '127.0.0.1', userAgent: 'QA'}});
  return h;
}
const counter = (status) => ({...consent, signerName: 'QA Company Signer', signerTitle: 'Authorized Officer', reviewedHash: status.agreement.sha256});

test('full US details -> exact 40% PDF -> email OTP -> explicit countersign -> payout -> approved access', async () => {
  const h = await signed();
  assert.equal(h.status.flow, NEW_FLOW);
  assert.equal(h.status.agreement.status, 'partner_signed');
  assert.equal(h.authUsers.get(h.created.uid).disabled, true);
  assert.equal(h.records.get(key).agreement.companySigned, false);
  await assert.rejects(h.service.createPayoutLink({token: RAW}), /Both parties/);
  const result = await h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: counter(h.status)});
  assert.equal(result.emailStatus, 'sent');
  assert.equal(h.mails.at(-1).attachments[0].contentType, 'application/pdf');
  assert.match(h.mails.at(-1).subject, /executed/);
  h.status = await h.service.getStatus({token: RAW});
  assert.equal(h.status.agreement.status, 'fully_executed');
  const saved = h.records.get(key);
  assert.equal(saved.agreement.partnerSignature.identity, NEW.contactEmail);
  assert.equal(saved.agreement.companySignature.identity, ADMIN.uid);
  assert.equal(saved.commissionPercent, 40);
  assert.equal(h.records.get(`users/${h.created.uid}`).commission, '40');
  assert.equal(h.stripeCalls.filter(c => c.method === 'create').length, 1);
  assert.equal(h.stripeCalls.find(c => c.method === 'create').args[0].metadata.chargerent_flow, NEW_FLOW);
  assert.match((await h.service.createPayoutLink({token: RAW})).url, /^https:\/\/connect.stripe.com\//);
  await assert.rejects(h.service.activate({authState: ADMIN, inviteId: id}), /Stripe must confirm/);
  h.ready();
  await h.service.activate({authState: ADMIN, inviteId: id});
  assert.equal(h.authUsers.get(h.created.uid).disabled, false);
  assert.equal(h.records.get(`users/${h.created.uid}`).active, true);
  assert.match(h.mails.at(-1).body, /partner-password.html#code=/);
});

test('new invitation needs no legal entity or PDF; no password is sent before approval', async () => {
  const h = setup(); await h.service.createInvite({authState: ADMIN, input: NEW});
  const status = await h.service.getStatus({token: RAW});
  assert.equal(status.agreement.status, 'not_prepared'); assert.equal(status.agreement.agreementUrl, '');
  assert.equal(status.profile.legalName, ''); assert.equal(h.mails.length, 1); assert.equal(h.mails[0].attachments.length, 0);
  assert.match(h.mails[0].body, /40% under your US partner agreement/); assert.doesNotMatch(h.mails[0].body, /password.*code=/);
});

test('partner cannot change the admin rate or territory through profile submission', async () => {
  const h = await prepared();
  const status = await h.service.submitProfile({token: RAW, input: {...BUSINESS, commissionPercent: 99, territory: 'Worldwide', clientId: 'OTHER'}});
  assert.equal(status.commissionPercent, 40); assert.equal(status.territory, NEW.territory); assert.equal(h.records.get(key).clientId, 'MSC');
});

test('changing unsigned details generates a new PDF and invalidates an earlier code/hash', async () => {
  const h = await prepared(); await h.service.requestAgreementCode({token: RAW});
  const old = h.status.agreement.sha256;
  const next = await h.service.submitProfile({token: RAW, input: {...BUSINESS, legalName: 'Corrected MSC QA LLC'}});
  assert.notEqual(next.agreement.sha256, old);
  await assert.rejects(h.service.signAgreement({token: RAW, input: {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, code: '654321', reviewedHash: next.agreement.sha256}}), /invalid, expired/);
});

test('wrong code attempts commit, cap at five, and do not create PDF files', async () => {
  const h = await prepared(); await h.service.requestAgreementCode({token: RAW}); const size = h.files.size;
  const input = {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, code: '000000', reviewedHash: h.status.agreement.sha256};
  for (let i = 0; i < 5; i++) await assert.rejects(h.service.signAgreement({token: RAW, input}), /invalid, expired/);
  assert.equal(h.records.get(challenge).attempts, 5); assert.equal(h.files.size, size);
  await assert.rejects(h.service.signAgreement({token: RAW, input: {...input, code: '654321'}}), /invalid, expired/);
});

test('OTP cooldown, expiry and hourly request limit are enforced', async () => {
  const h = await prepared(); await h.service.requestAgreementCode({token: RAW});
  await assert.rejects(h.service.requestAgreementCode({token: RAW}), /one minute/);
  h.setNow('2026-12-04T12:11:00Z');
  await assert.rejects(h.service.signAgreement({token: RAW, input: {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, reviewedHash: h.status.agreement.sha256, code: '654321'}}), /invalid, expired/);
  for (let minute = 12; minute < 16; minute++) {h.setNow(`2026-12-04T12:${minute}:00Z`); await h.service.requestAgreementCode({token: RAW});}
  h.setNow('2026-12-04T12:16:00Z'); await assert.rejects(h.service.requestAgreementCode({token: RAW}), /one hour/);
});

test('each signature requires the exact reviewed hash, signer identity and all consent fields', async () => {
  const h = await prepared(); await h.service.requestAgreementCode({token: RAW});
  const input = {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, code: '654321', reviewedHash: h.status.agreement.sha256};
  for (const key of Object.keys(consent)) await assert.rejects(h.service.signAgreement({token: RAW, input: {...input, [key]: false}}), /confirm review/);
  await assert.rejects(h.service.signAgreement({token: RAW, input: {...input, reviewedHash: '0'.repeat(64)}}), /current agreement/);
  await assert.rejects(h.service.signAgreement({token: RAW, input: {...input, signerName: 'Another person'}}), /must match/);
});

test('concurrent signing consumes the code once and business data stays locked', async () => {
  const h = await prepared(); await h.service.requestAgreementCode({token: RAW});
  const input = {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, code: '654321', reviewedHash: h.status.agreement.sha256};
  const results = await Promise.allSettled([h.service.signAgreement({token: RAW, input}), h.service.signAgreement({token: RAW, input})]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(h.records.get(challenge).usedAt);
  await assert.rejects(h.service.submitProfile({token: RAW, input: BUSINESS}), /locked/);
  await assert.rejects(h.service.signAgreement({token: RAW, input}), /no agreement/);
});

test('only an admin can review and countersign; stale hash and missing consent are rejected', async () => {
  const h = await signed();
  await assert.rejects(h.service.reviewAgreement({authState: {isAdmin: false}, inviteId: id}), /administrator/);
  await assert.rejects(h.service.countersignAgreement({authState: {}, inviteId: id, input: counter(h.status)}), /administrator/);
  await assert.rejects(h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: {...counter(h.status), reviewedHash: 'f'.repeat(64)}}), /current partner-signed/);
  await assert.rejects(h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: {...counter(h.status), authorizedSigner: false}}), /confirm review/);
  const review = await h.service.reviewAgreement({authState: ADMIN, inviteId: id}); assert.equal(review.agreement.sha256, h.status.agreement.sha256);
});

test('tampered stored PDF cannot be countersigned or activated', async () => {
  const h = await signed(); const path = h.records.get(key).agreement.storagePath;
  const original = h.files.get(path); h.files.set(path, Buffer.from('tampered'));
  await assert.rejects(h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: counter(h.status)}), /could not be verified/);
  h.files.set(path, original); await h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: counter(h.status)});
  h.files.set(h.records.get(key).agreement.storagePath, Buffer.from('tampered')); h.ready();
  await assert.rejects(h.service.activate({authState: ADMIN, inviteId: id}), /could not be verified/);
  assert.equal(h.authUsers.get(h.created.uid).disabled, true);
});

test('executed-copy delivery failure preserves the agreement and can be retried separately', async () => {
  let failing = true;
  const h = await signed({sendEmail: async (mail) => ({accepted: failing && /executed/.test(mail.subject) ? [] : [mail.to]})});
  const result = await h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: counter(h.status)});
  assert.equal(result.emailStatus, 'unknown'); const docHash = h.records.get(key).agreement.sha256;
  failing = false; assert.equal((await h.service.resendExecutedAgreement({authState: ADMIN, inviteId: id})).emailStatus, 'sent');
  assert.equal(h.records.get(key).agreement.sha256, docHash);
});

test('renewing an unsigned invite preserves details and invalidates the old link and old OTP', async () => {
  const h = await prepared(); await h.service.requestAgreementCode({token: RAW});
  const renewed = await h.service.resendInvite({authState: ADMIN, inviteId: id}); const token = new URL(renewed.inviteUrl).searchParams.get('partnerInvite');
  await assert.rejects(h.service.getStatus({token: RAW}), /replaced/);
  const next = await h.service.getStatus({token}); assert.equal(next.agreement.sha256, h.status.agreement.sha256);
  await assert.rejects(h.service.signAgreement({token, input: {...consent, signerName: BUSINESS.signerName, signerTitle: BUSINESS.signerTitle, reviewedHash: next.agreement.sha256, code: '654321'}}), /invalid, expired/);
  assert.equal(h.stripeCalls.filter(c => c.method === 'create').length, 1);
});

test('new Stripe flow metadata routes webhook readiness and production access recovery', async () => {
  const h = await signed(); await h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: counter(h.status)}); h.ready();
  const account = await h.stripe.v2.core.accounts.retrieve(h.records.get(key).payout.accountId);
  assert.equal((await h.service.syncAccountUpdate(account)).ready, true);
  await h.service.activate({authState: ADMIN, inviteId: id});
  h.setNow('2026-12-04T12:02:00Z'); const count = h.mails.length;
  await h.service.requestAccessEmail({username: 'msc', contactEmail: NEW.contactEmail}); assert.equal(h.mails.length, count + 1);
});

test('US signing cannot consume an existing executed or Canadian invite', async () => {
  const h = setup(); await h.service.createInvite({authState: ADMIN, input: INPUT});
  await assert.rejects(h.service.requestAgreementCode({token: RAW}), /Complete your details/);
  h.records.get(key).flow = 'ca_new_agreement_v1';
  await assert.rejects(h.service.submitProfile({token: RAW, input: BUSINESS}), /invalid/);
});

test('full populated PDF and signature record QA artifacts use test markings and preserve source pages', async () => {
  const h = await signed(); await h.service.countersignAgreement({authState: ADMIN, inviteId: id, input: counter(h.status)});
  const agreement = h.records.get(key).agreement;
  const source = h.files.get(agreement.sourceStoragePath), final = h.files.get(agreement.storagePath);
  const original = await PDFDocument.load(source), executed = await PDFDocument.load(final);
  assert.equal(executed.getPageCount(), original.getPageCount() + 2);
  const fixture = await generateUsPartnerAgreement({profile: {...BUSINESS, legalName: 'MSC QA LLC ' + 'Long Legal Company Name '.repeat(10)}, invite: {...NEW, testMode: true}});
  const dir = 'tmp/us-agreement-onboarding-20261209/pdf-qa'; mkdirSync(dir, {recursive: true});
  writeFileSync(`${dir}/source-fixture.pdf`, source); writeFileSync(`${dir}/executed-fixture.pdf`, final); writeFileSync(`${dir}/long-name-test-fixture.pdf`, fixture);
});
