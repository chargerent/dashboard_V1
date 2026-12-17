/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {normalizeUsPartnerProfile} = require("./usPartnerOnboarding");
const {setup, RAW, PDF, ADMIN, INPUT, PROFILE} = require("./usPartnerOnboardingTestSupport");

async function activePartner() {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: {...INPUT, sendNotification: false}});
  await s.service.submitProfile({token: RAW, input: PROFILE}); s.ready();
  await s.service.activate({authState: ADMIN, inviteId: invite.id});
  s.setNow('2026-12-04T12:02:00Z'); return {s, invite};
}
test('partner requests a fresh setup link using username and matching contact without changing access', async () => {
  const {s, invite} = await activePartner();
  const before = structuredClone(s.authUsers.get(invite.uid));
  assert.deepEqual(await s.service.requestAccessEmail({username: ' CYNVOE ', contactEmail: ' SUPPORT@EXAMPLE.COM '}), {ok: true});
  assert.equal(s.mails.length, 2); assert.equal(s.mails.at(-1).to, INPUT.contactEmail);
  assert.match(s.mails.at(-1).body, /partner-password.html#code=/);
  assert.deepEqual(s.authUsers.get(invite.uid), before);
});
test('unknown, mismatched and inactive recovery requests have the same response and send no mail', async () => {
  const {s, invite} = await activePartner();
  for (const input of [{username: 'unknown', contactEmail: INPUT.contactEmail}, {username: INPUT.username, contactEmail: 'attacker@example.com'}, {username: '', contactEmail: ''}]) assert.deepEqual(await s.service.requestAccessEmail(input), {ok: true});
  s.records.get('users/' + invite.uid).active = false;
  assert.deepEqual(await s.service.requestAccessEmail(INPUT), {ok: true}); assert.equal(s.mails.length, 1);
});
test('public password recovery rejects test, revoked, disabled and wrong-scope accounts', async () => {
  for (const scenario of ['test', 'revoked', 'disabled', 'claims']) {
    const {s, invite} = await activePartner();
    const record = s.records.get('regionalPartnerOnboardingInvites/' + invite.id);
    if (scenario === 'test') record.testMode = true;
    if (scenario === 'revoked') record.revokedAt = new Date();
    if (scenario === 'disabled') s.authUsers.get(invite.uid).disabled = true;
    if (scenario === 'claims') s.authUsers.get(invite.uid).customClaims.role = 'admin';
    assert.deepEqual(await s.service.requestAccessEmail(INPUT), {ok: true}); assert.equal(s.mails.length, 1);
  }
});
test('concurrent recovery and hourly limits prevent duplicate mail', async () => {
  const {s} = await activePartner();
  await Promise.all([s.service.requestAccessEmail(INPUT), s.service.requestAccessEmail(INPUT)]);
  assert.equal(s.mails.length, 2);
  for (let i = 1; i <= 5; i++) {s.setNow(`2026-12-04T12:${String(2+i*2).padStart(2,'0')}:00Z`); await s.service.requestAccessEmail(INPUT);}
  assert.equal(s.mails.length, 6);
  s.setNow('2026-12-04T13:03:00Z'); await s.service.requestAccessEmail(INPUT); assert.equal(s.mails.length, 7);
});

test("US partner receives the exact executed PDF and preserves the 20% agreement", async () => {
  const s = setup(); const created = await s.service.createInvite({authState: ADMIN, input: INPUT});
  assert.equal(created.notificationStatus, "sent");
  assert.equal(s.authUsers.get(created.uid).disabled, true);
  assert.equal(s.mails[0].attachments.length, 1);
  assert.deepEqual(s.mails[0].attachments[0].content, PDF);
  assert.match(s.mails[0].body, /20%/); assert.doesNotMatch(s.mails[0].body, /Canadian|40%/);
  const status = await s.service.getStatus({token: RAW});
  assert.equal(status.countryCode, "US"); assert.equal(status.currency, "USD"); assert.equal(status.commissionPercent, 20);
  assert.equal(status.agreement.status, "fully_executed");
  assert.equal(JSON.stringify([...s.records]).includes(RAW), false);
});
test("business, Stripe payout, admin approval, and secure password setup complete in order", async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  await assert.rejects(s.service.createPayoutLink({token: RAW}), {code: "failed-precondition"});
  await s.service.submitProfile({token: RAW, input: PROFILE});
  await assert.rejects(s.service.activate({authState: ADMIN, inviteId: invite.id}), {code: "failed-precondition"});
  assert.match((await s.service.createPayoutLink({token: RAW})).url, /^https:\/\/connect.stripe.com\//);
  const link = s.stripeCalls.find((c) => c.method === "link").input.use_case.account_onboarding;
  assert.match(link.return_url, /partnerInvite=b{64}&payout=return$/);
  assert.match(link.refresh_url, /partnerInvite=b{64}&payout=refresh$/);
  await assert.rejects(s.service.activate({authState: ADMIN, inviteId: invite.id}), {code: "failed-precondition"});
  s.ready(); await s.service.getStatus({token: RAW, refreshPayout: true});
  const result = await s.service.activate({authState: ADMIN, inviteId: invite.id});
  assert.equal(result.emailStatus, "sent"); assert.equal(s.authUsers.get(invite.uid).disabled, false);
  assert.match(s.mails.at(-1).body, /partner-password.html#code=test-reset-code/);
  assert.match(s.mails.at(-1).body, /If the link expires/);
  assert.doesNotMatch(s.mails.at(-1).body, /Password:/);
  await assert.rejects(s.service.createPayoutLink({token: RAW}), {code: "failed-precondition"});
});
test("an unsigned or substituted PDF cannot be sent as executed", async () => {
  const s = setup();
  for (const agreement of [{...INPUT.agreement, companySigned: false}, {...INPUT.agreement, sha256: "0".repeat(64)}]) {
    await assert.rejects(s.service.createInvite({authState: ADMIN, input: {...INPUT, agreement}}), {code: "failed-precondition"});
  }
  assert.equal(s.authUsers.size, 0); assert.equal(s.mails.length, 0);
});
test("disabled payout activation and unapproved business risk fail before account creation", async () => {
  for (const config of [{connectOnboardingEnabled: false, businessRiskApproved: true}, {connectOnboardingEnabled: true, businessRiskApproved: false}]) {
    const s = setup(); s.records.set("systemConfig/usRegionalPartnerPayouts", config);
    await assert.rejects(s.service.createInvite({authState: ADMIN, input: INPUT}), {code: "failed-precondition"});
    assert.equal(s.authUsers.size, 0); assert.equal(s.stripeCalls.length, 0);
  }
});
test("test invitations cannot use the live Stripe account", async () => {
  const s = setup(); await assert.rejects(s.service.createInvite({authState: ADMIN, input: {...INPUT, testMode: true}}), {code: "failed-precondition"});
});
test("bank and tax identifiers never enter the partner profile", () => {
  const result = normalizeUsPartnerProfile({...PROFILE, routingNumber: "sensitive", accountNumber: "sensitive", taxNumber: "sensitive", ssn: "sensitive"});
  assert.equal(JSON.stringify(result).includes("sensitive"), false);
  assert.throws(() => normalizeUsPartnerProfile({...PROFILE, state: "ON"}), {code: "invalid-argument"});
});
test("link holder cannot replace the company named in the agreement", async () => {
  const s = setup(); await s.service.createInvite({authState: ADMIN, input: INPUT});
  await assert.rejects(s.service.submitProfile({token: RAW, input: {...PROFILE, legalName: "Other LLC"}}), {code: "invalid-argument"});
});
test("Stripe account ownership is checked before saving or activation", async () => {
  const s = setup(); await s.service.createInvite({authState: ADMIN, input: INPUT}); await s.service.submitProfile({token: RAW, input: PROFILE});
  s.setAccount({id: "acct_unrelated123", metadata: {chargerent_uid: "someone-else"}});
  await assert.rejects(s.service.createPayoutLink({token: RAW}), {code: "permission-denied"});
});
test("invalid, expired, revoked, and Canadian tokens cannot use US endpoints", async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  await assert.rejects(s.service.getStatus({token: "invalid"}), {code: "permission-denied"});
  const path = `regionalPartnerOnboardingInvites/${invite.id}`;
  const original = s.records.get(path);
  for (const [change, code] of [[{expiresAt: new Date("2020-01-01")}, "failed-precondition"], [{revokedAt: new Date()}, "permission-denied"], [{flow: "canadian"}, "permission-denied"]]) {
    s.records.set(path, {...original, ...change}); await assert.rejects(s.service.getStatus({token: RAW}), {code});
  }
});
test("only admins can upload, invite, and activate", async () => {
  const s = setup();
  await assert.rejects(s.service.createInvite({authState: {}, input: INPUT}), {code: "permission-denied"});
  await assert.rejects(s.service.activate({authState: {}, inviteId: "x"}), {code: "permission-denied"});
  await assert.rejects(s.service.uploadExecutedAgreement({authState: {}, input: {}}), {code: "permission-denied"});
});
test("an administrator can verify a prepared invitation before sending it", async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: {...INPUT, sendNotification: false}});
  assert.equal(invite.notificationStatus, "not_sent"); assert.equal(s.mails.length, 0);
  assert.equal((await s.service.getStatus({token: RAW})).commissionPercent, 20);
});
test("live Stripe activation failures preserve the completed profile and explain that Chargerent must act", async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  await s.service.submitProfile({token: RAW, input: PROFILE});
  delete s.records.get(`regionalPartnerOnboardingInvites/${invite.id}`).payout;
  s.stripe.v2.core.accounts.create = async () => {throw Object.assign(new Error('Provider response must remain private'), {type: 'StripeInvalidRequestError', code: 'account_create_activation_required', requestId: 'req_example'});};
  await assert.rejects(s.service.createPayoutLink({token: RAW}), (error) => {
    assert.equal(error.code, 'failed-precondition'); assert.equal(error.safe, true);
    assert.match(error.message, /Chargerent to finish Stripe activation/);
    assert.match(error.message, /business details are saved/);
    assert.doesNotMatch(error.message, /Provider response/); return true;
  });
  const status = await s.service.getStatus({token: RAW});
  assert.equal(status.profileStatus, 'complete'); assert.equal(status.payout.status, 'not_started');
  assert.equal(s.authUsers.get(invite.uid).disabled, true);
});
test("verified US Stripe webhook updates readiness without enabling dashboard access", async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  await s.service.submitProfile({token: RAW, input: PROFILE}); await s.service.createPayoutLink({token: RAW});
  const summary = await s.service.syncAccountUpdate({id: 'acct_partner123', object: 'v2.core.account', livemode: true, identity: {country: 'US'}, applied_configurations: ['recipient'], requirements: {entries: []}, configuration: {recipient: {capabilities: {stripe_balance: {stripe_transfers: {status: 'active'}, payouts: {status: 'active'}}}}}, metadata: {chargerent_uid: invite.uid, chargerent_client_id: 'CYNVOE', chargerent_flow: 'us_existing_agreement_v1'}});
  assert.equal(summary.ready, true); assert.equal(s.authUsers.get(invite.uid).disabled, true);
});

test('a live Stripe activation failure prevents invitation email and rolls back the unused Auth account', async () => {
  const s = setup();
  s.stripe.v2.core.accounts.create = async () => {throw Object.assign(new Error('Not activated'), {code: 'account_create_activation_required', type: 'StripeInvalidRequestError'});};
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: INPUT}), (error) => error.code === 'failed-precondition' && /No invitation was sent/.test(error.message));
  assert.equal(s.mails.length, 0); assert.equal(s.authUsers.size, 0);
  assert.equal([...s.records.keys()].some((key) => key.startsWith('users/') || key.startsWith('regionalPartnerOnboardingInvites/')), false);
});
test('two US partners get separate Auth and Stripe accounts with their own agreed commission', async () => {
  const s = setup();
  const one = await s.service.createInvite({authState: ADMIN, input: INPUT});
  const two = await s.service.createInvite({authState: ADMIN, input: {...INPUT, username: 'second.partner', clientId: 'SECOND', contactEmail: 'second@example.com', commissionPercent: 15}});
  assert.notEqual(one.uid, two.uid); assert.notEqual(one.id, two.id);
  const first = s.records.get(`regionalPartnerOnboardingInvites/${one.id}`), second = s.records.get(`regionalPartnerOnboardingInvites/${two.id}`);
  assert.notEqual(first.payout.accountId, second.payout.accountId); assert.equal(second.commissionPercent, 15);
  assert.equal(s.authUsers.get(two.uid).disabled, true); assert.equal(s.authUsers.get(two.uid).customClaims.clientId, 'SECOND');
  assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 2);
});
test('duplicate contact emails are blocked before a second Auth or payout account is created', async () => {
  const s = setup(); await s.service.createInvite({authState: ADMIN, input: INPUT});
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: {...INPUT, username: 'duplicate', clientId: 'OTHER'}}), {code: 'already-exists'});
  assert.equal(s.authUsers.size, 1); assert.equal(s.mails.length, 1); assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 1);
});
test('an expired invitation can be replaced without losing profile, terms, or the existing payout account', async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  await s.service.submitProfile({token: RAW, input: PROFILE});
  const original = s.records.get(`regionalPartnerOnboardingInvites/${invite.id}`);
  s.setNow('2027-01-08T12:00:00Z');
  await assert.rejects(s.service.getStatus({token: RAW}), {code: 'failed-precondition'});
  const renewed = await s.service.resendInvite({authState: ADMIN, inviteId: invite.id});
  const nextToken = new URL(renewed.inviteUrl).searchParams.get('partnerInvite');
  assert.notEqual(nextToken, RAW); assert.equal(renewed.uid, invite.uid); assert.equal(renewed.notificationStatus, 'sent');
  await assert.rejects(s.service.getStatus({token: RAW}), (error) => /most recent/.test(error.message));
  const status = await s.service.getStatus({token: nextToken});
  assert.equal(status.profileStatus, 'complete'); assert.equal(status.profile.legalName, PROFILE.legalName); assert.equal(status.commissionPercent, 20);
  assert.equal(s.records.get(`regionalPartnerOnboardingInvites/${renewed.id}`).payout.accountId, original.payout.accountId);
  assert.equal(s.authUsers.size, 1); assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 1);
  assert.deepEqual(s.mails.at(-1).attachments[0].content, PDF);
});
test('SMTP acceptance must include the partner and a fresh invitation recovers delivery without duplicate accounts', async () => {
  let accept = false;
  const s = setup({sendEmail: async (mail) => ({accepted: accept ? [mail.to] : ['someone-else@example.com'], rejected: accept ? [] : [mail.to]})});
  const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  assert.equal(invite.notificationStatus, 'unknown'); accept = true;
  const renewed = await s.service.resendInvite({authState: ADMIN, inviteId: invite.id});
  assert.equal(renewed.notificationStatus, 'sent'); assert.equal(s.authUsers.size, 1); assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 1);
});
test('concurrent and repeated activation does not send duplicate access emails', async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: {...INPUT, sendNotification: false}});
  await s.service.submitProfile({token: RAW, input: PROFILE}); s.ready();
  const results = await Promise.allSettled([s.service.activate({authState: ADMIN, inviteId: invite.id}), s.service.activate({authState: ADMIN, inviteId: invite.id})]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  for (const result of results) if (result.status === 'rejected') assert.equal(result.reason.code, 'resource-exhausted');
  assert.equal(s.mails.length, 1);
  const repeated = await s.service.activate({authState: ADMIN, inviteId: invite.id});
  assert.equal(repeated.alreadyActive, true); assert.equal(s.mails.length, 1);
});
test('an unconfirmed access email can be resent with a cooldown and unchanged account permissions', async () => {
  let accept = false;
  const s = setup({sendEmail: async (mail) => ({accepted: accept ? [mail.to] : [], rejected: accept ? [] : [mail.to]})});
  const invite = await s.service.createInvite({authState: ADMIN, input: {...INPUT, sendNotification: false}});
  await s.service.submitProfile({token: RAW, input: PROFILE}); s.ready();
  assert.equal((await s.service.activate({authState: ADMIN, inviteId: invite.id})).emailStatus, 'unknown');
  await assert.rejects(s.service.resendAccessEmail({authState: ADMIN, inviteId: invite.id}), {code: 'resource-exhausted'});
  s.setNow('2026-12-04T12:01:01Z'); accept = true;
  assert.equal((await s.service.resendAccessEmail({authState: ADMIN, inviteId: invite.id})).emailStatus, 'sent');
  assert.equal(s.authUsers.get(invite.uid).disabled, false); assert.equal(s.authUsers.get(invite.uid).customClaims.role, 'partner');
  await assert.rejects(s.service.resendInvite({authState: ADMIN, inviteId: invite.id}), {code: 'failed-precondition'});
});
test('test, revoked, or incorrectly scoped partner accounts cannot be activated', async () => {
  for (const scenario of ['test', 'revoked', 'claims']) {
    const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: {...INPUT, sendNotification: false}});
    await s.service.submitProfile({token: RAW, input: PROFILE}); s.ready();
    const record = s.records.get(`regionalPartnerOnboardingInvites/${invite.id}`);
    if (scenario === 'test') record.testMode = true;
    if (scenario === 'revoked') record.revokedAt = new Date();
    if (scenario === 'claims') s.authUsers.get(invite.uid).customClaims.role = 'admin';
    await assert.rejects(s.service.activate({authState: ADMIN, inviteId: invite.id}));
    assert.equal(s.authUsers.get(invite.uid).disabled, true); assert.equal(s.mails.length, 0);
  }
});
test('reopening Stripe setup reuses the recipient and keeps safe return and refresh URLs', async () => {
  const s = setup(); await s.service.createInvite({authState: ADMIN, input: INPUT}); await s.service.submitProfile({token: RAW, input: PROFILE});
  await s.service.createPayoutLink({token: RAW}); await s.service.createPayoutLink({token: RAW});
  assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 1);
  const links = s.stripeCalls.filter((c) => c.method === 'link'); assert.equal(links.length, 3);
  assert.equal(links[0].input.account, links[1].input.account);
  assert.equal(new URL(links[1].input.use_case.account_onboarding.refresh_url).searchParams.get('partnerInvite'), RAW);
});
test('webhook updates cannot overwrite an activation that finishes after the profile read', async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  let reads = 0; const originalCollection = s.db.collection;
  s.db.collection = (name) => {const collection = originalCollection(name); if (name !== 'users') return collection; return {...collection, doc: (id) => {const ref = collection.doc(id); return {...ref, get: async () => {const snapshot = await ref.get(); if (++reads === 2) {const user = s.records.get(ref.path); user.active = true; user.regionalPartner.onboarding.status = 'activated';} return snapshot;}};}};};
  await s.service.syncAccountUpdate({id: 'acct_partner123', object: 'v2.core.account', livemode: true, identity: {country: 'US'}, applied_configurations: ['recipient'], requirements: {entries: []}, configuration: {recipient: {capabilities: {stripe_balance: {stripe_transfers: {status: 'active'}, payouts: {status: 'active'}}}}}, metadata: {chargerent_uid: invite.uid, chargerent_client_id: 'CYNVOE', chargerent_flow: 'us_existing_agreement_v1'}});
  const user = s.records.get(`users/${invite.uid}`); assert.equal(user.active, true); assert.equal(user.regionalPartner.onboarding.status, 'activated'); assert.equal(user.regionalPartner.payout.ready, true);
});

test('resend actions require an administrator and blank commission never silently becomes zero', async () => {
  const s = setup(); const invite = await s.service.createInvite({authState: ADMIN, input: INPUT});
  const count = s.mails.length;
  await assert.rejects(s.service.resendInvite({authState: {uid: invite.uid}, inviteId: invite.id}), {code: 'permission-denied'});
  await assert.rejects(s.service.resendAccessEmail({authState: {uid: invite.uid}, inviteId: invite.id}), {code: 'permission-denied'});
  for (const commissionPercent of ['', '  ', null]) await assert.rejects(s.service.createInvite({authState: ADMIN, input: {...INPUT, commissionPercent}}), {code: 'invalid-argument'});
  assert.equal(s.mails.length, count); assert.equal(s.authUsers.size, 1);
});

test('a failed profile commit can recover the same Auth and Stripe account on retry', async () => {
  const s = setup(); const originalBatch = s.db.batch; let failCommit = true;
  s.db.batch = () => {const batch = originalBatch(); return {...batch, commit: async () => {if (failCommit) {failCommit = false; throw new Error('Temporary Firestore failure');} return batch.commit();}};};
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: INPUT}), {code: 'unavailable'});
  assert.equal(s.mails.length, 0); assert.equal(s.authUsers.size, 1); assert.equal(s.authUsers.get('us-partner-CYNVOE').disabled, true);
  const recovered = await s.service.createInvite({authState: ADMIN, input: INPUT});
  assert.equal(recovered.notificationStatus, 'sent'); assert.equal(s.authUsers.size, 1);
  assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 1);
  assert.equal(s.records.get(`regionalPartnerOnboardingInvites/${recovered.id}`).payout.accountId, 'acct_partner123');
});
test('incomplete-account recovery cannot substitute another agreement or commission', async () => {
  const s = setup(); const originalBatch = s.db.batch;
  s.db.batch = () => ({...originalBatch(), commit: async () => {throw new Error('Temporary Firestore failure');}});
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: INPUT}), {code: 'unavailable'});
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: {...INPUT, commissionPercent: 40}}), {code: 'already-exists'});
  assert.equal(s.mails.length, 0); assert.equal(s.authUsers.size, 1); assert.equal(s.stripeCalls.filter((c) => c.method === 'create').length, 1);
});

test('a hosted Stripe-link failure prevents invitation mail and safely reuses the draft on retry', async () => {
  const s = setup(); const original = s.stripe.v2.core.accountLinks.create; let failLink = true;
  s.stripe.v2.core.accountLinks.create = async (input) => {if (failLink) throw new Error('Stripe link unavailable'); return original(input);};
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: INPUT}), {code: 'unavailable'});
  assert.equal(s.mails.length, 0); assert.equal(s.authUsers.size, 1); failLink = false;
  const recovered = await s.service.createInvite({authState: ADMIN, input: INPUT}); assert.equal(recovered.notificationStatus, 'sent');
  assert.equal(s.stripeCalls.filter((call) => call.method === 'create').length, 1);
});
test('an unsafe hosted payout URL is rejected before any invitation email is sent', async () => {
  const s = setup(); s.stripe.v2.core.accountLinks.create = async () => ({url: 'https://connect.stripe.com.example.test/attack'});
  await assert.rejects(s.service.createInvite({authState: ADMIN, input: INPUT}), {code: 'unavailable'});
  assert.equal(s.mails.length, 0); assert.equal([...s.records.keys()].some((key) => key.startsWith('regionalPartnerOnboardingInvites/')), false);
});
