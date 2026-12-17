/* eslint-env node */
// Company IDs are an allowlist. Never turn a request parameter into a Firestore path.
const ACCOUNTING_ADMIN_UID = "yfVaQAuxjhWPzXQhnNYGkxA4qPB3";
const ACCOUNTING_WADE_UID = "pJb85a6E9abAHreluabMAgwwazA3";
const COMPANIES = Object.freeze({
  chargerent: Object.freeze({id: "chargerent", legalName: "Ocharge LLC", baseCurrency: "USD", country: "US", timezone: "America/Phoenix", startingInvoiceNumber: 1000}),
  "chargerent-inc": Object.freeze({id: "chargerent-inc", legalName: "Chargerent Inc.", baseCurrency: "CAD", country: "CA", timezone: "America/Toronto", startingInvoiceNumber: 1000}),
});
function getAccountingCompany(id = "chargerent") {
  if (typeof id !== "string" || !Object.hasOwn(COMPANIES, id)) {
    const error = new Error("Unknown accounting company."); error.code = "permission-denied"; error.safe = true; throw error;
  }
  return COMPANIES[id];
}
function accountingCompaniesFor(authState = {}) {
  const username = String(authState?.profile?.username || "").trim().toLowerCase();
  if (authState?.uid === ACCOUNTING_ADMIN_UID && authState.isAdmin === true && username === "chargerent") return Object.values(COMPANIES);
  if (authState?.uid === ACCOUNTING_WADE_UID && username === "wade") return [COMPANIES["chargerent-inc"]];
  return [];
}
function resolveAccountingCompany(data = {}, authState = {}) {
  const id = data.companyId === undefined ? accountingCompaniesFor(authState)[0]?.id || "chargerent" : data.companyId;
  const company = getAccountingCompany(id);
  if (!accountingCompaniesFor(authState).some((item) => item.id === company.id)) {
    const error = new Error("You do not have access to this accounting company."); error.code = "permission-denied"; error.safe = true; throw error;
  }
  return company;
}
module.exports = {ACCOUNTING_ADMIN_UID, ACCOUNTING_WADE_UID, COMPANIES, getAccountingCompany, accountingCompaniesFor, resolveAccountingCompany};
