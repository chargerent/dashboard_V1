const {createHash, createHmac, randomBytes, randomInt, timingSafeEqual} = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const QRCode = require("qrcode");

const METHODS = ["google", "microsoft", "email", "phone"];
const CHALLENGE_MS = 5 * 60 * 1000;
const SETUP_MS = 30 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const randomId = () => randomBytes(16).toString("hex");
const digest = value => createHash("sha256").update(value).digest("hex");
const equal = (left, right) => typeof left === "string" &&
  left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const appMethod = method => method === "google" || method === "microsoft";

function dashboardMfaSatisfied(profile, claims) {
  const policy = profile?.loginMfa;
  return policy?.required !== true || (
    typeof policy.version === "string" &&
    claims?.firebase?.sign_in_provider === "custom" &&
    claims.dashboardMfaVersion === policy.version
  );
}

function requireDashboardMfa(profile, claims) {
  if (!dashboardMfaSatisfied(profile, claims)) {
    throw new HttpsError("permission-denied", "Complete dashboard two-factor authentication.");
  }
}

function getMethods(profile) {
  return METHODS.filter(method => profile?.loginMfa?.methods?.[method] === true);
}

function createDashboardMfa({db, auth, verifyService, sendEmail, emailKey, now = Date.now}) {
  const refs = uid => ({
    profile: db.collection("users").doc(uid),
    state: db.collection("dashboardMfaPrivate").doc(uid),
  });

  function emailDigest(uid, id, code) {
    const key = emailKey();
    if (!key || key.length < 32) throw new HttpsError("failed-precondition", "Email verification is unavailable.");
    return createHmac("sha256", key).update(JSON.stringify([uid, id, code])).digest("hex");
  }

  async function providerCall(action) {
    try {
      return await action();
    } catch (error) {
      if (error?.status === 404 || error?.status === 400) {
        throw new HttpsError("permission-denied", "The code was rejected. Check it and try again.");
      }
      throw new HttpsError("unavailable", "Verification is temporarily unavailable.");
    }
  }

  async function createAppFactor(uid) {
    return providerCall(async () => {
      const service = verifyService();
      const identity = digest(uid);
      try {
        await service.entities.create({identity});
      } catch (error) {
        if (error.status !== 409 && error.code !== 54300) throw error;
      }
      const created = await service.entities(identity).newFactors.create({
        friendlyName: "Chargerent Dashboard", factorType: "totp",
      });
      return {
        factor: created.sid,
        setupKey: new URL(created.binding.uri).searchParams.get("secret"),
        setupImage: await QRCode.toDataURL(created.binding.uri),
      };
    });
  }

  async function manage(data, adminUid) {
    const uid = String(data.uid || "");
    if (!/^[\w-]{1,128}$/.test(uid) || uid === adminUid) {
      throw new HttpsError("invalid-argument", "Select another dashboard account.");
    }
    const {profile, state} = refs(uid);
    const setupCode = randomId();
    const managed = await db.runTransaction(async tx => {
      const [profileSnap, stateSnap] = await tx.getAll(profile, state);
      if (!profileSnap.exists) throw new HttpsError("not-found", "Account not found.");
      const account = profileSnap.data();
      if (String(account.username || "").trim().toLowerCase() === "chargerent") {
        throw new HttpsError("failed-precondition", "The primary Chargerent account cannot be configured here.");
      }
      const previous = account.loginMfa || {};
      const current = stateSnap.data() || {};
      if (data.showQr === true) {
        if (account.active === false || !previous.required ||
          !(previous.methods?.google || previous.methods?.microsoft)) {
          throw new HttpsError("failed-precondition", "Enable an authenticator method before generating its QR code.");
        }
        if (current.factor || previous.enrolled) {
          throw new HttpsError("failed-precondition", "Reset the enrolled authenticator before generating a new QR code.");
        }
        if (current.nextQrAt > now()) {
          throw new HttpsError("resource-exhausted", "Wait one minute before generating another QR code.");
        }
        const qrRequest = randomId();
        const expiresAt = now() + SETUP_MS;
        tx.set(state, {qrRequest, nextQrAt: now() + COOLDOWN_MS,
          attempt: null, preparedFactor: null, preparedExpiresAt: null, updatedBy: adminUid},
        {mergeFields: ["qrRequest", "nextQrAt", "attempt", "preparedFactor", "preparedExpiresAt", "updatedBy"]});
        return {policy: previous, qrRequest, expiresAt};
      }
      const methods = Object.fromEntries(METHODS.map(method => [method, data.methods?.[method] === true]));
      const required = Object.values(methods).includes(true);
      const email = methods.email ? String(data.email || "").trim().toLowerCase() : "";
      const phone = methods.phone ? String(data.phone || "").trim() : "";
      if (methods.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new HttpsError("invalid-argument", "Enter a valid verification email address.");
      }
      if (methods.phone && !/^\+[1-9]\d{7,14}$/.test(phone)) {
        throw new HttpsError("invalid-argument", "Enter the phone number in international format, such as +14155550123.");
      }
      const changed = previous.required !== required ||
        METHODS.some(method => Boolean(previous.methods?.[method]) !== methods[method]) ||
        previous.email !== email || previous.phone !== phone;
      if (!changed && !data.reset && !data.newSetupCode) return {policy: previous};

      const canEnroll = methods.google || methods.microsoft;
      const factor = canEnroll && !data.reset ? current.factor : null;
      if (data.newSetupCode && !changed && factor) {
        throw new HttpsError("failed-precondition", "Use Reset enrollment to replace an enrolled authenticator.");
      }
      const policy = {required, methods, email, phone, version: randomId(), enrolled: Boolean(factor)};
      const needsCode = canEnroll && !factor;
      tx.update(profile, {loginMfa: policy});
      tx.set(state, {
        factor: factor || null,
        setupHash: needsCode ? digest(setupCode) : null,
        setupExpiresAt: needsCode ? now() + SETUP_MS : null,
        updatedBy: adminUid,
      });
      return {policy, ...(needsCode ? {setupCode} : {})};
    });
    if (!managed.qrRequest) return managed;

    const created = await createAppFactor(uid);
    await db.runTransaction(async tx => {
      const [profileSnap, stateSnap] = await tx.getAll(profile, state);
      const saved = stateSnap.data() || {};
      if (!profileSnap.exists || profileSnap.data().active === false ||
        profileSnap.data().loginMfa?.version !== managed.policy.version ||
        saved.qrRequest !== managed.qrRequest || saved.factor || managed.expiresAt <= now()) {
        throw new HttpsError("failed-precondition", "Enrollment settings changed. Generate a fresh QR code.");
      }
      tx.update(state, {
        preparedFactor: created.factor, preparedExpiresAt: managed.expiresAt,
        qrRequest: null, attempt: null, setupHash: null, setupExpiresAt: null,
      });
    });
    return {policy: managed.policy, setupImage: created.setupImage,
      setupKey: created.setupKey, expiresAt: managed.expiresAt};
  }

  function checkPasswordSession(profile, claims) {
    if (profile.active === false || claims.firebase?.sign_in_provider !== "password" ||
      !Number.isInteger(claims.auth_time) || now() - claims.auth_time * 1000 >= SETUP_MS) {
      throw new HttpsError("unauthenticated", "Sign in again to continue.");
    }
  }

  async function execute(data, {uid, profile, tokenClaims}, issueToken) {
    const policy = profile.loginMfa;
    const methods = getMethods(profile);
    if (data.action === "status") {
      if (dashboardMfaSatisfied(profile, tokenClaims)) return {required: false};
      checkPasswordSession(profile, tokenClaims);
      const saved = (await refs(uid).state.get()).data() || {};
      const prepared = Boolean(saved.preparedFactor && saved.preparedExpiresAt > now());
      return {required: true, methods, enrolled: policy.enrolled === true, ...(prepared ? {prepared} : {})};
    }
    checkPasswordSession(profile, tokenClaims);
    if (policy?.required !== true || !methods.includes(data.method)) {
      throw new HttpsError("permission-denied", "This verification method is unavailable.");
    }
    const {method} = data;
    const {profile: profileRef, state} = refs(uid);

    async function checkedState(tx) {
      const [latest, saved] = await tx.getAll(profileRef, state);
      if (!latest.exists || latest.data().active === false ||
        latest.data().loginMfa?.version !== policy.version) {
        throw new HttpsError("failed-precondition", "Login settings changed. Sign in again.");
      }
      return saved.data() || {};
    }

    if (data.action === "start") {
      const id = randomId();
      const startedAt = now();
      const code = method === "email" ? String(randomInt(100000, 1000000)) : "";
      const attempt = await db.runTransaction(async tx => {
        const saved = await checkedState(tx);
        const enrolledApp = appMethod(method) && Boolean(saved.factor);
        const current = saved.attempt;
        if (enrolledApp && current && appMethod(current.method) && !current.enrollment &&
          current.factor === saved.factor && !current.used && current.expiresAt > startedAt) {
          if (current.attempts >= MAX_ATTEMPTS) {
            const seconds = Math.ceil((current.expiresAt - startedAt) / 1000);
            throw new HttpsError("resource-exhausted", `Too many incorrect codes. Try again in ${seconds} seconds.`);
          }
          // Cancellation must not reset the expiry or the failed-code budget.
          const resumed = {...current, method, authTime: tokenClaims.auth_time, ready: true};
          tx.update(state, {attempt: resumed});
          return resumed;
        }
        if (!enrolledApp && saved.nextStartAt > startedAt) {
          throw new HttpsError("resource-exhausted", "Wait one minute before requesting another code.");
        }
        const enrollment = appMethod(method) && !saved.factor;
        const prepared = enrollment && saved.preparedFactor && saved.preparedExpiresAt > startedAt;
        if (enrollment && !prepared && (saved.setupExpiresAt <= startedAt ||
          !equal(saved.setupHash, digest(String(data.setupCode || "").trim())))) {
          throw new HttpsError("permission-denied", "Ask your administrator for a valid setup code.");
        }
        const attempt = {
          id, method, enrollment, authTime: tokenClaims.auth_time,
          expiresAt: prepared ? Math.min(startedAt + CHALLENGE_MS, saved.preparedExpiresAt) : startedAt + CHALLENGE_MS,
          attempts: 0, ready: enrolledApp, ...(saved.factor && appMethod(method) ? {factor: saved.factor} : {}),
          ...(prepared ? {factor: saved.preparedFactor} : {}),
          ...(code ? {emailHash: emailDigest(uid, id, code)} : {}),
        };
        const changes = {attempt};
        if (!enrolledApp) changes.nextStartAt = startedAt + COOLDOWN_MS;
        tx.set(state, changes, {mergeFields: Object.keys(changes)});
        return attempt;
      });
      if (attempt.ready) return {challengeId: attempt.id};

      let setupImage, setupKey, factor, verificationSid;
      if (attempt.enrollment && !attempt.factor) {
        ({factor, setupKey, setupImage} = await createAppFactor(uid));
      } else if (method === "phone") {
        const sent = await providerCall(() => verifyService().verifications.create({to: policy.phone, channel: "sms"}));
        verificationSid = sent.sid;
      } else if (method === "email") {
        await providerCall(() => sendEmail({
          to: policy.email,
          subject: "Chargerent dashboard verification code",
          body: `Your sign-in code is ${code}. It expires in five minutes.`,
        }));
      }

      await db.runTransaction(async tx => {
        const saved = await checkedState(tx);
        if (saved.attempt?.id !== id) throw new HttpsError("failed-precondition", "Request a fresh verification code.");
        tx.update(state, {attempt: {...saved.attempt, ready: true,
          ...(factor ? {factor} : {}), ...(verificationSid ? {verificationSid} : {})}});
      });
      return {challengeId: id, ...(setupImage ? {setupImage, setupKey} : {})};
    }

    if (data.action !== "verify" || !/^\d{6}$/.test(String(data.code || ""))) {
      throw new HttpsError("invalid-argument", "Enter a six-digit verification code.");
    }
    const code = String(data.code);
    const attempt = await db.runTransaction(async tx => {
      const saved = await checkedState(tx);
      const current = saved.attempt;
      if (!current?.ready || current.id !== data.challengeId || current.method !== method ||
        current.authTime !== tokenClaims.auth_time || current.expiresAt <= now() ||
        current.used || current.attempts >= MAX_ATTEMPTS) {
        throw new HttpsError("permission-denied", "Request a fresh verification code.");
      }
      tx.update(state, {"attempt.attempts": current.attempts + 1});
      return current;
    });

    let approved;
    if (appMethod(method)) {
      const entity = verifyService().entities(digest(uid));
      approved = attempt.enrollment ?
        (await providerCall(() => entity.factors(attempt.factor).update({authPayload: code}))).status === "verified" :
        (await providerCall(() => entity.challenges.create({factorSid: attempt.factor, authPayload: code}))).status === "approved";
    } else if (method === "phone") {
      approved = (await providerCall(() => verifyService().verificationChecks.create({
        verificationSid: attempt.verificationSid, code,
      }))).status === "approved";
    } else {
      approved = equal(attempt.emailHash, emailDigest(uid, attempt.id, code));
    }
    if (!approved) throw new HttpsError("permission-denied", "The code was rejected. Check it and try again.");

    await db.runTransaction(async tx => {
      const saved = await checkedState(tx);
      if (saved.attempt?.id !== attempt.id || saved.attempt.used || saved.attempt.expiresAt <= now()) {
        throw new HttpsError("permission-denied", "Request a fresh verification code.");
      }
      tx.update(state, {"attempt.used": true, ...(attempt.enrollment ?
        {factor: attempt.factor, setupHash: null, setupExpiresAt: null,
          preparedFactor: null, preparedExpiresAt: null, qrRequest: null} : {})});
      if (attempt.enrollment) tx.update(profileRef, {"loginMfa.enrolled": true});
    });
    return {token: await issueToken(auth, uid, policy.version)};
  }

  return {manage, execute};
}

module.exports = {createDashboardMfa, dashboardMfaSatisfied, requireDashboardMfa};
