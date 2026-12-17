/* eslint-env node */
const {getAccountingCompany} = require("./accountingCompanies");
const PROVIDER = "stripe_financial_connections";
function failure(message, code = "failed-precondition", providerCode = "") { return Object.assign(new Error(message), {safe: true, code, providerCode}); }
function createStripeBankProvider({db, getStripeClient, expectedPlatformAccountId, companyId = "chargerent", clock = () => Date.now()}) {
  const company = getAccountingCompany(companyId);
  const settingsRef = db.collection("systemConfig").doc(companyId === "chargerent" ? "accountingBankFeed" : `accountingBankFeed_${companyId}`);
  let platformValidUntil = 0, validatedStripeClient;
  async function client() {
    const configured = getStripeClient();
    if (configured?.mode !== "live" || !configured.stripe) throw failure("A live Stripe connection is required for bank syncing.");
    if (configured.stripe !== validatedStripeClient || clock() >= platformValidUntil) {
      const account = await configured.stripe.accounts.retrieve();
      if (account.id !== expectedPlatformAccountId || account.country !== "US") throw failure("The bank feed is not connected to the approved Ocharge Stripe account.");
      platformValidUntil = clock()+60000;
      validatedStripeClient = configured.stripe;
    }
    return configured.stripe;
  }
  async function settings() { return (await settingsRef.get()).data() || {}; }
  async function status() {
    await client(); const value = await settings();
    const keyReady = /^pk_live_[A-Za-z0-9]{12,}$/.test(value.publishableKey || "");
    const activated = value.activationConfirmed === true && value.stripeAccountId === expectedPlatformAccountId && (company.country !== "CA" || value.canadianAccessConfirmed === true);
    return {provider: PROVIDER, ready: keyReady && activated, needsPublishableKey: !keyReady, needsActivation: !activated, country: company.country, currency: company.baseCurrency, needsCanadianAccess: company.country === "CA" && value.canadianAccessConfirmed !== true};
  }
  async function configure(data, authState) {
    await client();
    const key = String(data.publishableKey || (await settings()).publishableKey || "").trim();
    if (!/^pk_live_[A-Za-z0-9]{12,}$/.test(key)) throw failure("Enter the live Stripe publishable key. Never enter a secret key.", "invalid-argument");
    if (data.confirmedActivation !== true) throw failure("Activate Financial Connections in Stripe and confirm its bank-data fees first.");
    if (company.country === "CA" && data.confirmedCanadianAccess !== true) throw failure("Stripe must enable Canadian Financial Connections access before connecting RBC. Confirm enablement with Stripe first.");
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(settingsRef)).data() || {};
      if (current.customerId && current.stripeAccountId !== expectedPlatformAccountId) throw failure("Existing bank setup belongs to a different Stripe account. Review it before changing accounts.");
      tx.set(settingsRef, {provider: PROVIDER, stripeAccountId: expectedPlatformAccountId, publishableKey: key, activationConfirmed: true, ...(company.country === "CA" ? {canadianAccessConfirmed: true} : {}), updatedByUid: authState.uid, updatedAt: new Date(clock()).toISOString()}, {merge: true});
    });
    return status();
  }
  function wrap(error) {
    if (error.safe) return error;
    const registration = /financial.?connections?.*(register|activat|approv|onboard)/i.test(error.message || "");
    return failure(registration ? "Activate Stripe Financial Connections before connecting your bank." : "Stripe could not complete the bank connection. Check its status and try again.", registration ? "failed-precondition" : "unavailable", error.code === "financial_connections_account_inactive" ? "ACCOUNT_INACTIVE" : "STRIPE_UNAVAILABLE");
  }
  async function createSession(requestId) {
    if (!(await status()).ready) throw failure("Complete the Stripe bank-data setup first.");
    const stripe = await client(), value = await settings();
    let customerId = value.customerId;
    if (!customerId) {
      const customer = await stripe.customers.create({name: company.legalName, metadata: {chargerent_accounting_company: companyId}}, {idempotencyKey: `accounting-bank-holder-${companyId}-v1`});
      customerId = customer.id;
      await db.runTransaction(async (tx) => {const current = (await tx.get(settingsRef)).data() || {}; if (current.customerId && current.customerId !== customerId) throw failure("Bank account-holder setup changed. Refresh before continuing."); tx.set(settingsRef, {customerId}, {merge: true});});
    }
    const session = await stripe.financialConnections.sessions.create({account_holder: {type: "customer", customer: customerId}, permissions: ["transactions"], filters: {countries: [company.country], account_subcategories: ["checking", "savings"]}, limits: {accounts: 1}, return_url: `https://chargerentstations.com/portal/?page=accounting&company=${companyId}&bankReturn=1`}, {idempotencyKey: `accounting-bank-session-${companyId}-${requestId}`});
    if (!session.livemode || !session.client_secret) throw failure("Stripe did not return a live bank sign-in session.");
    return {sessionId: session.id, clientSecret: session.client_secret, publishableKey: value.publishableKey};
  }
  async function retrieveSession(id) {
    const stripe = await client(), session = await stripe.financialConnections.sessions.retrieve(id), value = await settings();
    if (!session.livemode || session.account_holder?.customer !== value.customerId || session.permissions?.some((permission) => permission !== "transactions")) throw failure("This bank sign-in session does not belong to Accounting.");
    return {sessionId: id, clientSecret: session.client_secret, publishableKey: value.publishableKey, accounts: session.accounts.data};
  }
  async function changes(accountId, cursor) {
    const stripe = await client();
    for (let attempt = 0; attempt < 3; attempt++) {
      let account = await stripe.financialConnections.accounts.retrieve(accountId);
      if (!account.livemode || account.status !== "active" || !account.permissions.includes("transactions")) throw failure("Reconnect this bank to restore transaction access.", "failed-precondition", "ACCOUNT_INACTIVE");
      if (!account.subscriptions?.includes("transactions")) account = await stripe.financialConnections.accounts.subscribe(accountId, {features: ["transactions"]});
      const refresh = account.transaction_refresh;
      if (!refresh || refresh.status === "pending") return {changes: [], cursor, waiting: true};
      if (refresh.status !== "succeeded") throw failure("Stripe's latest bank update did not finish. Try again after the bank updates.", "unavailable");
      if (refresh.id === cursor) return {changes: [], cursor, waiting: false};
      const result = []; let after = "", pages = 0;
      for (;;) {
        if (++pages > 40) throw failure("The bank history is too large for the current transaction view.", "resource-exhausted");
        const page = await stripe.financialConnections.transactions.list({account: accountId, limit: 100, ...(cursor ? {transaction_refresh: {after: cursor}} : {}), ...(after ? {starting_after: after} : {})});
        for (const row of page.data) {
          if (!row.livemode || row.account !== accountId || row.currency !== company.baseCurrency.toLowerCase() || !Number.isSafeInteger(row.amount)) throw failure("A bank transaction has an unsupported account, amount, or currency.");
          const posted = row.status_transitions?.posted_at ?? row.transacted_at;
          if (!Number.isFinite(posted)) throw failure("A bank transaction has no valid posting date.");
          result.push({kind: row.status === "void" ? "removed" : "upsert", value: {transaction_id: row.id, account_id: accountId, amountCents: row.amount, iso_currency_code: company.baseCurrency, date: new Date(posted*1000).toISOString().slice(0, 10), name: row.description, pending: row.status !== "posted"}});
        }
        if (!page.has_more) break;
        const next = page.data.at(-1)?.id;
        if (!next || next === after) throw failure("The bank transaction page did not advance.", "unavailable");
        after = next;
      }
      const latest = await stripe.financialConnections.accounts.retrieve(accountId);
      if (latest.transaction_refresh?.id === refresh.id && latest.transaction_refresh.status === "succeeded") return {changes: result, cursor: refresh.id, waiting: false};
    }
    throw failure("The bank updated during syncing. Sync can be retried safely.", "unavailable");
  }
  async function disconnect(accountId) {
    const stripe = await client(), account = await stripe.financialConnections.accounts.retrieve(accountId);
    if (account.subscriptions?.includes("transactions")) await stripe.financialConnections.accounts.unsubscribe(accountId, {features: ["transactions"]});
    if (account.status !== "disconnected") await stripe.financialConnections.accounts.disconnect(accountId);
  }
  const safe = (method) => async (...args) => {try {return await method(...args);} catch (error) {throw wrap(error);} };
  return {provider: PROVIDER, status: safe(status), configure: safe(configure), createSession: safe(createSession), retrieveSession: safe(retrieveSession), changes: safe(changes), disconnect: safe(disconnect)};
}
module.exports = {createStripeBankProvider, PROVIDER};
