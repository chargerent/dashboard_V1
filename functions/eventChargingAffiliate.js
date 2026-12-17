const DEFAULT_COMMISSION_PERCENT = 20;

function isPartner(profile) {
  return profile?.role === "partner" || profile?.partner === true;
}

function affiliateSettings(profile = {}) {
  return {
    enabled: profile.eventChargingAffiliate?.enabled !== false,
    commissionPercent: profile.eventChargingAffiliate?.commissionPercent ??
      DEFAULT_COMMISSION_PERCENT,
    revision: profile.eventChargingAffiliate?.revision ?? 0,
  };
}

function createEventChargingAffiliate({db, HttpsError, now = () => new Date().toISOString()}) {
  return async function save(data, authState) {
    if (!authState?.isAdmin) {
      throw new HttpsError("permission-denied", "Only administrators can change affiliate commissions.");
    }
    const {uid, enabled, commissionPercent, revision} = data || {};
    if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid) ||
        typeof enabled !== "boolean" || typeof commissionPercent !== "number" ||
        !Number.isFinite(commissionPercent) || commissionPercent < 0 ||
        commissionPercent > 100 ||
        Math.abs(commissionPercent * 100 - Math.round(commissionPercent * 100)) > 1e-8 ||
        !Number.isSafeInteger(revision) || revision < 0) {
      throw new HttpsError("invalid-argument", "Enter a commission from 0 to 100%, with up to two decimal places.");
    }
    const ref = db.collection("users").doc(uid);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const profile = snap.data();
      if (!snap.exists || !isPartner(profile)) {
        throw new HttpsError("failed-precondition", "Choose a partner profile.");
      }
      if (affiliateSettings(profile).revision !== revision) {
        throw new HttpsError("aborted", "Affiliate settings changed. Refresh the profiles before saving.");
      }
      const settings = {enabled, commissionPercent, revision: revision + 1,
        updatedAt: now(), updatedBy: authState.uid};
      tx.update(ref, {eventChargingAffiliate: settings});
      return {settings};
    });
  };
}

module.exports = {DEFAULT_COMMISSION_PERCENT, isPartner, affiliateSettings, createEventChargingAffiliate};
