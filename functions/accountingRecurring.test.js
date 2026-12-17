/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createAccountingRecurring} = require("./accountingRecurring");
const {createAccountingWorkspace} = require("./accountingWorkspace");
const {ACCOUNTING_ADMIN_UID} = require("./accountingAccess");
const {seedApprovedCatalog} = require("./accountingCatalogSeed");
const {products} = require("./assets/accounting-catalog-20261126.json");
const {nextMonthlyDate, onOrAfter, normalizeSchedule, recipientList} = require("./accountingRecurringSchedule");
const admin = {firestore: {FieldValue: {serverTimestamp: () => "2026-11-26T19:00:00Z"}}};
const auth = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
const base = () => ({name: "Example venue lease", customerName: "Example venue", customerEmail: "billing@example.com", ccEmails: "accounts@example.com", billingAddress: "10 Example Road", shippingAddress: "", startDate: "2027-01-01", billingDay: 1, endDate: "", termsDays: 0, status: "active", taxEnabled: false, notes: "", lineItems: [{productId: "product_CTS12", productName: "CTS12 station", description: "Monthly lease", quantityMillis: 2000, unitPriceCents: 20000}]});
async function setup(overrides = {}) {
  const store = createAccountingTestStore();
  await seedApprovedCatalog({db: store.db, admin, products, apply: true});
  let current = new Date("2026-11-26T19:00:00Z"), count = 0;
  const sent = [], prepared = [];
  const mailer = {verify: async () => ({ready: true}), prepare: async (invoice) => {prepared.push(invoice); return {send: async () => {sent.push(invoice); return {messageId: `mail_${invoice.id}`};}};}, ...overrides};
  const service = createAccountingRecurring({db: store.db, admin, mailer, clock: () => current});
  const workspace = createAccountingWorkspace({db: store.db, admin});
  const run = (action, data = {}) => service.execute({action, requestId: `recurring_request_${++count}`, ...data}, auth);
  const create = async (changes = {}) => (await run("createSchedule", {schedule: {...base(), ...changes}})).schedule;
  const state = () => workspace.execute({action: "getWorkspace"}, auth);
  const set = async (collection, id, value) => store.db.runTransaction(async (tx) => tx.set(store.db.collection("accounting").doc("chargerent").collection(collection).doc(id), value, {merge: true}));
  return {store, service, workspace, run, create, state, sent, prepared, mailer, set, clock: (value) => {current = new Date(value);}};
}
test("monthly billing keeps its original day through short and leap-year months", () => {
  assert.equal(nextMonthlyDate("2027-01-31", 31), "2027-02-28");
  assert.equal(nextMonthlyDate("2027-02-28", 31), "2027-03-31");
  assert.equal(nextMonthlyDate("2028-01-31", 31), "2028-02-29");
  assert.equal(onOrAfter("2027-02-20", 1, "2027-01-01"), "2027-03-01");
});
test("schedule validation supports existing lease items, To/CC recipients, exact tax and payment terms", () => {
  const data = {...base(), customerEmail: "First@example.com,second@example.com", ccEmails: "SECOND@example.com;cc@example.com", taxEnabled: true, taxRateMilliPercent: 9250, lineItems: [{productName: "CK30 Lease [custom]", description: "30 capacity kiosk lease", quantityMillis: 2000, unitPriceCents: 48500}]};
  const normalized = normalizeSchedule(data, "2026-11-26");
  assert.deepEqual(normalized.toEmails, ["first@example.com", "second@example.com"]);
  assert.deepEqual(normalized.ccEmails, ["cc@example.com"]);
  assert.equal(normalized.totalCents, 105973);
  assert.throws(() => recipientList("valid@example.com,\r\nBcc: other@example.com"), /valid billing email/);
  assert.throws(() => normalizeSchedule({...data, startDate: "2027-01-02"}, "2026-11-26"), /match/);
  assert.throws(() => normalizeSchedule({...data, lineItems: [{...data.lineItems[0], quantityMillis: 1500}]}, "2026-11-26"), /whole number/);
  assert.throws(() => normalizeSchedule({...data, notes: "x".repeat(1801)}, "2026-11-26"), /1800/);
});
test("schedule creation is idempotent and prevents a duplicate lease reference for the same recipient", async () => {
  const {run, create, state} = await setup();
  const payload = {schedule: base(), requestId: "stable_create"};
  const first = await run("createSchedule", payload);
  assert.equal((await run("createSchedule", payload)).schedule.id, first.schedule.id);
  await assert.rejects(run("createSchedule", {...payload, schedule: {...base(), termsDays: 30}}), /different recurring data/);
  await assert.rejects(create(), /already exists/);
  assert.equal((await state()).recurringSchedules.length, 1);
  await assert.rejects(create({name: "Past", startDate: "2026-01-01"}), /today or a future/);
});
test("concurrent runs issue one balanced invoice and send one PDF email per lease month", async () => {
  const {service, create, state, clock, sent, set} = await setup();
  const schedule = await create();
  await set("products", "product_CTS12", {monthlyLeaseCents: 99900});
  clock("2027-01-01T15:59:00Z");
  assert.equal((await service.runDue()).beforeBillingTime, true);
  assert.equal((await state()).invoices.length, 0);
  clock("2027-01-01T16:00:00Z");
  await Promise.all([service.runDue(), service.runDue()]);
  await service.runDue();
  let workspace = await state();
  assert.equal(workspace.invoices.length, 1); assert.equal(workspace.entries.length, 1); assert.equal(sent.length, 1);
  assert.equal(workspace.invoices[0].invoiceNumber, "1000");
  assert.equal(workspace.invoices[0].totalCents, 40000);
  assert.equal(workspace.invoices[0].status, "issued");
  assert.equal(workspace.invoices[0].emailDelivery.status, "sent");
  assert.equal(workspace.invoices[0].dueDate, "2027-01-01");
  assert.equal(workspace.entries[0].lines.reduce((sum, item) => sum + item.debitCents - item.creditCents, 0), 0);
  assert.equal(workspace.balances.accounts_receivable, 40000);
  assert.deepEqual(sent[0].deliveryCCEmails, ["accounts@example.com"]);
  clock("2027-02-01T16:00:00Z"); await service.runDue(); workspace = await state();
  assert.equal(workspace.invoices.length, 2); assert.equal(sent.length, 2); assert.equal(workspace.company.nextInvoiceNumber, 1002);
  assert.equal(workspace.recurringSchedules.find((item) => item.id === schedule.id).nextInvoiceDate, "2027-03-01");
});
test("lease end dates stop future invoices while the final invoice is still emailed", async () => {
  const {service, create, state, clock, sent} = await setup();
  await create({startDate: "2027-01-31", billingDay: 31, endDate: "2027-02-28", termsDays: 30});
  clock("2027-01-31T16:00:00Z"); await service.runDue();
  clock("2027-02-28T16:00:00Z"); await service.runDue();
  clock("2027-03-31T16:00:00Z"); await service.runDue();
  const workspace = await state();
  assert.equal(workspace.invoices.length, 2); assert.equal(sent.length, 2);
  assert.equal(workspace.recurringSchedules[0].status, "completed");
  assert.equal(workspace.recurringSchedules[0].nextInvoiceDate, "2027-03-31");
});
test("pause holds unsent email; resuming skips unbilled paused months", async () => {
  const {service, create, state, clock, run, sent} = await setup();
  let schedule = await create(); clock("2027-01-01T16:00:00Z");
  await service.generateCycle(schedule.id); schedule = (await state()).recurringSchedules[0];
  await run("setScheduleStatus", {scheduleId: schedule.id, expectedVersion: schedule.version, status: "paused"});
  await service.runDue(); assert.equal(sent.length, 0);
  clock("2027-03-10T16:00:00Z"); schedule = (await state()).recurringSchedules[0];
  await run("setScheduleStatus", {scheduleId: schedule.id, expectedVersion: schedule.version, status: "active"});
  await service.runDue();
  const workspace = await state(); assert.equal(workspace.invoices.length, 1); assert.equal(sent.length, 1);
  assert.equal(workspace.recurringSchedules[0].nextInvoiceDate, "2027-04-01");
});
test("locked accounting periods leave the schedule for review without consuming invoice numbers", async () => {
  const {store, service, create, state, clock} = await setup(); await create();
  await store.db.runTransaction(async (tx) => tx.set(store.db.collection("accounting").doc("chargerent"), {lockedThrough: "2027-01-31"}));
  clock("2027-01-01T16:00:00Z"); const run = await service.runDue(); const workspace = await state();
  assert.equal(run.errors, 1); assert.equal(workspace.invoices.length, 0); assert.equal(workspace.company.nextInvoiceNumber, 1000);
  assert.match(workspace.recurringSchedules[0].lastError, /locked accounting period/);
});
test("pre-send failures retry at most three times and never create another invoice", async () => {
  let prepares = 0;
  const {service, create, state, clock} = await setup({prepare: async () => {prepares++; throw new Error("SMTP authorization unavailable");}});
  await create();
  for (const hour of [16, 17, 18, 19]) { clock(`2027-01-01T${hour}:00:00Z`); await service.runDue(); }
  const workspace = await state(); assert.equal(prepares, 3); assert.equal(workspace.invoices.length, 1);
  assert.equal(workspace.invoices[0].emailDelivery.status, "failed"); assert.equal(workspace.invoices[0].emailDelivery.attempts, 3);
});
test("an uncertain send stops automatic retries and requires review before sending the existing invoice again", async () => {
  let calls = 0;
  const {service, create, state, run, clock, mailer} = await setup({prepare: async () => ({send: async () => {calls++; throw new Error("connection lost after DATA");}})});
  await create(); clock("2027-01-01T16:00:00Z"); await service.runDue(); await service.runDue();
  const invoice = (await state()).invoices[0]; assert.equal(calls, 1); assert.equal(invoice.emailDelivery.status, "delivery_unknown");
  await assert.rejects(run("retryDelivery", {emailId: invoice.id}), /Check the sender mailbox/);
  mailer.prepare = async (value) => ({send: async () => {calls++; assert.deepEqual(value.deliveryToEmails, ["updated@example.com"]); return {messageId: "confirmed_send"};}});
  await run("retryDelivery", {emailId: invoice.id, to: "updated@example.com", cc: "", confirmedNotSent: true});
  await service.runDue(); const workspace = await state();
  assert.equal(calls, 2); assert.equal(workspace.invoices.length, 1); assert.equal(workspace.entries.length, 1);
  assert.equal(workspace.invoices[0].emailDelivery.to, "updated@example.com"); assert.equal(workspace.invoices[0].emailDelivery.status, "sent");
});
test("expired sending leases are quarantined, while preparation leases can recover safely", async () => {
  const {service, create, state, clock, set, sent} = await setup();
  const schedule = await create(); clock("2027-01-01T16:00:00Z"); const {invoiceId} = await service.generateCycle(schedule.id);
  await set("invoiceEmails", invoiceId, {status: "sending", attempts: 1, leaseExpiresAt: 0});
  await service.deliverEmail(invoiceId); assert.equal(sent.length, 0); assert.equal((await state()).invoices[0].emailDelivery.status, "delivery_unknown");
  await set("invoiceEmails", invoiceId, {status: "preparing", attempts: 1, leaseExpiresAt: 0});
  await service.deliverEmail(invoiceId); assert.equal(sent.length, 1); assert.equal((await state()).invoices[0].emailDelivery.status, "sent");
});
test("voiding cancels queued email and is blocked while email delivery is in progress", async () => {
  const {service, workspace, create, state, clock, set, sent} = await setup();
  const schedule = await create(); clock("2027-01-01T16:00:00Z"); const {invoiceId} = await service.generateCycle(schedule.id);
  await set("invoiceEmails", invoiceId, {status: "sending", leaseExpiresAt: 9999999999999});
  await assert.rejects(workspace.execute({action: "voidInvoice", requestId: "blocked_void", invoiceId, entryDate: "2026-11-26", reason: "Test"}, auth), /delivery is in progress/);
  await set("invoiceEmails", invoiceId, {status: "queued"});
  // The manual workspace clock is real; move this synthetic invoice date into its testable past.
  await set("invoices", invoiceId, {issueDate: "2026-11-01"});
  await workspace.execute({action: "voidInvoice", requestId: "allowed_void", invoiceId, entryDate: "2026-11-26", reason: "Cancelled"}, auth);
  await service.deliverEmail(invoiceId);
  assert.equal(sent.length, 0); assert.equal((await state()).invoices[0].status, "void");
});
test("other admins cannot manage schedules, retry email, or check the billing sender", async () => {
  const {service, store} = await setup(); const initial = store.documents().length;
  for (const action of ["createSchedule", "updateSchedule", "setScheduleStatus", "retryDelivery", "checkEmailSetup"]) await assert.rejects(service.execute({action, schedule: base(), requestId: "forbidden"}, {uid: "other-admin", isAdmin: true, profile: {username: "chargerent"}}), (error) => error.code === "permission-denied");
  assert.equal(store.documents().length, initial);
});
test("stale edits and billing-date changes after issuance are rejected", async () => {
  const {service, create, run, clock, state} = await setup(); const schedule = await create();
  clock("2027-01-01T16:00:00Z"); await service.generateCycle(schedule.id);
  await assert.rejects(run("updateSchedule", {scheduleId: schedule.id, expectedVersion: schedule.version, schedule: base()}), /changed/);
  const current = (await state()).recurringSchedules[0];
  await assert.rejects(run("updateSchedule", {scheduleId: schedule.id, expectedVersion: current.version, schedule: {...base(), billingDay: 2, startDate: "2027-01-02"}}), /Billing dates cannot change/);
});
test("migrated QuickBooks leases cannot bill until their source cutover is confirmed", async () => {
  const {service, create, run, clock, state, set} = await setup();
  const schedule = await create({status: "paused"});
  await set("recurringSchedules", schedule.id, {sourceQuickBooksTemplateId: "source_template"});
  await assert.rejects(run("setScheduleStatus", {scheduleId: schedule.id, expectedVersion: schedule.version, status: "active"}), /QuickBooks is still scheduled/);
  await assert.rejects(run("updateSchedule", {scheduleId: schedule.id, expectedVersion: schedule.version, schedule: base()}), /QuickBooks is still scheduled/);
  await set("recurringSchedules", schedule.id, {status: "active"}); clock("2027-01-01T16:00:00Z");
  await assert.rejects(service.generateCycle(schedule.id), /cutover is not confirmed/);
  assert.equal((await state()).invoices.length, 0);
  await set("recurringSchedules", schedule.id, {sourceQuickBooksCutoverDate: "2026-12-31"});
  assert.equal((await service.generateCycle(schedule.id)).created, true);
});
