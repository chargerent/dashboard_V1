/* eslint-env node */
const {normalizeSupportClientId} = require('./supportClientId');
const ENTRY_POINTS = new Set(["website", "charger_qr", "station_qr", "qr_landing_page"]);
// ISO country codes; a country is a display/routing hint, never rental proof.
const COUNTRIES = new Set("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" "));

function normalizedVisitorCountry(value) {
  const country = typeof value === "string" ? value.trim().toUpperCase() : "";
  return COUNTRIES.has(country) ? country : "";
}

function inferSupportEntryPoint(context) {
  if (ENTRY_POINTS.has(context?.entryPoint)) return context.entryPoint;
  if (context?.customerReference) return "website";
  if (context?.chargerId) return "charger_qr";
  if (context?.stationId) return "station_qr";
  return "qr_landing_page";
}

function normalizedQrContext(value) {
  if (!value || typeof value !== "object" || !["chargerent", "chargedrops", "eventcharging"].includes(value.brand)) return null;
  const stationId = typeof value.stationId === "string" ? value.stationId.trim().toUpperCase() : "";
  const chargerId = typeof value.chargerId === "string" ? value.chargerId.trim() : "";
  const language = typeof value.language === "string" ? value.language.trim().toLowerCase() : "";
  const supportNumber = typeof value.supportNumber === "string" ? value.supportNumber.trim() : "";
  const customerReference = typeof value.customerReference === "string" ? value.customerReference.trim().toUpperCase() : "";
  const cardLastFour = typeof value.cardLastFour === "string" ? value.cardLastFour.trim() : "";
  const entryPoint = typeof value.entryPoint === "string" ? value.entryPoint.trim() : "";
  if (entryPoint && !ENTRY_POINTS.has(entryPoint)) return null;
  if (cardLastFour && !/^\d{4}$/.test(cardLastFour)) return null;
  const clientId = normalizeSupportClientId(value.clientId);
  const visitorCountry = normalizedVisitorCountry(value.visitorCountry);
  if (clientId === null) return null;
  if (stationId && !/^[A-Z0-9_-]{1,64}$/.test(stationId)) return null;
  if (chargerId && !/^[A-Za-z0-9_-]{1,120}$/.test(chargerId)) return null;
  if (customerReference && !/^R\d{7}$/.test(customerReference)) return null;
  if (!["en", "fr", "es"].includes(language) || !/^\+[1-9]\d{7,14}$/.test(supportNumber)) return null;
  return {brand: value.brand, stationId, chargerId, language, supportNumber,
    ...(visitorCountry ? {visitorCountry} : {}),
    ...(clientId ? {clientId} : {}),
    ...(cardLastFour ? {cardLastFour} : {}),
    ...(entryPoint ? {entryPoint} : {}),
    ...(customerReference ? {customerReference} : {})};
}

function parseSupportQrMessage(body, receivedNumber) {
  if (typeof body !== "string" || body.length > 12000) return null;
  const lines = body.split(/\r?\n/).map((line) => line.trim());
  if (!/\bChargerent\b/i.test(lines[0] || "")) return null;
  const fields = {};
  for (const line of lines.slice(1)) {
    const match = line.match(/^(Station|Charger|Language|Support):\s*(\S+)$/);
    if (!match) continue;
    if (fields[match[1]] !== undefined) return null;
    fields[match[1]] = match[2];
  }
  // QR context is a customer-provided search hint, never proof of a rental.
  if (fields.Support !== receivedNumber) return null;
  return normalizedQrContext({brand: "chargerent", stationId: fields.Station, chargerId: fields.Charger,
    language: fields.Language, supportNumber: fields.Support});
}

module.exports = {normalizedQrContext, parseSupportQrMessage, inferSupportEntryPoint};
