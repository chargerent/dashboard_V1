/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {terminalSecretName} = require("./stripeTerminalPolicy");

test("live Terminal credentials are country-specific and test credentials stay shared", () => {
  assert.equal(terminalSecretName("US", "live"), "STRIPE_US_LIVE_SECRET_KEY");
  assert.equal(terminalSecretName("FR", "live"), "STRIPE_FR_LIVE_SECRET_KEY");
  for (const country of ["US", "FR", "CA"]) {
    assert.equal(terminalSecretName(country, "test"), "STRIPE_TEST_SECRET_KEY");
  }
  assert.throws(() => terminalSecretName("CA", "live"), /not enabled/);
  assert.throws(() => terminalSecretName("GB", "live"), /supported/);
  assert.throws(() => terminalSecretName("US", "unknown"), /supported/);
});
