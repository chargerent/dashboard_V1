/* eslint-env node */
function createAccountingStripeClient({Stripe, readSecret}) {
  let cachedKey = "", cachedClient;
  return function getAccountingStripeClient() {
    const key = String(readSecret() || "").trim();
    if (!/^(?:rk|sk)_live_[A-Za-z0-9]{12,}$/.test(key)) {
      throw Object.assign(new Error("The accounting bank connection has not been configured."), {
        safe: true, code: "failed-precondition",
      });
    }
    if (!cachedClient || key !== cachedKey) {
      cachedClient = new Stripe(key, {
        appInfo: {name: "Chargerent Accounting Bank Feed", version: "0.1.0"},
        maxNetworkRetries: 2,
      });
      cachedKey = key;
    }
    return {stripe: cachedClient, mode: "live"};
  };
}
module.exports = {createAccountingStripeClient};
