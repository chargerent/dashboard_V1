/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {ACCOUNTING_ADMIN_UID} = require("./accountingAccess");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createAccountingService, normalizeInvoiceDraft} = require("./accounting");
const {createAccountingWorkspace, journal} = require("./accountingWorkspace");
const admin = {firestore: {FieldValue: {serverTimestamp: () => "2026-11-26T12:00:00Z"}}};
const auth = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
function setup() {
  const store = createAccountingTestStore();
  const service = createAccountingWorkspace({db: store.db, admin});
  const drafts = createAccountingService({db: store.db, admin});
  let sequence = 0;
  const run = (action, data = {}) => service.execute({action, requestId: `request_${++sequence}`, ...data}, auth);
  const draft = async (overrides = {}) => (await drafts.createDraftInvoice({requestId: `invoice_request_${++sequence}`, customerName: "Example venue", issueDate: "2026-11-01", dueDate: "2026-12-01", lineItems: [{description: "Lease", quantityMillis: 1000, unitPriceCents: 10000}], ...overrides}, auth)).invoice;
  const bank = async () => (await run("createBankAccount", {name: "Checking", openingDate: "2026-10-31", openingBalanceCents: 10000})).bankAccountId;
  const state = () => run("getWorkspace");
  return {store, service, drafts, run, draft, bank, state};
}

test("complete invoice → import → review → reconcile flow balances the ledger and locks the period", async () => {
  const {run, draft, bank, state} = setup();
  const bankAccountId = await bank();
  const invoice = await draft({taxEnabled: true, taxRateMilliPercent: 8375});
  assert.equal(invoice.totalCents, 10838);
  assert.equal(invoice.customerName, "Example venue");
  await run("issueInvoice", {invoiceId: invoice.id});
  const rows = [{postedDate: "2026-11-02", description: "Deposit", amountCents: 5000}, {postedDate: "2026-11-03", description: "Bank fee", amountCents: -500}];
  assert.equal((await run("importTransactions", {bankAccountId, rows})).imported, 2);
  assert.equal((await run("importTransactions", {bankAccountId, rows})).duplicates, 2);
  await assert.rejects(run("reconcile", {bankAccountId, statementEndDate: "2026-11-25", statementEndingBalanceCents: 10000, entryIds: []}), /Review all imported/);
  let workspace = await state();
  for (const row of workspace.bankTransactions) await run("reviewTransaction", {transactionId: row.id, mode: row.amountCents > 0 ? "invoice" : "category", invoiceId: invoice.id, categoryId: "processing_fees"});
  workspace = await state();
  assert.equal(workspace.invoices[0].status, "partially_paid");
  assert.equal(workspace.invoices[0].balanceDueCents, 5838);
  assert.equal(workspace.summary.openInvoiceCents, 5838);
  await run("recordPayment", {invoiceId: invoice.id, bankAccountId, amountCents: 5838, entryDate: "2026-11-04", reference: "Final check"});
  workspace = await state();
  assert.equal(workspace.invoices[0].status, "paid");
  assert.equal(workspace.summary.openInvoiceCount, 0);
  assert.equal(workspace.balances.accounts_receivable, 0);
  assert.equal(workspace.balances.sales_tax_payable, -838);
  assert.equal(workspace.bankAccounts[0].ledgerBalanceCents, 20338);
  for (const entry of workspace.entries) assert.equal(entry.lines.reduce((total, item) => total + item.debitCents - item.creditCents, 0), 0);
  const entryIds = workspace.entries.filter((entry) => entry.bankAccountId).map((entry) => entry.id);
  await assert.rejects(run("reconcile", {bankAccountId, statementEndDate: "2026-11-25", statementEndingBalanceCents: 20339, entryIds}), /exactly \$0.00/);
  await run("reconcile", {bankAccountId, statementEndDate: "2026-11-25", statementEndingBalanceCents: 20338, entryIds});
  workspace = await state();
  assert.equal(workspace.company.lockedThrough, "2026-11-25");
  assert.equal(workspace.entries.filter((entry) => entry.reconciled).length, 3);
  await assert.rejects(run("importTransactions", {bankAccountId, rows: [{postedDate: "2026-11-24", description: "Late", amountCents: 10}]}), /books are locked/);
  await assert.rejects(run("reconcile", {bankAccountId, statementEndDate: "2026-11-25", statementEndingBalanceCents: 20338, entryIds: []}), /after the last reconciliation/);
});

test("request retries are idempotent and reused request IDs cannot mutate different data", async () => {
  const {run, draft, bank, state} = setup();
  const bankAccountId = await bank(); const invoice = await draft();
  await run("issueInvoice", {invoiceId: invoice.id});
  const payment = {requestId: "stable_payment", invoiceId: invoice.id, bankAccountId, amountCents: 2500, entryDate: "2026-11-05", reference: "check 10"};
  await run("recordPayment", payment);
  assert.equal((await run("recordPayment", payment)).duplicate, true);
  await assert.rejects(run("recordPayment", {...payment, amountCents: 5000}), /different data/);
  const workspace = await state();
  assert.equal(workspace.invoices[0].balanceDueCents, 7500);
  assert.equal(workspace.bankAccounts[0].ledgerBalanceCents, 12500);
  assert.equal(workspace.entries.filter((entry) => entry.bankAccountId).length, 1);
});

test("competing payments cannot overpay an invoice and rejected transactions leave no ledger changes", async () => {
  const {run, draft, bank, state} = setup();
  const bankAccountId = await bank(); const invoice = await draft(); await run("issueInvoice", {invoiceId: invoice.id});
  const results = await Promise.allSettled([1, 2].map((number) => run("recordPayment", {invoiceId: invoice.id, bankAccountId, amountCents: 8000, entryDate: "2026-11-06", reference: `check ${number}`})));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const workspace = await state();
  assert.equal(workspace.invoices[0].balanceDueCents, 2000);
  assert.equal(workspace.bankAccounts[0].ledgerBalanceCents, 18000);
});

test("matching an imported deposit to an existing payment does not post income or bank balance twice", async () => {
  const {run, draft, bank, state} = setup();
  const bankAccountId = await bank(); const invoice = await draft(); await run("issueInvoice", {invoiceId: invoice.id});
  const payment = await run("recordPayment", {invoiceId: invoice.id, bankAccountId, amountCents: 10000, entryDate: "2026-11-07", reference: "deposit"});
  await run("importTransactions", {bankAccountId, rows: [{postedDate: "2026-11-07", description: "DEPOSIT", amountCents: 10000}]});
  let workspace = await state();
  await run("reviewTransaction", {transactionId: workspace.bankTransactions[0].id, mode: "match", journalEntryId: payment.journalEntryId});
  workspace = await state();
  assert.equal(workspace.bankAccounts[0].ledgerBalanceCents, 20000);
  assert.equal(workspace.balances.service_income, -10000);
  assert.equal(workspace.bankTransactions[0].status, "posted");
  await assert.rejects(run("reviewTransaction", {transactionId: workspace.bankTransactions[0].id, mode: "category", categoryId: "service_income"}), /already been reviewed/);
});

test("identical genuine CSV rows survive the first import and are deduplicated on reimport", async () => {
  const {run, bank, state} = setup(); const bankAccountId = await bank();
  const row = {postedDate: "2026-11-08", description: "Same purchase", amountCents: -100};
  assert.equal((await run("importTransactions", {bankAccountId, rows: [row, row]})).imported, 2);
  assert.equal((await run("importTransactions", {bankAccountId, rows: [row, row]})).duplicates, 2);
  assert.equal((await state()).bankTransactions.length, 2);
});

test("voiding an issued unpaid invoice creates an offsetting journal and preserves audit history", async () => {
  const {run, draft, state, store} = setup(); const invoice = await draft({taxEnabled: true, taxRateMilliPercent: 8375});
  await run("issueInvoice", {invoiceId: invoice.id});
  await run("voidInvoice", {invoiceId: invoice.id, entryDate: "2026-11-10", reason: "Incorrect customer"});
  const workspace = await state();
  assert.equal(workspace.invoices[0].status, "void");
  assert.equal(workspace.balances.accounts_receivable, 0);
  assert.equal(workspace.balances.service_income, 0);
  assert.equal(workspace.balances.sales_tax_payable, 0);
  assert.equal(workspace.entries.length, 2);
  assert.ok(store.documents().some((record) => record.action === "voidInvoice" && record.actorUid === auth.uid));
});

test("unauthorized users and unknown actions are rejected without reading or writing accounting records", async () => {
  const {service, store} = setup();
  for (const state of [{}, {uid: "client", isAdmin: false}]) await assert.rejects(service.execute({action: "getWorkspace"}, state), /chargerent admin/);
  await assert.rejects(service.execute({action: "constructor"}, auth), /Unknown/);
  assert.equal(store.documents().length, 0);
});

test("invoice creation retries preserve numbering and reject changed invoice data", async () => {
  const {drafts, state} = setup();
  const payload = {requestId: "invoice_stable", customerName: "Venue", issueDate: "2026-11-01", dueDate: "2026-11-30", lineItems: [{description: "Lease", quantityMillis: 1000, unitPriceCents: 5000}]};
  const first = await drafts.createDraftInvoice(payload, auth);
  assert.equal((await drafts.createDraftInvoice(payload, auth)).invoice.id, first.invoice.id);
  await assert.rejects(drafts.createDraftInvoice({...payload, customerName: "Another venue"}, auth), /different data/);
  const workspace = await state();
  assert.equal(workspace.company.nextInvoiceNumber, 1001);
  assert.equal(workspace.invoices.length, 1);
});

test("exact tax rounding supports 8.375% and journals reject unbalanced entries", () => {
  const invoice = normalizeInvoiceDraft({customerName: "Venue", issueDate: "2026-11-01", dueDate: "2026-11-30", taxEnabled: true, taxRateMilliPercent: 8375, lineItems: [{description: "Service", quantityMillis: 1000, unitPriceCents: 10000}]});
  assert.equal(invoice.taxCents, 838);
  assert.equal(invoice.taxRateMilliPercent, 8375);
  assert.throws(() => journal({entryDate: "2026-11-01", lines: [{accountId: "bank", debitCents: 101, creditCents: 0}, {accountId: "income", debitCents: 0, creditCents: 100}]}), /must balance/);
});

test("draft edits preserve the invoice number and issued invoices cannot be edited", async () => {
  const {run, draft, state} = setup();
  const invoice = await draft();
  const update = {customerName: "Corrected venue", issueDate: "2026-11-01", dueDate: "2026-11-30", taxEnabled: true, taxRateMilliPercent: 8375, lineItems: [{description: "Corrected lease", quantityMillis: 1000, unitPriceCents: 20000}]};
  await run("updateDraftInvoice", {invoiceId: invoice.id, invoice: update});
  let workspace = await state();
  assert.equal(workspace.invoices[0].invoiceNumber, "1000");
  assert.equal(workspace.invoices[0].totalCents, 21675);
  assert.equal(workspace.entries.length, 0);
  await run("issueInvoice", {invoiceId: invoice.id});
  await assert.rejects(run("updateDraftInvoice", {invoiceId: invoice.id, invoice: update}), /Only draft invoices/);
  workspace = await state();
  assert.equal(workspace.balances.accounts_receivable, 21675);
});

test("an invalid row rejects the entire import without saving the earlier valid rows", async () => {
  const {run, bank, state} = setup(); const bankAccountId = await bank();
  await assert.rejects(run("importTransactions", {bankAccountId, rows: [
    {postedDate: "2026-11-08", description: "Valid", amountCents: -100},
    {postedDate: "2026-11-31", description: "Invalid", amountCents: -100},
  ]}), /valid date/);
  assert.equal((await state()).bankTransactions.length, 0);
});

test("payments require issuance and paid invoices cannot be voided", async () => {
  const {run, draft, bank} = setup(); const bankAccountId = await bank(); const invoice = await draft();
  const payment = {invoiceId: invoice.id, bankAccountId, entryDate: "2026-11-10", amountCents: 10000, reference: "check"};
  await assert.rejects(run("recordPayment", payment), /issued, unpaid/);
  await run("issueInvoice", {invoiceId: invoice.id});
  await run("recordPayment", payment);
  await assert.rejects(run("voidInvoice", {invoiceId: invoice.id, entryDate: "2026-11-10", reason: "Wrong"}), /unpaid invoice/);
});
