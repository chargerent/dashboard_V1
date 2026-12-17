/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createStripeBankProvider} = require("./accountingStripeBank");
function setup() {
  const store = createAccountingTestStore(); let refreshId = "refresh_1", pending = false, consent = true, subscribed = true, bankStatus = "active", listCalls = 0, platformId = "acct_expected";
  const parameters = [], account = () => ({id: "fca_bank", livemode: true, status: bankStatus, permissions: consent ? ["transactions"] : [], subscriptions: subscribed ? ["transactions"] : [], transaction_refresh: {id: refreshId, status: pending ? "pending" : "succeeded"}});
  const row = (id = "fctxn_one") => ({id, account: "fca_bank", livemode: true, amount: -1234, currency: "usd", description: "Bank purchase", status: "posted", status_transitions: {posted_at: Date.parse("2026-11-03T00:00:00Z")/1000}});
  const stripe = {accounts: {retrieve: async () => ({id: platformId, country: "US"})}, customers: {create: async () => ({id: "cus_holder"})}, financialConnections: {sessions: {create: async (params) => {parameters.push(params); return {id: "fcsess_owned", livemode: true, client_secret: "transient_secret"};}, retrieve: async () => ({id: "fcsess_owned", livemode: true, account_holder: {customer: "cus_holder"}, permissions: ["transactions"], client_secret: "transient_secret", accounts: {data: []}})}, accounts: {retrieve: async () => account(), subscribe: async () => {subscribed = true; pending = true; return account();}, unsubscribe: async () => {subscribed = false;}, disconnect: async () => {bankStatus = "disconnected";}}, transactions: {list: async () => {listCalls++; return {data: [row()], has_more: false};}}}};
  const provider = createStripeBankProvider({db: store.db, getStripeClient: () => ({stripe, mode: "live"}), expectedPlatformAccountId: "acct_expected", clock: () => Date.parse("2026-11-26T20:00:00Z")});
  return {...store, provider, stripe, parameters, row, setRefresh: id => {refreshId = id;}, setPending: value => {pending = value;}, setConsent: value => {consent = value;}, setSubscribed: value => {subscribed = value;}, setPlatform: value => {platformId = value;}, listCalls: () => listCalls};
}
test("Stripe setup requires explicit activation, a live publishable key, and the approved platform", async () => {
  const s = setup(); assert.equal((await s.provider.status()).ready, false);
  await assert.rejects(s.provider.configure({publishableKey: "sk_live_not_allowed", confirmedActivation: true}, {uid: "admin"}), /publishable/);
  await assert.rejects(s.provider.configure({publishableKey: "pk_live_fake123456789"}, {uid: "admin"}), /confirm/);
  await s.provider.configure({publishableKey: "pk_live_fake123456789", confirmedActivation: true}, {uid: "admin"});
  await s.provider.createSession("one"); assert.deepEqual(s.parameters[0].permissions, ["transactions"]); assert.equal(s.parameters[0].limits.accounts, 1);
  assert.ok(!JSON.stringify(s.documents()).includes("transient_secret"));
  const other = setup(); other.setPlatform("acct_wrong"); await assert.rejects(other.provider.status(), /approved Ocharge/);
});
test("bank data is normalized in cents with the provider posting date and signed withdrawals", async () => {
  const s = setup(); const delta = await s.provider.changes("fca_bank", "");
  assert.equal(delta.changes[0].value.amountCents, -1234); assert.equal(delta.changes[0].value.date, "2026-11-03"); assert.equal(delta.cursor, "refresh_1");
  assert.equal((await s.provider.changes("fca_bank", "refresh_1")).changes.length, 0); assert.equal(s.listCalls(), 1);
});
test("pending bank refreshes wait, inactive consent stops reads, and subscription begins only when syncing", async () => {
  const s = setup(); s.setSubscribed(false); assert.equal((await s.provider.changes("fca_bank", "")).waiting, true); assert.equal(s.listCalls(), 0);
  s.setPending(false); s.setConsent(false); await assert.rejects(s.provider.changes("fca_bank", ""), error => error.providerCode === "ACCOUNT_INACTIVE");
});
test("refresh changes during pagination restart from the prior checkpoint and never mix snapshots", async () => {
  const s = setup(); let calls = 0; const filters = [];
  s.stripe.financialConnections.transactions.list = async params => {filters.push(params); if (++calls === 1) {s.setRefresh("refresh_2"); return {data: [s.row("old")], has_more: false};} return {data: [s.row("new")], has_more: false};};
  const delta = await s.provider.changes("fca_bank", "refresh_previous"); assert.equal(delta.cursor, "refresh_2"); assert.deepEqual(delta.changes.map(change => change.value.transaction_id), ["new"]);
  assert.ok(filters.every(filter => filter.transaction_refresh.after === "refresh_previous"));
});
test("provider errors never echo keys or sensitive upstream response details", async () => {
  const s = setup(); s.stripe.accounts.retrieve = async () => {throw Object.assign(new Error("Invalid key sk_live_sensitive"), {code: "api_key_expired"});};
  await assert.rejects(s.provider.status(), error => error.safe && !JSON.stringify(error).includes("sk_live") && !error.message.includes("sensitive"));
});
test("activation is bound to its Stripe account and cannot reuse another account's customer", async () => {
  const s = setup(), config = s.db.collection("systemConfig").doc("accountingBankFeed");
  await s.db.runTransaction(async tx => {tx.set(config, {publishableKey: "pk_live_previous123456789", activationConfirmed: true, stripeAccountId: "acct_previous", customerId: "cus_previous"});});
  assert.equal((await s.provider.status()).ready, false);
  await assert.rejects(s.provider.createSession("migrated"), /setup first/);
  await assert.rejects(s.provider.configure({publishableKey: "pk_live_current123456789", confirmedActivation: true}, {uid: "admin"}), /different Stripe account/);
  assert.equal((await config.get()).data().customerId, "cus_previous");
  await s.db.runTransaction(async tx => {tx.set(config, {publishableKey: "pk_live_previous123456789", activationConfirmed: false});});
  await s.provider.configure({publishableKey: "pk_live_current123456789", confirmedActivation: true}, {uid: "admin"});
  assert.equal((await config.get()).data().stripeAccountId, "acct_expected");
  assert.equal((await s.provider.status()).ready, true);
});
test("a replacement client must verify its Stripe account even within the cache window", async () => {
  const s = setup(); let active = s.stripe;
  const provider = createStripeBankProvider({db: s.db, getStripeClient: () => ({stripe: active, mode: "live"}), expectedPlatformAccountId: "acct_expected", clock: () => Date.parse("2026-11-27T20:00:00Z")});
  await provider.status();
  active = {...s.stripe, accounts: {retrieve: async () => ({id: "acct_previous", country: "US"})}};
  await assert.rejects(provider.status(), /approved Ocharge/);
});
test("all transaction pages retain distinct IDs, signed deposits, and source removals", async () => {
  const s = setup(), filters = [];
  s.stripe.financialConnections.transactions.list = async params => {
    filters.push(params);
    return params.starting_after ? {data: [{...s.row("removed"), status: "void"}], has_more: false} : {data: [{...s.row("deposit"), amount: 5000}, s.row("purchase")], has_more: true};
  };
  const delta = await s.provider.changes("fca_bank", "previous");
  assert.deepEqual(delta.changes.map(change => change.value.transaction_id), ["deposit", "purchase", "removed"]);
  assert.equal(delta.changes[0].value.amountCents, 5000);
  assert.equal(delta.changes[2].kind, "removed");
  assert.equal(filters[1].starting_after, "purchase");
  assert.ok(filters.every(params => params.transaction_refresh.after === "previous"));
});
