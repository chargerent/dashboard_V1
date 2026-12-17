/* eslint-env node */
const {normalizeInvoiceDraft, serializeInvoice} = require("./accounting");

const STARTING_QUOTE_NUMBER = 1000;
function normalizeQuote(data = {}, currency = "USD") {
  const quoteDate = data.quoteDate || data.issueDate;
  const validUntil = data.validUntil || data.dueDate;
  const value = normalizeInvoiceDraft({...data, issueDate: quoteDate, dueDate: validUntil}, currency);
  if (value.totalCents <= 0) {
    const error = new Error("A quote must have a positive total."); error.code = "invalid-argument"; error.safe = true; throw error;
  }
  const result = {...value, quoteDate: value.issueDate, validUntil: value.dueDate};
  for (const field of ["issueDate", "dueDate", "balanceDueCents"]) delete result[field];
  return result;
}
function serializeQuote(id, value) {
  const invoice = serializeInvoice({id, data: () => ({...value, issueDate: value.quoteDate, dueDate: value.validUntil})});
  const quote = {...invoice};
  for (const field of ["invoiceNumber", "paidCents", "balanceDueCents", "issueDate", "dueDate", "recurringScheduleId", "recurringPeriod", "leasePeriodStart", "leasePeriodEnd", "emailDelivery", "sourceQuoteId", "sourceQuoteNumber"]) delete quote[field];
  return {...quote, quoteNumber: String(value.quoteNumber), quoteDate: invoice.issueDate, validUntil: invoice.dueDate, version: value.version, convertedInvoiceId: value.convertedInvoiceId || "", convertedInvoiceNumber: value.convertedInvoiceNumber || ""};
}
module.exports = {STARTING_QUOTE_NUMBER, normalizeQuote, serializeQuote};
