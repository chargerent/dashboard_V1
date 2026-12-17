/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {ACCOUNTING_ADMIN_UID, assertAccountingAccess} = require("./accountingAccess");
const {createAccountingService} = require("./accounting");
const {createAccountingWorkspace} = require("./accountingWorkspace");

const allowed = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
const denied = [undefined, null, {}, {uid: "another-admin", isAdmin: true, profile: {username: "george", role: "admin"}}, {...allowed, uid: "another-admin"}, {...allowed, isAdmin: false}, {...allowed, profile: {username: "george"}}, {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, username: "chargerent", tokenClaims: {username: "chargerent"}}];
test("accounting requires the verified chargerent UID, admin authorization, and trusted profile", () => {
  assert.doesNotThrow(() => assertAccountingAccess(allowed));
  for (const state of denied) assert.throws(() => assertAccountingAccess(state), (error) => error.code === "permission-denied" && error.httpErrorCode.status === 403);
});
test("every accounting read and mutation denies other admins before any accounting data access", async () => {
  let accesses = 0;
  const unexpectedRead = async () => {accesses++; throw new Error("Unexpected accounting data access");};
  const ref = {doc: () => ref, collection: () => ref, get: unexpectedRead};
  const db = {collection: () => ref, runTransaction: unexpectedRead};
  const admin = {firestore: {FieldValue: {serverTimestamp: () => "server-time"}}};
  const service = createAccountingService({db, admin});
  const workspace = createAccountingWorkspace({db, admin});
  const actions = ["getWorkspace", "createProduct", "updateProduct", "updateDraftInvoice", "createBankAccount", "issueInvoice", "voidInvoice", "recordPayment", "importTransactions", "reviewTransaction", "reconcile"];
  for (const state of denied) {
    const forbidden = (error) => error.code === "permission-denied";
    await assert.rejects(service.getOverview({authState: state}), forbidden);
    await assert.rejects(service.createDraftInvoice({authState: allowed, profile: allowed.profile}, state), forbidden);
    for (const action of actions) await assert.rejects(workspace.execute({action, authState: allowed, uid: allowed.uid, profile: allowed.profile, isAdmin: true}, state), forbidden);
  }
  assert.equal(accesses, 0);
});
