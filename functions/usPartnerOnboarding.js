/* eslint-env node */

const crypto = require("node:crypto");
const {NEW_FLOW, createUsPartnerAgreementFlow} = require("./usPartnerAgreementFlow");
const isUsFlow = (flow) => [FLOW, NEW_FLOW].includes(flow);
const {summarizeAccount} = require("./chargeDropsStripeConnect");
const {normalizeCommissionTerms, commissionTermsSummary} = require('./partnerCommissionPolicy.mjs');

// Keep US invitations in the existing server-only collection. The flow marker
// prevents a Canadian invite from ever entering the US agreement/payout path.
const COLLECTION = "regionalPartnerOnboardingInvites";
const FLOW = "us_existing_agreement_v1";
const BASE_URL = "https://chargerentstations.com/portal/";
const INCLUDE = ["configuration.recipient", "defaults", "identity", "requirements"];
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const clean = (value, maximum = 300) => typeof value === "string" ? value.trim().slice(0, maximum) : "";
const fail = (code, message) => Object.assign(new Error(message), {code, safe: true});
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const milliseconds = (value) => value?.toMillis ? value.toMillis() : new Date(value).getTime();
const iso = (value) => value ? new Date(milliseconds(value)).toISOString() : "";

function normalizeUsPartnerProfile(input) {
  const result = Object.fromEntries([
    "legalName", "businessAddress", "city", "state", "postalCode", "telephone",
    "signerName", "signerTitle",
  ].map((key) => [key, clean(input?.[key])]));
  result.state = result.state.toUpperCase();
  if (Object.values(result).some((value) => !value) || !STATES.has(result.state) ||
      !/^\d{5}(-\d{4})?$/.test(result.postalCode)) {
    throw fail("invalid-argument", "Complete your business, contact, US state, and ZIP code fields.");
  }
  // Bank, tax ID, SSN, and identity documents are collected only by Stripe.
  return {...result, countryCode: "US"};
}

function createUsPartnerOnboarding({
  db, admin, bucket, sendEmail, getStripeClient, expectedPlatformAccountId,
  now = () => new Date(), generateToken = () => crypto.randomBytes(32).toString("hex"),
  logger = console, getOtpSecret, generateCode,
}) {
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  const inviteLink = (token) => `${BASE_URL}?partnerInvite=${token}`;

  function payoutError(error, inviting = false) {
    if (error?.safe) return error;
    logger.error("US partner Stripe payout request failed", {code: clean(error?.code, 100), type: clean(error?.type, 100), requestId: clean(error?.requestId, 100)});
    if (error?.code === "account_create_activation_required") return fail("failed-precondition", inviting ?
      "Chargerent must finish live Stripe activation before partner invitations can be sent. No invitation was sent." :
      "Payout setup is waiting for Chargerent to finish Stripe activation. Your business details are saved. No further action is needed from you right now.");
    return error;
  }

  async function deliverEmail(message) {
    const result = await sendEmail(message);
    const recipient = clean(message.to).toLowerCase();
    if (!Array.isArray(result?.accepted) || !result.accepted.some((value) => clean(value).toLowerCase() === recipient) ||
        result.rejected?.some((value) => clean(value).toLowerCase() === recipient)) throw fail("unavailable", "Email delivery was not accepted for this partner. Use the resend action.");
    return clean(result.messageId, 300);
  }

  function verifyAccount(invite, account) {
    if (account.metadata?.chargerent_uid !== invite.uid || account.metadata?.chargerent_client_id !== invite.clientId || account.metadata?.chargerent_flow !== invite.flow) throw fail("permission-denied", "The Stripe payout account does not belong to this partner.");
    if (!/^acct_[a-zA-Z0-9]+$/.test(clean(account.id)) || account.identity?.country !== "US") throw fail("failed-precondition", "A verified US payout account is required.");
  }

  async function createRecipient(invite, stripe, mode) {
    const legalName = (invite.profile?.legalName || invite.agreement?.legalName || invite.partnerName).slice(0, 100);
    const account = await stripe.v2.core.accounts.create({
      display_name: legalName, contact_email: invite.contactEmail, dashboard: "express", identity: {country: "US"},
      defaults: {profile: {doing_business_as: legalName, product_description: "Chargerent regional representative commissions"}, responsibilities: {fees_collector: "application", losses_collector: "application"}},
      configuration: {recipient: {capabilities: {stripe_balance: {stripe_transfers: {requested: true}}}}},
      metadata: {chargerent_uid: invite.uid, chargerent_client_id: invite.clientId, chargerent_flow: invite.flow}, include: INCLUDE,
    }, {idempotencyKey: `us-partner-${mode}-${invite.uid}`});
    verifyAccount(invite, account);
    return account;
  }

  async function hostedPayoutLink(invite, account, stripe, mode, token) {
    const summary = summarizeAccount(account, mode);
    const type = summary.detailsSubmitted ? "account_update" : "account_onboarding";
    const callback = (state) => `${inviteLink(token)}&payout=${state}`;
    const link = await stripe.v2.core.accountLinks.create({account: account.id, use_case: {
      type, [type]: {configurations: ["recipient"], refresh_url: callback("refresh"), return_url: callback("return"),
        ...(type === "account_onboarding" ? {collection_options: {fields: "eventually_due", future_requirements: "include"}} : {})},
    }});
    if (!clean(link.url).startsWith("https://connect.stripe.com/")) throw fail("unavailable", "Stripe did not return a secure payout link.");
    return link.url;
  }

  async function load(token) {
    if (!/^[a-f0-9]{64}$/.test(clean(token))) throw fail("permission-denied", "This onboarding link is invalid.");
    const ref = db.collection(COLLECTION).doc(digest(token));
    const snapshot = await ref.get();
    const invite = snapshot.data() || {};
    if (!snapshot.exists || !isUsFlow(invite.flow)) throw fail("permission-denied", "This onboarding link is invalid.");
    if (invite.revokedAt) throw fail("permission-denied", invite.replacedByInviteId ? "This link was replaced. Use the most recent Chargerent invitation email." : "This onboarding link has been revoked. Contact Chargerent.");
    if (milliseconds(invite.expiresAt) < now().getTime()) throw fail("failed-precondition", "This onboarding link has expired. Ask Chargerent for a new invitation.");
    return {ref, invite};
  }

  async function stripeConfig(testMode) {
    const configuration = await db.collection("systemConfig").doc("usRegionalPartnerPayouts").get();
    const settings = configuration.data() || {};
    if (settings.connectOnboardingEnabled !== true || settings.businessRiskApproved !== true) {
      throw fail("failed-precondition", "US partner payout setup is awaiting Chargerent activation.");
    }
    const configured = getStripeClient();
    if (!configured?.stripe || configured.mode !== (testMode ? "test" : "live")) throw fail("failed-precondition", "The Stripe payout environment does not match this invitation.");
    const platform = await configured.stripe.accounts.retrieve(null);
    if (platform.id !== expectedPlatformAccountId || platform.country !== "US" || platform.capabilities?.transfers !== "active") {
      throw fail("failed-precondition", "The approved US Stripe payout platform is not ready.");
    }
    return configured;
  }

  async function userFor(invite) {
    const ref = db.collection("users").doc(invite.uid);
    const snapshot = await ref.get();
    const profile = snapshot.data() || {};
    if (!snapshot.exists || profile.role !== "partner" || profile.clientId !== invite.clientId || profile.regionalPartner?.onboarding?.inviteId !== invite.id) {
      throw fail("permission-denied", "The partner profile does not match this invitation.");
    }
    return {ref, profile};
  }

  async function savePayout(record, account, mode) {
    verifyAccount(record.invite, account);
    const summary = summarizeAccount(account, mode);
    const user = await userFor(record.invite);
    const payout = {...summary, accountId: account.id, updatedAt: now()};
    const batch = db.batch();
    batch.set(record.ref, {payout, updatedAt: timestamp()}, {merge: true});
    batch.set(user.ref, {regionalPartner: {payout}, updatedAt: timestamp()}, {merge: true});
    await batch.commit();
    record.invite.payout = payout;
    return summary;
  }

  async function publicStatus(record) {
    const {invite} = record;
    const [agreementUrl] = invite.agreement?.storagePath ? await bucket.file(invite.agreement.storagePath).getSignedUrl({version: "v4", action: "read", expires: Date.now() + 15 * 60000, responseDisposition: "inline", responseType: "application/pdf"}) : [""];
    return {
      flow: invite.flow, countryCode: "US", currency: "USD", contractingEntity: "Ocharge LLC", partnerName: invite.partnerName || "",
      contactName: invite.contactName, clientId: invite.clientId, username: invite.username,
      territory: invite.territory, partnerType: "company", commissionPercent: invite.commissionPercent,
      commissionTerms: commissionTermsSummary(invite.commissionTerms), existingAccount: invite.existingAccount === true,
      expiresAt: iso(invite.expiresAt), testMode: invite.testMode,
      profile: invite.profile || {legalName: invite.agreement?.legalName || "", signerName: invite.contactName}, profileStatus: invite.profileStatus || "not_started",
      agreement: {status: invite.agreementStatus, title: invite.agreement?.title || "Chargerent Regional Representative Agreement", agreementUrl, sha256: invite.agreement?.sha256 || "", emailStatus: invite.agreement?.emailStatus || ""},
      payout: invite.payout ? {
        status: invite.payout.status, ready: invite.payout.ready,
        detailsSubmitted: invite.payout.detailsSubmitted,
        requirementsDue: invite.payout.requirementsDue,
      } : {status: "not_started", ready: false},
      activation: {status: invite.activation?.status || "not_ready", emailStatus: invite.activation?.emailStatus || "", activatedAt: iso(invite.activation?.activatedAt)},
    };
  }

  async function verifyExecutedAgreement(input) {
    const path = clean(input?.storagePath, 500);
    const hash = clean(input?.sha256, 64);
    if (!clean(input?.legalName, 180) || input?.companySigned !== true || input?.partnerSigned !== true ||
        !path.startsWith("regional-partners/executed/") || !/^[a-f0-9]{64}$/.test(hash)) {
      throw fail("failed-precondition", "Upload and verify the agreement signed by both parties before inviting this partner.");
    }
    const [buffer] = await bucket.file(path).download();
    if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-")) || digest(buffer) !== hash || buffer.length > 10 * 1024 * 1024) {
      throw fail("failed-precondition", "The executed agreement PDF could not be verified.");
    }
    // Check download signing before creating an account or emailing its link.
    await bucket.file(path).getSignedUrl({version: "v4", action: "read", expires: Date.now() + 15 * 60000});
    return {buffer, storagePath: path, sha256: hash, legalName: clean(input.legalName, 180), title: clean(input.title, 180) || "Chargerent Regional Representative Agreement"};
  }

  function newInvitationBody(invite, token) {
    const action = invite.agreementStatus === "fully_executed" ?
      "Both parties have signed your agreement. Your executed copy is attached. Continue with Stripe-hosted payout setup." :
      invite.agreementStatus === "partner_signed" ?
        "Your signature is recorded. Chargerent will review and countersign your agreement before you continue to payouts." :
        "Enter your business details, then review and sign your populated US agreement. Stripe-hosted payout setup follows Chargerent's countersignature.";
    const terms=commissionTermsSummary(invite.commissionTerms);
    const commission=terms?`${terms.description}. ${terms.referralDescription}.`:`Your agreed commission is ${invite.commissionPercent}% under your US partner agreement.`;
    const access=invite.existingAccount?'Your existing dashboard account and login remain in place while you complete this setup.':'An administrator will review your completed setup and send dashboard password-setup instructions.';
    return `Hi ${invite.contactName},\n\n${action}\n\nContinue using your secure onboarding link:\n${inviteLink(token)}\n\n${commission} Your territory is ${invite.territory}. ${access} Your invitation expires in 30 days.\n\nGeorge Gazelian\nChargerent`;
  }

  async function emailInvitation(ref, invite, token, buffer) {
    let notificationStatus = "unknown", notificationMessageId = "";
    try {
      notificationMessageId = await deliverEmail({to: invite.contactEmail, fromName: "Chargerent",
        subject: `${invite.testMode ? "[TEST] " : ""}Your Chargerent partner onboarding${buffer ? " and executed agreement" : ""}`,
        body: invite.flow === NEW_FLOW ? newInvitationBody(invite, token) : `Hi ${invite.contactName},\n\nAttached is your agreement signed by both parties.\n\nPlease use your secure onboarding link to confirm your business details and complete Stripe-hosted payout setup:\n${inviteLink(token)}\n\nYour ${invite.commissionPercent}% commission remains governed by the attached agreement. This setup does not change those terms.\n\nWe will review your completed setup and email your dashboard password-setup link. Your invitation expires in 30 days.\n\nGeorge Gazelian\nChargerent`,
        attachments: buffer ? [{filename: `${invite.clientId}-Chargerent-Executed-Agreement.pdf`, content: buffer, contentType: "application/pdf"}] : [],
      });
      notificationStatus = "sent";
    } catch (error) { logger.error("US partner invitation delivery failed", {id: ref.id, code: clean(error.code)}); }
    await ref.set({notificationStatus, notificationMessageId, notificationChannel: "smtp", notificationUpdatedAt: timestamp()}, {merge: true});
    return notificationStatus;
  }

  async function createInvite({authState, input}) {
    if (!authState?.isAdmin) throw fail("permission-denied", "Only an administrator can invite a partner.");
    if (input.countryCode !== "US") throw fail("invalid-argument", "Select the United States for this partner flow.");
    if (input.commissionPercent == null || (typeof input.commissionPercent === "string" && !input.commissionPercent.trim())) throw fail("invalid-argument", "Enter the commission agreed in the executed agreement.");
    const newAgreement = input.agreementMode === "new";
    const flow = newAgreement ? NEW_FLOW : FLOW;
    if (newAgreement && (typeof getOtpSecret?.() !== "string" || getOtpSecret().length < 32)) throw fail("failed-precondition", "Agreement verification must be configured before inviting partners.");
    const values = {
      ...(newAgreement ? {partnerName: clean(input.partnerName, 180)} : {}),
      contactName: clean(input.contactName, 160), contactEmail: clean(input.contactEmail, 254).toLowerCase(),
      username: clean(input.username, 64).toLowerCase(), clientId: clean(input.clientId, 24).toUpperCase(),
      territory: clean(input.territory, 240), commissionPercent: Number(input.commissionPercent),
    };
    try {
      const terms = normalizeCommissionTerms(input.commissionTerms, values.commissionPercent);
      if (terms) values.commissionTerms = terms;
    } catch (error) { throw fail('invalid-argument', error.message); }
    if (values.commissionTerms && !newAgreement) throw fail('invalid-argument', 'Custom commission terms require a new agreement for both parties to sign.');
    if ((newAgreement && !values.partnerName) || !values.contactName || !values.territory || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.contactEmail) ||
        !/^[a-z0-9._-]+$/.test(values.username) || !/^[A-Z0-9_-]{2,24}$/.test(values.clientId) ||
        !Number.isFinite(values.commissionPercent) || values.commissionPercent < 0 || values.commissionPercent > 100 || Math.abs(values.commissionPercent * 100 - Math.round(values.commissionPercent * 100)) > 0.000001) {
      throw fail("invalid-argument", "Enter the contact, username, partner ID, territory, and agreed commission.");
    }
    const {stripe, mode} = await stripeConfig(input.testMode === true);
    const agreement = newAgreement ? null : await verifyExecutedAgreement(input.agreement);
    const matches = await Promise.all([
      db.collection("users").where("username", "==", values.username).limit(1).get(),
      db.collection("users").where("clientId", "==", values.clientId).limit(1).get(),
      db.collection("users").where("contact.email", "==", values.contactEmail).limit(1).get(),
    ]);
    const existingUid = clean(input.existingPartnerUid, 128);
    let existingProfile, existingAuth;
    if (existingUid) {
      if (existingUid.includes('/')) throw fail('invalid-argument', 'Select a valid existing partner.');
      const snapshot = await db.collection('users').doc(existingUid).get();
      existingProfile = snapshot.data();
      existingAuth = await admin.auth().getUser(existingUid);
      if (!snapshot.exists || existingProfile.role !== 'partner' || existingProfile.active !== true ||
          existingProfile.username !== values.username || existingProfile.clientId !== values.clientId ||
          clean(existingProfile.contact?.email).toLowerCase() !== values.contactEmail ||
          existingProfile.authEmail !== existingAuth.email || existingAuth.disabled ||
          existingAuth.customClaims?.role !== 'partner' || existingAuth.customClaims?.clientId !== values.clientId || existingAuth.customClaims?.username !== values.username) {
        throw fail('permission-denied', 'The selected existing partner and contact do not match the active dashboard account.');
      }
      if (existingProfile.regionalPartner?.onboarding?.inviteId) throw fail('already-exists', 'This partner already has onboarding. Use its current invitation or resend action.');
    }
    if (matches.some((snapshot) => snapshot.docs.some(doc => !existingUid || doc.id !== existingUid))) throw fail("already-exists", "This partner ID, username, or contact email already exists. Refresh the pipeline and use the existing account's resend action.");
    for (const referral of values.commissionTerms?.referrals || []) {
      const sources = await db.collection('users').where('clientId','==',referral.sourcePartnerId).limit(2).get();
      const source = sources.docs[0]?.data();
      if (sources.docs.length !== 1 || source.role !== 'partner' || source.active !== true || Number(source.commission) !== referral.sourcePartnerPercent) throw fail('failed-precondition', 'Review the originating partner and its agreed commission before creating a referral agreement.');
      if (referral.sourcePartnerId === values.clientId) throw fail('invalid-argument','A partner cannot be its own referral source.');
    }
    const token = generateToken();
    const id = digest(token);
    const authEmail = existingProfile?.authEmail || `${values.username}@auth.charge.rent`;
    const createdAt = now();
    const requestHash = digest(JSON.stringify({...values, existingUid, testMode: input.testMode === true, platform: expectedPlatformAccountId, flow, agreementHash: agreement?.sha256 || "", legalName: agreement?.legalName || ""}));
    const claims = {username: values.username, clientId: values.clientId, role: "partner", commands: {}, onboardingRequestHash: requestHash};
    let authUser = existingAuth;
    try { if (!authUser) authUser = await admin.auth().createUser({uid: `us-partner-${values.clientId}`, email: authEmail, disabled: true, displayName: values.username}); }
    catch (error) {
      if (!["auth/uid-already-exists", "auth/email-already-exists"].includes(error?.code)) throw error;
      const existing = await admin.auth().getUser(`us-partner-${values.clientId}`).catch(() => null);
      const profile = await db.collection("users").doc(`us-partner-${values.clientId}`).get();
      if (!existing || !existing.disabled || existing.email !== authEmail || profile.exists || existing.customClaims?.onboardingRequestHash !== requestHash || existing.customClaims?.role !== "partner" || existing.customClaims?.clientId !== values.clientId) throw fail("already-exists", "This partner already has an account. Refresh the pipeline and use its resend action, or ask an administrator to review an incomplete account.");
      authUser = existing;
    }
    const ref = db.collection(COLLECTION).doc(id);
    const invite = {
      ...values, id, uid: authUser.uid, authEmail, flow, countryCode: "US", currency: "USD",
      ...(existingUid ? {existingAccount:true, previousCommissionPercent:Number(existingProfile.commission)||0} : {}),
      partnerType: "company", contractingEntity: "Ocharge LLC", testMode: input.testMode === true,
      ...(agreement ? {agreement: {...agreement, companySigned: true, partnerSigned: true, verifiedBy: authState.uid, verifiedAt: createdAt}} : {}),
      agreementStatus: newAgreement ? "not_prepared" : "fully_executed", profileStatus: "not_started", status: "invited",
      activation: {status: "not_ready"}, createdAt, createdBy: authState.uid,
      expiresAt: new Date(createdAt.getTime() + 30 * 86400000), notificationStatus: "pending",
    };
    if (invite.agreement) delete invite.agreement.buffer;
    let committing = false, recoverySaved = false;
    try {
      const savedAccountId = authUser.customClaims?.onboardingStripeAccountId;
      if (!existingUid) await admin.auth().setCustomUserClaims(authUser.uid, {...claims, ...(savedAccountId ? {onboardingStripeAccountId: savedAccountId} : {})});
      // Creating the intended recipient is the live-mode readiness check. No
      // partner email is sent when Stripe cannot create this payout account.
      const account = savedAccountId ? await stripe.v2.core.accounts.retrieve(savedAccountId, {include: INCLUDE}) : await createRecipient(invite, stripe, mode);
      verifyAccount(invite, account);
      if (!existingUid) await admin.auth().setCustomUserClaims(authUser.uid, {...claims, onboardingStripeAccountId: account.id});
      recoverySaved = true;
      await hostedPayoutLink(invite, account, stripe, mode, token);
      invite.payout = {...summarizeAccount(account, mode), accountId: account.id, updatedAt: createdAt};
      const partnerState = {countryCode: "US", territory: values.territory, commissionPercent: values.commissionPercent, payout: invite.payout,
        ...(values.commissionTerms ? {commissionTerms:values.commissionTerms} : {}),
        onboarding: {inviteId: id, flow, status: "invited", agreementStatus: invite.agreementStatus, profileStatus: "not_started", activationStatus: "not_ready"}};
      const userRef = db.collection('users').doc(authUser.uid);
      if (existingUid) {
        committing = true;
        await db.runTransaction(async tx => {
          const current = (await tx.get(userRef)).data() || {};
          if (current.regionalPartner?.onboarding?.inviteId || current.username !== values.username || current.clientId !== values.clientId || clean(current.contact?.email).toLowerCase() !== values.contactEmail || current.active !== true) throw fail('already-exists','The existing partner changed or already has onboarding. Refresh before retrying.');
          tx.set(ref,invite);
          tx.set(userRef,{regionalPartner:partnerState,updatedAt:timestamp()},{merge:true});
        });
      } else {
      const batch = db.batch();
      batch.set(ref, invite);
      batch.set(userRef, {
        username: values.username, authEmail, clientId: values.clientId, role: "partner", partner: true,
        active: false, countryCode: "US", currency: "USD", contractingEntity: "Ocharge LLC",
        contact: {name: values.contactName, email: values.contactEmail, phone: ""}, commission: String(values.commissionPercent),
        paymentSchedule: "monthly", paymentAdmin: "george", commands: {},
        features: {rentals: true, stationid: true, address: true, status: true, reporting: true, rental_counts: true, rental_revenue: true, rep_commission: true, defaultlanguage: "en"},
        regionalPartner: partnerState,
        createdAt, updatedAt: createdAt,
      });
      committing = true;
      await batch.commit();
      }
    } catch (error) {
      if (committing) {
        const persisted = await ref.get().catch(() => null);
        if (!persisted || persisted.exists) throw fail("unavailable", "Partner creation could not be confirmed. Refresh the onboarding pipeline before retrying; an existing invitation can be resent.");
      }
      if (recoverySaved) throw fail("unavailable", "The invitation was not sent. Retry the same form to recover the saved setup without creating duplicate accounts.");
      if (!existingUid) await admin.auth().deleteUser(authUser.uid).catch(() => {});
      throw payoutError(error, true);
    }
    const notificationStatus = input.sendNotification === false ? "not_sent" : await emailInvitation(ref, invite, token, agreement?.buffer);
    if (input.sendNotification === false) await ref.set({notificationStatus}, {merge: true});
    return {ok: true, id, uid: authUser.uid, inviteUrl: inviteLink(token), notificationStatus};
  }

  async function getStatus({token, refreshPayout = false}) {
    const record = await load(token);
    if (refreshPayout && record.invite.payout?.accountId) {
      const {stripe, mode} = await stripeConfig(record.invite.testMode);
      const account = await stripe.v2.core.accounts.retrieve(record.invite.payout.accountId, {include: INCLUDE});
      await savePayout(record, account, mode);
    }
    return publicStatus(record);
  }

  async function submitProfile({token, input}) {
    const record = await load(token);
    if (record.invite.activation?.status === "active") throw fail("failed-precondition", "Contact Chargerent to update an active partner profile.");
    const profile = normalizeUsPartnerProfile(input);
    if (record.invite.flow === NEW_FLOW) return agreementFlow.prepare(record, profile);
    // The contracting company cannot be substituted by a bearer-link holder.
    if (profile.legalName.toLowerCase() !== clean(record.invite.agreement.legalName).toLowerCase()) {
      throw fail("invalid-argument", "The legal company name must match your executed agreement. Contact Chargerent if it needs correction.");
    }
    const user = await userFor(record.invite);
    const batch = db.batch();
    batch.set(record.ref, {profile, profileStatus: "complete", updatedAt: timestamp()}, {merge: true});
    batch.set(user.ref, {legalBusinessName: profile.legalName,
      contact: {name: profile.signerName, phone: profile.telephone},
      regionalPartner: {profile, onboarding: {profileStatus: "complete"}}, updatedAt: timestamp()}, {merge: true});
    await batch.commit();
    return publicStatus({...record, invite: {...record.invite, profile, profileStatus: "complete"}});
  }

  async function createPayoutLink(input) {
    try {
      return await createPayoutLinkImpl(input);
    } catch (error) {
      throw payoutError(error);
    }
  }

  async function createPayoutLinkImpl({token}) {
    const record = await load(token);
    if (record.invite.activation?.status === "active") throw fail("failed-precondition", "Contact Chargerent to update payout details after dashboard activation.");
    if (record.invite.agreementStatus !== "fully_executed") throw fail("failed-precondition", "Both parties must sign the agreement before payout setup.");
    if (record.invite.flow === NEW_FLOW) await agreementFlow.verifyExecuted(record.invite);
    if (record.invite.profileStatus !== "complete") throw fail("failed-precondition", "Confirm your business details before setting up payouts.");
    const {stripe, mode} = await stripeConfig(record.invite.testMode);
    let account;
    if (record.invite.payout?.accountId) {
      account = await stripe.v2.core.accounts.retrieve(record.invite.payout.accountId, {include: INCLUDE});
    } else {
      account = await createRecipient(record.invite, stripe, mode);
    }
    await savePayout(record, account, mode);
    return {url: await hostedPayoutLink(record.invite, account, stripe, mode, token)};
  }

  async function adminTarget(authState, inviteId) {
    if (authState?.isAdmin !== true) throw fail("permission-denied", "Only an administrator can manage partner onboarding.");
    if (!/^[a-f0-9]{64}$/.test(clean(inviteId, 64))) throw fail("invalid-argument", "Select a valid partner invitation.");
    const ref = db.collection(COLLECTION).doc(inviteId);
    const snapshot = await ref.get();
    const invite = snapshot.data() || {};
    if (!snapshot.exists || !isUsFlow(invite.flow) || invite.revokedAt) throw fail("failed-precondition", "Use the current US partner invitation from the onboarding pipeline.");
    return {ref, invite, user: await userFor(invite)};
  }

  async function verifyAuthScope(invite) {
    const authUser = await admin.auth().getUser(invite.uid);
    if (authUser.customClaims?.role !== "partner" || authUser.customClaims?.clientId !== invite.clientId || authUser.customClaims?.username !== invite.username) throw fail("permission-denied", "The partner's dashboard permissions need administrator review.");
    return authUser;
  }

  async function sendAccessEmail(ref, invite) {
    let emailStatus = "unknown", emailMessageId = "";
    try {
      if (invite.existingAccount === true) {
        emailMessageId = await deliverEmail({to:invite.contactEmail,fromName:'Chargerent',subject:'Your Chargerent partner onboarding is complete',body:`Hi ${invite.contactName},\n\nYour partner agreement, business details and payout setup have been approved. Your existing dashboard login continues to work.\nUsername: ${invite.username}\nDashboard: ${BASE_URL}\n\nChargerent`});
        emailStatus='sent';
        await ref.set({activation:{emailStatus,emailMessageId,emailUpdatedAt:now()}},{merge:true});
        return {ok:true,status:'active',emailStatus};
      }
      const resetUrl = await admin.auth().generatePasswordResetLink(invite.authEmail, {url: BASE_URL, handleCodeInApp: false});
      const code = new URL(resetUrl).searchParams.get("oobCode");
      if (!code) throw fail("unavailable", "Password setup could not be prepared.");
      const setupUrl = `${BASE_URL}partner-password.html#code=${encodeURIComponent(code)}`;
      emailMessageId = await deliverEmail({to: invite.contactEmail, fromName: "Chargerent", subject: "Your Chargerent partner dashboard is ready",
        body: `Hi ${invite.contactName},\n\nYour partner dashboard is active.\nUsername: ${invite.username}\n\nSet or reset your password using this single-use link. Open it promptly; password links expire:\n${setupUrl}\n\nIf the link expires or has already been used, request a fresh one at:\n${BASE_URL}partner-password.html\nUse your username and the contact email receiving this message.\n\nDashboard: ${BASE_URL}\n\nChargerent`});
      emailStatus = "sent";
    } catch (error) { logger.error("US partner access email failed", {inviteId: ref.id, code: clean(error.code)}); }
    await ref.set({activation: {emailStatus, emailMessageId, emailUpdatedAt: now()}}, {merge: true});
    return {ok: true, status: "active", emailStatus};
  }

  async function activate({authState, inviteId}) {
    const {ref, invite, user} = await adminTarget(authState, inviteId);
    if (invite.activation?.status === "active") return {ok: true, status: "active", alreadyActive: true, emailStatus: invite.activation.emailStatus || "unknown"};
    if (invite.testMode === true) throw fail("failed-precondition", "Test invitations cannot activate production dashboard access.");
    if (invite.agreementStatus !== "fully_executed" || invite.profileStatus !== "complete") throw fail("failed-precondition", "The executed agreement and business profile are required before activation.");
    await verifyAuthScope(invite);
    if (invite.flow === NEW_FLOW) await agreementFlow.verifyExecuted(invite);
    const {stripe, mode} = await stripeConfig(false);
    if (!invite.payout?.accountId) throw fail("failed-precondition", "Complete payout setup before activation.");
    const account = await stripe.v2.core.accounts.retrieve(invite.payout.accountId, {include: INCLUDE});
    const summary = await savePayout({ref, invite}, account, mode);
    if (!summary.ready) throw fail("failed-precondition", "Stripe must confirm payout readiness before dashboard activation.");
    const lockId = crypto.randomBytes(16).toString("hex");
    const claimed = await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || {};
      if (current.revokedAt || current.testMode || current.profileStatus !== "complete" || current.agreementStatus !== "fully_executed") throw fail("failed-precondition", "The invitation changed. Refresh the pipeline before approval.");
      if (current.activation?.status === "active") return false;
      if (current.activation?.status === "activating" && milliseconds(current.activation.leaseExpiresAt) > now().getTime()) throw fail("resource-exhausted", "Activation is already in progress. Refresh the pipeline shortly.");
      transaction.set(ref, {activation: {status: "activating", lockId, leaseExpiresAt: new Date(now().getTime() + 180000)}}, {merge: true});
      return true;
    });
    if (!claimed) return {ok: true, status: "active", alreadyActive: true};
    try {
      await admin.auth().updateUser(invite.uid, {disabled: false});
      const batch = db.batch();
      batch.set(ref, {status: "activated", activation: {status: "active", activatedAt: now(), activatedBy: authState.uid, emailStatus: "pending"}}, {merge: true});
      batch.set(user.ref, {active: true, regionalPartner: {onboarding: {activationStatus: "active", status: "activated"}}, updatedAt: timestamp()}, {merge: true});
      await batch.commit();
    } catch (error) {
      await db.runTransaction(async (transaction) => {
        const current = (await transaction.get(ref)).data() || {};
        if (current.activation?.lockId === lockId && current.activation.status === "activating") transaction.set(ref, {activation: {status: "not_ready"}}, {merge: true});
      }).catch(() => {});
      throw error;
    }
    return sendAccessEmail(ref, invite);
  }

  async function resendAccessEmail({authState, inviteId}) {
    const {ref, invite, user} = await adminTarget(authState, inviteId);
    const authUser = await verifyAuthScope(invite);
    if (invite.activation?.status !== "active" || user.profile.active !== true || authUser.disabled) throw fail("failed-precondition", "Access email can be resent only for an active, approved partner account.");
    await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || {};
      if (current.revokedAt || current.activation?.status !== "active") throw fail("failed-precondition", "Refresh the current partner account before resending.");
      const last = Math.max(milliseconds(current.activation.emailUpdatedAt) || milliseconds(current.activation.activatedAt) || 0, milliseconds(current.activation.emailRequestedAt) || 0);
      if (last + 60000 > now().getTime()) throw fail("resource-exhausted", "Wait one minute before resending the access email.");
      transaction.set(ref, {activation: {emailRequestedAt: now()}}, {merge: true});
    });
    return sendAccessEmail(ref, invite);
  }

  async function requestAccessEmail({username, contactEmail}) {
    // Identical response for unknown, inactive, mismatched, and rate-limited
    // accounts. Delivery always uses the stored contact, never the input address.
    const result = {ok: true};
    const name = clean(username, 64).toLowerCase();
    const email = clean(contactEmail, 254).toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(name) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return result;
    const matches = await db.collection("users").where("username", "==", name).limit(2).get();
    if (matches.docs.length !== 1) return result;
    const profile = matches.docs[0].data();
    if (profile.active !== true || profile.role !== "partner" || clean(profile.contact?.email).toLowerCase() !== email) return result;
    const id = profile.regionalPartner?.onboarding?.inviteId;
    if (!/^[a-f0-9]{64}$/.test(id || "")) return result;
    const ref = db.collection(COLLECTION).doc(id);
    const invite = (await ref.get()).data() || {};
    if (!isUsFlow(invite.flow) || invite.revokedAt || invite.testMode || invite.activation?.status !== "active" ||
        invite.username !== name || clean(invite.contactEmail).toLowerCase() !== email) return result;
    try {
      await userFor(invite);
      const account = await verifyAuthScope(invite);
      if (account.disabled || account.email !== invite.authEmail) return result;
    } catch { return result; }
    const claimed = await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || {};
      if (current.revokedAt || current.testMode || current.activation?.status !== "active") return false;
      const last = Math.max(milliseconds(current.activation.emailRequestedAt) || 0, milliseconds(current.activation.emailUpdatedAt) || 0);
      const requests = (current.activation.recoveryRequests || []).filter((date) => milliseconds(date) > now().getTime() - 3600000);
      if (last + 60000 > now().getTime() || requests.length >= 5) return false;
      transaction.set(ref, {activation: {emailRequestedAt: now(), recoveryRequests: [...requests, now()]}}, {merge: true});
      return true;
    });
    if (claimed) await sendAccessEmail(ref, invite);
    return result;
  }

  async function resendInvite({authState, inviteId}) {
    const {ref, invite, user} = await adminTarget(authState, inviteId);
    if (["active", "activating"].includes(invite.activation?.status)) throw fail("failed-precondition", "Use the access-email action for an active partner; an activation in progress must finish first.");
    const agreement = invite.flow === NEW_FLOW ? invite.agreementStatus === "fully_executed" ? {buffer: await agreementFlow.verifyExecuted(invite)} : null : await verifyExecutedAgreement(invite.agreement);
    const {stripe, mode} = await stripeConfig(invite.testMode);
    const account = invite.payout?.accountId ? await stripe.v2.core.accounts.retrieve(invite.payout.accountId, {include: INCLUDE}) : await createRecipient(invite, stripe, mode);
    await savePayout({ref, invite}, account, mode);
    const token = generateToken(), id = digest(token);
    if (id === ref.id) throw fail("unavailable", "A fresh secure link could not be created. Try again.");
    await hostedPayoutLink(invite, account, stripe, mode, token);
    const nextRef = db.collection(COLLECTION).doc(id);
    let nextInvite;
    await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || {};
      const profile = (await transaction.get(user.ref)).data() || {};
      if (current.revokedAt || ["active", "activating"].includes(current.activation?.status) || profile.regionalPartner?.onboarding?.inviteId !== ref.id) throw fail("failed-precondition", "This invitation changed. Refresh the onboarding pipeline.");
      nextInvite = {...current, id, status: current.flow === NEW_FLOW ? current.status : "invited", expiresAt: new Date(now().getTime() + 30 * 86400000), notificationStatus: "pending", notificationMessageId: "", resentAt: now(), resentBy: authState.uid, supersedesInviteId: ref.id};
      transaction.set(nextRef, nextInvite);
      transaction.set(ref, {status: "superseded", revokedAt: now(), replacedByInviteId: id}, {merge: true});
      transaction.set(user.ref, {regionalPartner: {onboarding: {inviteId: id}}}, {merge: true});
    });
    const notificationStatus = await emailInvitation(nextRef, nextInvite, token, agreement?.buffer);
    return {ok: true, id, uid: invite.uid, inviteUrl: inviteLink(token), notificationStatus};
  }

  async function isUsInvite({token, inviteId}) {
    const id = inviteId || (/^[a-f0-9]{64}$/.test(clean(token)) ? digest(token) : "");
    if (!/^[a-f0-9]{64}$/.test(id)) return false;
    const snapshot = await db.collection(COLLECTION).doc(id).get();
    return snapshot.exists && isUsFlow(snapshot.data()?.flow);
  }

  async function uploadExecutedAgreement({authState, input}) {
    if (!authState?.isAdmin) throw fail("permission-denied", "Only an administrator can upload an executed agreement.");
    if (input?.companySigned !== true || input?.partnerSigned !== true) throw fail("failed-precondition", "Verify both signatures before uploading an executed agreement.");
    const encoded = clean(input?.pdfBase64, 14 * 1024 * 1024);
    const buffer = Buffer.from(encoded, "base64");
    if (buffer.length > 10 * 1024 * 1024 || !buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw fail("invalid-argument", "Select a PDF no larger than 10 MiB.");
    const hash = digest(buffer);
    const storagePath = `regional-partners/executed/${hash}.pdf`;
    await bucket.file(storagePath).save(buffer, {resumable: false, metadata: {contentType: "application/pdf", cacheControl: "private, no-store"}});
    return {storagePath, sha256: hash, companySigned: true, partnerSigned: true};
  }

  async function syncAccountUpdate(account) {
    const uid = clean(account?.metadata?.chargerent_uid, 160);
    if (!uid || !isUsFlow(account?.metadata?.chargerent_flow)) return {ignored: true};
    const user = await db.collection("users").doc(uid).get();
    const id = user.data()?.regionalPartner?.onboarding?.inviteId;
    if (!/^[a-f0-9]{64}$/.test(id || "")) return {ignored: true};
    const ref = db.collection(COLLECTION).doc(id);
    const snapshot = await ref.get();
    const invite = snapshot.data() || {};
    if (!isUsFlow(invite.flow) || invite.payout?.accountId !== account.id || account.livemode !== (invite.testMode !== true)) return {ignored: true};
    return savePayout({ref, invite}, account, invite.testMode ? "test" : "live");
  }

  const agreementFlow = createUsPartnerAgreementFlow({db, bucket, load, userFor, adminTarget, publicStatus, deliverEmail, timestamp, now, getOtpSecret, generateCode});
  return {...agreementFlow, createInvite, getStatus, submitProfile, createPayoutLink, activate, isUsInvite, uploadExecutedAgreement, syncAccountUpdate, resendInvite, resendAccessEmail, requestAccessEmail};
}

module.exports = {FLOW, createUsPartnerOnboarding, normalizeUsPartnerProfile};
