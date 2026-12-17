/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createAccountingBankFeed} = require("./accountingBankFeed");
const {createAccountingWorkspace} = require("./accountingWorkspace");
const {ACCOUNTING_ADMIN_UID} = require("./accountingAccess");
const {PROVIDER} = require("./accountingStripeBank");
const auth = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
const admin = {firestore: {FieldValue: {serverTimestamp: () => "2026-11-26T20:00:00Z"}}};
const account = {id: "fca_sample123", livemode: true, status: "active", permissions: ["transactions"], category: "cash", subcategory: "checking", institution_name: "Sample Bank", display_name: "Business checking", last4: "1234"};
const transaction = (id = "bank_txn_1", extra = {}) => ({kind: "upsert", value: {transaction_id: id, account_id: account.id, amountCents: 25000, iso_currency_code: "USD", date: "2026-11-03", name: "Client deposit", pending: false, ...extra}});
async function setup({bind = true, after = "2026-10-31"} = {}) {
  const store = createAccountingTestStore(); let n = 0, changes = [], cursor = "refresh_1", ready = true, disconnects = 0, wait = false;
  const provider = {status: async () => ({ready, provider: PROVIDER}), configure: async () => ({ready: true}), createSession: async () => ({sessionId: "fcsess_sample123", clientSecret: "transient_client_secret", publishableKey: "pk_live_fake123456789"}), retrieveSession: async (sessionId) => ({sessionId, clientSecret: "transient_client_secret", publishableKey: "pk_live_fake123456789", accounts: [account]}), changes: async () => ({changes, cursor, waiting: wait}), disconnect: async () => {disconnects++;}};
  const service = createAccountingBankFeed({db: store.db, admin, provider, clock: () => new Date("2026-11-26T20:00:00Z")}), workspace = createAccountingWorkspace({db: store.db, admin});
  const run = (action, data = {}) => service.execute({action, requestId: `bank_request_${++n}`, ...data}, auth);
  const work = (action, data = {}) => workspace.execute({action, requestId: `workspace_bank_${++n}`, ...data}, auth);
  const bank = await work("createBankAccount", {name: "Checking", openingDate: "2026-10-31", openingBalanceCents: 100000});
  await run("createSession"); const {connectionId} = await run("completeSession", {sessionId: "fcsess_sample123"});
  let status = await run("getStatus"); const accountKey = status.connections[0].accounts[0].key;
  if (bind) await run("bindAccount", {connectionId, accountKey, bankAccountId: bank.bankAccountId, syncAfterDate: after});
  return {...store, service, provider, run, work, connectionId, accountKey, bankAccountId: bank.bankAccountId, setChanges: (value, checkpoint = "refresh_1") => {changes = value; cursor = checkpoint;}, setReady: (value) => {ready = value;}, setWaiting: (value) => {wait = value;}, disconnects: () => disconnects};
}
test("bank sign-in sessions are owner-bound and transient client secrets never enter stored records", async () => {
  const s = await setup({bind: false});
  assert.ok(!JSON.stringify(s.documents()).includes("transient_client_secret"));
  assert.equal((await s.run("completeSession", {sessionId: "fcsess_sample123"})).duplicate, true);
  await assert.rejects(s.run("completeSession", {sessionId: "fcsess_unknown"}), /does not belong/);
  const status = await s.run("getStatus"); assert.equal(status.connections.length, 1);
  assert.ok(!JSON.stringify(status).includes(account.id)); assert.equal(status.connections[0].accounts[0].mask, "1234");
  const state = await s.work("getWorkspace"); assert.ok(!JSON.stringify(state).includes(account.id));
});
test("download retries preserve distinct transactions and never post unreviewed bank activity", async () => {
  const s = await setup(); s.setChanges([transaction("one"), transaction("two")]);
  assert.equal((await s.run("syncNow", {connectionId: s.connectionId})).added, 2);
  assert.equal((await s.run("syncNow", {connectionId: s.connectionId})).added, 0);
  const state = await s.work("getWorkspace"); assert.equal(state.bankTransactions.length, 2); assert.equal(state.bankTransactions[0].status, "pending");
  assert.equal(state.bankAccounts[0].ledgerBalanceCents, 100000); assert.equal(state.entries.length, 1); assert.equal(state.summary.unreviewedTransactionCount, 2);
});
test("pending-to-posted transitions import once and removed unreviewed rows leave the ledger untouched", async () => {
  const s = await setup(); s.setChanges([transaction("one", {pending: true})]); await s.run("syncNow", {connectionId: s.connectionId}); assert.equal((await s.work("getWorkspace")).bankTransactions.length, 0);
  s.setChanges([transaction("one")], "refresh_2"); await s.run("syncNow", {connectionId: s.connectionId});
  s.setChanges([{kind: "removed", value: {transaction_id: "one"}}], "refresh_3"); await s.run("syncNow", {connectionId: s.connectionId});
  const state = await s.work("getWorkspace"); assert.equal(state.bankTransactions[0].status, "removed"); assert.equal(state.entries.length, 1); assert.equal(state.bankAccounts[0].ledgerBalanceCents, 100000);
});
test("concurrent manual and scheduled syncing claim one connection", async () => {
  const s = await setup(); let release, entered; const started = new Promise(resolve => {entered = resolve;});
  s.provider.changes = async () => {entered(); await new Promise(resolve => {release = resolve;}); return {changes: [transaction()], cursor: "refresh_1"};};
  const first = s.service.sync(s.connectionId); await started;
  assert.equal((await s.service.sync(s.connectionId)).busyOrUnassigned, true);
  release(); await first; assert.equal((await s.work("getWorkspace")).bankTransactions.length, 1);
});
test("bank changes to posted transactions preserve books and prevent reconciliation until reviewed", async () => {
  const s = await setup(); s.setChanges([transaction()]); await s.service.sync(s.connectionId);
  let state = await s.work("getWorkspace"); await s.work("reviewTransaction", {transactionId: state.bankTransactions[0].id, mode: "category", categoryId: "service_income"});
  s.setChanges([transaction("bank_txn_1", {amountCents: 35000})], "refresh_2"); assert.equal((await s.service.sync(s.connectionId)).needsReview, 1);
  state = await s.work("getWorkspace"); assert.equal(state.bankAccounts[0].ledgerBalanceCents, 125000); assert.equal(state.bankTransactions[0].amountCents, 25000); assert.equal(state.bankFeedIssues[0].proposedAmountCents, 35000);
  await assert.rejects(s.work("reconcile", {bankAccountId: s.bankAccountId, statementEndDate: "2026-11-25", statementEndingBalanceCents: 125000, entryIds: state.entries.filter(e => e.bankAccountId === s.bankAccountId).map(e => e.id)}), /Resolve bank-feed changes/);
});
test("sync start dates and active-feed CSV guards prevent overlapping imports", async () => {
  const s = await setup({bind: false});
  await s.work("importTransactions", {bankAccountId: s.bankAccountId, rows: [{postedDate: "2026-11-02", description: "Historical deposit", amountCents: 1000}]});
  await assert.rejects(s.run("bindAccount", {connectionId: s.connectionId, accountKey: s.accountKey, bankAccountId: s.bankAccountId, syncAfterDate: "2026-10-31"}), /overlaps/);
  await s.run("bindAccount", {connectionId: s.connectionId, accountKey: s.accountKey, bankAccountId: s.bankAccountId, syncAfterDate: "2026-11-02"});
  await assert.rejects(s.work("importTransactions", {bankAccountId: s.bankAccountId, rows: [{postedDate: "2026-11-03", description: "Overlap", amountCents: 1000}]}), /bank feed/);
  s.setChanges([transaction("older", {date: "2026-11-02"}), transaction("newer", {date: "2026-11-03"})]); await s.service.sync(s.connectionId);
  assert.equal((await s.work("getWorkspace")).bankTransactions.length, 2);
});
test("an interrupted multi-chunk update keeps its checkpoint and safely replays completed chunks", async () => {
  const s = await setup(); const changes = Array.from({length: 101}, (_, i) => transaction(`id_${i}`)); changes[100] = transaction("id_100", {iso_currency_code: "CAD"}); s.setChanges(changes);
  await assert.rejects(s.service.sync(s.connectionId), /currency/);
  assert.equal((await s.work("getWorkspace")).bankTransactions.length, 100);
  const privateState = s.documents().find(d => d.path.includes("/bankConnectionSecrets/")); assert.equal(privateState.cursor, "");
  s.setChanges(Array.from({length: 101}, (_, i) => transaction(`id_${i}`))); await s.service.sync(s.connectionId);
  assert.equal((await s.work("getWorkspace")).bankTransactions.length, 101); assert.equal(s.documents().find(d => d.path.includes("/bankConnectionSecrets/")).cursor, "refresh_1");
});
test("waiting for bank refreshes does not mark a completed sync and disconnect retains accounting history", async () => {
  const s = await setup(); s.setWaiting(true); await s.service.sync(s.connectionId);
  let status = await s.run("getStatus"); assert.equal(status.connections[0].lastSyncedAt, null); assert.equal(status.connections[0].lastSync.waiting, true);
  await assert.rejects(s.run("disconnect", {connectionId: s.connectionId}), /Confirm/);
  await s.run("disconnect", {connectionId: s.connectionId, confirmed: true}); assert.equal(s.disconnects(), 1);
  assert.equal((await s.run("getStatus")).connections[0].status, "disconnected"); assert.equal((await s.work("getWorkspace")).entries.length, 1);
  assert.equal((await s.service.sync(s.connectionId)).busyOrUnassigned, true);
});
test("missing provider activation skips scheduled calls and all bank actions deny other admins first", async () => {
  const store = createAccountingTestStore(), provider = {status: async () => ({ready: false})};
  const service = createAccountingBankFeed({db: store.db, admin, provider});
  assert.deepEqual(await service.runScheduled(), {configured: false, synced: 0, errors: 0});
  for (const action of ["getStatus", "configureProvider", "createSession", "resumeSession", "completeSession", "bindAccount", "syncNow", "disconnect"]) await assert.rejects(service.execute({action}, {uid: "other-admin", isAdmin: true, profile: {username: "chargerent"}}), /chargerent admin/);
  assert.equal(store.documents().length, 0);
});
