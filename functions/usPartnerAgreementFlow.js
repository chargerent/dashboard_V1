/* eslint-env node */
const crypto = require("node:crypto");
const {generateUsPartnerAgreement, appendUsAgreementSignature, VERSION, TITLE, LOSS_COST_VERSION} = require("./usPartnerAgreementTemplate");
const {normalizeCommissionTerms, POLICY_VERSION} = require('./partnerCommissionPolicy.mjs');
const NEW_FLOW = "us_new_agreement_v1";
const clean = (v, max = 300) => typeof v === "string" ? v.trim().slice(0, max) : "";
const hash = (v) => crypto.createHash("sha256").update(v).digest("hex");
const fail = (code, message) => Object.assign(new Error(message), {code, safe: true});
const ms = (v) => v?.toMillis ? v.toMillis() : new Date(v).getTime();
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function createUsPartnerAgreementFlow({db, bucket, load, userFor, adminTarget, publicStatus, deliverEmail, timestamp, now, getOtpSecret, generateCode = () => String(crypto.randomInt(100000, 1000000))}) {
  const challengeFor = (id) => db.collection("regionalPartnerAgreementChallenges").doc(id);
  function checkCurrent(current, original) {
    if (current.flow !== NEW_FLOW || current.revokedAt || ms(current.expiresAt) < now().getTime() ||
        current.uid !== original.uid || current.agreement?.sha256 !== original.agreement?.sha256) throw fail("failed-precondition", "This agreement or invitation changed. Refresh before continuing.");
  }
  const savePdf = async (invite, buffer) => {
    const sha256 = hash(buffer);
    const storagePath = `regional-partners/us-agreements/${invite.uid}/${sha256}.pdf`;
    await bucket.file(storagePath).save(buffer, {resumable: false, metadata: {contentType: "application/pdf", cacheControl: "private, no-store"}});
    return {storagePath, sha256};
  };
  const download = async (agreement) => {
    const [buffer] = await bucket.file(agreement.storagePath).download();
    if (!buffer || hash(buffer) !== agreement.sha256) throw fail("failed-precondition", "The agreement document could not be verified. Contact Chargerent.");
    return buffer;
  };
  const otpHash = (id, documentHash, code) => {
    const secret = getOtpSecret?.();
    if (typeof secret !== "string" || secret.length < 32) throw fail("failed-precondition", "Agreement verification is not configured.");
    return crypto.createHmac("sha256", secret).update(`${id}:${documentHash}:${code}`).digest("hex");
  };
  async function prepare(record, profile) {
    const {invite, ref} = record;
    if (["partner_signed", "fully_executed"].includes(invite.agreementStatus)) throw fail("failed-precondition", "The signed business details are locked. Contact Chargerent for a correction.");
    const user = await userFor(invite);
    const buffer = await generateUsPartnerAgreement({profile, invite});
    const file = await savePdf(invite, buffer);
    const agreement = {...file, sourceHash: file.sha256, sourceStoragePath: file.storagePath, legalName: profile.legalName, version: invite.commissionTerms?LOSS_COST_VERSION:VERSION, title: TITLE, preparedAt: now(), companySigned: false, partnerSigned: false};
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() || {};
      const currentUser = (await tx.get(user.ref)).data() || {};
      checkCurrent(current, invite);
      if (["partner_signed", "fully_executed"].includes(current.agreementStatus) || currentUser.regionalPartner?.onboarding?.inviteId !== ref.id) throw fail("failed-precondition", "This agreement is already signed or the invitation changed. Refresh your page.");
      tx.set(ref, {profile, profileStatus: "complete", agreement, agreementStatus: "awaiting_signature", status: "awaiting_signature", updatedAt: timestamp()}, {merge: true});
      tx.set(user.ref, {legalBusinessName: profile.legalName, contact: {name: profile.signerName, phone: profile.telephone}, regionalPartner: {profile, onboarding: {profileStatus: "complete", agreementStatus: "awaiting_signature"}}, updatedAt: timestamp()}, {merge: true});
    });
    return publicStatus({...record, invite: {...invite, profile, profileStatus: "complete", agreement, agreementStatus: "awaiting_signature"}});
  }
  async function requestAgreementCode({token}) {
    const record = await load(token), {invite, ref} = record;
    if (invite.flow !== NEW_FLOW || invite.agreementStatus !== "awaiting_signature") throw fail("failed-precondition", "Complete your details and review the agreement before requesting a code.");
    const code = generateCode();
    const codeHash = otpHash(ref.id, invite.agreement.sha256, code);
    const challenge = challengeFor(ref.id);
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() || {};
      const previous = (await tx.get(challenge)).data() || {};
      checkCurrent(current, invite);
      if (current.agreementStatus !== "awaiting_signature") throw fail("failed-precondition", "This agreement is no longer awaiting your signature.");
      if (ms(previous.sentAt) + 60000 > now().getTime()) throw fail("resource-exhausted", "Wait one minute before requesting another code.");
      const requests = (previous.requests || []).filter((date) => ms(date) > now().getTime() - 3600000);
      if (requests.length >= 5) throw fail("resource-exhausted", "Too many verification emails requested. Try again in one hour.");
      tx.set(challenge, {codeHash, documentHash: invite.agreement.sha256, attempts: 0, sentAt: now(), expiresAt: new Date(now().getTime() + 600000), usedAt: null, requests: [...requests, now()]});
    });
    try {
      await deliverEmail({to: invite.contactEmail, fromName: "Chargerent", subject: "Your Chargerent agreement verification code", body: `Your verification code is: ${code}\n\nUse this code to sign your US Chargerent Regional Representative Agreement. It expires in 10 minutes and can be used once.\n\nChargerent`});
    } catch {
      // Keep the cooldown even if the provider accepted mail but its response was lost.
      throw fail("unavailable", "The code email could not be confirmed. Check your inbox, or request another code in one minute.");
    }
    return {ok: true, emailMasked: invite.contactEmail.replace(/^(.{1,2})[^@]*@/, "$1***@")};
  }
  function signatureInput(input) {
    const name = clean(input?.signerName), title = clean(input?.signerTitle);
    if (!name || !title || input?.reviewedDocument !== true || input?.consentElectronic !== true || input?.intentToSign !== true || input?.authorizedSigner !== true) throw fail("invalid-argument", "Enter your name and title and confirm review, signing authority, electronic consent, and intent to sign.");
    return {name, title};
  }
  async function signAgreement({token, input, evidence = {}}) {
    const record = await load(token), {invite, ref} = record;
    if (invite.flow !== NEW_FLOW || invite.agreementStatus !== "awaiting_signature") throw fail("failed-precondition", "There is no agreement awaiting your signature.");
    const signer = signatureInput(input);
    if (signer.name !== invite.profile.signerName || signer.title !== invite.profile.signerTitle) throw fail("invalid-argument", "Signer details must match the agreement. Edit your business details first if they need correcting.");
    if (input.reviewedHash !== invite.agreement.sha256 || !/^\d{6}$/.test(clean(input.code, 12))) throw fail("invalid-argument", "Review the current agreement and enter the six-digit email code.");
    const codeHash = otpHash(ref.id, invite.agreement.sha256, input.code);
    const challenge = challengeFor(ref.id);
    // Reject invalid codes before rendering or storing any PDF. A second atomic
    // check at commit prevents concurrent code use or document substitution.
    const initiallyValid = await db.runTransaction(async (tx) => {
      const verification = (await tx.get(challenge)).data() || {};
      const valid = !verification.usedAt && Number(verification.attempts || 0) < 5 && verification.expiresAt && ms(verification.expiresAt) >= now().getTime() && verification.documentHash === invite.agreement.sha256 && same(verification.codeHash, codeHash);
      if (!valid) tx.set(challenge, {attempts: Number(verification.attempts || 0) + 1}, {merge: true});
      return Boolean(valid);
    });
    if (!initiallyValid) throw fail("invalid-argument", "The verification code is invalid, expired, or has too many attempts. Request a fresh code.");
    const buffer = await download(invite.agreement);
    const signature = {...signer, version:invite.agreement.version, party: "partner", legalName: invite.profile.legalName, clientId: invite.clientId, testMode: invite.testMode, identity: invite.contactEmail, authMethod: "Invitation link and contact email verification code", sourceHash: invite.agreement.sourceHash, reviewedHash: invite.agreement.sha256, signedAt: now().toISOString()};
    const signed = await appendUsAgreementSignature(buffer, signature);
    const file = await savePdf(invite, signed);
    const user = await userFor(invite);
    const valid = await db.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() || {};
      const verification = (await tx.get(challenge)).data() || {};
      const currentUser = (await tx.get(user.ref)).data() || {};
      checkCurrent(current, invite);
      if (current.agreementStatus !== "awaiting_signature" || currentUser.regionalPartner?.onboarding?.inviteId !== ref.id) throw fail("failed-precondition", "The agreement has changed or is already signed. Refresh your page.");
      if (verification.usedAt || verification.attempts >= 5 || ms(verification.expiresAt) < now().getTime() || !verification.expiresAt || verification.documentHash !== invite.agreement.sha256 || !same(verification.codeHash, codeHash)) {
        tx.set(challenge, {attempts: Number(verification.attempts || 0) + 1}, {merge: true}); return false;
      }
      tx.set(challenge, {usedAt: now()}, {merge: true});
      tx.set(ref, {agreement: {...file, partnerSigned: true, partnerSignature: {...signature, ipAddress: clean(evidence.ipAddress, 120), userAgent: clean(evidence.userAgent, 500)}}, agreementStatus: "partner_signed", status: "awaiting_countersignature", updatedAt: timestamp()}, {merge: true});
      tx.set(user.ref, {regionalPartner: {onboarding: {agreementStatus: "partner_signed"}}}, {merge: true});
      return true;
    });
    if (!valid) throw fail("invalid-argument", "The verification code is invalid, expired, or has too many attempts. Request a fresh code.");
    return publicStatus(await load(token));
  }
  async function reviewAgreement({authState, inviteId}) {
    const record = await adminTarget(authState, inviteId);
    if (record.invite.flow !== NEW_FLOW || !record.invite.agreement?.storagePath) throw fail("failed-precondition", "The partner must submit their business details first.");
    await download(record.invite.agreement);
    return publicStatus(record);
  }
  async function sendExecuted(record) {
    const {invite, ref} = record;
    if (invite.flow !== NEW_FLOW || invite.agreementStatus !== "fully_executed") throw fail("failed-precondition", "Both signatures are required before sending an executed copy.");
    const buffer = await download(invite.agreement);
    let emailStatus = "unknown";
    try {
      await deliverEmail({to: invite.contactEmail, fromName: "Chargerent", subject: `${invite.testMode ? "[TEST] " : ""}Your executed Chargerent partner agreement`, body: `Hi ${invite.contactName},\n\nAttached is your agreement signed by both parties. Please return to your onboarding invitation to complete secure Stripe payout setup. ${invite.existingAccount ? 'Keep using your existing dashboard login.' : 'We will review your setup before enabling dashboard access.'}\n\nChargerent`, attachments: [{filename: `${invite.clientId}-Chargerent-Executed-Agreement.pdf`, content: buffer, contentType: "application/pdf"}]});
      emailStatus = "sent";
    } catch { /* Document remains available and delivery can be retried. */ }
    await ref.set({agreement: {emailStatus, emailUpdatedAt: now()}}, {merge: true});
    return {ok: true, emailStatus};
  }
  async function countersignAgreement({authState, inviteId, input, evidence = {}}) {
    const record = await adminTarget(authState, inviteId), {invite, ref, user} = record;
    if (invite.flow !== NEW_FLOW || invite.agreementStatus !== "partner_signed") throw fail("failed-precondition", "Review the partner-signed agreement before countersigning.");
    const signer = signatureInput(input);
    if (input.reviewedHash !== invite.agreement.sha256) throw fail("failed-precondition", "Review the current partner-signed PDF before countersigning.");
    const signature = {...signer, version:invite.agreement.version, party: "company", clientId: invite.clientId, testMode: invite.testMode, identity: authState.uid, authMethod: "Authenticated Chargerent administrator", sourceHash: invite.agreement.sourceHash, reviewedHash: invite.agreement.sha256, signedAt: now().toISOString()};
    const buffer = await download(invite.agreement);
    const file = await savePdf(invite, await appendUsAgreementSignature(buffer, signature));
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() || {};
      const currentUser = (await tx.get(user.ref)).data() || {};
      checkCurrent(current, invite);
      if (current.agreementStatus !== "partner_signed" || currentUser.regionalPartner?.onboarding?.inviteId !== ref.id) throw fail("failed-precondition", "The agreement was already countersigned or the invitation changed. Refresh the pipeline.");
      tx.set(ref, {agreement: {...file, companySigned: true, companySignature: {...signature, ipAddress: clean(evidence.ipAddress, 120), userAgent: clean(evidence.userAgent, 500)}, verifiedBy: authState.uid, verifiedAt: now(), emailStatus: "pending"}, agreementStatus: "fully_executed", status: "awaiting_payouts", updatedAt: timestamp()}, {merge: true});
      const terms = normalizeCommissionTerms(invite.commissionTerms,invite.commissionPercent);
      if(terms && invite.testMode !== true)tx.set(db.collection('systemConfig').doc('partnerCommissions'),{enabled:true,version:POLICY_VERSION,updatedAt:timestamp()},{merge:true});
      tx.set(user.ref, {regionalPartner: {onboarding: {agreementStatus: "fully_executed"},
        ...(terms && invite.testMode !== true ? {commissionPolicy:{...terms,effectiveAt:now(),agreementHash:file.sha256,approvedBy:authState.uid}} : {})}}, {merge: true});
    });
    return sendExecuted({ref, invite: (await ref.get()).data()});
  }
  const resendExecutedAgreement = async ({authState, inviteId}) => sendExecuted(await adminTarget(authState, inviteId));
  async function verifyExecuted(invite) {
    if (invite.flow !== NEW_FLOW || invite.agreementStatus !== "fully_executed" || !invite.agreement?.partnerSigned || !invite.agreement?.companySigned || !invite.agreement?.partnerSignature || !invite.agreement?.companySignature) throw fail("failed-precondition", "Both signatures and the executed agreement are required.");
    return download(invite.agreement);
  }
  return {prepare, requestAgreementCode, signAgreement, reviewAgreement, countersignAgreement, resendExecutedAgreement, verifyExecuted};
}
module.exports = {NEW_FLOW, createUsPartnerAgreementFlow};
