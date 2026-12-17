/* eslint-env node */
const {createHash} = require("node:crypto");
function invalid(message) { const error = new Error(message); error.code = "invalid-argument"; error.safe = true; throw error; }
function text(value, max, label, required = false) {
  const result = String(value || "").trim();
  if ((required && !result) || result.length > max) invalid(`${label} is required and must be no more than ${max} characters.`);
  return result;
}
function emails(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[,;]/);
  const result = [...new Set(list.map((email) => String(email).trim().toLowerCase()).filter(Boolean))];
  if (result.length > 10 || result.some((email) => email.length > 254 || !/^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+\.[^\s@<>,;:"\\]+$/.test(email))) invalid("Use up to 10 valid billing email addresses, separated by commas.");
  return result;
}
function normalizeClient(data = {}) {
  const name = text(data.name, 160, "Client name", true).replace(/\s+/g, " ");
  const toEmails = emails(data.toEmails ?? data.customerEmail);
  const ccEmails = emails(data.ccEmails).filter((email) => !toEmails.includes(email));
  const termsDays = Number(data.termsDays ?? 30);
  if (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 90) invalid("Client payment terms must be from 0 to 90 days.");
  const billingAddress = text(data.billingAddress, 600, "Billing address"), shippingAddress = text(data.shippingAddress, 600, "Shipping address");
  if ([billingAddress, shippingAddress].some((value) => value.split(/\r?\n/).length > 10)) invalid("Addresses must contain no more than 10 lines.");
  return {name, customerEmail: toEmails[0] || "", toEmails, ccEmails, billingAddress, shippingAddress, phone: text(data.phone, 80, "Phone"), termsDays, notes: text(data.notes, 1000, "Client notes"), active: data.active !== false};
}
function clientKey(value) { return createHash("sha256").update(JSON.stringify([value.name.toLowerCase(), value.customerEmail])).digest("hex").slice(0, 32); }
function serializeClient(id, value) { return {...normalizeClient(value), id, version: value.version || 1}; }
async function snapshotClient({transaction, companyRef, draft}) {
  if (!draft.clientId) return draft;
  const snap = await transaction.get(companyRef.collection("clients").doc(draft.clientId));
  if (!snap.exists || snap.data().active === false) invalid("This client is missing or archived. Select an active client or enter billing details manually.");
  return {...draft, clientVersion: snap.data().version || 1};
}
module.exports = {normalizeClient, clientKey, serializeClient, snapshotClient};
