/* eslint-env node */
const MAX_PRICE_CENTS = 100000000;

function invalid(message) {
  const error = new Error(message);
  error.code = "invalid-argument";
  error.safe = true;
  throw error;
}
function optionalText(value, maximum, label) {
  const result = String(value || "").trim();
  if (result.length > maximum) invalid(`${label} is too long.`);
  return result;
}
function normalizePrice(value) {
  if (value == null || value === "") return null;
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_PRICE_CENTS) invalid("Product prices must be non-negative amounts in cents, or left unset.");
  return value;
}
function eventPrice(data) {
  if (Object.prototype.hasOwnProperty.call(data, "eventPriceCents")) return normalizePrice(data.eventPriceCents);
  // Read the first-release catalog without inventing a price when legacy rates differ.
  const prices = new Set(Array.from({length: 7}, (_, index) => normalizePrice(data.eventPricesCents?.[index + 1])).filter((price) => price !== null));
  if (prices.size > 1) invalid("This product has different legacy event rates. Set one flat event price for 1–7 days.");
  return prices.size ? [...prices][0] : null;
}
function normalizeProduct(data = {}) {
  const sku = String(data.sku || "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(sku)) invalid("SKU must contain 1–40 letters, numbers, hyphens, or underscores.");
  const name = optionalText(data.name, 120, "Product name");
  if (!name) invalid("Product name is required.");
  const kind = String(data.kind || "station");
  if (!["station", "equipment", "service"].includes(kind)) invalid("Select a valid product type.");
  return {
    sku, name, kind,
    description: optionalText(data.description, 2000, "Description"),
    oneTimeCents: normalizePrice(data.oneTimeCents),
    monthlyLeaseCents: normalizePrice(data.monthlyLeaseCents),
    eventPriceCents: eventPrice(data),
    pricingNotes: optionalText(data.pricingNotes, 1000, "Pricing notes"),
    active: data.active !== false,
    currency: "USD",
  };
}
const productDocumentId = (sku) => `product_${normalizeProduct({sku, name: "ID validation"}).sku}`;
function serializeProduct(id, value) {
  const product = normalizeProduct(value);
  return {...product, id, version: Number.isSafeInteger(value.version) ? value.version : 1,
    // Response-only compatibility for cached first-release clients; every day has the same flat rate.
    eventPricesCents: Object.fromEntries(Array.from({length: 7}, (_, i) => [i + 1, product.eventPriceCents])),
    pricingSource: String(value.pricingSource || "Entered in Accounting"),
    sourceItemNames: Array.isArray(value.sourceItemNames) ? value.sourceItemNames.map(String).slice(0, 20) : [],
  };
}
function productRate(product, pricingMode) {
  if (pricingMode === "monthly") return product.monthlyLeaseCents;
  if (pricingMode === "event") return eventPrice(product);
  return product.oneTimeCents;
}
async function snapshotInvoiceProducts({transaction, companyRef, draft}) {
  const ids = [...new Set(draft.lineItems.map((item) => item.productId).filter(Boolean))];
  const products = new Map();
  await Promise.all(ids.map(async (id) => {
    const snap = await transaction.get(companyRef.collection("products").doc(id));
    if (!snap.exists || snap.data().active === false) invalid("An invoice product is missing or archived. Select another product or use a custom line.");
    products.set(id, serializeProduct(id, snap.data()));
  }));
  return {...draft, lineItems: draft.lineItems.map((item) => {
    if (!item.productId) return {...item, sku: "", productName: item.productName || "", productVersion: null, unitPriceSource: "custom"};
    const product = products.get(item.productId);
    const rate = productRate(product, item.pricingMode);
    return {...item, sku: product.sku, productName: product.name, productVersion: product.version,
      catalogRateCents: rate, unitPriceSource: rate !== null && item.unitPriceCents === rate ? "catalog" : "custom",
      incomeAccount: product.kind !== "service" && item.pricingMode === "one_time" ? "equipment_income" : "service_income",
    };
  })};
}
module.exports = {normalizeProduct, productDocumentId, productRate, serializeProduct, snapshotInvoiceProducts};
