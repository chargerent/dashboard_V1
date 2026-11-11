/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {initializeApp, deleteApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");
const {createDashboardMfa} = require("./dashboardMfa");

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;

test("cancelled authenticator checks resume without resetting code limits", {
  skip: !firestoreHost,
}, async t => {
  assert.match(firestoreHost, /^127\.0\.0\.1:\d+$/);
  const app = initializeApp({projectId: "demo-dashboard-mfa"}, "mfa-retry-test");
  t.after(() => deleteApp(app));
  const db = getFirestore(app);

  async function fixture(name, method = "google") {
    const uid = `retry-${name}`;
    let clock = Date.now();
    let authTime = Math.floor(clock / 1000);
    const profile = {
      active: true,
      loginMfa: {
        required: true, version: name, enrolled: true,
        methods: {[method]: true, ...(method === "google" ? {microsoft: true} : {})},
        email: "fixture@example.test", phone: "+14155550123",
      },
    };
    const profileRef = db.collection("users").doc(uid);
    const state = db.collection("dashboardMfaPrivate").doc(uid);
    await profileRef.set(profile);
    await state.set(method === "google" ? {factor: "YF-fixture", nextStartAt: clock + 60_000} : {});
    const calls = {verify: 0, email: 0, phone: 0};
    const mfa = createDashboardMfa({
      db, now: () => clock,
      emailKey: () => "fixture-email-key-long-enough-for-tests",
      sendEmail: async () => calls.email++,
      verifyService: () => ({
        entities: () => ({challenges: {create: async ({authPayload}) => {
          calls.verify++;
          return {status: authPayload === "654321" ? "approved" : "denied"};
        }}}),
        verifications: {create: async () => {
          calls.phone++;
          return {sid: "VE-fixture"};
        }},
      }),
    });
    const claims = () => ({firebase: {sign_in_provider: "password"}, auth_time: authTime});
    const execute = (data, tokenClaims = claims()) => mfa.execute(data,
        {uid, profile, tokenClaims}, async () => "verified-fixture-token");
    return {
      state, calls, claims, execute,
      start: (selected = method) => execute({action: "start", method: selected}),
      verify: (id, code, selected = method, tokenClaims) =>
        execute({action: "verify", method: selected, challengeId: id, code}, tokenClaims),
      signInAgain: () => {
        clock += 1000;
        authTime = Math.floor(clock / 1000);
      },
      expire: expiresAt => {
        clock = expiresAt + 1;
        authTime = Math.floor(clock / 1000);
      },
    };
  }

  await t.test("cancel and sign in again rebinds the existing challenge", async () => {
    const f = await fixture("cancel");
    const first = await f.start();
    const original = (await f.state.get()).data().attempt;
    const oldClaims = f.claims();
    f.signInAgain();
    const resumed = await f.start();
    assert.equal(resumed.challengeId, first.challengeId);
    const saved = (await f.state.get()).data().attempt;
    assert.equal(saved.expiresAt, original.expiresAt);
    assert.equal(saved.attempts, 0);
    assert.equal(saved.authTime, f.claims().auth_time);
    await assert.rejects(f.verify(first.challengeId, "654321", "google", oldClaims), {code: "permission-denied"});
    assert.equal(f.calls.verify, 0);
    assert.deepEqual(await f.verify(resumed.challengeId, "654321"), {token: "verified-fixture-token"});

    f.signInAgain();
    const fresh = await f.start();
    assert.notEqual(fresh.challengeId, first.challengeId);
    assert.equal((await f.state.get()).data().attempt.used, undefined);
    await assert.rejects(f.verify(first.challengeId, "654321"), {code: "permission-denied"});
    assert.equal(f.calls.verify, 1);
  });

  await t.test("cancel, start over and app switching preserve all five failed guesses", async () => {
    const f = await fixture("attempt-limit");
    const first = await f.start();
    const original = (await f.state.get()).data().attempt;
    for (let i = 0; i < 5; i++) {
      const method = i % 2 ? "microsoft" : "google";
      f.signInAgain();
      const resumed = await f.start(method);
      assert.equal(resumed.challengeId, first.challengeId);
      await assert.rejects(f.verify(resumed.challengeId, "000000", method), {code: "permission-denied"});
      const saved = (await f.state.get()).data().attempt;
      assert.equal(saved.attempts, i + 1);
      assert.equal(saved.expiresAt, original.expiresAt);
    }
    f.signInAgain();
    await assert.rejects(f.start(), {code: "resource-exhausted"});
    await assert.rejects(f.verify(first.challengeId, "654321"), {code: "permission-denied"});
    assert.equal(f.calls.verify, 5);
    f.expire(original.expiresAt);
    const fresh = await f.start();
    assert.notEqual(fresh.challengeId, first.challengeId);
    assert.equal((await f.state.get()).data().attempt.attempts, 0);
  });

  for (const method of ["email", "phone"]) {
    await t.test(`${method} delivery retains the one-minute resend limit`, async () => {
      const f = await fixture(method, method);
      await f.start();
      f.signInAgain();
      await assert.rejects(f.start(), {code: "resource-exhausted"});
      assert.equal(f.calls[method], 1);
    });
  }
});
