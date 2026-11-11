/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {initializeApp, deleteApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {getFirestore} = require("firebase-admin/firestore");
const {createDashboardMfa, dashboardMfaSatisfied, requireDashboardMfa} = require("./dashboardMfa");

test("a verified custom session must match the current policy version", () => {
  const profile = {loginMfa: {required: true, version: "current"}};
  assert.equal(dashboardMfaSatisfied({}, {}), true);
  for (const token of [
    {firebase: {sign_in_provider: "password"}, dashboardMfaVersion: "current"},
    {firebase: {sign_in_provider: "custom"}, dashboardMfaVersion: "old"},
    {firebase: {sign_in_provider: "custom"}},
  ]) assert.throws(() => requireDashboardMfa(profile, token), {code: "permission-denied"});
  requireDashboardMfa(profile, {firebase: {sign_in_provider: "custom"}, dashboardMfaVersion: "current"});
});

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;

test("Disney enrollment and sessions, plus email and phone verification", {
  skip: !firestoreHost || !authHost,
}, async t => {
  for (const host of [firestoreHost, authHost]) assert.match(host, /^127\.0\.0\.1:\d+$/);
  const projectId = "demo-dashboard-mfa";
  const app = initializeApp({projectId});
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const auth = getAuth(app);
  const password = "Local-MFA-test-password";
  const email = "disney@auth.example.test";
  const {uid} = await auth.createUser({email, password});
  await auth.setCustomUserClaims(uid, {role: "user", clientId: "DISNEYPARIS"});
  const profile = db.collection("users").doc(uid);
  await profile.set({username: "disney", active: true, role: "user", clientId: "DISNEYPARIS"});
  await db.collection("kiosks").doc("fixture").set({info: {client: "DISNEYPARIS"}});
  const identity = async (action, body) => {
    const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=fake-api-key`, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({...body, returnSecureToken: true}),
    });
    assert.equal(response.status, 200);
    return (await response.json()).idToken;
  };
  const passwordToken = await identity("signInWithPassword", {email, password});
  const access = (token, path) => fetch(
      `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/${path}`,
      {headers: {Authorization: `Bearer ${token}`}},
  ).then(response => response.status);
  assert.equal(await access(passwordToken, "kiosks/fixture"), 200);

  let sentEmail = "";
  let clock = Date.now();
  const service = {
    entities: Object.assign(() => ({
      newFactors: {create: async () => ({sid: "YF-demo", binding: {uri: "otpauth://totp/Chargerent?secret=JBSWY3DPEHPK3PXP"}})},
      factors: () => ({update: async ({authPayload}) => ({status: authPayload === "123456" ? "verified" : "unverified"})}),
      challenges: {create: async ({authPayload}) => ({status: authPayload === "654321" ? "approved" : "denied"})},
    }), {create: async () => {}}),
    verifications: {create: async () => ({sid: "VE-demo"})},
    verificationChecks: {create: async ({verificationSid, code}) => ({
      status: verificationSid === "VE-demo" && code === "123456" ? "approved" : "pending",
    })},
  };
  const mfa = createDashboardMfa({
    db, auth, verifyService: () => service, now: () => clock,
    emailKey: () => "emulator-fixture-key-long-enough-for-tests",
    sendEmail: async ({body}) => {
      sentEmail = body.match(/\b\d{6}\b/)[0];
    },
  });
  const passwordClaims = await auth.verifyIdToken(passwordToken, true);
  const issue = (issuer, id, version) => issuer.createCustomToken(id, {dashboardMfaVersion: version});
  const execute = async data => mfa.execute(data, {uid, profile: (await profile.get()).data(), tokenClaims: passwordClaims}, issue);
  const adminUid = "fixture-admin";
  const google = await mfa.manage({uid, methods: {google: true}}, adminUid);
  assert.equal(google.policy.methods.microsoft, false);
  assert.equal(await access(passwordToken, "kiosks/fixture"), 403);
  assert.equal(await access(passwordToken, `users/${uid}`), 403);
  assert.deepEqual(await execute({action: "status"}), {required: true, methods: ["google"], enrolled: false});
  await assert.rejects(execute({action: "start", method: "google", setupCode: "wrong"}), {code: "permission-denied"});
  const started = await execute({action: "start", method: "google", setupCode: google.setupCode});
  assert.match(started.setupImage, /^data:image\/png;base64,/);
  const verify = (method, challengeId, code) => execute({action: "verify", method, challengeId, code});
  await assert.rejects(verify("google", started.challengeId, "000000"), {code: "permission-denied"});
  const enrolled = await verify("google", started.challengeId, "123456");
  const approvedToken = await identity("signInWithCustomToken", {token: enrolled.token});
  assert.equal(await access(approvedToken, "kiosks/fixture"), 200);
  assert.equal(await access(approvedToken, `dashboardMfaPrivate/${uid}`), 403);
  await assert.rejects(verify("google", started.challengeId, "123456"), {code: "permission-denied"});
  assert.equal((await execute({action: "status"})).enrolled, true);

  clock += 60_001;
  const next = await execute({action: "start", method: "google"});
  assert.equal(next.setupImage, undefined);
  await verify("google", next.challengeId, "654321");
  const reset = await mfa.manage({uid, methods: {google: true}, reset: true}, adminUid);
  assert.match(reset.setupCode, /^[a-f0-9]{32}$/);
  assert.equal(await access(approvedToken, "kiosks/fixture"), 403);
  await assert.rejects(execute({action: "start", method: "google", setupCode: google.setupCode}), {code: "permission-denied"});

  await mfa.manage({uid, methods: {email: true}, email: "mfa@example.test"}, adminUid);
  const mail = await execute({action: "start", method: "email"});
  assert.match(sentEmail, /^\d{6}$/);
  await verify("email", mail.challengeId, sentEmail);
  await mfa.manage({uid, methods: {phone: true}, phone: "+14155550123"}, adminUid);
  const sms = await execute({action: "start", method: "phone"});
  await verify("phone", sms.challengeId, "123456");
  await mfa.manage({uid, methods: {}}, adminUid);
  assert.equal(await access(passwordToken, "kiosks/fixture"), 200);

  const primary = db.collection("users").doc("primary-admin");
  await primary.set({username: "chargerent", role: "admin"});
  await assert.rejects(mfa.manage({uid: primary.id, methods: {google: true}}, adminUid), {
    code: "failed-precondition",
  });
  await profile.update({username: "arthur", role: "admin"});
  await auth.setCustomUserClaims(uid, {role: "admin", clientId: "DISNEYPARIS"});
  const adminPasswordToken = await identity("signInWithPassword", {email, password});
  assert.equal(await access(adminPasswordToken, `users/${primary.id}`), 200);
  await assert.rejects(mfa.manage({uid, methods: {google: true}}, uid), {code: "invalid-argument"});
  const adminEnrollment = await mfa.manage({uid, methods: {google: true}}, adminUid);
  assert.equal(adminEnrollment.policy.methods.google, true);
  assert.match(adminEnrollment.setupCode, /^[a-f0-9]{32}$/);
  assert.equal(await access(adminPasswordToken, `users/${primary.id}`), 403);
  const qr = await mfa.manage({uid, showQr: true}, adminUid);
  assert.match(qr.setupImage, /^data:image\/png;base64,/);
  assert.match(qr.setupKey, /^[A-Z2-7]+$/);
  assert.equal(qr.policy.version, adminEnrollment.policy.version);
  assert.equal((await execute({action: "status"})).prepared, true);
  await assert.rejects(mfa.manage({uid, showQr: true}, adminUid), {code: "resource-exhausted"});
  const prepared = await execute({action: "start", method: "google"});
  assert.equal(prepared.setupImage, undefined);
  await verify("google", prepared.challengeId, "123456");
  assert.equal((await profile.get()).data().loginMfa.enrolled, true);
  await assert.rejects(mfa.manage({uid, showQr: true}, adminUid), {code: "failed-precondition"});
});
