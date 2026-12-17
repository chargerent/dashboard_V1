const test = require("node:test");
const assert = require("node:assert/strict");
const {createEventChargingAffiliate, affiliateSettings} = require("./eventChargingAffiliate");

class HttpsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
function fixture() {
  const records = new Map([["partner-123", {role: "partner", commission: "8", clientId: "DEMO"}]]);
  let chain = Promise.resolve();
  const db = {
    collection: () => ({doc: id => ({id})}),
    runTransaction(callback) {
      const result = chain.then(() => callback({
        get: async ref => ({exists: records.has(ref.id), data: () => structuredClone(records.get(ref.id))}),
        update: (ref, patch) => records.set(ref.id, {...records.get(ref.id), ...structuredClone(patch)}),
      }));
      chain = result.catch(() => {}); return result;
    },
  };
  return {records, save: createEventChargingAffiliate({db, HttpsError, now: () => "2026-12-05T00:00:00Z"})};
}
const admin = {uid: "admin", isAdmin: true};
const input = {uid: "partner-123", enabled: true, commissionPercent: 20, revision: 0};

test("existing partners default to 20%; zero and fractional rates are stored independently of station revenue share", async () => {
  const {records, save} = fixture();
  assert.deepEqual(affiliateSettings(records.get(input.uid)), {enabled: true, commissionPercent: 20, revision: 0});
  let result = await save({...input, commissionPercent: 0}, admin);
  assert.equal(result.settings.commissionPercent, 0);
  assert.equal(records.get(input.uid).commission, "8");
  result = await save({...input, commissionPercent: 17.25, enabled: false, revision: 1}, admin);
  assert.deepEqual(result.settings, {enabled: false, commissionPercent: 17.25, revision: 2, updatedAt: "2026-12-05T00:00:00Z", updatedBy: "admin"});
});
test("non-admins, malformed percentages, and non-partner targets cannot change commissions", async () => {
  const {records, save} = fixture();
  await assert.rejects(save(input, {uid: input.uid, isAdmin: false}), {code: "permission-denied"});
  for (const commissionPercent of [NaN, Infinity, -1, 101, 1.001, "20", null]) {
    await assert.rejects(save({...input, commissionPercent}, admin), {code: "invalid-argument"});
  }
  for (const changes of [{uid: "../other"}, {enabled: "true"}, {revision: -1}, {revision: 0.5}]) {
    await assert.rejects(save({...input, ...changes}, admin), {code: "invalid-argument"});
  }
  await assert.rejects(save({...input, uid: "missing"}, admin), {code: "failed-precondition"});
  records.set(input.uid, {role: "user"});
  await assert.rejects(save(input, admin), {code: "failed-precondition"});
  assert.equal(records.get(input.uid).eventChargingAffiliate, undefined);
});
test("concurrent saves cannot silently overwrite a commission", async () => {
  const {save} = fixture();
  const results = await Promise.allSettled([save({...input, commissionPercent: 15}, admin), save({...input, commissionPercent: 30}, admin)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.code, "aborted");
});
