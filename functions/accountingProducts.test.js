/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {ACCOUNTING_ADMIN_UID} = require("./accountingAccess");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createAccountingWorkspace} = require("./accountingWorkspace");
const {createAccountingService, normalizeInvoiceDraft} = require("./accounting");
const {normalizeProduct, productRate} = require("./accountingProducts");
const {seedApprovedCatalog, migrateFlatEventPrices} = require("./accountingCatalogSeed");
const catalog = require("./assets/accounting-catalog-20261126.json");
const admin = {firestore: {FieldValue: {serverTimestamp: () => "server-time"}}};
const auth = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
const product = {sku: "ct12", name: "CT12 station", kind: "station", description: "Station", monthlyLeaseCents: 25000, oneTimeCents: 100000, eventPriceCents: 50000};
function setup() {
  const store = createAccountingTestStore();
  const service = createAccountingWorkspace({db: store.db, admin});
  const drafts = createAccountingService({db: store.db, admin});
  let count = 0;
  const run = (action, data = {}) => service.execute({action, requestId: `product_request_${++count}`, ...data}, auth);
  const invoice = (line) => drafts.createDraftInvoice({requestId: `product_invoice_${++count}`, customerName: "Example venue", issueDate: "2026-11-01", dueDate: "2026-11-30", lineItems: [{description: "Station", quantityMillis: 1000, unitPriceCents: 25000, ...line}]}, auth);
  return {store, run, invoice, service};
}
test("product rates distinguish unset prices from explicitly free rates and normalize SKU case", () => {
  const normalized = normalizeProduct({...product, eventPriceCents: 0});
  assert.equal(normalized.sku, "CT12");
  assert.equal(normalized.eventPriceCents, 0);
  assert.equal(normalizeProduct({...product, eventPriceCents: null}).eventPriceCents, null);
  assert.throws(() => normalizeProduct({...product, monthlyLeaseCents: -100}), /non-negative/);
  assert.throws(() => normalizeProduct({...product, sku: "../CT12"}), /SKU/);
});
test("one flat event price applies regardless of historical event duration metadata", async () => {
  const {run, invoice} = setup();
  const saved = (await run("createProduct", {product})).product;
  for (const eventDays of [null, 1, 7]) {
    assert.equal(productRate(saved, "event", eventDays), 50000);
    const draft = (await invoice({productId: saved.id, pricingMode: "event", eventDays, quantityMillis: 2000, unitPriceCents: 50000})).invoice;
    assert.equal(draft.totalCents, 100000);
    assert.equal(draft.lineItems[0].unitPriceSource, "catalog");
  }
  await run("updateProduct", {productId: saved.id, expectedVersion: 1, product: {...product, eventPriceCents: 75000}});
  const workspace = await run("getWorkspace");
  assert.ok(workspace.invoices.every((draft) => draft.totalCents === 100000));
});
test("legacy prices convert only when unambiguous; explicit flat rates take precedence", () => {
  const legacy = {...product}; delete legacy.eventPriceCents;
  assert.equal(normalizeProduct({...legacy, eventPricesCents: {3: 300000, 7: 300000}}).eventPriceCents, 300000);
  assert.equal(normalizeProduct({...legacy, eventPricesCents: {1: 0}}).eventPriceCents, 0);
  assert.throws(() => normalizeProduct({...legacy, eventPricesCents: {1: 50000, 7: 200000}}), /different legacy event rates/);
  assert.equal(normalizeProduct({...product, eventPriceCents: null, eventPricesCents: {7: 300000}}).eventPriceCents, null);
});
test("parallel creation of a case-insensitive SKU creates one product only", async () => {
  const {run} = setup();
  const results = await Promise.allSettled([run("createProduct", {product}), run("createProduct", {product: {...product, sku: "CT12"}})]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await run("getWorkspace")).products.length, 1);
});
test("product update requires a fresh version and preserves earlier invoice price snapshots", async () => {
  const {run, invoice} = setup();
  const saved = (await run("createProduct", {product})).product;
  const draft = (await invoice({productId: saved.id, pricingMode: "monthly"})).invoice;
  assert.equal(draft.lineItems[0].sku, "CT12");
  assert.equal(draft.lineItems[0].unitPriceSource, "catalog");
  await run("updateProduct", {productId: saved.id, expectedVersion: 1, product: {...product, monthlyLeaseCents: 30000}});
  await assert.rejects(run("updateProduct", {productId: saved.id, expectedVersion: 1, product}), /changed/);
  await run("issueInvoice", {invoiceId: draft.id});
  const state = await run("getWorkspace");
  assert.equal(state.products[0].monthlyLeaseCents, 30000);
  assert.equal(state.invoices[0].lineItems[0].unitPriceCents, 25000);
  assert.equal(state.invoices[0].totalCents, 25000);
  assert.equal(state.balances.service_income, -25000);
});
test("product snapshots reject missing/archived products and do not consume invoice numbers", async () => {
  const {run, invoice} = setup();
  await assert.rejects(invoice({productId: "product_MISSING"}), /missing or archived/);
  const saved = (await run("createProduct", {product})).product;
  await run("updateProduct", {productId: saved.id, expectedVersion: 1, product: {...product, active: false}});
  await assert.rejects(invoice({productId: saved.id}), /missing or archived/);
  const state = await run("getWorkspace");
  assert.equal(state.invoices.length, 0);
  assert.equal(state.company.nextInvoiceNumber, 1000);
});
test("equipment sale income is balanced separately from monthly lease income", async () => {
  const {run, invoice} = setup();
  const saved = (await run("createProduct", {product})).product;
  const sale = (await invoice({productId: saved.id, pricingMode: "one_time", unitPriceCents: 100000})).invoice;
  await run("issueInvoice", {invoiceId: sale.id});
  let state = await run("getWorkspace");
  assert.equal(state.balances.equipment_income, -100000);
  await run("voidInvoice", {invoiceId: sale.id, entryDate: "2026-11-02", reason: "Cancelled"});
  state = await run("getWorkspace");
  assert.equal(state.balances.equipment_income, 0);
  assert.equal(state.balances.accounts_receivable, 0);
});
test("unknown prices cannot silently save as zero; event durations are constrained", () => {
  const data = {customerName: "Venue", issueDate: "2026-11-01", dueDate: "2026-11-30", lineItems: [{description: "Station", quantityMillis: 1000, unitPriceCents: null}]};
  assert.throws(() => normalizeInvoiceDraft(data), /invalid unit price/);
  assert.throws(() => normalizeInvoiceDraft({...data, lineItems: [{...data.lineItems[0], unitPriceCents: 100, pricingMode: "event", eventDays: 8}]}), /1–7 days/);
});
test("the approved seed contains exactly sixteen products and never overwrites edited products", async () => {
  assert.equal(catalog.products.length, 16);
  const stationSkus = catalog.products.filter((item) => item.kind === "station").map((item) => item.sku);
  assert.deepEqual(stationSkus, ["CT3", "CT12", "CTS6", "CTS12", "CTS18", "CK24", "CK40", "CK48", "CK100"]);
  assert.equal(catalog.products.find((item) => item.sku === "PARTNER-FEE").oneTimeCents, null);
  assert.equal(catalog.products.find((item) => item.sku === "CK48").eventPriceCents, 300000);
  const {store, run} = setup();
  const dry = await seedApprovedCatalog({db: store.db, admin, products: catalog.products});
  assert.equal(dry.create.length, 16);
  assert.equal(store.documents().length, 0);
  await seedApprovedCatalog({db: store.db, admin, products: catalog.products, apply: true});
  const state = await run("getWorkspace");
  assert.equal(state.products.length, 16);
  assert.equal(state.invoices.length, 0);
  const ct12 = state.products.find((item) => item.sku === "CT12");
  await run("updateProduct", {productId: ct12.id, expectedVersion: 1, product: {...ct12, monthlyLeaseCents: 12300}});
  const repeat = await seedApprovedCatalog({db: store.db, admin, products: catalog.products, apply: true});
  assert.equal(repeat.create.length, 0);
  assert.equal((await run("getWorkspace")).products.find((item) => item.sku === "CT12").monthlyLeaseCents, 12300);
});
test("flat price migration preserves existing prices and invoices, and safely repeats", async () => {
  const {store} = setup();
  const ref = store.db.collection("accounting").doc("chargerent");
  const legacy = {...product, sku: "CK48", eventPricesCents: {1: null, 3: 300000, 7: 300000}, version: 4}; delete legacy.eventPriceCents;
  const historicalInvoice = {invoiceNumber: 1000, totalCents: 55500, lineItems: [{eventDays: 3, unitPriceCents: 55500}]};
  await store.db.runTransaction(async (tx) => {tx.set(ref.collection("products").doc("product_CK48"), legacy); tx.set(ref.collection("invoices").doc("historical"), historicalInvoice);});
  const dry = await migrateFlatEventPrices({db: store.db, admin});
  assert.equal(dry.changes[0].eventPriceCents, 300000);
  assert.equal((await ref.collection("products").doc("product_CK48").get()).data().eventPriceCents, undefined);
  const result = await migrateFlatEventPrices({db: store.db, admin, apply: true});
  assert.deepEqual(result.before[0], {id: "product_CK48", ...legacy});
  const updated = (await ref.collection("products").doc("product_CK48").get()).data();
  assert.equal(updated.eventPriceCents, 300000);
  assert.equal(updated.eventPricesCents, undefined);
  assert.equal(updated.monthlyLeaseCents, 25000);
  assert.equal(updated.version, 5);
  assert.deepEqual((await ref.collection("invoices").doc("historical").get()).data(), historicalInvoice);
  assert.equal((await migrateFlatEventPrices({db: store.db, admin, apply: true})).changes.length, 0);
});
test("conflicting legacy prices stop the entire migration before any products change", async () => {
  const {store} = setup();
  const ref = store.db.collection("accounting").doc("chargerent").collection("products");
  const legacy = {...product}; delete legacy.eventPriceCents;
  await store.db.runTransaction(async (tx) => {
    tx.set(ref.doc("valid"), {...legacy, eventPricesCents: {7: 300000}});
    tx.set(ref.doc("conflict"), {...legacy, sku: "CT3", eventPricesCents: {1: 50000, 7: 300000}});
  });
  await assert.rejects(migrateFlatEventPrices({db: store.db, admin, apply: true}), /different legacy event rates/);
  assert.equal((await ref.doc("valid").get()).data().eventPriceCents, undefined);
});
