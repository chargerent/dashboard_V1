/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createAccountingStripeClient} = require("./accountingStripeClient");
test("accounting accepts live restricted keys and recreates its isolated client after rotation", () => {
  let secret = "rk_live_restricted123456789";
  const made = [];
  function Stripe(key, options) {made.push({key, options});}
  const getClient = createAccountingStripeClient({Stripe, readSecret: () => secret});
  const first = getClient();
  assert.equal(first.mode, "live");
  assert.equal(getClient().stripe, first.stripe);
  secret = "rk_live_replacement123456789";
  assert.notEqual(getClient().stripe, first.stripe);
  assert.equal(made.length, 2);
  assert.equal(made[0].options.appInfo.name, "Chargerent Accounting Bank Feed");
});
test("accounting rejects missing, publishable, test, and malformed keys without disclosing them", () => {
  for (const key of ["", "pk_live_public123456789", "rk_test_private123456789", "sk_test_private123456789", "sk_live_short", "sensitive-invalid-key"]) {
    const getClient = createAccountingStripeClient({Stripe: () => {throw Error("Unexpected construction");}, readSecret: () => key});
    assert.throws(getClient, error => error.safe === true && error.code === "failed-precondition" && !error.message.includes(key || "rk_test"));
  }
});
