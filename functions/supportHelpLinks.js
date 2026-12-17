/* eslint-env node */
const crypto = require("node:crypto");
const {normalizeSupportClientId} = require('./supportClientId');
const BRANDS = new Set(["chargerent", "chargedrops", "eventcharging"]);
const LINES = {US: "+19179939355", CA: "+13655443855"};
const validReference = (value) => /^R\d{7}$/.test(value || "");

function createSupportHelpLinks({signingKey, now = Date.now}) {
  const key = () => {
    const value = typeof signingKey === "function" ? signingKey() : signingKey;
    if (typeof value !== "string" || Buffer.byteLength(value) < 32) throw new Error("Support link signing is unavailable.");
    return crypto.createHash("sha256").update("chargerent-support-help-v1\n" + value).digest();
  };
  function link(input = {}) {
    const brand = BRANDS.has(input.brand) ? input.brand : "chargerent";
    const stationId = String(input.stationId || "").toUpperCase();
    const chargerId = String(input.chargerId || "");
    const reference = validReference(input.customerReference) ? input.customerReference : "";
    const country = stationId.startsWith("CA") || input.country === "CA" ? "CA" : "US";
    const language = ["en", "fr", "es"].includes(input.language) ? input.language : "en";
    const clientId = normalizeSupportClientId(input.clientId);
    const url = new URL("https://chargerentstations.com/help/chargerent");
    if (brand !== "chargerent") url.searchParams.set("brand", brand);
    if (stationId) url.searchParams.set("stationid", stationId);
    if (chargerId) url.searchParams.set("chargerid", chargerId);
    if (reference) url.searchParams.set("ref", reference);
    if (clientId) url.searchParams.set("client", clientId);
    url.searchParams.set("lang", language); url.searchParams.set("phone", country);
    if (reference || input.rentalId) {
      const context = {v: 1, brand, stationId, customerReference: reference,
        ...(clientId ? {clientId} : {}),
        rentalId: input.rentalId || "", country, supportNumber: LINES[country],
        expiresAt: now() + 30 * 86400000};
      const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(context), "utf8"), cipher.final()]);
      url.hash = "support=" + ["h1", iv.toString("base64url"), encrypted.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
    }
    return url.href;
  }
  function verify(token) {
    if (typeof token !== "string" || token.length > 2000) return null;
    try {
      const [version, iv, encrypted, tag, extra] = token.split(".");
      if (version !== "h1" || extra) return null;
      const decoder = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
      decoder.setAuthTag(Buffer.from(tag, "base64url"));
      const context = JSON.parse(Buffer.concat([decoder.update(Buffer.from(encrypted, "base64url")), decoder.final()]).toString());
      if (context.v !== 1 || !BRANDS.has(context.brand) || !LINES[context.country] ||
          context.supportNumber !== LINES[context.country] || !Number.isFinite(context.expiresAt) ||
          context.expiresAt <= now() || (!validReference(context.customerReference) && !context.rentalId)) return null;
      return context;
    } catch { return null; }
  }
  return {link, verify};
}

module.exports = {createSupportHelpLinks, validReference};
