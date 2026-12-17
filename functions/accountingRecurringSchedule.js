/* eslint-env node */
const {createHash} = require("node:crypto");
const {normalizeInvoiceDraft} = require("./accounting");

const TIMEZONE = "America/Phoenix";
const MAX_ACTIVE_SCHEDULES = 200;
function invalid(message) {
  const error = new Error(message); error.code = "invalid-argument"; error.safe = true; throw error;
}
function date(value, label = "Date") {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text) invalid(`${label} must be a valid date.`);
  return text;
}
function localDate(now, timezone = TIMEZONE) { return new Intl.DateTimeFormat("en-CA", {timeZone: timezone}).format(now); }
function localHour(now, timezone = TIMEZONE) { return Number(new Intl.DateTimeFormat("en-US", {timeZone: timezone, hour: "2-digit", hourCycle: "h23"}).format(now)); }
function addDays(value, days) { return new Date(Date.parse(date(value)) + days * 86400000).toISOString().slice(0, 10); }
function monthDate(year, month, day) {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10);
}
function nextMonthlyDate(value, day) {
  const current = new Date(date(value));
  return monthDate(current.getUTCFullYear(), current.getUTCMonth() + 1, day);
}
function onOrAfter(value, day, startDate) {
  const threshold = value < startDate ? startDate : value;
  const current = new Date(date(threshold));
  const candidate = monthDate(current.getUTCFullYear(), current.getUTCMonth(), day);
  return candidate >= threshold ? candidate : nextMonthlyDate(candidate, day);
}
function shortText(value, maximum, label, required = false) {
  const result = String(value || "").trim().replace(/[\r\n]+/g, " ");
  if ((required && !result) || result.length > maximum) invalid(`${label} is required and must be no more than ${maximum} characters.`);
  return result;
}
function recipient(value) {
  const email = String(value || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+\.[^\s@<>,;:"\\]+$/.test(email)) invalid("Enter one valid billing email address.");
  return email;
}
function recipientList(value, required = true) {
  const parts = Array.isArray(value) ? value : String(value || "").split(/[,;]/);
  const emails = [...new Set(parts.map((part) => String(part || "").trim()).filter(Boolean).map(recipient))];
  if ((required && emails.length === 0) || emails.length > 10) invalid("Use 1–10 billing recipients, separated by commas.");
  return emails;
}
function normalizeSchedule(data, today, company = {baseCurrency: "USD", timezone: TIMEZONE}) {
  const name = shortText(data.name, 120, "Lease / venue name", true);
  const startDate = date(data.startDate, "First invoice date");
  const billingDay = Number(data.billingDay);
  if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) invalid("Monthly billing day must be between 1 and 31.");
  const start = new Date(startDate);
  if (monthDate(start.getUTCFullYear(), start.getUTCMonth(), billingDay) !== startDate) invalid("The first invoice date must match the monthly billing day (or the last day of a shorter month).");
  const endDate = data.endDate ? date(data.endDate, "End date") : "";
  if (endDate && endDate < startDate) invalid("End date cannot precede the first invoice date.");
  const termsDays = Number(data.termsDays);
  if (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 90) invalid("Payment terms must be from 0 to 90 days.");
  if (!Array.isArray(data.lineItems) || data.lineItems.length < 1 || data.lineItems.length > 20) invalid("A recurring lease needs 1–20 product lines.");
  const toEmails = recipientList(data.toEmails ?? data.customerEmail);
  const ccEmails = recipientList(data.ccEmails, false).filter((email) => !toEmails.includes(email));
  const invoice = normalizeInvoiceDraft({...data, customerEmail: toEmails[0], issueDate: startDate, dueDate: addDays(startDate, termsDays), paymentTerms: termsDays ? `Net ${termsDays}` : "Due on receipt", lineItems: data.lineItems.map((item) => {
    if ((!item.productId && !String(item.productName || "").trim()) || !Number.isSafeInteger(item.quantityMillis) || item.quantityMillis % 1000 !== 0) invalid("Select a product or enter an existing lease item, and a whole number of stations for every line.");
    return {...item, pricingMode: "monthly", eventDays: null, incomeAccount: "service_income"};
  })}, company.baseCurrency);
  if (invoice.notes.length > 1800) invalid("Recurring invoice notes must be no more than 1800 characters.");
  if (data.status != null && !["active", "paused"].includes(data.status)) invalid("Choose active or paused for the lease schedule.");
  if (invoice.totalCents <= 0) invalid("A recurring invoice must have a positive total.");
  return {name, startDate, billingDay, endDate, termsDays, clientId: invoice.clientId, clientVersion: invoice.clientVersion, customerName: invoice.customerName, customerEmail: invoice.customerEmail, toEmails, ccEmails, billingAddress: invoice.billingAddress, shippingAddress: invoice.shippingAddress, purchaseOrder: invoice.purchaseOrder, notes: invoice.notes, lineItems: invoice.lineItems, subtotalCents: invoice.subtotalCents, taxEnabled: invoice.taxEnabled, taxRateMilliPercent: invoice.taxRateMilliPercent, taxCents: invoice.taxCents, totalCents: invoice.totalCents, currency: company.baseCurrency, timezone: company.timezone, status: data.status === "active" ? "active" : "paused", validatedOn: today};
}
function contractKey(schedule) { return createHash("sha256").update(JSON.stringify([schedule.name.toLowerCase(), schedule.customerEmail])).digest("hex"); }
function timestamp(value) { return value?.toDate ? value.toDate().toISOString() : value || null; }
function serializeSchedule(id, value) {
  const fields = ["clientId", "clientVersion", "name", "startDate", "billingDay", "endDate", "termsDays", "customerName", "customerEmail", "toEmails", "ccEmails", "billingAddress", "shippingAddress", "purchaseOrder", "notes", "lineItems", "subtotalCents", "taxEnabled", "taxRateMilliPercent", "taxCents", "totalCents", "currency", "timezone", "status", "version", "nextInvoiceDate", "lastInvoiceId", "lastInvoiceNumber", "lastInvoiceDate", "lastEmailStatus", "lastError", "sourceQuickBooksTemplateId", "sourceQuickBooksUrl", "sourceQuickBooksCutoverDate"];
  const result = Object.fromEntries(fields.map((key) => [key, value[key] ?? null]));
  return {...result, id, lastCheckedAt: timestamp(value.lastCheckedAt), lastSentAt: timestamp(value.lastSentAt)};
}
module.exports = {TIMEZONE, MAX_ACTIVE_SCHEDULES, date, localDate, localHour, addDays, nextMonthlyDate, onOrAfter, normalizeSchedule, contractKey, recipient, recipientList, serializeSchedule};
