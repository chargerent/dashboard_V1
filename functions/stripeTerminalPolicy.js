/* eslint-env node */
function approvedLiveReader(country, readerType) {
  return (country === "US" && readerType === "stripe_m2") ||
    (country === "FR" && readerType === "bbpos_wisepad3");
}

function terminalSecretName(country, mode) {
  if (!["US", "CA", "FR"].includes(country) || !["test", "live"].includes(mode)) {
    throw new Error("A supported Stripe Terminal mode and account country are required.");
  }
  if (mode === "test") return "STRIPE_TEST_SECRET_KEY";
  if (country === "US") return "STRIPE_US_LIVE_SECRET_KEY";
  if (country === "FR") return "STRIPE_FR_LIVE_SECRET_KEY";
  throw new Error("Live Stripe Terminal is not enabled for the Canadian account.");
}

module.exports = {approvedLiveReader, terminalSecretName};
