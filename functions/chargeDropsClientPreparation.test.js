/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const crypto = require("node:crypto");

function setup() {
  const records = new Map();
  const notifications = [];
  const creations = [];
  function collection(name) {
    return {
      where() { return {limit() { return {async get() { return {docs: []}; }}; }}; },
      doc(id) {
        const path = `${name}/${id}`;
        return {
          id,
          async get() {
            return {exists: records.has(path), data: () => records.get(path)};
          },
          async set(data, options) {
            records.set(path, {...(options?.merge ? records.get(path) : {}), ...data});
          },
          async update(data) {
            const target = records.get(path);
            for (const [key, value] of Object.entries(data)) {
              const parts = key.split(".");
              let current = target;
              for (const part of parts.slice(0, -1)) current = current[part] ||= {};
              current[parts.at(-1)] = value;
            }
          },
        };
      },
    };
  }
  const db = {collection};
  const context = {
    db, crypto, console,
    admin: {firestore: {FieldValue: {serverTimestamp: () => "timestamp"}}},
    cleanProfile: (profile) => structuredClone(profile),
    isChargeDropsClientProfile: (profile) => profile.product === "chargedrops",
    assertChargeDropsLocationProfile: (profile) => ({
      location: profile.chargedrops.location,
      ...profile.chargedrops.location,
      citySlug: profile.chargedrops.city.slug,
    }),
    validateChargeDropsPartner: async () => ({
      uid: "cynvoe-uid", clientId: "CYNVOE", type: "regional_partner",
    }),
    COMPANY_MANAGED_PARTNER_TYPE: "company_managed",
    normalizeUsername: (value) => value,
    getChargeDropsFirestore: () => db,
    chargeDropsPartnerNotifications: {notify: async (notice) => {
      notifications.push(notice);
      return {status: "sent"};
    }},
    notifyChargeDropsPartnerSafely: async (notice) => {
      notifications.push(notice);
      return {status: "sent"};
    },
    createAuthUserAndProfileImpl: async (data) => {
      creations.push(data);
      records.set("users/client-uid", data.profile);
      return {uid: "client-uid", credentialsEmailSent: data.sendCredentials};
    },
    functions: {https: {HttpsError: Error}},
  };
  const source = fs.readFileSync(`${__dirname}/index.js`, "utf8");
  function extract(name) {
    const start = source.indexOf(`async function ${name}(`);
    assert.ok(start >= 0);
    return source.slice(start, source.indexOf("\n}\n", start) + 3);
  }
  const run = vm.runInNewContext(
      `${extract("syncChargeDropsVenueImpl")}\n${extract("createChargeDropsClientImpl")}\ncreateChargeDropsClientImpl`,
      context,
  );
  return {records, notifications, creations, run};
}

for (const prepareOnly of [true, false]) {
  test(`ChargeDrops preparation=${prepareOnly} publishes Coming Soon with correct email behavior`, async () => {
    const {records, notifications, creations, run} = setup();
    const result = await run({
      prepareOnly,
      profile: {
        product: "chargedrops", clientId: "VENUE", commission: "20",
        chargedrops: {
          city: {slug: "phoenix"},
          location: {placeId: "verified-place", venueName: "Test venue", address: "Tempe", lat: 33, lng: -111},
        },
      },
    }, {uid: "admin", profile: {username: "chargerent"}});
    assert.equal(result.venueSyncError, "");
    assert.equal(result.venueSync.comingSoon, true);
    assert.equal(creations[0].sendCredentials, !prepareOnly);
    assert.equal(creations[0].profile.regionalPartnerId, "CYNVOE");
    assert.equal(notifications.length, prepareOnly ? 0 : 3);
    const venue = records.get(`venues/${result.venueSync.venueId}`);
    assert.equal(venue.active, true);
    assert.equal(venue.status, "coming_soon");
    assert.equal(venue.comingSoon, true);
    assert.equal(venue.stationIds.length, 0);
    assert.equal(venue.totalChargersAvailable, 0);
    assert.equal(venue.regionalPartnerId, "CYNVOE");
    assert.equal(records.get("users/client-uid").chargedrops.publicVenueId, result.venueSync.venueId);
  });
}
