/* eslint-env node */
const {normalizeProduct, productDocumentId, serializeProduct} = require("./accountingProducts");

async function seedApprovedCatalog({db, admin, products, companyId = "chargerent", apply = false}) {
  const catalog = products.map((source) => ({...normalizeProduct(source),
    pricingSource: String(source.pricingSource || "User-approved catalog"),
    sourceItemNames: (source.sourceItemNames || []).map(String).slice(0, 20),
  }));
  const ids = catalog.map((product) => productDocumentId(product.sku));
  if (new Set(ids).size !== ids.length) throw new Error("Catalog contains duplicate SKUs.");
  const companyRef = db.collection("accounting").doc(companyId);
  return db.runTransaction(async (transaction) => {
    const refs = ids.map((id) => companyRef.collection("products").doc(id));
    const existing = await Promise.all(refs.map((ref) => transaction.get(ref)));
    const create = [], skip = [];
    existing.forEach((snap, index) => {
      if (snap.exists) {skip.push(catalog[index].sku); return;}
      create.push(catalog[index].sku);
      if (!apply) return;
      const value = {...catalog[index], version: 1, createdAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp(), createdByService: "user-approved-accounting-catalog-20261126"};
      transaction.set(refs[index], value);
      transaction.set(companyRef.collection("auditEvents").doc(`catalog_seed_${ids[index]}`), {action: "product.seeded", productId: ids[index], sku: value.sku, createdAt: admin.firestore.FieldValue.serverTimestamp()});
    });
    return {applied: apply, create, skippedExisting: skip, products: catalog.map((product, index) => serializeProduct(ids[index], {...product, version: 1}))};
  });
}
async function migrateFlatEventPrices({db, admin, companyId = "chargerent", apply = false}) {
  const companyRef = db.collection("accounting").doc(companyId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(companyRef.collection("products").limit(201));
    if (snapshot.docs.length > 200) throw new Error("Event price migration is limited to 200 products.");
    // Plan every conversion before any write; conflicting legacy prices abort the entire migration.
    const plan = snapshot.docs.filter((doc) => !Object.prototype.hasOwnProperty.call(doc.data(), "eventPriceCents") || Object.prototype.hasOwnProperty.call(doc.data(), "eventPricesCents")).map((doc) => {
      const before = doc.data();
      const product = normalizeProduct(before);
      const after = {...before, eventPriceCents: product.eventPriceCents, version: (before.version || 1) + 1};
      delete after.eventPricesCents;
      if (after.pricingNotes === "Monthly lease and event rates need to be set.") after.pricingNotes = "Monthly lease and flat event price (1–7 days) need to be set.";
      if (after.sku === "CK48" && after.pricingNotes === "QuickBooks Events:CK48 Event Lease covers 3–7 days at $3,000. Monthly and 1–2 day rates are not established.") {
        after.pricingNotes = "One $3,000 flat event price for 1–7 days, as clarified by George. Historical QuickBooks CK48 event package covered 3–7 days. Monthly lease is not set.";
        after.pricingSource = "QuickBooks package amount; 1–7 day coverage clarified by George, 2026-11-26";
      }
      return {id: doc.id, before, after};
    });
    if (apply) for (const {id, after} of plan) {
      transaction.set(companyRef.collection("products").doc(id), {...after, updatedAt: admin.firestore.FieldValue.serverTimestamp()});
      transaction.set(companyRef.collection("auditEvents").doc(`flat_event_price_${id}_${after.version}`), {action: "product.eventPricingCorrected", productId: id, sku: after.sku, eventPriceCents: after.eventPriceCents, version: after.version, createdAt: admin.firestore.FieldValue.serverTimestamp(), actor: "user-clarified-flat-event-price-20261126"});
    }
    return {applied: apply, changes: plan.map(({id, after}) => ({id, sku: after.sku, eventPriceCents: after.eventPriceCents, version: after.version})), before: apply ? plan.map(({id, before}) => ({id, ...before})) : []};
  });
}
module.exports = {seedApprovedCatalog, migrateFlatEventPrices};
