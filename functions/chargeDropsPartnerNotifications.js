/* eslint-env node */

const crypto = require("node:crypto");
const {createClientOnboardingRecipients} = require("./clientOnboardingRecipients");
const {isCompanyManagedChargeDrops} = require("./chargeDropsRevenue");

const NOTIFICATIONS_COLLECTION = "chargeDropsPartnerNotifications";
const TEMPLATE_VERSION = "client-onboarding-stakeholders-v2";

const EVENT_DEFINITIONS = {
  onboarding_complete: {stage:"Client onboarding complete",summary:"The client onboarding steps have been completed.",nextStep:"Assigned partners can monitor their client in the Chargerent dashboard."},
  profile_complete: {
    stage: "Client profile complete",
    summary: "The client profile details are complete.",
    nextStep: "The client reviews the agreement and confirms its signing details.",
  },
  onboarding_started: {
    stage: "Client onboarding started",
    summary: "The ChargeDrops client account and location profile were created.",
    nextStep: "The client reviews their portal invitation and agreement.",
  },
  client_invitation_sent: {
    stage: "Client portal invitation sent",
    summary: "The client received their ChargeDrops Client Portal invitation.",
    nextStep: "The client signs in and reviews the agreement.",
  },
  coming_soon_published: {
    stage: "Coming Soon location published",
    summary: "The venue now appears as Coming Soon on the ChargeDrops map.",
    nextStep: "The client completes its agreement and payout setup.",
  },
  agreement_ready: {
    stage: "Agreement sent",
    summary: "The ChargeRent revenue-share agreement is ready for client review.",
    nextStep: "The client reviews and signs the agreement.",
  },
  agreement_signed: {
    stage: "Agreement signed",
    summary: "The client completed the electronic agreement-signing step.",
    nextStep: "Ocharge reviews and countersigns the agreement.",
  },
  agreement_countersigned: {
    stage: "Agreement fully executed",
    summary: "Ocharge countersigned the client agreement.",
    nextStep: "The client completes commission payout setup through Stripe.",
  },
  client_payout_approved: {
    stage: "Client payout approved",
    summary: "An administrator approved and transferred the client's revenue share.",
    nextStep: "Stripe sends the client funds according to its payout schedule.",
  },
  payout_started: {
    stage: "Payout setup started",
    summary: "The client started secure commission payout onboarding.",
    nextStep: "Stripe reviews the client's submitted payout information.",
  },
  payout_action_required: {
    stage: "Payout action required",
    summary: "The client's payout setup needs additional action.",
    nextStep: "The client returns to its portal to complete Stripe's requirements.",
  },
  payout_verification_pending: {
    stage: "Payout verification pending",
    summary: "The client submitted payout details and Stripe is reviewing them.",
    nextStep: "Stripe completes verification.",
  },
  payout_complete: {
    stage: "Payout account complete",
    summary: "The client's commission payout account is ready.",
    nextStep: "ChargeDrops coordinates installation and launch.",
  },
  installation_scheduled: {
    stage: "Installation scheduled",
    summary: "The ChargeDrops kiosk installation has been scheduled.",
    nextStep: "The installation team deploys and verifies the kiosk.",
  },
  kiosk_installed: {
    stage: "Kiosk installed",
    summary: "The ChargeDrops kiosk has been installed at the venue.",
    nextStep: "ChargeDrops completes launch verification.",
  },
  location_live: {
    stage: "Location live",
    summary: "The venue completed onboarding and is live on ChargeDrops.",
    nextStep: "The partner can monitor its kiosks in the Chargerent dashboard.",
  },
};

function text(value, maxLength = 500) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function escapeHtml(value) {
  return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(value, 254));
}

function isPartner(profile) {
  return profile?.active !== false &&
    (profile?.role === "partner" || profile?.partner === true);
}

function notificationId(clientUid, eventType, eventKey) {
  return crypto.createHash("sha256")
      .update(`${clientUid}:${eventType}:${eventKey}`)
      .digest("hex")
      .slice(0, 48);
}

function safeDeliveryError(error) {
  const code = text(error?.code, 80) || "unknown";
  return {
    code,
    definitelyBeforeSend: error?.notificationBeforeSend === true ||
      code === "failed-precondition",
  };
}

function buildPartnerMessage({
  eventType,
  clientProfile,
  dashboardBaseUrl,
  details = {},
}) {
  const brand = clientProfile?.product === "chargedrops" || clientProfile?.portalBrand === "chargedrops" || clientProfile?.products?.chargedrops || clientProfile?.revShareModel === "chargedrops" ? "ChargeDrops" : "Chargerent";
  const definition = EVENT_DEFINITIONS[eventType] && Object.fromEntries(Object.entries(EVENT_DEFINITIONS[eventType]).map(([key, value]) => [key, value.replaceAll("ChargeDrops", brand)]));
  if (!definition) throw new Error("Unsupported client onboarding event.");
  const venueName = text(
      clientProfile?.chargedrops?.location?.venueName,
      160,
  ) || text(clientProfile?.clientId, 80) || "ChargeDrops venue";
  const clientId = text(clientProfile?.clientId, 80).toUpperCase();
  const city = text(
      clientProfile?.chargedrops?.city?.displayName ||
      clientProfile?.chargedrops?.location?.city,
      120,
  ) || "Not specified";
  const scheduledAt = text(details.scheduledAt, 120);
  const scheduleLine = scheduledAt ?
    `\nInstallation schedule: ${scheduledAt}` : "";
  const subject = `${brand} onboarding update: ${venueName} — ` +
    definition.stage;
  const body = [
    "Hi team,",
    "",
    definition.summary,
    "",
    `Client: ${clientId || venueName}`,
    `Venue: ${venueName}`,
    `City: ${city}`,
    `Current stage: ${definition.stage}${scheduleLine}`,
    `Next step: ${definition.nextStep}`,
    `Partner action required: None unless the ${brand} team contacts you.`,
    "",
    "View your kiosks in the standard Chargerent dashboard:",
    dashboardBaseUrl,
    "",
    "For privacy and security, client credentials, agreement files, verification " +
      "codes, and banking information are never included in partner updates.",
    "",
    brand,
  ].join("\n");

  const rows = [
    ["Client", clientId || venueName],
    ["Venue", venueName],
    ["City", city],
    ["Current stage", definition.stage],
    ...(scheduledAt ? [["Installation schedule", scheduledAt]] : []),
    ["Next step", definition.nextStep],
    ["Partner action", `None unless the ${brand} team contacts you`],
  ];
  const rowHtml = rows.map(([label, value]) => [
    "<tr>",
    `<td style="padding:9px 0;color:#64748b;font-size:13px;">${escapeHtml(label)}</td>`,
    `<td style="padding:9px 0;color:#0f172a;font-size:13px;font-weight:700;text-align:right;">${escapeHtml(value)}</td>`,
    "</tr>",
  ].join("")).join("");
  const html = [
    "<!doctype html>",
    "<html><body style=\"margin:0;background:#f1f5f9;\">",
    "<div style=\"font-family:Inter,Arial,sans-serif;padding:28px 16px;\">",
    "<div style=\"max-width:640px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;\">",
    "<div style=\"background:#312e81;padding:24px;color:#fff;\">",
    brand === "ChargeDrops" ? "<img src=\"https://chargerentstations.com/portal/chargedrops-logo.svg\" alt=\"ChargeDrops\" style=\"display:block;width:174px;height:auto;background:#fff;border-radius:8px;padding:8px 10px;\">" : "<strong style=\"font-size:24px\">Chargerent</strong>",
    `<h1 style="font-size:22px;margin:8px 0 0;">${escapeHtml(definition.stage)}</h1>`,
    "</div><div style=\"padding:24px;\">",
    `<p style="color:#334155;font-size:15px;line-height:1.6;margin:0 0 12px;">Hi team,</p>`,
    `<p style="color:#334155;font-size:15px;line-height:1.6;">${escapeHtml(definition.summary)}</p>`,
    `<table style="width:100%;border-collapse:collapse;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">${rowHtml}</table>`,
    `<a href="${escapeHtml(dashboardBaseUrl)}" style="display:inline-block;margin-top:20px;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 18px;border-radius:9px;font-weight:700;">Open Chargerent dashboard</a>`,
    "<p style=\"margin-top:20px;color:#64748b;font-size:12px;line-height:1.6;\">Client credentials, agreement files, verification codes, and banking information are not included in partner updates.</p>",
    "</div></div></div></body></html>",
  ].join("");

  return {
    brand,
    subject,
    body,
    html,
    stage: definition.stage,
    venueName,
    clientId,
    city,
    nextStep: definition.nextStep,
  };
}

function createChargeDropsPartnerNotifications({
  db,
  admin,
  sendEmail,
  dashboardBaseUrl = "https://chargerentstations.com/portal/",
  logger = console,
}) {
  if (!db || !admin || typeof sendEmail !== "function") {
    throw new TypeError("ChargeDrops partner notification dependencies are required.");
  }
  const serverTimestamp = () => admin.firestore.FieldValue.serverTimestamp();

  async function resolvePartner(clientProfile) {
    const partnerUid = text(clientProfile?.regionalPartnerUid, 160);
    const partnerClientId = text(
        clientProfile?.regionalPartnerId,
        80,
    ).toUpperCase();
    let snapshot = null;
    if (partnerUid) {
      const direct = await db.collection("users").doc(partnerUid).get();
      if (direct.exists) snapshot = direct;
    }
    if (!snapshot && partnerClientId) {
      const matches = await db.collection("users")
          .where("clientId", "==", partnerClientId)
          .limit(5)
          .get();
      snapshot = matches.docs.find((doc) => isPartner(doc.data())) || null;
    }
    const profile = snapshot?.data() || null;
    if (!snapshot || !isPartner(profile)) return null;
    const email = text(profile?.contact?.email, 254).toLowerCase();
    if (!validEmail(email)) return null;
    return {
      uid: snapshot.id,
      clientId: text(profile.clientId, 80).toUpperCase(),
      email,
      profile,
    };
  }

  const recipients = createClientOnboardingRecipients({db, resolvePrimaryPartner: resolvePartner});

  async function notify({clientUid, clientProfile, eventType, eventKey = "current", actorUid = "system", details = {}}) {
    const normalizedUid = text(clientUid, 160);
    if (!normalizedUid || !EVENT_DEFINITIONS[eventType]) return {status:"skipped",reason:"invalid-event"};
    const onboarding = clientProfile?.chargedrops?.onboarding || clientProfile?.clientOnboarding || clientProfile?.onboarding || {};
    if (onboarding.notificationsDeferred === true) return {status:"skipped",reason:"onboarding-preparation-held"};
    const id = notificationId(normalizedUid,eventType,text(eventKey,240));
    const ref = db.collection(NOTIFICATIONS_COLLECTION).doc(id);
    const existing = await ref.get();
    const saved = existing.exists ? existing.data() || {} : {};
    if (["sent","sending","unknown","skipped"].includes(saved.status)) return {id,status:saved.status,duplicate:true};
    let routing;
    try {routing = await recipients.resolve(clientProfile);} catch (error) {
      return db.runTransaction(async transaction=>{
        const current=(await transaction.get(ref)).data()||{};
        if(["sent","sending","unknown","skipped"].includes(current.status))return {id,status:current.status,duplicate:true};
        transaction.set(ref,{id,clientUid:normalizedUid,clientId:text(clientProfile?.clientId,80),eventType,eventKey:text(eventKey,240),status:"failed",errorCode:"recipient-resolution-failed",updatedAt:serverTimestamp(),createdAt:current.createdAt||serverTimestamp()},{merge:true});
        return {id,status:"failed",reason:"recipient-resolution-failed"};
      });
    }
    const primary = routing.primary;
    if (!routing.enabled) {
      const reason = isCompanyManagedChargeDrops(clientProfile) ? "company-managed-location" : !primary ? "partner-email-unavailable" : primary.email === text(clientProfile?.contact?.email,254).toLowerCase() ? "same-as-client-recipient" : "";
      if (reason) {await ref.set({id,clientUid:normalizedUid,clientId:text(clientProfile?.clientId,80),eventType,eventKey:text(eventKey,240),templateVersion:TEMPLATE_VERSION,status:"skipped",reason,createdAt:saved.createdAt||serverTimestamp(),updatedAt:serverTimestamp()},{merge:true});return {id,status:"skipped",reason};}
      routing.emails=[primary.email];routing.partners=[primary];routing.unresolvedPartnerIds=[];
    }
    const message = buildPartnerMessage({eventType,clientProfile,partnerProfile:primary?.profile||{},dashboardBaseUrl,details});
    const claim = await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || {};
      if (["sent","sending","unknown","skipped"].includes(current.status)) return {duplicate:true,status:current.status};
      const delivery = current.recipientDelivery || {};
      const pending = routing.emails.filter((address) => delivery[address] !== "accepted");
      if (!pending.length && !routing.unresolvedPartnerIds.length) {transaction.set(ref,{status:"sent",sentAt:serverTimestamp(),updatedAt:serverTimestamp()},{merge:true});return {duplicate:true,status:"sent"};}
      transaction.set(ref,{id,clientUid:normalizedUid,clientId:message.clientId,venueName:message.venueName,city:message.city,partnerUid:primary?.uid||"",partnerClientId:primary?.clientId||"",partnerClientIds:routing.partners.map((p)=>p.clientId),recipientEmail:routing.emails[0]||"",recipientEmails:routing.emails,unresolvedPartnerIds:routing.unresolvedPartnerIds,recipientDelivery:delivery,eventType,eventKey:text(eventKey,240),stage:message.stage,nextStep:message.nextStep,templateVersion:TEMPLATE_VERSION,status:"sending",attempts:Number(current.attempts||0)+1,actorUid:text(actorUid,160)||"system",createdAt:current.createdAt||serverTimestamp(),updatedAt:serverTimestamp()},{merge:true});
      return {pending,delivery};
    });
    if (claim.duplicate) return {id,status:claim.status,duplicate:true};
    const delivery = {...claim.delivery};
    try {
      let result = {};
      if (claim.pending.length) result = await sendEmail({to:claim.pending[0],...(claim.pending.length>1?{cc:claim.pending.slice(1)}:{}),fromName:message.brand,subject:message.subject,body:message.body,html:message.html});
      const addresses = (values) => (values||[]).map((value)=>text(typeof value==="object"?value.address:value,254).toLowerCase());
      const accepted=addresses(result?.accepted),rejected=addresses(result?.rejected);
      for (const address of claim.pending) delivery[address]=accepted.includes(address)&&!rejected.includes(address)?"accepted":rejected.includes(address)?"rejected":"unconfirmed";
      const allAccepted=routing.emails.every((address)=>delivery[address]==="accepted")&&!routing.unresolvedPartnerIds.length;
      const uncertain=routing.emails.some((address)=>delivery[address]==="unconfirmed");
      const status=allAccepted?"sent":uncertain?"unknown":"failed";
      await ref.set({status,recipientDelivery:delivery,messageId:text(result?.messageId,240),...(allAccepted?{sentAt:serverTimestamp()}:{errorCode:"recipient-delivery-incomplete"}),updatedAt:serverTimestamp()},{merge:true});
      return {id,status,partnerClientId:primary?.clientId||"",recipientCount:routing.emails.length};
    } catch (error) {
      const failure=safeDeliveryError(error);const status=failure.definitelyBeforeSend?"failed":"unknown";
      for(const address of claim.pending)delivery[address]=failure.definitelyBeforeSend?"failed_before_send":"unconfirmed";
      await ref.set({status,recipientDelivery:delivery,errorCode:failure.code,updatedAt:serverTimestamp()},{merge:true});
      logger.error("Client onboarding notification failed",{notificationId:id,eventType,status,code:failure.code});
      return {id,status,partnerClientId:primary?.clientId||""};
    }
  }

  async function retry({notificationId: inputId, actorUid = "system"}) {
    const id = text(inputId, 80).toLowerCase();
    if (!/^[a-f0-9]{48}$/.test(id)) {
      return {status: "skipped", reason: "invalid-notification"};
    }
    const ref = db.collection(NOTIFICATIONS_COLLECTION).doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      return {status: "skipped", reason: "notification-not-found"};
    }
    const saved = snapshot.data() || {};
    if (saved.status !== "failed") {
      return {id, status: saved.status || "unknown", duplicate: true};
    }
    const clientUid = text(saved.clientUid, 160);
    const clientSnapshot = clientUid ?
      await db.collection("users").doc(clientUid).get() : null;
    if (!clientSnapshot?.exists) {
      return {id, status: "skipped", reason: "client-not-found"};
    }
    return notify({
      clientUid,
      clientProfile: clientSnapshot.data() || {},
      eventType: saved.eventType,
      eventKey: saved.eventKey,
      actorUid,
    });
  }

  return {notify, resolvePartner, resolveRecipients: recipients.resolve, notificationPolicy: recipients.policy, retry};
}

module.exports = {
  EVENT_DEFINITIONS,
  NOTIFICATIONS_COLLECTION,
  TEMPLATE_VERSION,
  buildPartnerMessage,
  createChargeDropsPartnerNotifications,
  notificationId,
};
