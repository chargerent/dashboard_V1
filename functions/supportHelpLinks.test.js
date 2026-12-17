/* eslint-env node */
const test = require("node:test"), assert = require("node:assert/strict");
const {createSupportHelpLinks} = require("./supportHelpLinks");
test("checkout and receipt help links carry the public reference and private matching proof separately", () => {
  const service = createSupportHelpLinks({signingKey: "test-signing-key-".repeat(4), now: () => 1000});
  const url = new URL(service.link({customerReference: "R0000123", rentalId: "pi_private", stationId: "CA8007", language: "fr"}));
  assert.equal(url.searchParams.get("ref"), "R0000123"); assert.equal(url.searchParams.get("phone"), "CA");
  assert.equal(url.searchParams.get("lang"), "fr"); assert.ok(!url.href.includes("pi_private"));
  const token = new URLSearchParams(url.hash.slice(1)).get("support");
  const verified = service.verify(token);
  assert.equal(verified.rentalId, "pi_private"); assert.equal(verified.customerReference, "R0000123");
  assert.ok(!url.searchParams.has("support"), "matching proof must stay out of HTTP URL logs");
});
test("matching proof rejects edits, another issuer and expired links", () => {
  const service = createSupportHelpLinks({signingKey: "test-signing-key-".repeat(4), now: () => 1000});
  const token = new URLSearchParams(new URL(service.link({customerReference: "R0000123"})).hash.slice(1)).get("support");
  assert.equal(service.verify(token.slice(0, -4) + "xxxx"), null);
  assert.equal(createSupportHelpLinks({signingKey: "another-test-key-".repeat(4)}).verify(token), null);
  assert.equal(createSupportHelpLinks({signingKey: "test-signing-key-".repeat(4), now: () => 31 * 86400000}).verify(token), null);
});
