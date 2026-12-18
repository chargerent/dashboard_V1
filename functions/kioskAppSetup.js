/* eslint-env node */
const {HttpsError} = require("firebase-functions/v2/https");
const moduleMatches = (a, b) => a === b || `1000${a}` === b || a === `1000${b}`;

function normalizeAppSetup(value) {
  if (value === undefined || value === null) return null;
  const {connectionMode, hardwareVendor, paymentTerminal, stripeMode} = value;
  if (!["direct", "remote"].includes(connectionMode) ||
      !["besiter", "lita"].includes(hardwareVendor) ||
      !["stripe_m2", "bbpos_wisepad3", "nayax", "none"].includes(paymentTerminal) ||
      !["test", "live"].includes(stripeMode)) {
    throw new HttpsError("invalid-argument", "Choose the module connection, machine, and payment terminal.");
  }
  if (hardwareVendor === "lita" && connectionMode === "remote") {
    throw new HttpsError("failed-precondition", "Lita currently requires a direct module connection.");
  }
  return {connectionMode, hardwareVendor, paymentTerminal, stripeMode};
}

function assertAppSetupMatchesKiosk(setup, kiosk, stationId) {
  if (!setup) return;
  const vendor = kiosk.hardware?.vendor || "besiter";
  const execution = kiosk.hardware?.checkoutExecution || "backend";
  if (vendor !== setup.hardwareVendor || execution !== (setup.connectionMode === "direct" ? "local" : "backend")) {
    throw new HttpsError("failed-precondition",
        `${stationId} has different machine or module connection settings. Update station provisioning or choose a matching station.`);
  }
  const country = String(kiosk.info?.country || "").trim().toUpperCase();
  if ((setup.paymentTerminal === "stripe_m2" && country !== "US") ||
      (setup.paymentTerminal === "bbpos_wisepad3" && !["CA", "FR"].includes(country))) {
    throw new HttpsError("failed-precondition", "Choose a Stripe reader supported in the station's address country.");
  }
  if (setup.paymentTerminal.startsWith("stripe_") || setup.paymentTerminal === "bbpos_wisepad3") {
    const {approvedLiveReader} = require("./stripeTerminalPolicy");
    if (setup.stripeMode === "live" && !approvedLiveReader(country, setup.paymentTerminal)) {
      throw new HttpsError("failed-precondition", "Live payments are not enabled for this reader and country.");
    }
  }
}

module.exports = {normalizeAppSetup, assertAppSetupMatchesKiosk, moduleMatches};
