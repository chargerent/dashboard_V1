/* eslint-env node */
const {HttpsError} = require("firebase-functions/v2/https");

// Verified Firebase identity for the existing chargerent admin account.
// Replacing that account requires an explicit update here and in the UI policy.
const {ACCOUNTING_ADMIN_UID, accountingCompaniesFor} = require("./accountingCompanies");
function assertAccountingAccess(authState = {}, companyId = "chargerent") {
  if (accountingCompaniesFor(authState).some((company) => company.id === companyId)) return;
  const error = new HttpsError("permission-denied", companyId === "chargerent" ? "Accounting is available only to the chargerent admin user." : "You do not have access to this accounting company.");
  error.safe = true;
  throw error;
}
module.exports = {ACCOUNTING_ADMIN_UID, assertAccountingAccess};
