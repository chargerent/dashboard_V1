/* eslint-env node */
// The demo Worker checks this read-only endpoint on every management request.
// Read live profiles so grants, revocations and partner assignments take effect
// without waiting for Firebase custom claims to refresh.
const normalizeId = value => String(value || "").trim().toUpperCase();
const {dashboardMfaSatisfied} = require("./dashboardMfa");

function buildDemoAccess(uid, profile, users, assignments = []) {
  if (!profile || profile.active === false) return null;
  const isAdmin = profile.role === "admin" || profile.username === "chargerent";
  if (!isAdmin && profile.features?.demos !== true) return null;
  const partner = profile.role === "partner" || profile.partner === true;
  const partnerId = normalizeId(profile.clientId);
  const assigned = new Set(assignments
      .filter(item => partnerId && (item.repIds || [item.repId]).some(id => normalizeId(id) === partnerId))
      .map(item => normalizeId(item.clientId)).filter(Boolean));
  const clients = users.filter(user => {
    if (user.uid === uid) return true;
    if (user.role === "admin" || user.username === "chargerent") return false;
    if (isAdmin) return true;
    if (!partner) return false;
    if (user.regionalPartnerUid) return user.regionalPartnerUid === uid;
    if (user.regionalPartnerId) return partnerId && normalizeId(user.regionalPartnerId) === partnerId;
    return assigned.has(normalizeId(user.clientId));
  }).map(user => ({
    uid: user.uid,
    clientId: String(user.clientId || ""),
    name: String(user.companyName || user.name || user.clientId || user.username || "Account"),
  }));
  return {uid, isAdmin, clients, defaultClientId: isAdmin ? "" : uid};
}

function createDemosAccessHandler({auth, db}) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (request.method !== "GET") return response.status(405).json({error: "METHOD_NOT_ALLOWED"});
    const token = request.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    let decoded;
    try {
      decoded = await auth.verifyIdToken(token || "", true);
    } catch {
      return response.status(401).json({error: "SIGN_IN_REQUIRED"});
    }
    try {
      const snapshot = await db.collection("users").doc(decoded.uid).get();
      const profile = snapshot.exists ? snapshot.data() : null;
      if (!dashboardMfaSatisfied(profile, decoded) || !buildDemoAccess(decoded.uid, profile, [])) {
        return response.status(403).json({error: "DEMOS_REQUIRED"});
      }
      const isAdmin = profile.role === "admin" || profile.username === "chargerent";
      const partner = profile.role === "partner" || profile.partner === true;
      let users = [{...profile, uid: decoded.uid}], assignments = [];
      if (isAdmin || partner) {
        const [accounts, stations] = await Promise.all([
          db.collection("users").select("username", "clientId", "role", "companyName", "name", "regionalPartnerUid", "regionalPartnerId").get(),
          partner && !isAdmin && normalizeId(profile.clientId) ? db.collection("kioskAccess").where("repIds", "array-contains", normalizeId(profile.clientId)).get() : null,
        ]);
        users = accounts.docs.map(doc => ({...doc.data(), uid: doc.id}));
        assignments = stations?.docs.map(doc => doc.data()) || [];
      }
      return response.json(buildDemoAccess(decoded.uid, profile, users, assignments));
    } catch {
      return response.status(503).json({error: "UNAVAILABLE"});
    }
  };
}

module.exports = {buildDemoAccess, createDemosAccessHandler};
