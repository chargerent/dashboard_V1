/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {supportClientAddress} = require("./supportCallContext");

test("the called support line travels separately from the caller's country", () => {
  for (const [supportNumber, customerPhone] of [
    ["+19179939355", "+16475550123"], ["+13655443855", "+18185550123"],
  ]) {
    const uri = supportClientAddress("staff_support", {supportNumber, customerPhone,
      ticketId: "CALL-example", callSid: "CAexample"});
    const [address, query] = uri.split("?");
    assert.equal(address, "client:staff_support");
    const parameters = new URLSearchParams(query);
    assert.equal(parameters.get("supportNumber"), supportNumber);
    assert.equal(parameters.get("customerPhone"), customerPhone);
    assert.equal(parameters.get("ticketId"), "CALL-example");
    assert.equal(parameters.get("parentCallSid"), "CAexample");
    assert.ok(query.includes("%2B"), "E.164 plus must survive query decoding");
  }
});

test("client identity and phone fields cannot inject additional query parameters", () => {
  const context = {supportNumber: "+19179939355", customerPhone: "+16475550123"};
  assert.throws(() => supportClientAddress("staff?other=user", context), /identity/);
  assert.throws(() => supportClientAddress("staff", {...context, supportNumber: "unknown"}));
});
