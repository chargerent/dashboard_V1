/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createAccountingWorkspace} = require("./accountingWorkspace");
const {ACCOUNTING_ADMIN_UID} = require("./accountingAccess");
const admin = {firestore: {FieldValue: {serverTimestamp: () => "2026-11-26T20:00:00Z"}}};
const auth = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
const quote = (extra = {}) => ({customerName: "Example venue", customerEmail: "billing@example.com", quoteDate: "2026-11-01", validUntil: "2099-12-31", paymentTerms: "Net 30", lineItems: [{description: "CTS12 monthly lease", quantityMillis: 2000, unitPriceCents: 20000}], ...extra});
function setup() { const store = createAccountingTestStore(), service = createAccountingWorkspace({db: store.db, admin}); let n = 0; return {...store, service, run: (action, data = {}) => service.execute({action, requestId: `quote_test_${++n}`, ...data}, auth)}; }

test("quotes have separate numbering, safe retries, and no receivables or ledger posting", async () => {
  const {run, documents} = setup();
  const first = await run("createQuote", {requestId: "same_quote_request", quote: quote()});
  assert.equal(first.quoteNumber, "Q-1000");
  assert.equal((await run("createQuote", {requestId: "same_quote_request", quote: quote()})).duplicate, true);
  await assert.rejects(run("createQuote", {requestId: "same_quote_request", quote: quote({customerName: "Different"})}), /different data/);
  const second = await run("createQuote", {quote: quote()});
  assert.equal(second.quoteNumber, "Q-1001");
  const state = await run("getWorkspace");
  assert.equal(state.company.nextInvoiceNumber, 1000); assert.equal(state.company.nextQuoteNumber, 1002);
  assert.equal(state.invoices.length, 0); assert.equal(state.entries.length, 0);
  assert.equal(state.quotes.length, 2); assert.equal(state.quotes[0].totalCents, 40000);
  assert.ok(!("balanceDueCents" in state.quotes[0]));
  assert.equal(documents().filter(d => d.path.includes("/quoteVersions/")).length, 2);
});

test("quote revisions check versions, preserve the number, and retain all snapshots", async () => {
  const {run, documents} = setup(); const {quoteId} = await run("createQuote", {quote: quote()});
  await run("setQuoteStatus", {quoteId, expectedVersion: 1, status: "sent"});
  await assert.rejects(run("updateQuote", {quoteId, expectedVersion: 2, quote: quote()}), /Reopen/);
  await run("setQuoteStatus", {quoteId, expectedVersion: 2, status: "draft"});
  await assert.rejects(run("updateQuote", {quoteId, expectedVersion: 1, quote: quote()}), /changed/);
  await run("updateQuote", {quoteId, expectedVersion: 3, quote: quote({customerName: "Updated venue"})});
  const saved = (await run("getWorkspace")).quotes[0];
  assert.equal(saved.quoteNumber, "Q-1000"); assert.equal(saved.version, 4);
  assert.equal(documents().filter(d => d.path.includes("/quoteVersions/")).length, 4);
});

test("conversion preserves quoted amounts after catalog edits or archiving, and posts only when issued", async () => {
  const {run} = setup();
  const product = {sku: "CTS12", name: "CTS12 station", kind: "station", monthlyLeaseCents: 20000};
  const created = await run("createProduct", {product});
  const {quoteId} = await run("createQuote", {quote: quote({taxEnabled: true, taxRateMilliPercent: 8375, lineItems: [{productId: created.product.id, description: "Agreed lease", pricingMode: "monthly", quantityMillis: 2000, unitPriceCents: 20000}]})});
  await run("updateProduct", {productId: created.product.id, expectedVersion: 1, product: {...product, monthlyLeaseCents: 55000, active: false}});
  const converted = await run("convertQuoteToInvoice", {quoteId, expectedVersion: 1, issueDate: "2026-11-01", dueDate: "2026-12-01"});
  let state = await run("getWorkspace"); const invoice = state.invoices[0];
  assert.equal(invoice.invoiceNumber, "1000"); assert.equal(invoice.status, "draft"); assert.equal(invoice.totalCents, 43350);
  assert.equal(invoice.sourceQuoteId, quoteId); assert.equal(invoice.sourceQuoteNumber, "Q-1000");
  assert.equal(invoice.lineItems[0].sku, "CTS12"); assert.equal(invoice.lineItems[0].productVersion, 1);
  assert.equal(invoice.lineItems[0].unitPriceCents, 20000); assert.equal(state.entries.length, 0);
  await run("issueInvoice", {invoiceId: converted.invoiceId}); state = await run("getWorkspace");
  assert.equal(state.entries.length, 1); assert.equal(state.balances.accounts_receivable, 43350);
  assert.equal(state.quotes[0].status, "converted");
});

test("concurrent conversions and later retries allocate one draft invoice and one invoice number", async () => {
  const {run} = setup(); const {quoteId} = await run("createQuote", {quote: quote()});
  const data = {quoteId, expectedVersion: 1, issueDate: "2026-11-01", dueDate: "2026-12-01"};
  const [a, b] = await Promise.all([run("convertQuoteToInvoice", data), run("convertQuoteToInvoice", data)]);
  assert.equal(a.invoiceId, b.invoiceId);
  assert.equal((await run("convertQuoteToInvoice", data)).alreadyConverted, true);
  const state = await run("getWorkspace"); assert.equal(state.invoices.length, 1); assert.equal(state.company.nextInvoiceNumber, 1001); assert.equal(state.entries.length, 0);
});

test("expired, declined, stale or invalid quotes cannot be converted accidentally", async () => {
  const {run} = setup();
  const expired = await run("createQuote", {quote: quote({quoteDate: "2020-01-01", validUntil: "2020-01-31"})});
  await assert.rejects(run("convertQuoteToInvoice", {quoteId: expired.quoteId, expectedVersion: 1, issueDate: "2026-11-01", dueDate: "2026-12-01"}), /expired/);
  await assert.rejects(run("setQuoteStatus", {quoteId: expired.quoteId, expectedVersion: 1, status: "accepted"}), /expired/);
  const current = await run("createQuote", {quote: quote()});
  await assert.rejects(run("convertQuoteToInvoice", {quoteId: current.quoteId, expectedVersion: 9, issueDate: "2026-11-01", dueDate: "2026-12-01"}), /changed/);
  await run("setQuoteStatus", {quoteId: current.quoteId, expectedVersion: 1, status: "declined"});
  await assert.rejects(run("convertQuoteToInvoice", {quoteId: current.quoteId, expectedVersion: 2, issueDate: "2026-11-01", dueDate: "2026-12-01"}), /declined/);
  await assert.rejects(run("createQuote", {quote: quote({lineItems: [{description: "Free", quantityMillis: 1000, unitPriceCents: 0}]})}), /positive/);
  assert.equal((await run("getWorkspace")).company.nextInvoiceNumber, 1000);
});

test("clients deduplicate billing identities, retain To/CC, and protect edits from stale versions", async () => {
  const {run} = setup(); const client = {name: "Example venue", toEmails: "BILLING@example.com, finance@example.com", ccEmails: "manager@example.com,billing@example.com", termsDays: 0, billingAddress: "100 Main Street"};
  const result = await run("createClient", {client}); assert.equal(result.client.toEmails.length, 2); assert.deepEqual(result.client.ccEmails, ["manager@example.com"]);
  await assert.rejects(run("createClient", {client}), /already exists/);
  await assert.rejects(run("updateClient", {clientId: result.client.id, expectedVersion: 5, client}), /changed/);
  await run("updateClient", {clientId: result.client.id, expectedVersion: 1, client: {...client, active: false}});
  await assert.rejects(run("createQuote", {quote: quote({clientId: result.client.id})}), /archived/);
  const state = await run("getWorkspace"); assert.equal(state.clients.length, 1); assert.equal(state.clients[0].active, false);
});

test("client snapshots stay fixed on historical quotes and invoices", async () => {
  const {run} = setup(); const {client} = await run("createClient", {client: {name: "Original venue", customerEmail: "billing@example.com"}});
  const {quoteId} = await run("createQuote", {quote: quote({clientId: client.id, customerName: client.name})});
  await run("updateClient", {clientId: client.id, expectedVersion: 1, client: {...client, name: "Renamed venue"}});
  await run("convertQuoteToInvoice", {quoteId, expectedVersion: 1, issueDate: "2026-11-01", dueDate: "2026-12-01"});
  const state = await run("getWorkspace"); assert.equal(state.invoices[0].clientId, client.id); assert.equal(state.invoices[0].clientVersion, 1); assert.equal(state.invoices[0].customerName, "Original venue");
});

test("all new quote and client operations reject other admins before touching accounting data", async () => {
  const {service, documents} = setup();
  for (const action of ["createQuote", "updateQuote", "setQuoteStatus", "convertQuoteToInvoice", "createClient", "updateClient"]) await assert.rejects(service.execute({action}, {uid: "other-admin", isAdmin: true, profile: {username: "chargerent"}}), /chargerent admin/);
  assert.equal(documents().length, 0);
});

test("conversion uses the selected invoice dates and keeps payment terms consistent", async () => {
  const {run} = setup(); const {quoteId} = await run("createQuote", {quote: quote()});
  await run("convertQuoteToInvoice", {quoteId, expectedVersion: 1, issueDate: "2027-01-01", dueDate: "2027-01-01"});
  const invoice = (await run("getWorkspace")).invoices[0];
  assert.equal(invoice.issueDate, "2027-01-01"); assert.equal(invoice.paymentTerms, "Due on receipt");
});
