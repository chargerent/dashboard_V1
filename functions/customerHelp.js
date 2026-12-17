/* eslint-env node */
const {normalizeStationBrand} = require("./stationBrand");
const {resolveCustomerTerms} = require("./customerTerms");

function stationDefaultLanguage(value) {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["en", "english"].includes(key)) return "en";
  if (["fr", "french"].includes(key)) return "fr";
  if (["es", "spanish"].includes(key)) return "es";
  return null;
}

async function resolveStationDefaultLanguage(db, kiosk) {
  const fallback = stationDefaultLanguage(kiosk.ui?.defaultlanguage) || "en";
  const clientId = String(kiosk.info?.client || kiosk.info?.clientId || "").trim().toUpperCase();
  if (!clientId) return fallback;
  const desired = kiosk.ui?.profileSections?.chargerentApp;
  let published;
  if (desired?.releaseId !== undefined) {
    if (typeof desired.releaseId !== "string" || !/^[a-z0-9._-]{1,150}$/.test(desired.releaseId)) return fallback;
    if (kiosk.clientAssignment?.assignedAt && String(desired.appliedAt || "") < kiosk.clientAssignment.assignedAt) return fallback;
    const release = await db.collection("uiProfileAppReleases").doc(desired.releaseId).get();
    const data = release.data();
    if (!release.exists || data?.clientId !== clientId || data.profileId !== desired.profileId ||
        Number(data.profileVersion) !== Number(desired.profileVersion)) return fallback;
    published = data.value;
  } else {
    // A transfer requires a new station-scoped publication; never adopt a draft.
    if (kiosk.clientAssignment?.assignedAt) return fallback;
    const profiles = await db.collection("uiProfiles").where("clientId", "==", clientId).limit(2).get();
    const profile = desired?.profileId ? profiles.docs.find(doc => doc.id === desired.profileId) :
      profiles.docs.length === 1 ? profiles.docs[0] : null;
    published = profile?.data()?.publishedSections?.chargerentApp?.value;
  }
  const language = stationDefaultLanguage(published?.stripeUi?.defaultLanguage);
  return language && published.stripeUi.enabledLanguages?.includes(language) ? language : fallback;
}

// Public projection only. Never return the kiosk document or client data.
function createCustomerHelpHandler({db}) {
  return async (req, res) => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "no-store");
    if (req.method === "OPTIONS") return res.status(204).end();
    if (!["GET", "HEAD"].includes(req.method)) {
      res.set("Allow", "GET, HEAD, OPTIONS");
      return res.status(405).json({error: "Use GET to read station help."});
    }
    if (req.query?.operation === "terms") {
      const stationId = String(req.query.stationid || "").trim().toUpperCase();
      if (stationId && !/^[A-Z0-9_-]{1,64}$/.test(stationId)) return res.status(400).json({error:"Invalid station ID."});
      try {
        const terms = await resolveCustomerTerms({db,clientId:req.query.client,stationId,language:req.query.lang || "en"});
        res.set("X-Robots-Tag", "noindex, nofollow");
        return res.redirect(302,terms.url);
      } catch (error) {
        return res.status(error.status || 503).json({error:error.status ? error.message : "Rental terms are temporarily unavailable. Please try again."});
      }
    }
    const stationId = String(req.query?.station || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,64}$/.test(stationId)) {
      return res.status(400).json({error: "A valid station ID is required."});
    }
    try {
      const result = await db.collection("kiosks").where("stationid", "==", stationId)
          .select("stationid", "stationBrand", "ui.defaultlanguage", "ui.profileSections.chargerentApp",
              "info.client", "info.clientId", "clientAssignment.assignedAt").limit(2).get();
      if (result.empty) return res.status(404).json({error: "Station not found."});
      if (result.docs.length !== 1) throw new Error("Ambiguous station");
      const kiosk = result.docs[0].data();
      const brand = normalizeStationBrand(kiosk.stationBrand);
      const defaultLanguage = await resolveStationDefaultLanguage(db, kiosk);
      res.set("Cache-Control", "public, max-age=60");
      return res.status(200).json({stationId, brand, defaultLanguage});
    } catch {
      return res.status(503).json({error: "Station help is temporarily unavailable."});
    }
  };
}
module.exports = {createCustomerHelpHandler, resolveStationDefaultLanguage};
