/* eslint-env node */
const isClient = (profile) => profile && ["user", "client"].includes(profile.role) && profile.partner !== true && profile.active !== false && String(profile.clientId || "").trim();
const state = (profile) => profile?.chargedrops?.onboarding || profile?.clientOnboarding || profile?.onboarding || {};
const held = (profile) => state(profile).notificationsDeferred === true;
const time = (value) => value?.toMillis ? value.toMillis() : value?.toDate ? value.toDate().getTime() : Date.parse(String(value || ""));

function createClientOnboardingProgress({db, admin, notifications}) {
  async function enabled(eventTime) {
    const policy = await notifications.notificationPolicy();
    return policy.enabled === true && (!eventTime || !policy.effectiveAt || time(eventTime) >= time(policy.effectiveAt));
  }
  function milestones(before, after, uid) {
    if (!isClient(after) || held(after)) return [];
    const old = state(before), current = state(after), released = held(before);
    const events = [];
    const add = (eventType, eventKey, details = {}) => events.push({clientUid:uid,clientProfile:after,eventType,eventKey,details,actorUid:"onboarding-progress"});
    if (!before || released) add("onboarding_started", uid);
    if (current.profileStatus === "complete" && (old.profileStatus !== "complete" || released)) add("profile_complete",uid);
    if (current.publicMapStatus === "published" && (old.publicMapStatus !== "published" || released) && after.chargedrops?.publicVenueId) add("coming_soon_published",after.chargedrops.publicVenueId);
    const chargeDrops = Boolean(after.chargedrops || after.product === "chargedrops" || after.portalBrand === "chargedrops");
    const agreement = after.chargedrops?.agreement || after.clientAgreement || after.agreement || {};
    const agreementStatus = current.agreementStatus || agreement.status;
    const oldAgreementStatus = old.agreementStatus || before?.chargedrops?.agreement?.status || before?.clientAgreement?.status || before?.agreement?.status;
    const agreementEvent = {awaiting_signature:"agreement_ready",client_signed:"agreement_signed",signed:"agreement_signed",fully_executed:"agreement_countersigned"}[agreementStatus];
    if (agreementEvent && (agreement.id || !chargeDrops) && (oldAgreementStatus !== agreementStatus || released)) add(agreementEvent,agreement.id || `client:${uid}:agreement`);
    const payout = after.chargedrops?.payout || after.clientPayout || {};
    const oldPayout = before?.chargedrops?.payout || before?.clientPayout || {};
    const accountId = payout.accounts?.[payout.mode] || payout.accountId;
    if (current.payoutStatus === "complete" && (!chargeDrops || payout.ready === true && accountId) && (old.payoutStatus !== "complete" || chargeDrops && oldPayout.ready !== true || released)) add("payout_complete",`${accountId || `client:${uid}:payout`}:${payout.status || "complete"}`);
    const operational = current.status;
    if (["installation_scheduled","kiosk_installed","location_live"].includes(operational) && old.status !== operational) add(operational,current.installationScheduledFor && operational === "installation_scheduled" ? current.installationScheduledFor : operational,{scheduledAt:operational === "installation_scheduled" ? current.installationScheduledFor || "" : ""});
    if (!chargeDrops && current.status === "complete" && old.status !== "complete") add("onboarding_complete",uid);
    return events;
  }
  async function profileWritten({uid, before, after, eventTime}) {
    if (!await enabled(eventTime)) return {skipped:true};
    const events = milestones(before,after,uid), results=[];
    if(events.length){const current=(await db.collection("users").doc(uid).get()).data();if(!isClient(current)||held(current))return {skipped:true};for(const event of events)results.push(await notifications.notify({...event,clientProfile:current}));}
    if (results.some((result)=>["failed", "sending"].includes(result.status))) throw new Error("Client onboarding notification delivery needs retry.");
    return {events:events.map((event)=>event.eventType),results};
  }
  async function invitationCreated({invitation, eventTime}) {
    if (!await enabled(eventTime)) return {skipped:true};
    const uid=String(invitation?.uid || "").trim();if(!uid)return {skipped:true};
    const ref=db.collection("users").doc(uid),snapshot=await ref.get();if(!snapshot.exists)return {skipped:true};
    let profile=snapshot.data();if(!isClient(profile))return {skipped:true};
    if(invitation.contactEmail&&String(invitation.contactEmail).toLowerCase()!==String(profile.contact?.email||"").toLowerCase())return {skipped:true,reason:"invitation-contact-changed"};
    const path=profile.chargedrops?"chargedrops.onboarding":"clientOnboarding";
    if(held(profile)||state(profile).invitationStatus!=="sent"){
      await db.runTransaction(async transaction=>{
        const current=(await transaction.get(ref)).data();if(!isClient(current))return;
        transaction.update(ref,{[`${path}.notificationsDeferred`]:false,[`${path}.invitationStatus`]:"sent",[`${path}.invitationSentAt`]:admin.firestore.FieldValue.serverTimestamp()});
      });
      profile=(await ref.get()).data();
    }
    if(!isClient(profile)||held(profile))return {skipped:true};
    const result=await notifications.notify({clientUid:uid,clientProfile:profile,eventType:"client_invitation_sent",eventKey:uid,actorUid:String(invitation.sentByUid||"login-invitation")});
    if(["failed", "sending"].includes(result.status))throw new Error("Client invitation status notification needs retry.");
    return result;
  }
  return {profileWritten,invitationCreated,milestones};
}
module.exports={createClientOnboardingProgress,isClient,state,held};
