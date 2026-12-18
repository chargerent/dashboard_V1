/* eslint-env node */
const POLICY_DOCUMENT = "clientOnboardingNotifications";
const id = (value) => String(value || "").trim().toUpperCase();
const email = (value) => String(value || "").trim().toLowerCase();
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const activePartner = (profile) => profile?.active !== false &&
  (profile?.role === "partner" || profile?.partner === true);

function createClientOnboardingRecipients({db, resolvePrimaryPartner}) {
  async function policy() {
    const snapshot = await db.collection("systemConfig").doc(POLICY_DOCUMENT).get();
    return snapshot.exists ? snapshot.data() || {} : {};
  }

  async function resolve(clientProfile) {
    const settings = await policy();
    const primary = await resolvePrimaryPartner(clientProfile);
    if (settings.enabled !== true) return {enabled: false, primary};
    const clientId = id(clientProfile?.clientId);
    if (!clientId) throw new Error("A client ID is required for onboarding notifications.");
    const partnerIds = new Set();
    // Older venue records sometimes use the venue itself as their rep.
    const add = (value) => {const normalized = id(value); if (normalized && normalized !== clientId && normalized !== "OCHARGELLC") partnerIds.add(normalized);};
    add(primary?.clientId || clientProfile?.regionalPartnerId);
    const stations = new Map();
    const ownedStations = await Promise.all(["info.client", "info.clientId"].map((field) =>
      db.collection("kiosks").where(field, "==", clientId).get()));
    for (const result of ownedStations) {
      for (const doc of result.docs) {
        const kiosk = doc.data();
        if (id(kiosk.info?.client || kiosk.info?.clientId) === clientId) stations.set(doc.id, kiosk);
      }
    }
    const stationAssignments = await Promise.all([...stations.values()].map(async (kiosk) => {
      const stationId = String(kiosk.stationid || "").trim();
      const projection = stationId ? await db.collection("kioskAccess").doc(stationId).get() : null;
      const projected = projection?.exists ? projection.data() || {} : {};
      // A delayed access projection may still describe a former venue owner.
      const access = id(projected.clientId) === clientId ? projected : {};
      if (Array.isArray(access.repIds)) return access.repIds;
      if (Array.isArray(access.partnerShares)) return access.partnerShares.map((row) => row.partnerId);
      if (Array.isArray(kiosk.info?.partnerShares)) return kiosk.info.partnerShares.map((row) => row.partnerId);
      return [access.repId || kiosk.info?.rep || kiosk.info?.repId];
    }));
    stationAssignments.flat().forEach(add);
    // These are notification co-assignments, independent of signed commission
    // activation and dashboard permissions. The policy is server-owned.
    for (const partnerId of partnerIds) {
      for (const additional of settings.partnerCoAssignments?.[partnerId] || []) add(additional);
      if (partnerIds.size > 100) throw new Error("Review excessive onboarding partner assignments.");
    }
    const partners = [], unresolvedPartnerIds = [];
    for (const partnerId of partnerIds) {
      let partner = primary?.clientId === partnerId ? primary : null;
      if (!partner) {
        const result = await db.collection("users").where("clientId", "==", partnerId).limit(5).get();
        const doc = result.docs.find((item) => activePartner(item.data()));
        if (doc) partner = {uid: doc.id, clientId: partnerId, profile: doc.data()};
      }
      if (!partner || !activePartner(partner.profile)) {unresolvedPartnerIds.push(partnerId); continue;}
      const recipient = email(settings.partnerEmailOverrides?.[partnerId] || partner.profile?.contact?.email);
      if (!validEmail(recipient)) {unresolvedPartnerIds.push(partnerId); continue;}
      partners.push({...partner, email: recipient});
    }
    const administrators = [...new Set((settings.administratorEmails || []).map(email))];
    if (!administrators.length || administrators.some((value) => !validEmail(value))) throw new Error("Configure valid onboarding administrator recipients.");
    return {enabled: true, primary, partners, unresolvedPartnerIds,
      emails: [...new Set([...partners.map((partner) => partner.email), ...administrators])],
      administratorEmails: administrators};
  }
  return {policy, resolve};
}
module.exports = {POLICY_DOCUMENT, createClientOnboardingRecipients};
