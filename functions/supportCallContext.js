/* eslint-env node */
const {normalizeE164} = require("./supportTelephony");

// Calls API query parameters reach CallInvite.customParameters before CallKit rings.
function supportClientAddress(identity, context) {
  if (typeof identity !== "string" || !/^[A-Za-z0-9_]{1,256}$/.test(identity)) {
    throw new Error("A valid support client identity is required.");
  }
  const parameters = new URLSearchParams({
    supportNumber: normalizeE164(context.supportNumber),
    customerPhone: normalizeE164(context.customerPhone),
    ticketId: String(context.ticketId || ""),
    parentCallSid: String(context.callSid || ""),
  });
  return `client:${identity}?${parameters.toString()}`;
}

module.exports = {supportClientAddress};
